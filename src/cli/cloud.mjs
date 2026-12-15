/**
 * The commands that talk to a ShipCite workspace: `connect`, `disconnect`, the generic `cloud <tool>`
 * and the short names for the loop (`next`, `brief`, `draft-check`, `register`, `status`,
 * `lift --cloud`). Everything else in this package works without an account and stays that way.
 *
 * Exit status of every command here: 0 done; 1 the tool refused, or a draft has errors; 2 a wrong
 * call, or a confirmation is needed; 3 not connected, or the sign-in was rejected; 4 the workspace
 * has no active plan; 5 try again later (rate limit, server or network).
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { EXIT, apiBase, callTool, listTools, validToolName } from "../cloud/api.mjs";
import { NOT_CONNECTED, call, credential } from "../cloud/auth.mjs";
import { clearConfig, configPath, masked, readConfig, writeConfig } from "../cloud/config.mjs";
import { revoke, signIn } from "../cloud/oauth.mjs";
import { planLink, renderBrief, renderDraftCheck, renderExperiment, renderNext, renderRegistered, renderSetup, renderStatus, renderToolHelp, renderTools } from "../cloud/render.mjs";
import { parseArgs } from "./args.mjs";

const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
  } catch {
    return "";
  }
})();
const OPTIONS = { version: VERSION };

const say = (line) => process.stdout.write(`${line}\n`);
function stop(message, code = 2) {
  process.stderr.write(`${message}\n`);
  process.exitCode = code;
}

/** A switch takes no value: `--yes <id>` names the id, it does not set --yes to it. */
function switches(parsed, names) {
  for (const name of names) {
    if (typeof parsed.flags[name] !== "string") continue;
    parsed.positionals.unshift(parsed.flags[name]);
    parsed.flags[name] = true;
  }
  return parsed;
}

function base() {
  const b = apiBase();
  if (!b.ok) stop(b.error);
  return b.ok ? b.base : null;
}

/** Tool names an error sentence mentions, so the next step can be printed as a command. */
async function namedTools(api, sentence) {
  const words = [...new Set(sentence.match(/\b[a-z]+(?:_[a-z0-9]+)+\b/g) ?? [])];
  if (!words.length) return [];
  const tools = await listTools(api, { ...OPTIONS, timeoutMs: 10_000 });
  return tools.ok ? words.filter((w) => tools.tools.some((t) => t.name === w)) : [];
}

/** Says why a call failed and what to do, and sets the exit status. */
async function explain(api, failure, flags) {
  const out = { ok: false, kind: failure.kind, status: failure.status, error: failure.error };
  const lines = [failure.error];
  if (failure.kind === "auth" && failure.error !== NOT_CONNECTED && failure.status === 401) lines.push("Run `shipcite connect` to sign in again.");
  if (failure.kind === "rate" || (failure.kind === "unavailable" && failure.retryAfter)) {
    out.retryAfter = failure.retryAfter ?? null;
    lines.push(failure.retryAfter ? `Try again in ${failure.retryAfter} second${failure.retryAfter === 1 ? "" : "s"}.` : "Try again in a minute.");
  }
  if (failure.kind === "plan") {
    // The link that starts the plan comes from the server (a free tool), never from here.
    const setup = await call(api, "get_setup_status", {}, { ...OPTIONS, timeoutMs: 30_000 });
    const link = setup.ok ? planLink(setup.result) : null;
    if (link) {
      out.link = link.url;
      lines.push(`${link.title}: ${link.url}`);
    } else lines.push("`shipcite connect --status` shows what the workspace still needs.");
  }
  if (failure.kind === "refused") {
    const tools = await namedTools(api, failure.error);
    if (tools.length) {
      out.next = tools;
      lines.push(`Next: ${tools.map((t) => `shipcite cloud ${t}`).join(", or ")}`);
    }
  }
  if (flags.json) say(JSON.stringify(out, null, 2));
  else process.stderr.write(`${lines.join("\n")}\n`);
  process.exitCode = EXIT[failure.kind] ?? 1;
}

