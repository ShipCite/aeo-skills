import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { apiBase, callTool, listTools } from "../src/cloud/api.mjs";
import { configDir, masked } from "../src/cloud/config.mjs";
import { hint, quiet } from "../src/cloud/hints.mjs";
import { commandFor, planLink, renderNext } from "../src/cloud/render.mjs";
import { buildArgs } from "../src/cli/cloud.mjs";
import { CHANGE_ID, EXPERIMENT_ID, POST_ID, TOOLS, fakeApi } from "./fake-api.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const bin = join(here, "..", "bin", "shipcite.mjs");

const KEY = "sc_live_test_key_for_the_cli_9f3a7c21";
const FREE = "sc_live_test_key_without_plan_4b1d";
const OTHER = "sc_live_another_key_entirely_77e0";
const KEYS = { [KEY]: { plan: true }, [FREE]: { plan: false }, [OTHER]: { plan: true }, sc_live_rate_limited_key_0001: 429, sc_live_redirected_key_0002: 307 };

/** A fake API and an empty config folder; `cli` runs the command against them and never rejects. */
async function setup() {
  const api = await fakeApi(KEYS);
  const home = await mkdtemp(join(tmpdir(), "shipcite-cloud-"));
  const env = (extra = {}) => ({ ...process.env, SHIPCITE_API_URL: api.base, SHIPCITE_API_KEY: "", XDG_CONFIG_HOME: home, APPDATA: home, CI: "", SHIPCITE_QUIET: "", ...extra });
  const outputs = [];
  const cli = (args, { input, ...extra } = {}) =>
    new Promise((resolve) => {
      const child = execFile(process.execPath, [bin, ...args], { env: env(extra), cwd: home }, (err, stdout, stderr) => {
        outputs.push(stdout, stderr);
        resolve({ code: err ? err.code : 0, stdout, stderr });
      });
      // Without input the pipe is left open, as it is when an agent or a script runs the command.
      if (input !== undefined) child.stdin.end(input);
    });
  const file = join(home, "shipcite", "config.json");
  return { api, home, env, cli, file, outputs, done: async () => (await api.close(), rm(home, { recursive: true, force: true })) };
}

test("connect: a key from stdin is checked, stored for the user alone, and never shown in full", async () => {
  const t = await setup();
  try {
    const r = await t.cli(["connect", "--key", "-"], { input: `${KEY}\n` });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^Connected to Relaydesk with the key ending …7c21\.\nStored in .*config\.json \(readable by you only\)\./);
    assert.deepEqual(JSON.parse(await readFile(t.file, "utf8")), { version: 1, apiUrl: t.api.base, key: KEY });
    if (process.platform !== "win32") {
      assert.equal((await stat(t.file)).mode & 0o777, 0o600);
      assert.equal((await stat(dirname(t.file))).mode & 0o777, 0o700);
    }
    // The key was checked with a free, read-only tool, as a bearer token.
    assert.deepEqual(t.api.calls(), [{ tool: "get_setup_status", auth: `Bearer ${KEY}`, args: {} }]);

    // Piped without --key works too; a key the server rejects is not stored over the good one.
    const piped = await t.cli(["connect"], { input: OTHER });
    assert.match(piped.stdout, /key ending …77e0/);
    const bad = await t.cli(["connect", "--key", "sc_live_this_key_does_not_exist"]);
    assert.equal(bad.code, 3);
    assert.match(bad.stderr, /did not accept the key ending …xist\. Nothing was stored\./);
    assert.equal(JSON.parse(await readFile(t.file, "utf8")).key, OTHER);
    assert.equal((await t.cli(["connect", "--key", "not a key"])).code, 2);

    const status = await t.cli(["connect", "--status"]);
    assert.equal(status.code, 0);
    assert.match(status.stdout, /^Connected to http:\/\/127\.0\.0\.1:\d+ with a stored API key \(…77e0\)\.\nWorkspace: Relaydesk \(you are owner\)\nPlan: Site plan, 1 site, renews 2027-01-12\n\nSites\n {2}relaydesk\.com \(US\) {2}setup: done; ships to: github; Search Console: connected; Autopilot: off/);
    assert.match(status.stdout, /\[agent\] Turn on Autopilot for relaydesk\.com \(optional\)\n.*\n {10}shipcite cloud set_autopilot --arg site=relaydesk\.com --arg enabled=true/);

    const out = await t.cli(["disconnect"]);
    assert.match(out.stdout, /^Disconnected: the stored sign-in was deleted/);
    await assert.rejects(stat(t.file), /ENOENT/);
    assert.match((await t.cli(["disconnect"])).stdout, /Nothing was stored on this machine\./);
    for (const text of t.outputs) for (const key of Object.keys(KEYS)) assert.ok(!text.includes(key), "no key is ever printed");
  } finally {
    await t.done();
  }
});

