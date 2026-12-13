/** One entry point for every command: `npx shipcite <command>` and the skill's bundled script. */

const COMMANDS = {
  site: async (a) => (await import("./site.mjs")).site(a),
  gaps: async (a) => (await import("./site.mjs")).gaps(a),
  ask: async (a) => (await import("./answers.mjs")).ask(a),
  score: async (a) => (await import("./answers.mjs")).score(a),
  compare: async (a) => (await import("./answers.mjs")).compare(a),
  "paste-pack": async (a) => (await import("./answers.mjs")).pastePack(a),
  lift: async (a) => (await import("./answers.mjs")).lift(a),
  check: async (a) => (await import("./crawler-check.mjs")).main(a),
  "crawler-check": async (a) => (await import("./crawler-check.mjs")).main(a),
  "llms-txt": async (a) => (await import("./llms-txt.mjs")).main(a),
  "repo-post": async (a) => (await import("./repo-post.mjs")).main(a),
  gsc: async (a) => (await import("./gsc-opportunities.mjs")).main(a),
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

Fix
  llms-txt <domain>                  An llms.txt from the site's own pages
  repo-post detect                   How this repository publishes posts, and its content rules
  repo-post check <file>             Check a new post against the template and the rules

Measure
  compare [<run> <run>]              How the answers moved between two runs
  lift --before a.csv --after b.csv  Clicks on changed pages against the pages you did not change

Add --help to any command for its options, --json for machine-readable output.
In Claude Code: /plugin marketplace add ShipCite/aeo-skills, then /shipcite.`;

export async function main(argv) {
  const [cmd, ...rest] = argv;
  const run = cmd ? COMMANDS[/** @type {keyof typeof COMMANDS} */ (cmd)] : undefined;
  if (!run) {
    process.stdout.write(`${HELP}\n`);
    if (cmd && cmd !== "help" && cmd !== "--help" && cmd !== "-h") process.exitCode = 1;
    return;
  }
  await run(rest);
}