/** Runs one tool and prints its answer: whole with --json, else through `render`. Returns the result, or null when it failed. */
async function run(tool, args, flags, render) {
  const api = base();
  if (!api) return null;
  const answer = await call(api, tool, args, OPTIONS);
  if (!answer.ok) {
    await explain(api, answer, flags);
    return null;
  }
  say(flags.json ? JSON.stringify(answer.result, null, 2) : render(answer.result));
  return answer.result ?? {};
}

/** A yes from the person: --yes, or an answer at a terminal. Without either, says what was not run. */
async function confirmed(question, flags) {
  if (flags.yes) return true;
  if (process.stdin.isTTY && process.stdout.isTTY && !flags.json) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`${question} [y/N] `);
    rl.close();
    if (/^y(es)?$/i.test(answer.trim())) return true;
    stop("Not run.");
    return false;
  }
  stop(`Not run: this changes something in the ShipCite workspace, so it needs a yes.\n${question}\nRun it again with --yes once the person has agreed.`);
  return false;
}

const defined = (args) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== ""));
const str = (v) => (typeof v === "string" ? v : undefined);
const looksLikeUrl = (v) => /^https?:\/\//i.test(v) || v.startsWith("/") || (/\./.test(v) && /\//.test(v));
/** ShipCite's record ids are UUIDs; anything else a person types is a URL or words. */
const isId = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// ── connect ─────────────────────────────────────────────────────────────────────────────────────

const CONNECT_USAGE = `Usage: connect [--key <key>|-] [--browser] [--no-browser] [--status] [--json]

Connects this machine to your ShipCite workspace, for the commands that use it (shipcite next,
brief, draft-check, register, status, lift --cloud, cloud). Nothing else in shipcite needs it.

  connect              Sign in with the browser (at a terminal), or read an API key from stdin (piped)
  connect --key -      Read an API key from stdin:  pbpaste | shipcite connect --key -
  connect --key <key>  Store this key (it ends up in your shell history; stdin does not)
  connect --browser    Sign in with the browser even without a terminal: prints the link to open
  connect --no-browser Print the sign-in link instead of opening it
  connect --status     The workspace, plan and sites, and what is left to set up

An API key is made in ShipCite under Settings, MCP server. The sign-in is stored in your user config
folder only (${"$"}XDG_CONFIG_HOME/shipcite/config.json, readable by you alone), never in a
repository, and is shown as its last four characters. SHIPCITE_API_KEY in the environment is used
first when it is set. \`shipcite disconnect\` deletes the stored sign-in.`;

/** The text on stdin when something is piped in. `waitMs` gives up when nothing arrives (stdin left open by a parent). */
function readStdin(waitMs) {
  if (process.stdin.isTTY) return Promise.resolve(null);
  return new Promise((resolve) => {
    let data = "";
    const finish = (value) => {
      clearTimeout(timer);
      process.stdin.removeAllListeners("data").removeAllListeners("end").removeAllListeners("error");
      process.stdin.pause();
      process.stdin.unref?.();
      resolve(value);
    };
    const timer = waitMs ? setTimeout(() => finish(data || null), waitMs) : null;
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
      if (data.length > 4096) finish(data);
    });
    process.stdin.on("end", () => finish(data || null));
    process.stdin.on("error", () => finish(null));
  });
}

async function showStatus(api, flags) {
  const cred = credential(api);
  if (!cred.ok) return stop(cred.error, 3);
  const answer = await call(api, "get_setup_status", {}, OPTIONS);
  if (!answer.ok) return explain(api, answer, flags);
  if (flags.json) return say(JSON.stringify(answer.result, null, 2));
  const how = cred.source === "env" ? `the API key in SHIPCITE_API_KEY (${masked(cred.token)})` : cred.source === "key" ? `a stored API key (${masked(cred.token)})` : "a stored browser sign-in";
  say(`Connected to ${api} with ${how}.\n${renderSetup(answer.result)}`);
}