test("connect: without a terminal and without a key it says how, and stores nothing", async () => {
  const t = await setup();
  try {
    const r = await t.cli(["connect"]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /Not connected: there is no terminal to sign in from\.\n {2}With a key: .*\/app\/settings\/mcp\), then pipe it in: shipcite connect --key -\n {2}With the browser: shipcite connect --browser/);
    await assert.rejects(stat(t.file), /ENOENT/);
    assert.equal(t.api.requests.length, 0);
    // Not connected: a cloud command says so and sends nothing.
    const next = await t.cli(["next"]);
    assert.equal(next.code, 3);
    assert.match(next.stderr, /^Not connected to ShipCite\. Run `shipcite connect`, or set SHIPCITE_API_KEY\.\n$/);
    assert.equal(t.api.requests.length, 0);
  } finally {
    await t.done();
  }
});

test("SHIPCITE_API_KEY comes before the stored key, and a stored sign-in is never sent to another server", async () => {
  const t = await setup();
  const elsewhere = await fakeApi(KEYS);
  try {
    await t.cli(["connect", "--key", "-"], { input: KEY });
    await t.cli(["next"], { SHIPCITE_API_KEY: OTHER });
    await t.cli(["next"]);
    assert.deepEqual(t.api.calls().slice(1).map((c) => c.auth), [`Bearer ${OTHER}`, `Bearer ${KEY}`]);
    const status = await t.cli(["connect", "--status"], { SHIPCITE_API_KEY: OTHER });
    assert.match(status.stdout, /with the API key in SHIPCITE_API_KEY \(…77e0\)/);
    assert.match((await t.cli(["disconnect"], { SHIPCITE_API_KEY: OTHER })).stdout, /SHIPCITE_API_KEY is still set in this shell and will be used\./);

    // The stored key belongs to the server it was made for.
    await t.cli(["connect", "--key", "-"], { input: KEY });
    const moved = await t.cli(["next"], { SHIPCITE_API_URL: elsewhere.base });
    assert.equal(moved.code, 3);
    assert.match(moved.stderr, /The stored sign-in is for http:\/\/127\.0\.0\.1:\d+, and this command is talking to http:\/\/127\.0\.0\.1:\d+\./);
    assert.equal(elsewhere.requests.length, 0);
    // A key is not sent over plain http to another machine, and an env value that is not a key is not sent at all.
    const plain = await t.cli(["next"], { SHIPCITE_API_URL: "http://shipcite.example", SHIPCITE_API_KEY: KEY });
    assert.equal(plain.code, 2);
    assert.match(plain.stderr, /SHIPCITE_API_URL must be https \(http only on localhost\)/);
    assert.equal((await t.cli(["next"], { SHIPCITE_API_KEY: "hunter2" })).code, 3);
    for (const text of t.outputs) assert.ok(!text.includes(KEY) && !text.includes(OTHER) && !text.includes("hunter2"));
  } finally {
    await elsewhere.close();
    await t.done();
  }
});

