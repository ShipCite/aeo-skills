/**
 * A stand-in for the ShipCite API on 127.0.0.1, for the cloud tests: the REST mirror of the tools
 * (`/api/v1/tools`) and the OAuth endpoints, with the status codes the real routes answer with.
 * It records every request, so a test can say what was sent and, as important, what was not.
 */
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const tool = (name, title, { access = "plan", readOnly = true, properties = {}, required } = {}) => ({
  name,
  title,
  description: `${title}.`,
  access,
  readOnly,
  inputSchema: { type: "object", additionalProperties: false, properties: { site: { type: "string" }, ...properties }, ...(required ? { required } : {}) },
});

export const TOOLS = [
  tool("get_setup_status", "What is set up", { access: "free" }),
  tool("get_next_actions", "What to do next", { access: "free", properties: { limit: { type: "number" }, include_dismissed: { type: "boolean" } } }),
  tool("get_writing_brief", "Get the writing brief for a post", { properties: { post_id: { type: "string" }, search: { type: "string" } } }),
  tool("check_draft", "Check a draft", { properties: { post_id: { type: "string" }, diff_id: { type: "string" }, markdown: { type: "string" }, title: { type: "string" } } }),
  tool("register_pull_request", "Register a pull request", { readOnly: false, required: ["url"], properties: { url: { type: "string" }, post_id: { type: "string" }, diff_id: { type: "string" }, target_url: { type: "string" } } }),
  tool("get_shipping_status", "Where shipped changes are", { properties: { change_id: { type: "string" }, url: { type: "string" }, limit: { type: "number" } } }),
  tool("get_experiment", "Get one lift experiment", { properties: { experiment_id: { type: "string" }, url: { type: "string" } } }),
  tool("write_article", "Write an article", { readOnly: false, properties: { post_id: { type: "string" }, tags: { type: "array" } } }),
  // Added on the server after this CLI was written: it must show up and be callable all the same.
  tool("get_something_new", "A tool added later", { properties: { deep: { type: "boolean" } } }),
];

export const POST_ID = "11111111-2222-4333-8444-555555555555";
export const CHANGE_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
export const EXPERIMENT_ID = "99999999-8888-4777-8666-555555555555";

