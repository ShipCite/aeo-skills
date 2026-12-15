/**
 * Which credential a cloud command sends, and keeping a browser sign-in fresh.
 * `SHIPCITE_API_KEY` in the environment comes first (CI, a one-off run); then the sign-in
 * `shipcite connect` stored. A stored sign-in is only ever sent to the host it was made for.
 */
import { callTool } from "./api.mjs";
import { clearConfig, readConfig, writeConfig } from "./config.mjs";
import { refresh } from "./oauth.mjs";

export const NOT_CONNECTED = "Not connected to ShipCite. Run `shipcite connect`, or set SHIPCITE_API_KEY.";

/**
 * @returns {{ ok: true, source: "env" | "key" | "oauth", token: string, oauth?: any } | { ok: false, error: string }}
 */
export function credential(base, env = process.env) {
  const fromEnv = (env.SHIPCITE_API_KEY ?? "").trim();
  if (fromEnv) return fromEnv.startsWith("sc_") ? { ok: true, source: "env", token: fromEnv } : { ok: false, error: "SHIPCITE_API_KEY is not a ShipCite key: they start with sc_." };
  const stored = readConfig(env);
  if (!stored || (!stored.key && !stored.oauth)) return { ok: false, error: NOT_CONNECTED };
  if (stored.apiUrl !== base) return { ok: false, error: `The stored sign-in is for ${stored.apiUrl}, and this command is talking to ${base}. Run \`shipcite connect\` for this server, or unset SHIPCITE_API_URL.` };
  if (typeof stored.key === "string") return { ok: true, source: "key", token: stored.key };
  const o = stored.oauth;
  if (!o || typeof o.accessToken !== "string" || typeof o.refreshToken !== "string" || typeof o.clientId !== "string") return { ok: false, error: NOT_CONNECTED };
  return { ok: true, source: "oauth", token: o.accessToken, oauth: o };
}

/** Trades a stored browser sign-in for a new one and stores it. The old refresh token stops working, so the new one is written at once. */
async function renew(base, oauth, env, options) {
  const r = await refresh(base, oauth, options);
  if (r.ok) {
    writeConfig({ apiUrl: base, oauth: r.oauth }, env);
    return { ok: true, token: r.oauth.accessToken };
  }
  if (r.gone) clearConfig(env);
  return { ok: false, kind: r.gone ? "auth" : "unavailable", status: 0, error: r.error };
}

/**
 * Runs a tool with the user's credential. A browser sign-in that is about to expire, or that the
 * server no longer accepts, is renewed once and the call repeated.
 */
export async function call(base, name, args, { env = process.env, now = Date.now, ...options } = {}) {
  const cred = credential(base, env);
  if (!cred.ok) return { ok: false, kind: "auth", status: 0, error: cred.error };
  let token = cred.token;
  let renewed = false;
  if (cred.source === "oauth" && Number(cred.oauth.expiresAt) - 60_000 < now()) {
    const r = await renew(base, cred.oauth, env, options);
    if (!r.ok) return r;
    token = r.token;
    renewed = true;
  }
  const first = await callTool(base, name, args, token, options);
  if (first.ok || first.kind !== "auth" || cred.source !== "oauth" || renewed) return first;
  const r = await renew(base, cred.oauth, env, options);
  return r.ok ? callTool(base, name, args, r.token, options) : r;
}