test("errors: 401, 402 with the server's own link, 429 with when to retry, a refusal with its sentence, an unreachable server", async () => {
  const t = await setup();
  try {
    const rejected = await t.cli(["next"], { SHIPCITE_API_KEY: "sc_live_this_key_does_not_exist" });
    assert.equal(rejected.code, 3);
    assert.equal(rejected.stderr, "Sign in: send an API key or an OAuth access token.\nRun `shipcite connect` to sign in again.\n");

    // No plan: the reason, then the link from get_setup_status. The CLI builds no link of its own.
    const plan = await t.cli(["brief", POST_ID], { SHIPCITE_API_KEY: FREE });
    assert.equal(plan.code, 4);
    assert.equal(plan.stderr, `This workspace has no active plan. Call get_setup_status for the link that starts the plan.\nStart the 7-day trial: ${t.api.base}/app/open?to=%2Fapp%2Fbilling&w=w1\n`);
    assert.deepEqual(t.api.calls().slice(-2).map((c) => c.tool), ["get_writing_brief", "get_setup_status"]);
    const planJson = JSON.parse((await t.cli(["brief", POST_ID, "--json"], { SHIPCITE_API_KEY: FREE })).stdout);
    assert.deepEqual(planJson, { ok: false, kind: "plan", status: 402, error: planJson.error, link: `${t.api.base}/app/open?to=%2Fapp%2Fbilling&w=w1` });
    // A free tool still works without a plan.
    assert.equal((await t.cli(["next"], { SHIPCITE_API_KEY: FREE })).code, 0);

    const limited = await t.cli(["next"], { SHIPCITE_API_KEY: "sc_live_rate_limited_key_0001" });
    assert.equal(limited.code, 5);
    assert.equal(limited.stderr, "Too many calls from this key.\nTry again in 17 seconds.\n");

    // The tool refused: its sentence, and the tool it names as a command.
    const refused = await t.cli(["brief", "00000000-0000-4000-8000-000000000000"], { SHIPCITE_API_KEY: KEY });
    assert.equal(refused.code, 1);
    assert.equal(refused.stderr, "No post with that id on relaydesk.com. Find it with get_next_actions.\nNext: shipcite cloud get_next_actions\n");

    // A redirect is not followed with the credential.
    const redirected = await t.cli(["next"], { SHIPCITE_API_KEY: "sc_live_redirected_key_0002" });
    assert.equal(redirected.code, 5);
    assert.ok(!t.api.requests.some((r) => r.path === "/elsewhere"));

    const down = await t.cli(["next"], { SHIPCITE_API_KEY: KEY, SHIPCITE_API_URL: "http://127.0.0.1:9" });
    assert.equal(down.code, 5);
    assert.match(down.stderr, /^ShipCite could not be reached: /);
    assert.equal(down.stdout, "");
  } finally {
    await t.done();
  }
});