async function storeKey(api, key, flags) {
  if (!/^sc_[A-Za-z0-9_-]{8,200}$/.test(key)) return stop("That is not a ShipCite API key: they start with sc_ and have no spaces. Make one in ShipCite under Settings, MCP server.");
  const probe = await callTool(api, "get_setup_status", {}, key, { ...OPTIONS, timeoutMs: 60_000 });
  if (!probe.ok && probe.kind === "auth") return stop(`ShipCite did not accept the key ending ${masked(key)}. Nothing was stored.`, 3);
  const old = readConfig();
  if (old?.oauth && old.apiUrl === api) await revoke(api, old.oauth, OPTIONS);
  const file = writeConfig({ apiUrl: api, key });
  const workspace = probe.ok ? probe.result?.workspace?.name : null;
  if (flags.json) return say(JSON.stringify({ ok: true, connected: true, verified: probe.ok, method: "key", key: masked(key), workspace: workspace ?? null, stored: file }, null, 2));
  say(`${probe.ok ? `Connected${workspace ? ` to ${workspace}` : ""}` : "Stored, but not checked: ShipCite could not be reached just now"} with the key ending ${masked(key)}.\nStored in ${file} (readable by you only).${process.env.SHIPCITE_API_KEY ? "\nSHIPCITE_API_KEY is set in this shell and is used first." : ""}\nNext: shipcite next`);
}

export async function connect(argv) {
  const { flags } = switches(parseArgs(argv), ["status", "browser", "no-browser", "json"]);
  if (flags.help) return say(CONNECT_USAGE);
  const api = base();
  if (!api) return;
  if (flags.status) return showStatus(api, flags);

  let key = str(flags.key);
  if (flags.key === true) return stop("--key takes the key, or - to read it from stdin.");
  if (key === "-") key = (await readStdin(0))?.trim() ?? "";
  else if (key === undefined && !flags.browser) key = (await readStdin(1500))?.trim() || undefined;
  if (key !== undefined) return key ? storeKey(api, key.split(/\s+/)[0], flags) : stop("No key arrived on stdin.");

  const where = `${api}/app/settings/mcp`;
  if (!flags.browser && !(process.stdin.isTTY && process.stdout.isTTY)) {
    return stop(`Not connected: there is no terminal to sign in from.\n  With a key: make one in ShipCite under Settings, MCP server (${where}), then pipe it in: shipcite connect --key -\n  With the browser: shipcite connect --browser prints a link for the person to open.`);
  }
  const result = await signIn(api, {
    ...OPTIONS,
    open: !flags["no-browser"],
    onUrl: (url) => process.stderr.write(`Sign in to ShipCite in your browser to connect this machine:\n\n  ${url}\n\nWaiting for you to approve it there (Ctrl-C to stop). With an API key instead: ${where}\n`),
  });
  if (!result.ok) return stop(result.error, 3);
  const old = readConfig();
  if (old?.oauth && old.apiUrl === api) await revoke(api, old.oauth, OPTIONS);
  const file = writeConfig({ apiUrl: api, oauth: result.oauth });
  const probe = await call(api, "get_setup_status", {}, { ...OPTIONS, timeoutMs: 60_000 });
  const workspace = probe.ok ? probe.result?.workspace?.name : null;
  if (flags.json) return say(JSON.stringify({ ok: true, connected: true, verified: probe.ok, method: "browser", workspace: workspace ?? null, stored: file }, null, 2));
  say(`Connected${workspace ? ` to ${workspace}` : ""}.\nStored in ${file} (readable by you only).\nNext: shipcite next`);
}

export async function disconnect(argv) {
  const { flags } = switches(parseArgs(argv), ["json"]);
  if (flags.help) return say("Usage: disconnect\n\nDeletes the ShipCite sign-in stored on this machine, and ends a browser sign-in on the server.");
  const stored = readConfig();
  const api = apiBase();
  let ended = false;
  if (stored?.oauth && api.ok && stored.apiUrl === api.base) ended = await revoke(api.base, stored.oauth, OPTIONS);
  const had = clearConfig();
  const env = Boolean(process.env.SHIPCITE_API_KEY);
  if (flags.json) return say(JSON.stringify({ ok: true, removed: had, revoked: ended, envKeySet: env }, null, 2));
  say(`${had ? `Disconnected: the stored sign-in was deleted (${configPath()}).${stored?.oauth ? (ended ? " The browser sign-in was ended on the server." : " The server could not be told; the app is listed in ShipCite under Settings, MCP server, where you can disconnect it.") : stored?.key ? " The key itself still works until you delete it in ShipCite under Settings, MCP server." : ""}` : "Nothing was stored on this machine."}${env ? "\nSHIPCITE_API_KEY is still set in this shell and will be used." : ""}`);
}

