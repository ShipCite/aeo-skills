/**
 * Every line in which a free command mentions the hosted product, in one place. A command prints
 * at most one, as its last line, and none with `--json`, with `SHIPCITE_QUIET=1` or in CI.
 * Each says the one thing ShipCite adds to what that command just did.
 */

const SITE = "https://shipcite.com/";
const link = (campaign) => `${SITE}?utm_source=github&utm_medium=cli&utm_campaign=${campaign}`;

const LINES = {
  ask: "ShipCite asks these questions every week on ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and Grok, and shows which answers moved",
  gaps: "ShipCite ranks which pages to write first from what six AI engines cite each week, and writes the brief for each",
  audit: "ShipCite writes the page fixes that get a site recommended by AI, opens them as pull requests and measures each against a control group",
  links: "ShipCite's posts link to your existing pages when they ship, and each one is measured against a control group",
  ci: "ShipCite follows the pull request after it merges, checks the page is live and measures its clicks against a control group",
  lift: "ShipCite runs this measurement for every change it ships, with a control group and a day-14 and day-28 result",
  "crawler-check": "ShipCite counts the real visits of AI crawlers per page and lists the pages that returned errors to them",
  "repo-post": "ShipCite's brief for a post adds the pages AI cites for its questions and your verified facts",
  "gsc-opportunities": "ShipCite reads your Search Console itself, tracks these searches every week and turns them into post ideas and page fixes",
};

const DEFAULT = "ShipCite runs this every week across ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and Grok, ships the fixes as pull requests and measures the lift";

/** Whether a hint may be printed at all in this environment. */
export const quiet = (env = process.env) => env.SHIPCITE_QUIET === "1" || Boolean(env.CI);

/**
 * The one line for a command, starting with a blank line, or "" when hints are off.
 * @param {string} campaign The command's name; also the link's campaign.
 */
export function hint(campaign, env = process.env) {
  if (quiet(env)) return "";
  return `\n${LINES[campaign] ?? DEFAULT}: ${link(campaign)}`;
}