test("cloud: tools are read from the API; a tool that changes something needs a yes, a read-only one does not", async () => {
  const t = await setup();
  try {
    // The list needs no sign-in, and shows a tool this CLI has never heard of.
    const list = await t.cli(["cloud", "--list"]);
    assert.equal(list.code, 0, list.stderr);
    assert.match(list.stdout, /^Tool +Plan {2}Mode {4}What it does\n/);
    assert.match(list.stdout, /^get_setup_status +free {2}reads {2}What is set up$/m);
    assert.match(list.stdout, /^register_pull_request +plan {2}CHANGES Register a pull request$/m);
    assert.match(list.stdout, /^get_something_new +plan {2}reads {2}A tool added later$/m);
    assert.deepEqual(JSON.parse((await t.cli(["cloud", "--list", "--json"])).stdout).map((x) => x.name), TOOLS.map((x) => x.name));
    assert.match((await t.cli(["cloud", "write_article", "--help"])).stdout, /^write_article: Write an article {2}\(needs a plan, changes something: asks first\)/);

    const env = { SHIPCITE_API_KEY: KEY };
    const before = t.api.calls().length;
    const held = await t.cli(["cloud", "write_article", "--arg", `post_id=${POST_ID}`], env);
    assert.equal(held.code, 2);
    assert.match(held.stderr, /^Not run: this changes something in the ShipCite workspace, so it needs a yes\.\nRun write_article with \{"post_id":"11111111-.*\? Write an article It may use the plan's allowance\.\nRun it again with --yes/);
    assert.equal(t.api.calls().length, before, "nothing was sent");
    const ran = await t.cli(["cloud", "write_article", "--arg", `post_id=${POST_ID}`, "--arg", "tags=a, b", "--yes"], env);
    assert.equal(ran.code, 0, ran.stderr);
    assert.deepEqual(t.api.calls().at(-1), { tool: "write_article", auth: `Bearer ${KEY}`, args: { post_id: POST_ID, tags: ["a", "b"] } });

    // Read-only: no question. Arguments take the types of the tool's schema.
    const read = await t.cli(["cloud", "get_something_new", "--arg", "deep=true", "--arg", "site=relaydesk.com"], env);
    assert.deepEqual(JSON.parse(read.stdout), { fresh: true, args: { deep: true, site: "relaydesk.com" } });
    assert.equal((await t.cli(["cloud", "get_something_new", "--arg", "depth=3"], env)).code, 2);
    const unknown = await t.cli(["cloud", "next-actions"], env);
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /no tool named "next-actions"\. Did you mean get_next_actions\?/);
    assert.equal((await t.cli(["cloud", "../../oauth/revoke"], env)).code, 2);
    assert.ok(t.api.requests.every((r) => !r.path.includes("..")));
  } finally {
    await t.done();
  }
});

test("the loop: next, brief, draft-check, register (asks first), status and lift --cloud", async () => {
  const t = await setup();
  const env = { SHIPCITE_API_KEY: KEY };
  try {
    const next = await t.cli(["next", "--limit", "2"], env);
    assert.equal(next.code, 0, next.stderr);
    assert.match(next.stdout, /^Next for relaydesk\.com\n\n\[1\] Write "Relaydesk vs Hubdesk"\n {4}4 of 8 buyer questions cite hubdesk\.com\/vs pages and none of yours\.\n {4}Run: shipcite cloud get_writing_brief --arg post_id=11111111-2222-4333-8444-555555555555\n {4}Then: Write it in the repository/);
    assert.match(next.stdout, /\[2\] Merge pull request #7 {2}\[sandbox\]\n {4}Its checks pass\.\[31m\n {4}Yours: https:\/\/github\.com\/relaydesk\/site\/pull\/7/);
    assert.ok(!next.stdout.includes("\u001b"), "control characters from the server never reach the terminal");
    assert.doesNotMatch(next.stdout, /utm_/);
    assert.deepEqual(t.api.calls().at(-1).args, { limit: 2 });
    assert.equal(JSON.parse((await t.cli(["next", "--json"], env)).stdout).actions.length, 2);

    // A UUID is the post; anything else is searched for; a URL by the words of its slug.
    await t.cli(["brief", POST_ID, "--site", "relaydesk.com"], env);
    assert.deepEqual(t.api.calls().at(-1).args, { site: "relaydesk.com", post_id: POST_ID });
    const brief = await t.cli(["brief", "https://relaydesk.com/blog/relaydesk-vs-hubdesk/"], env);
    assert.deepEqual(t.api.calls().at(-1).args, { search: "relaydesk vs hubdesk" });
    assert.match(brief.stdout, /^Brief: Relaydesk vs Hubdesk\nPost 11111111-.* for relaydesk\.com: comparison, idea, slug relaydesk-vs-hubdesk/);
    assert.match(brief.stdout, /Verified facts about Relaydesk: 1\n {2}- Free trial: 14 days/);
    assert.match(brief.stdout, /Repository relaydesk\/site: write in content\/blog as mdx, copying content\/blog\/help-desk-pricing\.mdx/);
    assert.match(brief.stdout, /Steps\n {2}1\. Write the post as a new file/);
    assert.match((await t.cli(["brief"], env)).stdout, /^Posts to write for relaydesk\.com\n\n {2}11111111-.* {2}Relaydesk vs Hubdesk {2}\(idea\)/);

    // draft-check sends the file's text and fails the command when the draft has errors.
    const good = join(t.home, "post.md");
    const bad = join(t.home, "draft.md");
    await writeFile(good, "# Relaydesk vs Hubdesk\n\nRelaydesk has a 14-day free trial.\n");
    await writeFile(bad, "# Relaydesk vs Hubdesk\n\nIt costs [verify: price] a month.\n");
    const passed = await t.cli(["draft-check", good, "--post", POST_ID], env);
    assert.equal(passed.code, 0);
    assert.match(passed.stdout, /^Draft check: passed \(0 errors, 0 warnings\)/);
    assert.deepEqual(t.api.calls().at(-1).args, { post_id: POST_ID, markdown: "# Relaydesk vs Hubdesk\n\nRelaydesk has a 14-day free trial.\n" });
    const failed = await t.cli(["draft-check", bad, "--post", POST_ID], env);
    assert.equal(failed.code, 1);
    assert.match(failed.stdout, /^Draft check: failed \(1 error, 0 warnings\)\n\n\[FAIL\] .*draft\.md:3 {2}marker {2}"\[verify: price\]"\n {7}An unresolved marker\./);
    assert.equal((await t.cli(["draft-check", join(t.home, "missing.md")], env)).code, 2);

    // register changes something: it is not sent without a yes.
    const pr = "https://github.com/relaydesk/site/pull/7";
    const sent = t.api.calls().length;
    const held = await t.cli(["register", pr, "--post", POST_ID], env);
    assert.equal(held.code, 2);
    assert.match(held.stderr, /Register https:\/\/github\.com\/relaydesk\/site\/pull\/7 with ShipCite as post 11111111-.*\? ShipCite will follow this pull request and measure the page after a person merges it\./);
    assert.equal(t.api.calls().length, sent);
    assert.equal((await t.cli(["register", pr, "--yes"], env)).code, 2, "it needs --post or --fix");
    assert.equal((await t.cli(["register", "https://example.com/not-a-pr", "--post", POST_ID, "--yes"], env)).code, 2);
    assert.equal(t.api.calls().length, sent);
    const registered = await t.cli(["register", pr, "--post", POST_ID, "--yes"], env);
    assert.equal(registered.code, 0, registered.stderr);
    assert.deepEqual(t.api.calls().at(-1), { tool: "register_pull_request", auth: `Bearer ${KEY}`, args: { url: pr, post_id: POST_ID } });
    assert.match(registered.stdout, /^Registered pull request 7 for the post\.\nPage: https:\/\/relaydesk\.com\/blog\/relaydesk-vs-hubdesk\nNext: A person merges it/);

    const status = await t.cli(["status"], env);
    assert.match(status.stdout, /^Shipped changes for relaydesk\.com: 1\n1 awaiting merge\n\nRelaydesk vs Hubdesk\n {2}Waiting for a merge, checks passing {2}https:\/\/github\.com\/relaydesk\/site\/pull\/7/);
    const one = await t.cli(["status", pr], env);
    assert.deepEqual(t.api.calls().at(-1).args, { url: pr });
    assert.match(one.stdout, /Failing check: build {2}https:\/\/github\.com\/relaydesk\/site\/runs\/1/);
    await t.cli(["status", CHANGE_ID], env);
    assert.deepEqual(t.api.calls().at(-1).args, { change_id: CHANGE_ID });

    // The verdict with its interval, the provisional label, the simulated label and the chart link as the server signed it.
    const lift = await t.cli(["lift", "--cloud", EXPERIMENT_ID], env);
    assert.equal(lift.code, 0, lift.stderr);
    assert.deepEqual(t.api.calls().at(-1), { tool: "get_experiment", auth: `Bearer ${KEY}`, args: { experiment_id: EXPERIMENT_ID } });
    assert.match(lift.stdout, /^Relaydesk vs Hubdesk\nDay 14: lift\. Clicks are 38% above what the control group predicts \(95% interval 12% to 64%\)\./);
    assert.match(lift.stdout, /Day 14 \(provisional\), data through 2026-12-13\n {2}Search clicks: Lift \+38\.2%, 95% interval \+12% to \+64%/);
    assert.match(lift.stdout, /AI answers that recommend you: No detectable change {2}\[simulated answers\]/);
    assert.ok(lift.stdout.includes(`Chart: ${t.api.base}/api/charts/lift/${EXPERIMENT_ID}?t=signed  (link valid until 2027-01-14)`));
    await t.cli(["lift", "--cloud", "/blog/relaydesk-vs-hubdesk"], env);
    assert.deepEqual(t.api.calls().at(-1).args, { url: "/blog/relaydesk-vs-hubdesk" });

    // Plain `lift` is still the local Search Console measurement and talks to nobody.
    const calls = t.api.requests.length;
    const local = await t.cli(["lift", "--help"], env);
    assert.match(local.stdout, /--before/);
    assert.doesNotMatch(local.stdout, /--cloud \[/);
    assert.equal(t.api.requests.length, calls);
    for (const text of t.outputs) assert.ok(!text.includes(KEY));
  } finally {
    await t.done();
  }
});

/** Runs `connect --browser --no-browser`, plays the browser against the fake consent screen, and resolves when the command exits. */
function browserSignIn(t, visit) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, "connect", "--browser", "--no-browser"], { env: t.env(), cwd: t.home, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let started = false;
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => {
      stderr += d;
      const link = stderr.match(/\n {2}(http:\/\/127\.0\.0\.1:\d+\/oauth\/authorize\?\S+)\n/)?.[1];
      if (!link || started) return;
      started = true;
      visit(link).catch(reject);
    });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.on("error", reject);
  });
}

