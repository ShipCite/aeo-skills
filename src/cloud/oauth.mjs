/**
 * Browser sign-in for the CLI: OAuth 2.1 authorization code with PKCE (S256) as a public client,
 * returning to a server this command opens on 127.0.0.1 (RFC 8252 §7.3: the port is picked at run
 * time; ShipCite's server allows any port for a registered loopback address). The client registers
 * itself (RFC 7591), as MCP clients do. Every endpoint must be on the API host.
 */
import { execFile } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { request } from "./api.mjs";

const REDIRECT = "http://127.0.0.1/callback";
const PAGE = (title, line) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ShipCite</title><body style="font: 16px/1.5 system-ui, sans-serif; background: #f7f3ea; color: #1c1917; display: grid; place-items: center; min-height: 90vh; margin: 0"><div style="max-width: 26rem; padding: 2rem"><h1 style="font-size: 1.5rem; margin: 0 0 .5rem">${title}</h1><p style="margin: 0">${line}</p></div></body>`;

const b64url = (buf) => buf.toString("base64url");
const sameText = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The authorization server's endpoints, each checked to be on the API host itself. */
export async function discover(base, options = {}) {
  const res = await request(base, "/.well-known/oauth-authorization-server", options);
  const m = res.body;
  const at = (value) => {
    try {
      const url = new URL(value);
      return url.origin === base ? url : null;
    } catch {
      return null;
    }
  };
  if (res.status !== 200 || !m || !at(m.authorization_endpoint) || !at(m.token_endpoint) || !at(m.registration_endpoint)) return { ok: false, error: res.status === 0 ? `ShipCite could not be reached: ${res.error}.` : "This server does not offer browser sign-in. Use an API key: shipcite connect --key -" };
  if (Array.isArray(m.code_challenge_methods_supported) && !m.code_challenge_methods_supported.includes("S256")) return { ok: false, error: "This server does not support the sign-in this command uses (PKCE S256)." };
  return {
    ok: true,
    issuer: typeof m.issuer === "string" ? m.issuer : base,
    authorize: at(m.authorization_endpoint),
    token: at(m.token_endpoint).pathname,
    register: at(m.registration_endpoint).pathname,
    revoke: at(m.revocation_endpoint)?.pathname ?? null,
  };
}

/** Opens a link in the user's browser. Best effort: the link is always printed as well. */
export function openBrowser(url) {
  if (!/^https?:\/\//.test(url)) return;
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  try {
    execFile(cmd, args, { windowsHide: true }, () => {}).unref();
  } catch {
    // No browser to open here (a server, a container): the printed link is the way in.
  }
}

/** Waits on 127.0.0.1 for the browser to come back with the code that belongs to `state`. */
function listen(state, issuer, timeoutMs) {
  let settle;
  const done = new Promise((resolve) => (settle = resolve));
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status, title, line) => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", Connection: "close" });
      res.end(PAGE(title, line));
    };
    if (req.method !== "GET" || url.pathname !== "/callback") return send(404, "Not found", "This address only finishes a ShipCite sign-in.");
    // A request without this sign-in's state is not the browser we sent out: answer it and keep waiting.
    if (!sameText(url.searchParams.get("state"), state)) return send(400, "This link is not for this sign-in", "Go back to the terminal and run shipcite connect again.");
    const iss = url.searchParams.get("iss");
    if (iss && iss !== issuer) {
      send(400, "Sign-in refused", "The answer did not come from ShipCite.");
      return settle({ error: "The sign-in answer named another server than the one asked." });
    }
    const error = url.searchParams.get("error");
    const code = url.searchParams.get("code");
    if (error || !code) {
      send(200, "Not connected", "Nothing was shared. You can close this tab.");
      return settle({ error: error === "access_denied" ? "The sign-in was declined in the browser." : `The sign-in did not finish${error ? ` (${error.replace(/[^a-z_]/gi, "").slice(0, 40)})` : ""}.` });
    }
    send(200, "Connected", "You can close this tab and go back to the terminal.");
    settle({ code });
  });
  const timer = setTimeout(() => settle({ error: `Nobody finished the sign-in within ${Math.round(timeoutMs / 60_000)} minutes.` }), timeoutMs);
  const ready = new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(/** @type {import("node:net").AddressInfo} */ (server.address()).port));
  });
  const close = () => {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
  };
  return { ready, done, close };
}

const tokensOf = (body, client, now) =>
  typeof body?.access_token === "string" && typeof body?.refresh_token === "string"
    ? { ...client, accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: now + Math.max(60, Number(body.expires_in) || 3600) * 1000 }
    : null;

/**
 * The whole sign-in. `onUrl` is given the link to open (the caller prints it).
 * @returns {Promise<{ ok: true, oauth: { clientId: string, accessToken: string, refreshToken: string, expiresAt: number } } | { ok: false, error: string }>}
 */
export async function signIn(base, { onUrl, open = true, timeoutMs = 5 * 60_000, now = Date.now, version = "" } = {}) {
  const meta = await discover(base, { version });
  if (!meta.ok) return meta;
  const reg = await request(base, meta.register, { method: "POST", version, json: { client_name: "ShipCite CLI", redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" } });
  const clientId = reg.body?.client_id;
  if ((reg.status !== 200 && reg.status !== 201) || typeof clientId !== "string") return { ok: false, error: reg.status === 429 ? "Too many sign-ins were started from this address. Try again in an hour, or use an API key: shipcite connect --key -" : "ShipCite did not register this command for sign-in. Use an API key: shipcite connect --key -" };

  const verifier = b64url(randomBytes(48));
  const state = b64url(randomBytes(24));
  const waiting = listen(state, meta.issuer, timeoutMs);
  try {
    const port = await waiting.ready;
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const url = new URL(meta.authorize);
    for (const [k, v] of Object.entries({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, code_challenge: b64url(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", state, scope: "mcp" })) url.searchParams.set(k, v);
    onUrl?.(url.toString());
    if (open) openBrowser(url.toString());
    const answer = await waiting.done;
    if (answer.error) return { ok: false, error: answer.error };
    const res = await request(base, meta.token, { method: "POST", version, form: { grant_type: "authorization_code", client_id: clientId, code: answer.code, code_verifier: verifier, redirect_uri: redirectUri } });
    const oauth = res.status === 200 ? tokensOf(res.body, { clientId, tokenPath: meta.token, revokePath: meta.revoke }, now()) : null;
    return oauth ? { ok: true, oauth } : { ok: false, error: "ShipCite did not complete the sign-in. Run shipcite connect again." };
  } catch (err) {
    return { ok: false, error: `The sign-in could not listen on 127.0.0.1: ${err instanceof Error ? err.message : err}. Use an API key: shipcite connect --key -` };
  } finally {
    waiting.close();
  }
}

/** A stored endpoint path, used only when it is a plain path on the API host. */
const pathOf = (stored, fallback) => (typeof stored === "string" && /^\/[A-Za-z0-9/_.-]*$/.test(stored) && !stored.startsWith("//") ? stored : fallback);

/** New tokens for a stored sign-in. Null when the refresh token is no longer good: the user signs in again. */
export async function refresh(base, oauth, { now = Date.now, version = "" } = {}) {
  const res = await request(base, pathOf(oauth.tokenPath, "/api/oauth/token"), { method: "POST", version, timeoutMs: 30_000, form: { grant_type: "refresh_token", client_id: oauth.clientId, refresh_token: oauth.refreshToken } });
  if (res.status === 0 || res.status >= 500) return { ok: false, gone: false, error: res.status === 0 ? `ShipCite could not be reached: ${res.error}.` : `ShipCite answered ${res.status}.` };
  const next = res.status === 200 ? tokensOf(res.body, { clientId: oauth.clientId, tokenPath: oauth.tokenPath, revokePath: oauth.revokePath }, now()) : null;
  return next ? { ok: true, oauth: next } : { ok: false, gone: true, error: "The sign-in has expired. Run shipcite connect again." };
}

/** Ends a stored sign-in on the server. Best effort: the stored copy is deleted either way. */
export async function revoke(base, oauth, { version = "" } = {}) {
  const res = await request(base, pathOf(oauth.revokePath, "/api/oauth/revoke"), { method: "POST", version, timeoutMs: 15_000, form: { token: oauth.refreshToken, client_id: oauth.clientId } });
  return res.status === 200;
}