const RESULTS = (base) => ({
  get_setup_status: (args, who) => ({
    workspace: { name: "Relaydesk", yourRole: "owner" },
    plan: who.plan ? { state: "active", active: true, summary: "Site plan, 1 site, renews 2027-01-12" } : { state: "none", active: false, summary: "No plan yet: setup is free up to the research" },
    sites: [{ id: "s1", domain: "relaydesk.com", brand: "Relaydesk", market: "US", setup: "done", shipping: { ready: [{ provider: "github" }], unfinished: [], githubSignedIn: true }, google: { searchConsole: { state: "connected" }, analytics: null }, autopilot: false }],
    todo: who.plan ? [{ id: "autopilot:s1", site: "relaydesk.com", title: "Turn on Autopilot for relaydesk.com", why: "Prepares one article and one page fix a day for review.", who: "agent", tool: "set_autopilot", args: { site: "relaydesk.com", enabled: true }, optional: true }] : [{ id: "start_plan", title: "Start the 7-day trial", why: "Checks, drafts and shipping need the plan.", who: "person", url: `${base}/app/open?to=%2Fapp%2Fbilling&w=w1` }],
    note: "Setup is free up to the research.",
  }),
  get_next_actions: (args) => ({
    generatedAt: "2026-12-15T09:00:00.000Z",
    sites: ["relaydesk.com"],
    planActive: true,
    actions: [
      { rank: 1, key: "post:1", kind: "write_post", site: "relaydesk.com", priority: 92, title: "Write \"Relaydesk vs Hubdesk\"", why: "4 of 8 buyer questions cite hubdesk.com/vs pages and none of yours.", who: "agent", next: { tool: "get_writing_brief", arguments: { post_id: POST_ID } }, then: "Write it in the repository, then register the pull request." },
      { rank: 2, key: "pr:7", kind: "merge", site: "relaydesk.com", priority: 80, title: "Merge pull request #7", why: "Its checks pass.\u001b[31m", who: "person", next: { url: "https://github.com/relaydesk/site/pull/7" }, sandbox: true },
    ].slice(0, args.limit ?? 15),
    dismissed: 0,
    rules: ["Nothing merges on its own."],
  }),
  get_writing_brief: (args) =>
    args.post_id || args.search
      ? {
          site: "relaydesk.com",
          post: { id: POST_ID, title: "Relaydesk vs Hubdesk", slug: "relaydesk-vs-hubdesk", type: "comparison", status: "idea", targetQuestions: ["Is Relaydesk or Hubdesk better for a five-person team?"], whyWriteIt: "AI cites Hubdesk's own comparison pages." },
          evidence: { note: "The only source about other products.", pages: [{ url: "https://hubdesk.com/vs/relaydesk", title: "Hubdesk vs Relaydesk" }] },
          facts: { brand: "Relaydesk", facts: [{ label: "Free trial", value: "14 days", source: "https://relaydesk.com/pricing" }], pricing: [], features: [] },
          competitors: { mayName: [{ name: "Hubdesk", domain: "hubdesk.com" }] },
          repository: { repo: "relaydesk/site", folder: "content/blog", format: "mdx", templatePath: "content/blog/help-desk-pricing.mdx", postUrl: "https://relaydesk.com/blog/relaydesk-vs-hubdesk" },
          next: ["Write the post as a new file in content/blog.", "Call check_draft.", "Open a pull request. Do not merge it."],
          searchedFor: args.search ?? null,
        }
      : { site: "relaydesk.com", posts: [{ id: POST_ID, title: "Relaydesk vs Hubdesk", status: "idea" }], note: "Pass post_id for one." },
  check_draft: (args) =>
    /\[verify/.test(args.markdown ?? "")
      ? { site: "relaydesk.com", postId: args.post_id ?? null, pass: false, errors: 1, warnings: 0, issues: [{ kind: "marker", severity: "error", line: 3, found: "[verify: price]", message: "An unresolved marker. Nothing with a marker can ship." }], checks: ["Unresolved [verify] and placeholder markers"], next: "Fix the error and run check_draft again." }
      : { site: "relaydesk.com", postId: args.post_id ?? null, pass: true, errors: 0, warnings: 0, issues: [], checks: ["Unresolved [verify] and placeholder markers"], next: "Open the pull request, then call register_pull_request." },
  register_pull_request: (args) => ({ changeId: CHANGE_ID, message: `Registered pull request ${args.url.split("/").pop()} for ${args.post_id ? "the post" : "the fix"}.`, targetUrl: "https://relaydesk.com/blog/relaydesk-vs-hubdesk", next: "A person merges it; get_shipping_status follows it." }),
  get_shipping_status: (args) =>
    args.change_id || args.url
      ? { changeId: CHANGE_ID, title: "Relaydesk vs Hubdesk", url: "https://github.com/relaydesk/site/pull/7", state: "awaiting_merge", stateLabel: "Waiting for a merge", targetUrl: "https://relaydesk.com/blog/relaydesk-vs-hubdesk", checks: { state: "failing", failing: [{ name: "build", url: "https://github.com/relaydesk/site/runs/1" }] }, experiment: { status: "pending", meaning: "Starts when the page is live." }, next: "Fix the failing check.", askedFor: args }
      : { site: "relaydesk.com", total: 1, byState: { awaiting_merge: 1 }, changes: [{ changeId: CHANGE_ID, title: "Relaydesk vs Hubdesk", url: "https://github.com/relaydesk/site/pull/7", state: "awaiting_merge", stateLabel: "Waiting for a merge", targetUrl: "https://relaydesk.com/blog/relaydesk-vs-hubdesk", checks: { state: "passing", failing: [] }, experiment: { status: "pending", meaning: "Starts when the page is live." }, next: "A person merges it." }], note: "Nothing merges on its own." },
  get_experiment: (args) => ({
    site: "relaydesk.com",
    id: EXPERIMENT_ID,
    name: "Relaydesk vs Hubdesk",
    targetUrl: "https://relaydesk.com/blog/relaydesk-vs-hubdesk",
    status: "day14",
    headline: "Day 14: lift. Clicks are 38% above what the control group predicts (95% interval 12% to 64%).",
    windows: [{ days: 14, provisional: true, dataThrough: "2026-12-13", clicks: { verdict: "lift", verdictLabel: "Lift", summary: "9.4 clicks a day against 6.8 expected.", relativeLiftPct: 38.2, relativeInterval95Pct: [12, 64] }, brandRecommendationRate: { verdict: "no_change", verdictLabel: "No detectable change", simulatedAnswers: true } }],
    chart_url: `${base}/api/charts/lift/${EXPERIMENT_ID}?t=signed`,
    chartExpiresAt: "2027-01-14T00:00:00.000Z",
    simulated: false,
    sandbox: false,
    askedFor: args,
  }),
  write_article: (args) => ({ drafted: true, postId: args.post_id }),
  get_something_new: (args) => ({ fresh: true, args }),
});

/**
 * Starts the fake API. `keys` maps a credential to what it may do: `{ plan: boolean }`,
 * or a status the server answers every call with (`401`, `429`).
 */
export async function fakeApi(keys = {}) {
  /** @type {{ method: string, path: string, auth: string | null, body: any }[]} */
  const requests = [];
  const oauth = { clients: new Map(), codes: new Map(), access: new Map(), refresh: new Map(), revoked: [], n: 0 };
  let base = "";
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, base);
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const type = req.headers["content-type"] ?? "";
    let body = null;
    try {
      body = type.includes("json") ? JSON.parse(raw || "null") : type.includes("urlencoded") ? Object.fromEntries(new URLSearchParams(raw)) : raw || null;
    } catch {
      body = raw;
    }
    requests.push({ method: req.method, path: url.pathname, auth: req.headers.authorization ?? null, body });
    const send = (status, json, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(json === undefined ? "" : JSON.stringify(json));
    };

    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return send(200, { issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/api/oauth/token`, registration_endpoint: `${base}/api/oauth/register`, revocation_endpoint: `${base}/api/oauth/revoke`, code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true });
    }
    if (url.pathname === "/api/oauth/register" && req.method === "POST") {
      const uris = body?.redirect_uris ?? [];
      if (body?.token_endpoint_auth_method !== "none" || !uris.every((u) => /^http:\/\/127\.0\.0\.1(:\d+)?\//.test(u))) return send(400, { error: "invalid_redirect_uri" });
      const id = `scc_${++oauth.n}`;
      oauth.clients.set(id, uris);
      return send(201, { client_id: id, redirect_uris: uris, token_endpoint_auth_method: "none" });
    }
    if (url.pathname === "/oauth/authorize") {
      // The consent screen, approved: straight back to the app, as the real one does after a click.
      const q = url.searchParams;
      const redirect = new URL(q.get("redirect_uri") ?? "");
      const registered = (oauth.clients.get(q.get("client_id")) ?? []).map((u) => new URL(u));
      const allowed = registered.some((r) => r.hostname === redirect.hostname && r.pathname === redirect.pathname && redirect.protocol === "http:");
      if (!allowed || q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(q.get("code_challenge") ?? "")) return send(400, { error: "invalid_request" });
      const code = `code_${++oauth.n}`;
      oauth.codes.set(code, { client: q.get("client_id"), challenge: q.get("code_challenge"), redirect: redirect.toString() });
      redirect.searchParams.set("code", code);
      if (q.get("state")) redirect.searchParams.set("state", q.get("state"));
      redirect.searchParams.set("iss", base);
      res.writeHead(302, { Location: redirect.toString() });
      return res.end();
    }
    if (url.pathname === "/api/oauth/token" && req.method === "POST") {
      const issue = (client) => {
        const access = `sc_oat_${++oauth.n}`;
        const refresh = `sc_ort_${++oauth.n}`;
        oauth.access.set(access, client);
        oauth.refresh.set(refresh, client);
        return send(200, { access_token: access, token_type: "Bearer", expires_in: 3600, refresh_token: refresh, scope: "mcp" });
      };
      if (body?.grant_type === "authorization_code") {
        const c = oauth.codes.get(body.code);
        oauth.codes.delete(body.code);
        const challenge = createHash("sha256").update(body.code_verifier ?? "").digest("base64url");
        if (!c || c.client !== body.client_id || c.redirect !== body.redirect_uri || c.challenge !== challenge) return send(400, { error: "invalid_grant" });
        return issue(c.client);
      }
      if (body?.grant_type === "refresh_token") {
        const client = oauth.refresh.get(body.refresh_token);
        if (!client || client !== body.client_id) return send(400, { error: "invalid_grant" });
        oauth.refresh.delete(body.refresh_token);
        for (const [token, owner] of oauth.access) if (owner === client) oauth.access.delete(token);
        return issue(client);
      }
      return send(400, { error: "unsupported_grant_type" });
    }
    if (url.pathname === "/api/oauth/revoke" && req.method === "POST") {
      oauth.revoked.push(body?.token);
      oauth.refresh.delete(body?.token);
      return send(200);
    }

    if (url.pathname === "/api/v1/tools" && req.method === "GET") return send(200, { ok: true, tools: TOOLS, call: "POST /api/v1/tools/{name}" });
    const m = url.pathname.match(/^\/api\/v1\/tools\/([a-z_]+)$/);
    if (m && req.method === "POST") {
      const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      const who = oauth.access.has(token) ? { plan: true } : keys[token];
      if (!who || who === 401) return send(401, { ok: false, error: "Sign in: send an API key or an OAuth access token." }, { "WWW-Authenticate": 'Bearer realm="ShipCite"' });
      if (who === 429) return send(429, { ok: false, error: "Too many calls from this key." }, { "Retry-After": "17" });
      if (who === 307) {
        res.writeHead(307, { Location: `${base}/elsewhere` });
        return res.end();
      }
      const t = TOOLS.find((x) => x.name === m[1]);
      if (!t) return send(404, { ok: false, error: `No tool named ${m[1]}.` });
      if (t.access === "plan" && !who.plan) return send(402, { ok: false, error: "This workspace has no active plan. Call get_setup_status for the link that starts the plan." });
      if (m[1] === "get_writing_brief" && body?.post_id === "00000000-0000-4000-8000-000000000000") return send(400, { ok: false, error: "No post with that id on relaydesk.com. Find it with get_next_actions." });
      return send(200, { ok: true, result: RESULTS(base)[m[1]](body ?? {}, who) });
    }
    send(404, { ok: false, error: "Not found." });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    requests,
    oauth,
    /** The tool calls received, without the tool list and OAuth traffic. */
    calls: () => requests.filter((r) => r.path.startsWith("/api/v1/tools/")).map((r) => ({ tool: r.path.split("/").pop(), auth: r.auth, args: r.body })),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