test("connect --browser: PKCE sign-in over a loopback redirect, tokens stored privately, refreshed when they expire, revoked on disconnect", async () => {
  const t = await setup();
  try {
    let authorize;
    const r = await browserSignIn(t, async (link) => {
      authorize = new URL(link);
      const consent = await fetch(link, { redirect: "manual" });
      const back = new URL(consent.headers.get("location"));
      // A stray request to the loopback port without this sign-in's state is turned away and changes nothing.
      const stray = await fetch(`${back.origin}/callback?code=stolen&state=guess`);
      assert.equal(stray.status, 400);
      assert.equal((await fetch(`${back.origin}/other`)).status, 404);
      const done = await fetch(back);
      assert.equal(done.status, 200);
      const page = await done.text();
      assert.match(page, /Connected/);
      assert.ok(!page.includes(back.searchParams.get("code")), "the page shows nothing from the request");
    });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^Connected to Relaydesk\.\nStored in .*config\.json \(readable by you only\)\.\nNext: shipcite next\n$/);

    // What was asked of the server: a public client on 127.0.0.1, S256, a state, and no secret anywhere.
    const q = authorize.searchParams;
    assert.equal(q.get("response_type"), "code");
    assert.equal(q.get("code_challenge_method"), "S256");
    assert.match(q.get("code_challenge"), /^[A-Za-z0-9_-]{43}$/);
    assert.ok(q.get("state").length >= 32);
    assert.match(q.get("redirect_uri"), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const registration = t.api.requests.find((x) => x.path === "/api/oauth/register").body;
    assert.deepEqual([registration.redirect_uris, registration.token_endpoint_auth_method], [["http://127.0.0.1/callback"], "none"]);
    const exchange = t.api.requests.find((x) => x.path === "/api/oauth/token").body;
    assert.equal(exchange.grant_type, "authorization_code");
    assert.match(exchange.code_verifier, /^[A-Za-z0-9_-]{43,128}$/);

    const stored = JSON.parse(await readFile(t.file, "utf8"));
    assert.deepEqual(Object.keys(stored.oauth).sort(), ["accessToken", "clientId", "expiresAt", "refreshToken", "revokePath", "tokenPath"]);
    assert.match(stored.oauth.accessToken, /^sc_oat_/);
    if (process.platform !== "win32") assert.equal((await stat(t.file)).mode & 0o777, 0o600);
    for (const text of [r.stdout, r.stderr]) assert.ok(!text.includes(stored.oauth.accessToken) && !text.includes(stored.oauth.refreshToken) && !text.includes(exchange.code_verifier));

    assert.equal((await t.cli(["next"])).code, 0);
    assert.equal(t.api.calls().at(-1).auth, `Bearer ${stored.oauth.accessToken}`);
    assert.match((await t.cli(["connect", "--status"])).stdout, /with a stored browser sign-in\./);

    // Expired: the refresh token is traded for a new pair (the old one stops working), stored, and the call goes out once.
    await writeFile(t.file, JSON.stringify({ ...stored, oauth: { ...stored.oauth, expiresAt: Date.now() - 1000 } }));
    const before = t.api.calls().length;
    assert.equal((await t.cli(["next"])).code, 0);
    const renewed = JSON.parse(await readFile(t.file, "utf8")).oauth;
    assert.notEqual(renewed.refreshToken, stored.oauth.refreshToken);
    assert.ok(renewed.expiresAt > Date.now());
    assert.deepEqual(t.api.calls().slice(before).map((c) => c.auth), [`Bearer ${renewed.accessToken}`]);
    if (process.platform !== "win32") assert.equal((await stat(t.file)).mode & 0o777, 0o600);

    // The server stopped accepting the access token early: one refresh, one retry.
    t.api.oauth.access.delete(renewed.accessToken);
    assert.equal((await t.cli(["next"])).code, 0);
    const again = JSON.parse(await readFile(t.file, "utf8")).oauth;
    assert.notEqual(again.accessToken, renewed.accessToken);

    // The sign-in was ended on the server: say so, and drop the dead copy.
    t.api.oauth.access.clear();
    t.api.oauth.refresh.clear();
    const gone = await t.cli(["next"]);
    assert.equal(gone.code, 3);
    assert.match(gone.stderr, /The sign-in has expired\. Run shipcite connect again\./);
    await assert.rejects(stat(t.file), /ENOENT/);

    // Disconnect ends a live sign-in on the server and deletes it here.
    const second = await browserSignIn(t, async (link) => {
      const consent = await fetch(link, { redirect: "manual" });
      await fetch(consent.headers.get("location"));
    });
    assert.equal(second.code, 0, second.stderr);
    const live = JSON.parse(await readFile(t.file, "utf8")).oauth;
    const out = await t.cli(["disconnect"]);
    assert.match(out.stdout, /The browser sign-in was ended on the server\./);
    assert.deepEqual(t.api.oauth.revoked, [live.refreshToken]);
    await assert.rejects(stat(t.file), /ENOENT/);
  } finally {
    await t.done();
  }
});

