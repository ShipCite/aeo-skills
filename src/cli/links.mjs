import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isIndexable } from "../audit/check.mjs";
import { loadSite } from "../audit/index.mjs";
import { pathOf } from "../audit/routes.mjs";
import { MAX_DEPTH, MIN_INBOUND, lineOfSentence, linkGraph, suggestLinks } from "../links.mjs";
import { fail, footer, parseArgs } from "./args.mjs";
import { crawlProgress } from "./audit.mjs";

const USAGE = `Usage: links [dir] [--url http://localhost:3000] [--page /pricing] [--suggest] [--json]

The internal link graph of the repository in [dir] (default: the current folder), from the same
pages \`audit\` reads: pages nothing links to, pages more than ${MAX_DEPTH} clicks from the home page, pages
with fewer than ${MIN_INBOUND} links pointing at them (pricing, product and comparison pages first), broken
internal links with file and line, and the anchor text each page receives.

  --suggest            Where a link could be added: pages that name another page (its title, H1 or
                       slug words) without linking to it, with the sentence and the anchor text.
                       Rules only, no model.
  --page <route>       Everything about one page: who links to it, with which words, and suggestions
  --url <origin>       Also crawl this server, as in \`audit\` (GET only, same host, robots.txt respected)
  --max-pages <n>      Pages to read (default 200)
  --exclude </a,/b>    Path prefixes the crawl must not open (with --url)
  --concurrency <n>, --timeout <seconds>, --no-build, --stale-build   As in \`audit\`
  --json               { version, framework, source, pages, links, complete, runtimeLinks, runtimeAt, orphans,
                       possibleOrphans, deep, weak, broken, anchors, suggestions, notes }`;

const SOURCE_FILE = /\.(md|mdx|markdown|html?|astro|svelte|vue|tsx?|jsx?|mjs|njk|liquid|json|ya?ml)$/;
const SKIP_DIR = /(^|\/)(node_modules|dist|build|out|coverage|test|tests|__tests__|e2e|scripts|drizzle|migrations)\//;

/** Gives each suggestion the file and line its sentence is written on, when one source file holds it. */
async function locate(root, files, suggestions) {
  const cache = new Map();
  const read = async (f) => {
    if (!cache.has(f)) {
      let text = null;
      try {
        text = await readFile(join(root, f), "utf8");
      } catch {
        text = null;
      }
      cache.set(f, text !== null && text.length < 600_000 ? text : null);
    }
    return cache.get(f);
  };
  const candidates = files.filter((f) => SOURCE_FILE.test(f) && !SKIP_DIR.test(f) && !/\.(test|spec|d)\.[a-z]+$/.test(f)).slice(0, 4000);
  for (const s of suggestions) {
    // The paragraph's own file first: the exact line of the sentence inside it.
    const own = s.file ? await read(s.file) : null;
    const line = own ? lineOfSentence(own, s.sentence, s.anchor) : null;
    if (line) {
      s.line = line;
      continue;
    }
    if (s.line) continue;
    // The sentence lives elsewhere (a content module, a component): take it when exactly one file has it.
    const hits = [];
    for (const f of candidates) {
      const text = await read(f);
      const at = text ? lineOfSentence(text, s.sentence, s.anchor) : null;
      if (at) hits.push({ file: f, line: at });
      if (hits.length > 1) break;
    }
    if (hits.length === 1) Object.assign(s, hits[0]);
  }
}

const at = (x) => (x.file ? `  ${x.file}${x.line ? `:${x.line}` : ""}` : "");
const more = (list, max) => (list.length > max ? [`    +${list.length - max} more`] : []);

