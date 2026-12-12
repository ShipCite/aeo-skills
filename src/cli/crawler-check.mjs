import { brandFromDomain, normalizeDomain } from "../http.mjs";
import { collectReadiness } from "../readiness.mjs";
import { isAllowed, parseRobots } from "../robots.mjs";
import { fail, footer, parseArgs } from "./args.mjs";

const USAGE = `Usage: crawler-check <domain> [--brand "Name"] [--page https://…]… [--json]

Checks whether the crawlers behind ChatGPT, Perplexity, Claude, Google AI and Copilot can read the
site, and whether the server HTML says what the product is. Scores 0–100 with the fix for each failure.`;

const ICON = { pass: "PASS", warn: "WARN", fail: "FAIL", info: "INFO" };
const GROUP = { crawlers: "AI crawler access", discovery: "Discovery", content: "Content in the server HTML", structured_data: "Structured data" };

/**
 * A robots.txt group that lets the blocked crawlers in while keeping the site's other Disallow
 * rules (a crawler with its own group stops reading the `*` group).
 */
export function robotsPatch(robotsTxt, blocked) {
  if (!blocked.length) return null;
  const parsed = parseRobots(robotsTxt ?? "");
  const star = parsed.groups.filter((g) => g.agents.includes("*")).flatMap((g) => g.rules);
  // Keep the `*` group's narrower Disallow rules (admin, cart, search pages); drop the ones that block the homepage.
  const keep = star.filter((r) => r.type === "disallow" && isAllowed({ groups: [{ agents: ["*"], rules: [r] }], sitemaps: [], mode: "parsed" }, "*", "/").allowed);
  const own = blocked.filter((b) => parsed.groups.some((g) => g.agents.includes(b.toLowerCase())));
  const lines = [...blocked.map((b) => `User-agent: ${b}`), "Allow: /", ...keep.map((r) => `Disallow: ${r.pattern}`)];
  return { group: lines.join("\n"), removeGroupsFor: own };
}

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv, { repeat: ["page"] });
  if (flags.help || !positionals[0]) return void process.stdout.write(`${USAGE}\n`);
  const domain = normalizeDomain(positionals[0]);
  if (!domain) return fail(`"${positionals[0]}" is not a domain. Pass one like yourproduct.com.`);
  const brand = typeof flags.brand === "string" ? flags.brand : brandFromDomain(domain);
  const report = await collectReadiness(domain, brand, Array.isArray(flags.page) ? flags.page : []);
  const blocked = report.crawlers.filter((c) => c.allowed === false && c.purpose !== "training").map((c) => c.bot);
  const patch = robotsPatch(report.robotsTxt, blocked);

  if (flags.json) {
    const { robotsTxt, ...rest } = report;
    void robotsTxt;
    process.stdout.write(`${JSON.stringify({ ...rest, blockedCrawlers: blocked, robotsPatch: patch }, null, 2)}\n`);
    return;
  }
  const out = [`AI search readiness for ${domain}: ${report.score}/100`, ""];
  for (const [group, label] of Object.entries(GROUP)) {
    const checks = report.checks.filter((c) => c.group === group);
    if (!checks.length) continue;
    out.push(`## ${label}`);
    for (const c of checks) {
      out.push(`[${ICON[c.status]}] ${c.label}: ${c.detail}`);
      if (c.fix && c.status !== "pass") out.push(`       Fix: ${c.fix}`);
    }
    out.push("");
  }
  if (patch) {
    out.push("## robots.txt change that lets the blocked AI crawlers in", "");
    if (patch.removeGroupsFor.length) out.push(`Remove the existing groups for ${patch.removeGroupsFor.join(", ")}, then add:`, "");
    out.push(patch.group, "");
  }
  const fixes = report.checks.filter((c) => c.status === "fail" || c.status === "warn").sort((a, b) => (a.status === "fail" ? 0 : 1) - (b.status === "fail" ? 0 : 1) || b.weight - a.weight);
  if (fixes.length) {
    out.push("## Fix first");
    fixes.slice(0, 5).forEach((c, i) => out.push(`[${i + 1}] ${c.label}${c.fix ? `: ${c.fix}` : ""}`));
  } else out.push("Nothing to fix: every check passed.");
  out.push(footer("crawler-check"));
  process.stdout.write(`${out.join("\n")}\n`);
}