test("api: only https or this machine, only valid tool names, and failures by kind", async () => {
  assert.deepEqual(apiBase({}), { ok: true, base: "https://shipcite.com" });
  assert.deepEqual(apiBase({ SHIPCITE_API_URL: "http://localhost:3100/some/path" }), { ok: true, base: "http://localhost:3100" });
  assert.equal(apiBase({ SHIPCITE_API_URL: "http://10.0.0.5:3100" }).ok, false);
  assert.equal(apiBase({ SHIPCITE_API_URL: "https://user:pw@shipcite.com" }).ok, false);
  assert.equal(apiBase({ SHIPCITE_API_URL: "ftp://shipcite.com" }).ok, false);
  assert.equal(apiBase({ SHIPCITE_API_URL: "nonsense" }).ok, false);

  const api = await fakeApi(KEYS);
  try {
    assert.equal((await listTools(api.base)).tools.length, TOOLS.length);
    assert.deepEqual(await callTool(api.base, "get_something_new", { deep: false }, KEY), { ok: true, result: { fresh: true, args: { deep: false } } });
    assert.deepEqual(await callTool(api.base, "no_such_tool", {}, KEY), { ok: false, kind: "usage", status: 404, error: "No tool named no_such_tool." });
    assert.equal((await callTool(api.base, "Get-Setup/../x", {}, KEY)).kind, "usage");
    assert.deepEqual((await callTool(api.base, "get_next_actions", {}, "sc_live_rate_limited_key_0001")).retryAfter, 17);
    assert.equal(api.requests.filter((r) => r.path.startsWith("/api/v1/tools/")).length, 3, "an invalid name is never sent");
  } finally {
    await api.close();
  }
});