// ── cloud <tool> ────────────────────────────────────────────────────────────────────────────────

const CLOUD_USAGE = `Usage: cloud --list [--json]
       cloud <tool> [--arg name=value ...] [--args '<json object>'] [--yes] [--json]
       cloud <tool> --help

Calls one tool of your ShipCite workspace: the same tools the hosted MCP server offers, read from
the API when the command runs. Needs \`shipcite connect\` (or SHIPCITE_API_KEY).

  --list            Every tool, whether it needs a plan, and whether it only reads
  --arg name=value  One argument; repeat it. Numbers, true/false and lists follow the tool's own
                    schema. name=@file sends the text of a file.
  --args '<json>'   All arguments as one JSON object
  --yes             Run a tool that changes something without asking. Without a terminal such a
                    tool is not run unless this is given.
  --json            The tool's answer as JSON, unchanged; a failure as { ok: false, kind, status, error }

Short names for the loop: shipcite next, brief, draft-check, register, status, lift --cloud.
Exit status: 0 done, 1 the tool refused (its sentence says why), 2 a wrong call or a confirmation is
needed, 3 not connected, 4 the workspace has no active plan, 5 try again later.`;

/** `--arg` values in the types the tool's schema asks for. Returns the arguments, or an error sentence. */
export function buildArgs(tool, pairs, whole, read = (file) => readFileSync(file, "utf8")) {
  /** @type {Record<string, unknown>} */
  let args = {};
  if (whole !== undefined) {
    try {
      args = JSON.parse(whole);
    } catch {
      return { error: "--args takes a JSON object, such as '{\"site\":\"example.com\"}'." };
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) return { error: "--args takes a JSON object." };
  }
  const props = tool.inputSchema?.properties ?? {};
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq < 1) return { error: `--arg takes name=value, not "${pair}".` };
    const name = pair.slice(0, eq);
    let value = pair.slice(eq + 1);
    if (!Object.hasOwn(props, name)) return { error: `${tool.name} has no argument "${name}". It takes: ${Object.keys(props).join(", ") || "none"}.` };
    if (value.startsWith("@")) {
      try {
        value = read(value.slice(1));
      } catch {
        return { error: `Could not read ${value.slice(1)}.` };
      }
    }
    const type = props[name]?.type;
    if (type === "number" || type === "integer") {
      if (value.trim() === "" || !Number.isFinite(Number(value))) return { error: `${name} takes a number.` };
      args[name] = Number(value);
    } else if (type === "boolean") {
      if (value !== "true" && value !== "false") return { error: `${name} takes true or false.` };
      args[name] = value === "true";
    } else if (type === "array" || type === "object") {
      try {
        args[name] = JSON.parse(value);
      } catch {
        if (type === "object") return { error: `${name} takes JSON.` };
        args[name] = value.split(",").map((s) => s.trim()).filter(Boolean);
      }
    } else args[name] = value;
  }
  return { args };
}

