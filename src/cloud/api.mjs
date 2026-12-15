/**
 * The ShipCite API as the CLI uses it: `GET /api/v1/tools` (the tools a workspace has, public) and
 * `POST /api/v1/tools/<name>` (run one). The same tools the hosted MCP server offers, so nothing
 * here knows a tool's arguments: they are read from the list at run time.
 *
 * The only host these functions talk to is the API host: https://shipcite.com, or `SHIPCITE_API_URL`.
 */

export const DEFAULT_API = "https://shipcite.com";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The API's origin. Plain http is only accepted on this machine, so a credential never travels unencrypted. */
export function apiBase(env = process.env) {
  const raw = (env.SHIPCITE_API_URL ?? "").trim() || DEFAULT_API;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: `SHIPCITE_API_URL is not a URL: ${raw}` };
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) return { ok: false, error: `SHIPCITE_API_URL must be https (http only on localhost): ${raw}` };
  if (url.username || url.password) return { ok: false, error: "SHIPCITE_API_URL must not carry a user name or password." };
  return { ok: true, base: url.origin };
}

const reason = (err) => {
  if (!(err instanceof Error)) return "the request failed";
  if (err.name === "TimeoutError") return "it did not answer in time";
  const cause = /** @type {{ cause?: { code?: string, message?: string } }} */ (err).cause;
  return cause?.code ?? cause?.message ?? err.message;
};

/**
 * One request to the API. Redirects are never followed: a credential goes to the host it was meant for only.
 * @returns {Promise<{ status: number, headers: Headers, body: any } | { status: 0, error: string }>}
 */
export async function request(base, path, { method = "GET", token, json, form, timeoutMs = 120_000, version = "" } = {}) {
  const headers = { Accept: "application/json", "User-Agent": `shipcite-cli${version ? `/${version}` : ""}` };
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(form).toString();
  }
  try {
    const res = await fetch(new URL(path, base), { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON (a proxy's error page): the status is what is left to go by.
    }
    return { status: res.status, headers: res.headers, body: parsed };
  } catch (err) {
    return { status: 0, error: reason(err) };
  }
}

/** A tool name as the API spells them. Anything else never reaches a URL. */
export const validToolName = (name) => typeof name === "string" && /^[a-z][a-z0-9_]{1,63}$/.test(name);

/** The server's own sentence, without control characters: it is printed to a terminal. */
const sentence = (body, fallback) => {
  const said = typeof body?.error === "string" && body.error.trim() ? body.error : typeof body?.error_description === "string" ? body.error_description : "";
  return said.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u009b]/g, "").trim() || fallback;
};

/**
 * What a failed call means, whatever the tool: `refused` (the tool said no, with its reason),
 * `auth` (no or rejected sign-in), `plan` (the workspace has no active plan), `rate` (slow down),
 * `usage` (no such tool, or too much sent), `unavailable` (the server or the network).
 */
function failure(res) {
  if (res.status === 0) return { ok: false, kind: "unavailable", status: 0, error: `ShipCite could not be reached: ${res.error}.` };
  const retry = Number(res.headers.get("retry-after"));
  const retryAfter = Number.isFinite(retry) && retry > 0 ? Math.ceil(retry) : null;
  if (res.status === 401) return { ok: false, kind: "auth", status: 401, error: sentence(res.body, "ShipCite did not accept the sign-in.") };
  if (res.status === 402) return { ok: false, kind: "plan", status: 402, error: sentence(res.body, "This needs an active plan.") };
  if (res.status === 429) return { ok: false, kind: "rate", status: 429, retryAfter, error: sentence(res.body, "Too many calls.") };
  if (res.status === 404 || res.status === 413) return { ok: false, kind: "usage", status: res.status, error: sentence(res.body, res.status === 404 ? "ShipCite has no such tool." : "That is more than one call may send.") };
  if (res.status >= 500 || (res.status >= 300 && res.status < 400)) return { ok: false, kind: "unavailable", status: res.status, retryAfter, error: sentence(res.body, `ShipCite answered ${res.status}.`) };
  return { ok: false, kind: "refused", status: res.status, error: sentence(res.body, `ShipCite answered ${res.status}.`) };
}

/** The tools of the API: `[{ name, title, description, inputSchema, access: "plan" | "free", readOnly }]`. Needs no sign-in. */
export async function listTools(base, options = {}) {
  const res = await request(base, "/api/v1/tools", options);
  if (res.status !== 200 || !Array.isArray(res.body?.tools)) return res.status === 200 ? { ok: false, kind: "unavailable", status: 200, error: "ShipCite's tool list could not be read." } : failure(res);
  return { ok: true, tools: res.body.tools.filter((t) => t && validToolName(t.name)) };
}

/** Runs one tool. `{ ok: true, result }`, or a failure as `failure` describes it. */
export async function callTool(base, name, args, token, options = {}) {
  if (!validToolName(name)) return { ok: false, kind: "usage", status: 0, error: `"${name}" is not a tool name.` };
  const res = await request(base, `/api/v1/tools/${name}`, { ...options, method: "POST", token, json: args ?? {} });
  if (res.status === 200 && res.body?.ok === true) return { ok: true, result: res.body.result };
  if (res.status === 200) return { ok: false, kind: "refused", status: 200, error: sentence(res.body, "ShipCite's answer could not be read.") };
  return failure(res);
}

/** The exit status of a failed call: 1 refused, 2 a wrong call, 3 not signed in, 4 no plan, 5 try later. */
export const EXIT = { refused: 1, usage: 2, auth: 3, plan: 4, rate: 5, unavailable: 5 };
