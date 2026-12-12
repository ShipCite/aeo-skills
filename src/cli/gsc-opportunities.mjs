import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { KIND_ACTION, KIND_LABEL, findOpportunities, readRows } from "../gsc.mjs";
import { fail, footer, parseArgs } from "./args.mjs";

const USAGE = `Usage: gsc-opportunities <Queries.csv | rows.json> [--brand "Name"] [--domain yoursite.com] [--limit 25] [--json]

Finds the Google searches one change away from more clicks in 28 days of Search Console data:
pages close to the top, results that rank but are skipped, searches that need their own page, and
searches where two of your pages compete. Brand searches are left out unless two pages compete.`;

const fmt = (n) => Math.round(n).toLocaleString("en-US");

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || !positionals[0]) return void process.stdout.write(`${USAGE}\n`);
  let rows;
  try {
    rows = readRows(await readFile(positionals[0], "utf8"), basename(positionals[0]));
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const brand = { brandName: typeof flags.brand === "string" ? flags.brand : "", domain: typeof flags.domain === "string" ? flags.domain : "" };
  const all = findOpportunities(rows, brand);
  const limit = Math.max(1, Number(flags.limit) || 25);
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ rows: rows.length, hasPages: rows.some((r) => r.page), opportunities: all.slice(0, limit) }, null, 2)}\n`);

  const total = all.reduce((s, o) => s + o.extraClicks, 0);
  const out = [`${all.length} search${all.length === 1 ? "" : "es"} could bring about ${fmt(total)} more click${total === 1 ? "" : "s"} per 28 days (from ${fmt(rows.length)} rows).`, ""];
  if (!rows.some((r) => r.page)) out.push("These rows have no page column, so competing pages cannot be found. Export query and page together (Search Console API or an MCP server) to see them.", "");
  if (!brand.brandName && !brand.domain) out.push("Pass --brand and --domain to leave out searches for your own name.", "");
  all.slice(0, limit).forEach((o, i) => {
    out.push(`[${i + 1}] "${o.query}": ${KIND_LABEL[o.kind]}, +${fmt(o.extraClicks)} click${o.extraClicks === 1 ? "" : "s"}`);
    out.push(`    Position ${o.position.toFixed(1)}, ${fmt(o.impressions)} impressions, ${fmt(o.clicks)} clicks (${(o.ctr * 100).toFixed(1)}% CTR). Estimate assumes position ${o.targetPosition}.`);
    if (o.kind === "split") out.push(`    Pages: ${o.pages.slice(0, 3).join(", ")}`);
    else if (o.page) out.push(`    Page: ${o.page}`);
    out.push(`    Do: ${KIND_ACTION[o.kind]}`);
  });
  if (!all.length) out.push("No opportunity cleared the thresholds. With under a few hundred impressions a month, write new pages first.");
  if (all.length > limit) out.push("", `${all.length - limit} more: pass --limit ${all.length} to see them all.`);
  out.push("", "Extra clicks use an average click-through curve by position; treat them as a ranking of effort, not a forecast.");
  out.push(footer("gsc-opportunities"));
  process.stdout.write(`${out.join("\n")}\n`);
}