test("cloud helpers: arguments by schema, commands for the next step, the plan link, the config folder", () => {
  const tool = TOOLS.find((t) => t.name === "get_next_actions");
  assert.deepEqual(buildArgs(tool, ["limit=5", "include_dismissed=true", "site=a.com"]), { args: { limit: 5, include_dismissed: true, site: "a.com" } });
  assert.deepEqual(buildArgs(tool, ["limit=7"], '{"site":"b.com","limit":1}'), { args: { site: "b.com", limit: 7 } });
  assert.match(buildArgs(tool, ["limit=many"]).error, /limit takes a number/);
  assert.match(buildArgs(tool, ["include_dismissed=yes"]).error, /takes true or false/);
  assert.match(buildArgs(tool, ["nope=1"]).error, /has no argument "nope"\. It takes: site, limit, include_dismissed\./);
  assert.match(buildArgs(tool, ["__proto__=1"]).error, /has no argument/);
  assert.match(buildArgs(tool, ["limit"]).error, /name=value/);
  assert.match(buildArgs(tool, [], "[1]").error, /JSON object/);
  assert.deepEqual(buildArgs(TOOLS.find((t) => t.name === "check_draft"), ["markdown=@draft.md"], undefined, (f) => `text of ${f}`), { args: { markdown: "text of draft.md" } });

  assert.equal(commandFor("set_autopilot", { site: "a.com", enabled: true }), "shipcite cloud set_autopilot --arg site=a.com --arg enabled=true");
  assert.equal(commandFor("add_post_idea", { topic: "it's a topic; rm -rf" }), "shipcite cloud add_post_idea --arg topic='it'\\''s a topic; rm -rf'");
  assert.equal(planLink({ todo: [{ id: "start_plan", title: "Start", url: "https://shipcite.com/app/open?x=1" }] }).url, "https://shipcite.com/app/open?x=1");
  assert.equal(planLink({ todo: [{ id: "start_plan", title: "Ask an owner" }] }), null, "no link from the server, none printed");
  // An answer in a shape this version does not know is shown as it is, not guessed at.
  assert.equal(renderNext({ somethingElse: 1 }), '{\n  "somethingElse": 1\n}');

  assert.equal(configDir({ XDG_CONFIG_HOME: "/x" }, "linux"), join("/x", "shipcite"));
  assert.ok(configDir({}, "darwin").endsWith(join(".config", "shipcite")));
  assert.equal(configDir({ APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "win32"), join("C:\\Users\\a\\AppData\\Roaming", "shipcite"));
  assert.equal(masked("sc_live_abcdefgh1234"), "…1234");
  assert.equal(masked("short"), "…");
});

test("hints: one line for a free command, none in CI, with SHIPCITE_QUIET=1 or with --json", async () => {
  assert.match(hint("audit", {}), /^\nShipCite .*: https:\/\/shipcite\.com\/\?utm_source=github&utm_medium=cli&utm_campaign=audit$/);
  assert.equal(hint("audit", { CI: "true" }), "");
  assert.equal(hint("audit", { SHIPCITE_QUIET: "1" }), "");
  assert.equal(quiet({ SHIPCITE_QUIET: "0" }), false);
  assert.equal(hint("some-new-command", {}).split("\n").length, 2);

  const site = join(here, "fixtures", "html");
  const run = (args, env) => new Promise((resolve) => execFile(process.execPath, [bin, ...args], { env: { ...process.env, CI: "", SHIPCITE_QUIET: "", ...env } }, (_, stdout) => resolve(stdout)));
  const shown = await run(["audit", site], {});
  assert.equal(shown.split("\n").filter((l) => l.includes("shipcite.com/?utm_")).length, 1);
  assert.ok(shown.trimEnd().endsWith("utm_campaign=audit"), "it is the last line");
  assert.doesNotMatch(await run(["audit", site], { CI: "true" }), /utm_/);
  assert.doesNotMatch(await run(["audit", site], { SHIPCITE_QUIET: "1" }), /utm_/);
  assert.doesNotMatch(await run(["audit", site, "--json"], {}), /utm_/);
  assert.doesNotMatch(await run(["links", site], { SHIPCITE_QUIET: "1" }), /utm_/);
});