export async function cloud(argv) {
  const { positionals, flags } = switches(parseArgs(argv, { repeat: ["arg"] }), ["list", "yes", "json", "help"]);
  const name = positionals[0];
  if ((flags.help && !name) || (!name && !flags.list)) return say(CLOUD_USAGE);
  const api = base();
  if (!api) return;
  const tools = await listTools(api, OPTIONS);
  if (!tools.ok) return explain(api, tools, flags);
  if (flags.list) return say(flags.json ? JSON.stringify(tools.tools.map(({ name: n, title, description, access, readOnly, inputSchema }) => ({ name: n, title, description, access, readOnly, inputSchema })), null, 2) : renderTools(tools.tools));
  const tool = validToolName(name) ? tools.tools.find((t) => t.name === name) : undefined;
  if (!tool) {
    const near = tools.tools.filter((t) => t.name.includes(String(name).replace(/-/g, "_").toLowerCase())).map((t) => t.name);
    return stop(`ShipCite has no tool named "${name}".${near.length ? ` Did you mean ${near.slice(0, 4).join(", ")}?` : ""} \`shipcite cloud --list\` shows them all.`);
  }
  if (flags.help) return say(renderToolHelp(tool));
  if (flags.args === true) return stop("--args takes a JSON object.");
  const built = buildArgs(tool, Array.isArray(flags.arg) ? flags.arg : [], str(flags.args));
  if (built.error) return stop(`${built.error} \`shipcite cloud ${tool.name} --help\` prints its arguments.`);
  // Only a tool the server marks read-only runs without a yes.
  if (tool.readOnly !== true && !(await confirmed(`Run ${tool.name}${Object.keys(built.args).length ? ` with ${JSON.stringify(built.args).slice(0, 300)}` : ""}? ${String(tool.title ?? "").trim()}${tool.access === "plan" ? " It may use the plan's allowance." : ""}`, flags))) return;
  await run(tool.name, built.args, flags, (result) => (typeof result === "string" ? result.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u009b]/g, "") : JSON.stringify(result, null, 2)));
}

// ── the loop ────────────────────────────────────────────────────────────────────────────────────

const SITE = "  --site <domain>   Which site, when the workspace has more than one\n  --json            The tool's answer as JSON, unchanged";

export async function next(argv) {
  const { flags } = switches(parseArgs(argv), ["json", "all"]);
  if (flags.help) return say(`Usage: next [--site <domain>] [--limit 15] [--all] [--json]\n\nWhat to do now for the site, best first, from your ShipCite workspace: each move with its reason\nand the command that does it. Works without a plan.\n\n  --limit <n>       How many moves (1 to 50, default 15)\n  --all             Include the ones you dismissed\n${SITE}`);
  const limit = flags.limit === undefined ? undefined : Number(flags.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 50)) return stop("--limit takes a whole number from 1 to 50.");
  await run("get_next_actions", defined({ site: str(flags.site), limit, include_dismissed: flags.all ? true : undefined }), flags, renderNext);
}

export async function brief(argv) {
  const { positionals, flags } = switches(parseArgs(argv), ["json"]);
  if (flags.help) return say(`Usage: brief [<post id> | <page URL or words from the title>] [--site <domain>] [--json]\n\nEverything needed to write one post in this repository: the questions it must answer, the pages AI\nengines cite for them, your verified facts, who may be named, the repository's folder, format,\ntemplate post and rules, and the steps. Without an argument it lists the posts to choose from.\nWrite from --json: the text view is a summary.\n\n${SITE}`);
  const given = positionals.join(" ").trim();
  let args = {};
  if (typeof flags.search === "string") args = { search: flags.search };
  else if (isId(given)) args = { post_id: given };
  else if (given) {
    // A page's URL is found by the words of its last path segment.
    const slug = looksLikeUrl(given) ? given.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() ?? "" : given;
    args = { search: slug.replace(/\.[a-z]+$/i, "").replace(/[-_]+/g, " ").trim() || given };
  }
  await run("get_writing_brief", defined({ site: str(flags.site), ...args }), flags, renderBrief);
}

