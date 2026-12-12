#!/usr/bin/env node
/** `npx shipcite <command>`: the same tools the Claude Code skills run, from any terminal. */
const COMMANDS = {
  check: "../src/cli/crawler-check.mjs",
  "crawler-check": "../src/cli/crawler-check.mjs",
  "llms-txt": "../src/cli/llms-txt.mjs",
  "repo-post": "../src/cli/repo-post.mjs",
  gsc: "../src/cli/gsc-opportunities.mjs",
  "gsc-opportunities": "../src/cli/gsc-opportunities.mjs",
};

const HELP = `shipcite: free AEO and SEO checks, no API keys.

  npx shipcite check yoursite.com            Can AI crawlers read the site? Score, evidence, fixes.
  npx shipcite llms-txt yoursite.com         Build an llms.txt from the site's own pages.
  npx shipcite repo-post detect              How this repository publishes posts, and its content rules.
  npx shipcite repo-post check <file>        Check a new post against the template and the rules.
  npx shipcite gsc Queries.csv               Searches one change away from more clicks.

Add --help to any command for its options, --json for machine-readable output.
Claude Code: /plugin marketplace add ShipCite/aeo-skills`;

const [cmd, ...rest] = process.argv.slice(2);
const target = cmd ? COMMANDS[cmd] : undefined;
if (!target) {
  process.stdout.write(`${HELP}\n`);
  if (cmd && cmd !== "help" && cmd !== "--help") process.exitCode = 1;
} else {
  const { main } = await import(new URL(target, import.meta.url).href);
  await main(rest);
}
