/** One entry point for every command: `npx shipcite <command>` and the skill's bundled script. */
import { readFile } from "node:fs/promises";

const COMMANDS = {
  site: async (a) => (await import("./site.mjs")).site(a),
  gaps: async (a) => (await import("./site.mjs")).gaps(a),
  ask: async (a) => (await import("./answers.mjs")).ask(a),
  score: async (a) => (await import("./answers.mjs")).score(a),
  compare: async (a) => (await import("./answers.mjs")).compare(a),
  "paste-pack": async (a) => (await import("./answers.mjs")).pastePack(a),
  // `lift --cloud` is the hosted measurement of a shipped change; plain `lift` stays the local one.
  lift: async (a) => (a.includes("--cloud") ? (await import("./cloud.mjs")).experiment(a) : (await import("./answers.mjs")).lift(a)),
  check: async (a) => (await import("./crawler-check.mjs")).main(a),
  "crawler-check": async (a) => (await import("./crawler-check.mjs")).main(a),
  "llms-txt": async (a) => (await import("./llms-txt.mjs")).main(a),
  "repo-post": async (a) => (await import("./repo-post.mjs")).main(a),
  gsc: async (a) => (await import("./gsc-opportunities.mjs")).main(a),
  audit: async (a) => (await import("./audit.mjs")).main(a),
  links: async (a) => (await import("./links.mjs")).main(a),
  ci: async (a) => (await import("./ci.mjs")).main(a),
  init: async (a) => (await import("./init.mjs")).main(a),
  guide: async (a) => (await import("./guide.mjs")).main(a),
  connect: async (a) => (await import("./cloud.mjs")).connect(a),
  disconnect: async (a) => (await import("./cloud.mjs")).disconnect(a),
  cloud: async (a) => (await import("./cloud.mjs")).cloud(a),
  next: async (a) => (await import("./cloud.mjs")).next(a),
  brief: async (a) => (await import("./cloud.mjs")).brief(a),
  "draft-check": async (a) => (await import("./cloud.mjs")).draftCheck(a),
  register: async (a) => (await import("./cloud.mjs")).register(a),
  status: async (a) => (await import("./cloud.mjs")).status(a),
};

export const HELP = `shipcite: find out who AI recommends instead of you, fix it in your code, and measure it. No API keys.

Find
  site <domain>                      What the site says about itself and which pages it has
  gaps <you.com> <rival.com>...      Pages competitors publish and you do not
  ask                                Ask Claude the buyer questions in .shipcite/config.json
  paste-pack                         The same questions to paste into ChatGPT, Perplexity, Gemini
  score [<run>]                      Score a run again (new competitors, pasted answers)
  check <domain>                     Can AI crawlers read the site? Score, evidence, fixes
  gsc <Queries.csv>                  Google searches one change away from more clicks
  audit [dir]                        Technical SEO audit of this repository: score, file and fix per finding
  links [dir]                        Internal links: orphan pages, broken links, where to add a link

Fix
  llms-txt <domain>                  An llms.txt from the site's own pages
  repo-post detect                   How this repository publishes posts, and its content rules
  repo-post check <file>             Check a new post against the template and the rules

Measure
  compare [<run> <run>]              How the answers moved between two runs
  lift --before a.csv --after b.csv  Clicks on changed pages against the pages you did not change

Automate
  ci [dir]                           What a change did to the site's SEO: only what it introduced or fixed
  init                               Teach Claude Code, Codex, Cursor, Gemini, Copilot or Windsurf these commands
  guide [name]                       Print one of the playbooks the skill follows

With a ShipCite account (shipcite.com; everything above works without one)
  connect                            Sign in, or store an API key; --status shows the workspace
  next                               What to do now, best first
  brief [<post id>]                  Everything needed to write one post in this repository
  draft-check <file>                 Check a draft against the facts and the repository's rules
  register <pull request URL>        Hand a pull request to ShipCite to follow and measure
  status                             Where each shipped change is
  lift --cloud [<id>]                The measured result of a shipped change
  cloud --list | cloud <tool>        Any other tool of the workspace

Add --help to any command for its options, --json for machine-readable output.
In Claude Code: /plugin marketplace add ShipCite/aeo-skills, then /shipcite.`;

export async function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === "--version" || cmd === "-v" || cmd === "version") {
    const { version } = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
    process.stdout.write(`${version}\n`);
    return;
  }
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const run = Object.hasOwn(COMMANDS, cmd) ? COMMANDS[/** @type {keyof typeof COMMANDS} */ (cmd)] : undefined;
  if (!run) {
    process.stderr.write(`shipcite: there is no "${cmd}" command. Run shipcite --help for the list.\n`);
    process.exitCode = 1;
    return;
  }
  await run(rest);
}
