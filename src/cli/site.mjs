import { normalizeDomain } from "../http.mjs";
import { TYPE_LABEL, pageGaps, readSite } from "../site.mjs";
import { fail, footer, parseArgs } from "./args.mjs";

const SITE_USAGE = `Usage: site <domain> [--json]

What the site says about itself (title, description, H1, the opening text, prices shown as text,
structured data types) and its sitemap pages by type: comparisons, alternatives, integrations, use
cases, customers, pricing, docs, posts.`;

const GAPS_USAGE = `Usage: gaps <your-domain> <competitor-domain>... [--brand "Name"] [--json]

The pages competitors publish and you do not: page types you have none of, competitor pages that
compare themselves with you, products they write comparison pages about, and the integrations and
use cases they have pages for. Reads every site's sitemap; no API keys.`;

const list = (items, n = 8) => items.slice(0, n).join(", ") + (items.length > n ? `, and ${items.length - n} more` : "");

export async function site(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || !positionals[0]) return void process.stdout.write(`${SITE_USAGE}\n`);
  const s = await readSite(positionals[0]);
  if (!s.ok) return fail(s.error);
  if (flags.json) return void process.stdout.write(`${JSON.stringify(s, null, 2)}\n`);
  const out = [`${s.name} (${s.domain})`, ""];
  out.push(`Title: ${s.title || "(none)"}`, `Description: ${s.description || "(none)"}`, `H1: ${s.h1 || "(none)"}`, `Opening text: ${s.opening.slice(0, 300) || "(none in the server HTML)"}`);
  out.push(`Prices as text: ${s.prices.length ? s.prices.join(", ") : "none on the homepage"}`, `Structured data: ${s.schemaTypes.length ? s.schemaTypes.join(", ") : "none"}`, "");
  if (!s.sitemapFound) out.push("No sitemap found (robots.txt Sitemap line or /sitemap.xml), so the page list is empty.");
  else {
    out.push(`${s.pages.length} pages in the sitemap:`);
    for (const [type, label] of Object.entries(TYPE_LABEL)) {
      const pages = s.pages.filter((p) => p.type === type);
      if (pages.length) out.push(`- ${label}: ${pages.length} (${list(pages.map((p) => p.path), 5)})`);
    }
  }
  process.stdout.write(`${out.join("\n")}\n`);
}

export async function gaps(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || positionals.length < 2) return void process.stdout.write(`${GAPS_USAGE}\n`);
  const domains = positionals.map((d) => normalizeDomain(d));
  const bad = positionals.filter((_, i) => !domains[i]);
  if (bad.length) return fail(`Not a domain: ${bad.join(", ")}.`);
  const sites = await Promise.all(domains.map((d) => readSite(/** @type {string} */ (d))));
  const [you, ...rivals] = sites;
  if (!you.ok) return fail(`Your site: ${you.error}`);
  const okRivals = rivals.filter((r) => r.ok);
  const failed = rivals.filter((r) => !r.ok);
  if (!okRivals.length) return fail(`No competitor could be read: ${failed.map((f) => `${f.domain} (${f.error})`).join("; ")}`);
  const brand = typeof flags.brand === "string" ? flags.brand : you.name;
  const g = pageGaps({ domain: you.domain, brand, pages: you.pages }, okRivals.map((r) => ({ domain: r.domain, name: r.name, pages: r.pages })));
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ you: { domain: you.domain, counts: you.counts }, competitors: okRivals.map((r) => ({ domain: r.domain, name: r.name, counts: r.counts })), unreadable: failed, ...g }, null, 2)}\n`);

  const out = [`Pages ${okRivals.map((r) => r.name).join(", ")} publish and ${brand} does not`, ""];
  out.push("| Page type | You | " + okRivals.map((r) => r.name).join(" | ") + " |", "|---|---|" + okRivals.map(() => "---|").join(""));
  for (const [type, label] of Object.entries(TYPE_LABEL)) {
    if (type === "other") continue;
    const cells = [you, ...okRivals].map((s) => s.counts[type] ?? 0);
    if (cells.every((c) => c === 0)) continue;
    out.push(`| ${label} | ${cells.join(" | ")} |`);
  }
  out.push("");
  if (g.aboutYou.length) {
    out.push("## Competitor pages about you", "These pages answer questions about you on a competitor's terms. You need your own version.");
    for (const p of g.aboutYou) out.push(`- ${p.rival}: ${p.url}`);
    out.push("");
  }
  if (g.types.length) {
    out.push("## Page types you are missing");
    g.types.forEach((t, i) => {
      out.push(`[${i + 1}] ${t.label}: you have ${t.yours}, ${t.theirs.map((x) => `${x.name} ${x.count}`).join(", ")}.`);
      if (t.why) out.push(`    Why: ${t.why}`);
      out.push(`    Examples: ${t.theirs.flatMap((x) => x.examples).slice(0, 3).join(", ")}`);
    });
    out.push("");
  }
  if (g.compared.length) out.push("## Products competitors compare themselves with (you have no page)", ...g.compared.map((c) => `- ${c.product} (by ${c.by.join(", ")})`), "");
  if (g.topics.integration.length) out.push("## Integrations competitors have pages for", ...g.topics.integration.map((c) => `- ${c.topic} (${c.by.join(", ")})`), "");
  if (g.topics.use_case.length) out.push("## Use cases and industries competitors have pages for", ...g.topics.use_case.map((c) => `- ${c.topic} (${c.by.join(", ")})`), "");
  if (!g.types.length && !g.aboutYou.length && !g.compared.length) out.push("No page-type gap: you publish every kind of page your competitors do.");
  if (failed.length) out.push("", `Could not read: ${failed.map((f) => `${f.domain} (${f.error})`).join("; ")}`);
  out.push("", "Counts come from each site's sitemap. A page missing from a sitemap is missing from these counts too.");
  out.push(footer("gaps"));
  process.stdout.write(`${out.join("\n")}\n`);
}