export async function draftCheck(argv) {
  const { positionals, flags } = switches(parseArgs(argv), ["json"]);
  if (flags.help || !positionals[0]) return say(`Usage: draft-check <file> [--post <post id> | --fix <fix id>] [--title <title>] [--site <domain>] [--json]\n\nChecks a draft before the pull request: unresolved [verify: …] markers, lines that break the\nrepository's own content rules, notes about the research left in the text, and claims the site's\nverified facts do not support. Sends the file's text to ShipCite; changes nothing.\n\n  --post <id>       The post the text is for (from shipcite next or brief)\n  --fix <id>        The page fix the text is for\n  --title <title>   The title, when it is not the first line of the file\n${SITE}\n\nExit status: 0 passed, 1 it has errors, and 2 to 5 as for every cloud command.`);
  if (flags.post !== undefined && flags.fix !== undefined) return stop("Give --post or --fix, not both.");
  let markdown;
  try {
    markdown = readFileSync(positionals[0], "utf8");
  } catch {
    return stop(`Could not read ${positionals[0]}.`);
  }
  if (!markdown.trim()) return stop(`${positionals[0]} is empty.`);
  if (markdown.length > 200_000) return stop(`${positionals[0]} is longer than the 200,000 characters one check takes.`);
  const result = await run("check_draft", defined({ site: str(flags.site), post_id: str(flags.post), diff_id: str(flags.fix), title: str(flags.title), markdown }), flags, (r) => renderDraftCheck(r, positionals[0]));
  if (result && result.pass === false) process.exitCode = 1;
}

export async function register(argv) {
  const { positionals, flags } = switches(parseArgs(argv), ["json", "yes"]);
  const url = positionals[0];
  if (flags.help || !url) return say(`Usage: register <pull request URL> (--post <post id> | --fix <fix id>) [--target-url <page URL>] [--site <domain>] [--yes] [--json]\n\nHands a pull request you opened in the site's repository to ShipCite. It then follows the checks,\nsees the merge, loads the page once it is live and measures its clicks against a control group.\nShipCite never merges it: a person does. It refuses a closed pull request, a text with unresolved\n[verify: …] markers and lines that break the repository's own rules.\n\n  --post <id>        The post this pull request adds\n  --fix <id>         The page fix it makes\n  --target-url <u>   The page's public URL, when ShipCite cannot work it out\n  --yes              Do not ask first. Without a terminal it is required.\n${SITE}`);
  if (!/^https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+/.test(url)) return stop("register takes a pull request's link, such as https://github.com/acme/site/pull/42.");
  if ((flags.post === undefined) === (flags.fix === undefined)) return stop("Say what the pull request ships: --post <post id> or --fix <fix id> (one of them). `shipcite next` lists both.");
  const what = flags.post !== undefined ? `post ${flags.post}` : `fix ${flags.fix}`;
  if (!(await confirmed(`Register ${url} with ShipCite as ${what}? ShipCite will follow this pull request and measure the page after a person merges it.`, flags))) return;
  await run("register_pull_request", defined({ site: str(flags.site), url, post_id: str(flags.post), diff_id: str(flags.fix), target_url: str(flags["target-url"]) }), flags, renderRegistered);
}

export async function status(argv) {
  const { positionals, flags } = switches(parseArgs(argv), ["json"]);
  if (flags.help) return say(`Usage: status [<change id> | <pull request or page URL>] [--site <domain>] [--limit 15] [--json]\n\nWhere each shipped change is: waiting for a merge (with its checks), merged, live, not loading,\nreverted, and whether its measurement runs. With an argument: one change in full.\n\n${SITE}`);
  const limit = flags.limit === undefined ? undefined : Number(flags.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 50)) return stop("--limit takes a whole number from 1 to 50.");
  const one = positionals[0];
  await run("get_shipping_status", defined({ site: str(flags.site), limit, ...(one ? (isId(one) ? { change_id: one } : { url: one }) : {}) }), flags, renderStatus);
}

export async function experiment(argv) {
  const { positionals, flags } = switches(parseArgs(argv), ["json", "cloud"]);
  if (flags.help) return say(`Usage: lift --cloud [<experiment id> | <page URL>] [--site <domain>] [--json]\n\nThe measured result of a shipped change, from your ShipCite workspace: the verdict for search\nclicks against the control group with its 95% interval, the AI answer rates, and a chart link.\nDay 14 is provisional; day 28 is the result. Without an argument: the site's newest experiment.\n(\`shipcite lift --before a.csv --after b.csv\` is the local measurement and needs no account.)\n\n${SITE}`);
  const one = positionals[0];
  await run("get_experiment", defined({ site: str(flags.site), ...(one ? (isId(one) ? { experiment_id: one } : { url: one }) : {}) }), flags, renderExperiment);
}