function render(result, page) {
  const out = [];
  const from = result.source.rendered ? `source + HTML from ${result.source.from}` : "source only";
  out.push(`Internal links: ${result.framework}, ${result.pages} pages, ${result.links} internal links (${from})`, "");
  if (page) {
    const n = result.page;
    out.push(`${n.route}${at(n)}`, `  ${n.inbound} pages link to it${n.depth === null ? "" : `, ${n.depth} ${n.depth === 1 ? "click" : "clicks"} from the home page`}; it links to ${n.outbound}.`);
    if (n.from.length) out.push(`  Linked from: ${n.from.join(", ")}${n.inbound > n.from.length ? `, +${n.inbound - n.from.length} more` : ""}`);
    const anchors = result.anchors[n.route] ?? [];
    if (anchors.length) out.push(`  Anchor text: ${anchors.slice(0, 8).map((a) => `"${a.text}" ×${a.count}`).join(", ")}`);
    out.push("");
  } else {
    const section = (title, list, row, max = 10) => {
      out.push(`${title}: ${list.length}`);
      for (const x of list.slice(0, max)) out.push(`    ${row(x)}`);
      out.push(...more(list, max), "");
    };
    if (result.complete) section("Orphans (no page links to them)", result.orphans, (n) => `${n.route}${at(n)}`);
    else {
      const n = result.runtimeLinks.length;
      out.push(`From source only: ${n} ${n === 1 ? "page builds" : "pages build"} some links at run time (${result.runtimeLinks.slice(0, 3).join(", ")}${n > 3 ? ", …" : ""}).`, "Until the HTML is read (--url, or a build folder), orphans are possible orphans, click depths are upper bounds", "and inbound counts are lower bounds.");
      if (result.runtimeAt?.length) out.push(`Built at: ${result.runtimeAt.slice(0, 3).map((x) => `${x.where} (${x.pages} ${x.pages === 1 ? "page" : "pages"})`).join(", ")}${result.runtimeAt.length > 3 ? `, +${result.runtimeAt.length - 3} more` : ""}.`);
      out.push("");
      section("Possible orphans (no link to them in the source)", result.possibleOrphans, (x) => `${x.route}${at(x)}`);
    }
    section(`More than ${MAX_DEPTH} clicks from the home page`, result.deep, (n) => `${n.route}  ${n.depth} clicks${at(n)}`);
    const weak = result.weak.filter((n) => n.inbound > 0);
    section(`Fewer than ${MIN_INBOUND} inbound links (commercial pages first)`, weak, (n) => `${n.route}  linked only from ${n.from[0]}${at(n)}`);
    section("Broken internal links", result.broken, (b) => `${b.from} → ${b.href}${b.status ? ` (${b.status})` : ""}${b.text ? `  "${b.text}"` : ""}${at(b)}${b.hint ? `  (${b.hint})` : ""}`);
    const top = Object.entries(result.anchors).map(([route, list]) => ({ route, list, total: list.reduce((n, a) => n + a.count, 0) })).sort((a, b) => b.total - a.total || a.route.localeCompare(b.route));
    out.push("Anchor text, most-linked pages");
    for (const t of top.slice(0, 8)) out.push(`    ${t.route}  ${t.list.slice(0, 4).map((a) => `"${a.text}" ×${a.count}`).join(", ")}${t.list.length > 4 ? `, +${t.list.length - 4} more` : ""}`);
    out.push("");
  }
  if (result.suggestions) {
    out.push(`Suggested links: ${result.suggestions.length}`);
    let last = "";
    for (const s of result.suggestions.slice(0, page ? 20 : 30)) {
      if (s.target !== last) out.push(`  to ${s.target}`);
      last = s.target;
      out.push(`    from ${s.from}${at(s)}`, `      "${s.sentence}"`, `      anchor: "${s.anchor}"`);
    }
    out.push(...more(result.suggestions, page ? 20 : 30));
    if (!result.suggestions.length) out.push(result.textKnown ? "    No page names another page without linking to it." : "    The pages' text is put together at run time here: pass --url (or build the site first) so there are sentences to read.");
    out.push("");
  }
  for (const note of result.notes) out.push(note);
  return out.join("\n").trimEnd();
}

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write(`${USAGE}\n`);
  // A switch takes no value: `--json ./site` names the folder, it does not set --json to it.
  for (const name of ["json", "suggest", "no-build", "stale-build"]) {
    if (typeof flags[name] !== "string") continue;
    positionals.unshift(flags[name]);
    flags[name] = true;
  }
  const root = resolve(positionals[0] ?? ".");
  const number = (name, min, max) => {
    const n = Number(flags[name]);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`--${name} takes a whole number from ${min} to ${max}.`);
    return n;
  };
  let loaded;
  let files;
  try {
    let url;
    if (flags.url !== undefined) url = new URL(typeof flags.url === "string" && /^https?:\/\//i.test(flags.url) ? flags.url : `http://${flags.url}`).toString();
    const { listFiles } = await import("../conventions.mjs");
    files = await listFiles(root);
    loaded = await loadSite(root, {
      url,
      files,
      build: !flags["no-build"],
      staleBuild: Boolean(flags["stale-build"]),
      ...(url ? { onFetch: crawlProgress } : {}),
      exclude: typeof flags.exclude === "string" ? flags.exclude.split(",").map((s) => s.trim()).filter((s) => s.startsWith("/")) : [],
      ...(flags["max-pages"] !== undefined ? { maxPages: number("max-pages", 1, 5000) } : {}),
      ...(flags.concurrency !== undefined ? { concurrency: number("concurrency", 1, 16) } : {}),
      ...(flags.timeout !== undefined ? { timeoutMs: number("timeout", 1, 300) * 1000 } : {}),
    });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const { site, stat, notes } = loaded;
  // Pages robots.txt keeps crawlers out of (an app behind a sign-in) are not part of the graph a crawler sees.
  const pages = loaded.pages.filter((p) => !site.blocked(p.route));
  if (!pages.length) return fail(`No pages found in ${root}.`);
  const options = { hosts: site.hosts, resolve: site.resolve, counts: (p) => isIndexable(p, site) || (Boolean(p.dynamic) && !site.blocked(p.route)) };
  const graph = linkGraph(pages, options);
  const target = typeof flags.page === "string" ? pathOf(flags.page.startsWith("/") ? flags.page : `/${flags.page}`) : undefined;
  const node = target ? graph.nodes.find((n) => pathOf(n.route) === target) : undefined;
  if (target && !node) return fail(`${target} is not one of the ${pages.length} pages read. Check the route, or raise --max-pages.`);
  let suggestions;
  if (flags.suggest || target) {
    suggestions = suggestLinks(pages, target, options);
    await locate(root, files, suggestions);
  }
  const result = {
    version: 1,
    framework: stat.label,
    source: { static: true, rendered: site.rendered, ...(site.rendered ? { from: site.renderedFrom } : {}) },
    pages: graph.nodes.length,
    links: graph.links,
    ...(node ? { page: node } : {}),
    complete: graph.complete,
    runtimeLinks: graph.runtimeLinks,
    runtimeAt: graph.runtimeAt,
    orphans: graph.orphans,
    possibleOrphans: graph.possibleOrphans,
    deep: graph.deep,
    weak: graph.weak,
    broken: target ? graph.broken.filter((b) => b.from === node.route || b.href === target) : graph.broken,
    anchors: target ? { [node.route]: graph.anchors[node.route] ?? [] } : graph.anchors,
    ...(suggestions ? { suggestions } : {}),
    notes: [...notes, ...(site.rendered || site.routesComplete ? [] : [`${stat.label} creates routes at build time, so broken links are only reported with --url or a build folder.`])],
  };
  if (flags.json) return void process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  const textKnown = pages.some((p) => (p.text && !p.unresolved.includes("text")) || p.passages?.length);
  process.stdout.write(`${render({ ...result, textKnown }, Boolean(target))}\n${footer("links")}\n`);
}
