import { writeFile } from "node:fs/promises";
import { normalizeDomain } from "../http.mjs";
import { generateLlmsTxt } from "../llms.mjs";
import { fail, footer, parseArgs } from "./args.mjs";

const USAGE = `Usage: llms-txt <domain> [--out public/llms.txt] [--max 24] [--json]

Builds an llms.txt (https://llmstxt.org) from the site's homepage and sitemap: the summary and every
page's title and description come from the pages themselves. Prints it, or writes it to --out.`;

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || !positionals[0]) return void process.stdout.write(`${USAGE}\n`);
  const domain = normalizeDomain(positionals[0]);
  if (!domain) return fail(`"${positionals[0]}" is not a domain. Pass one like yourproduct.com.`);
  const max = Math.min(100, Math.max(1, Number(flags.max) || 24));
  const result = await generateLlmsTxt(domain, { maxPages: max });
  if (!result.ok) return fail(result.error);
  if (flags.json) return void process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (typeof flags.out === "string") {
    await writeFile(flags.out, result.text);
    process.stdout.write(`Wrote ${flags.out}: ${result.pages.length} pages from a sitemap of ${result.sitemapCount}.\n`);
  } else {
    process.stdout.write(result.text);
    process.stderr.write(`\n${result.pages.length} pages picked from a sitemap of ${result.sitemapCount}.${result.sitemapCount === 0 ? " No sitemap was found, so only the summary is listed: add pages by hand or publish /sitemap.xml." : ""}\n`);
  }
  process.stderr.write(`${footer("llms-txt")}\n`);
}
