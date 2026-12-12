#!/usr/bin/env node
// Built from src/cli/llms-txt.mjs by scripts/build.mjs. Edit the source, not this file.
// MIT License. https://github.com/ShipCite/aeo-skills

// src/cli/llms-txt.mjs
import { writeFile } from "node:fs/promises";

// src/http.mjs
var USER_AGENT = "Mozilla/5.0 (compatible; ShipCiteAEO/0.1; +https://github.com/ShipCite/aeo-skills)";
async function get(url, opts = {}) {
  const { maxBytes = 25e5, timeoutMs = 15e3, maxRedirects = 5, accept = "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5" } = opts;
  let current = url;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const res = await fetch(current, {
        redirect: "manual",
        signal,
        headers: { "User-Agent": USER_AGENT, Accept: accept, "Accept-Language": "en-US,en;q=0.9" }
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        current = new URL(location, current).toString();
        continue;
      }
      const text = await readCapped(res, maxBytes);
      return { ok: true, status: res.status, headers: res.headers, text, finalUrl: current, redirects: hop };
    }
    return { ok: false, error: "too many redirects" };
  } catch (err) {
    const msg = err instanceof Error ? err.name === "TimeoutError" ? `timed out after ${timeoutMs / 1e3}s` : causeOf(err) : "request failed";
    return { ok: false, error: msg };
  }
}
function causeOf(err) {
  const cause = (
    /** @type {{ cause?: { code?: string, message?: string } }} */
    err.cause
  );
  return cause?.code ?? cause?.message ?? err.message;
}
async function readCapped(res, maxBytes) {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      chunks.push(value.subarray(0, value.byteLength - (size - maxBytes)));
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
function normalizeDomain(input) {
  const raw = String(input ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "");
  return /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(raw) ? raw : null;
}
function brandFromDomain(domain) {
  const label = domain.replace(/^www\./, "").split(".")[0] ?? domain;
  return label.split(/[-_]/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

// src/html.mjs
var ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
function parseAttrs(src) {
  const out = {};
  for (const m of src.matchAll(ATTR_RE)) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}
function startTags(html, name) {
  const re = new RegExp(`<${name}\\b((?:"[^"]*"|'[^']*'|[^'">])*)>`, "gi");
  return [...html.matchAll(re)].map((m) => parseAttrs(m[1]));
}
function rawElements(html, name) {
  const re = new RegExp(`<${name}\\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\\s\\S]*?)<\\/${name}\\s*>`, "gi");
  return [...html.matchAll(re)].map((m) => ({ attrs: parseAttrs(m[1]), body: m[2] }));
}
function elementTexts(html, names) {
  const re = new RegExp(`<(${names.join("|")})\\b[^>]*>([\\s\\S]*?)<\\/\\1\\s*>`, "gi");
  return [...html.matchAll(re)].map((m) => squash(decodeEntities(m[2].replace(/<[^>]*>/g, " "))));
}
function metaContent(metas, attr, value) {
  const hit = metas.find((m) => (m[attr] ?? "").toLowerCase() === value.toLowerCase());
  return (hit?.content ?? "").trim();
}
var NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201D", ldquo: "\u201C", copy: "\xA9", reg: "\xAE", trade: "\u2122", middot: "\xB7" };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 1114112 ? String.fromCodePoint(n) : whole;
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });
}
var squash = (s) => s.replace(/\s+/g, " ").trim();

// src/llms.mjs
var locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
async function sitemapUrls(origin) {
  const robots = await get(`${origin}/robots.txt`, { maxBytes: 5e5 });
  const declared = robots.ok && robots.status === 200 ? [...robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]) : [];
  for (const candidate of [.../* @__PURE__ */ new Set([...declared.slice(0, 2), `${origin}/sitemap.xml`])]) {
    const res = await get(candidate, { maxBytes: 5e6 });
    if (!res.ok || res.status !== 200 || !/<(urlset|sitemapindex)/i.test(res.text)) continue;
    if (/<sitemapindex/i.test(res.text)) {
      const out = [];
      for (const child of locs(res.text).slice(0, 3)) {
        const c = await get(child, { maxBytes: 5e6 });
        if (c.ok && c.status === 200) out.push(...locs(c.text));
        if (out.length > 500) break;
      }
      return out;
    }
    return locs(res.text);
  }
  return [];
}
var LOCALE_PREFIX = /^\/[a-z]{2}(?:-[a-z]{2,4})?(?:\/|$)/i;
var SKIP_PATH = /^\/(login|log-in|signin|sign-in|signup|sign-up|register|logout|account|cart|checkout|search|thank-you|thanks)(\/|$)/i;
var clean = (s, max) => squash(s ?? "").slice(0, max);
function sectionFor(path) {
  const first = path.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
  if (!first) return "Main pages";
  if (/^(blog|articles?|posts?|news|insights|guides?|learn|resources|now|changelog|updates)$/.test(first)) return "Blog and guides";
  if (/^(docs?|documentation|help|support|kb|knowledge-base|api)$/.test(first)) return "Documentation";
  if (/^(pricing|plans)$/.test(first)) return "Main pages";
  if (/^(vs|compare|comparison|alternatives?)$/.test(first)) return "Comparisons";
  if (/^(features?|product|solutions?|use-cases?|integrations?)$/.test(first)) return "Product";
  if (/^(legal|privacy|terms|cookies?|tos)$/.test(first)) return "Optional";
  return "Main pages";
}
function pathScore(path) {
  const segs = path.split("/").filter(Boolean);
  const first = segs[0]?.toLowerCase() ?? "";
  let score = 10 - segs.length * 2;
  if (segs.length === 1 && /^(pricing|plans)$/.test(first)) score += 6;
  if (segs.length === 1 && /^(features?|product|vs|compare|alternatives?|integrations?|docs?|about|customers?|solutions?|use-cases?)$/.test(first)) score += 3;
  if (segs.length > 1 && /^(vs|compare|alternatives?|docs?|features?)$/.test(first)) score += 2;
  if (/(tag|category|author)s?$|^page$/.test(first) || /page\/\d|\?|#/i.test(path)) score -= 8;
  if (/^(changelog|release-notes|releases|news|press)$/.test(first) || /(^|\/)\d{4}[-/]\d{2}/.test(path)) score -= 5;
  return score;
}
function pageFacts(html, siteName) {
  const metas = startTags(html, "meta");
  const raw = decodeEntities(rawElements(html, "title")[0]?.body ?? "").trim() || metaContent(metas, "property", "og:title") || elementTexts(html, ["h1"])[0] || "";
  const suffix = new RegExp(`\\s*[|\xB7\u2013\u2014-]\\s*${siteName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
  return {
    title: clean(raw, 90).replace(suffix, ""),
    description: clean(metaContent(metas, "name", "description") || metaContent(metas, "property", "og:description"), 180)
  };
}
var ORDER = ["Main pages", "Product", "Comparisons", "Documentation", "Blog and guides", "Optional"];
function renderLlmsTxt({ siteName, domain, summary, pages }) {
  const lines = [`# ${siteName}`, "", summary ? `> ${summary}` : `> ${siteName} (${domain}).`, ""];
  for (const section of ORDER) {
    const items = pages.filter((p) => p.section === section);
    if (!items.length) continue;
    lines.push(`## ${section}`, "");
    for (const p of items) lines.push(`- [${p.title.replace(/[[\]]/g, "")}](${p.url})${p.description ? `: ${p.description}` : ""}`);
    lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}
async function generateLlmsTxt(domain, { maxPages = 24 } = {}) {
  const origin = `https://${domain}`;
  const home = await get(`${origin}/`);
  if (!home.ok || home.status !== 200) return { ok: false, error: `Could not load ${origin}/ (${home.ok ? `HTTP ${home.status}` : home.error}).` };
  const metas = startTags(home.text, "meta");
  const siteName = clean(metaContent(metas, "property", "og:site_name"), 80) || brandFromDomain(domain);
  const summary = clean(metaContent(metas, "name", "description"), 300) || clean(metaContent(metas, "property", "og:description"), 300) || clean(elementTexts(home.text, ["h1"])[0], 200);
  const finalOrigin = new URL(home.finalUrl).origin;
  const host = new URL(home.finalUrl).host.replace(/^www\./, "");
  const all = (await sitemapUrls(finalOrigin)).filter((u) => {
    try {
      return new URL(u).host.replace(/^www\./, "") === host;
    } catch {
      return false;
    }
  });
  const unique = [...new Set(all.map((u) => u.replace(/#.*$/, "")))];
  const homeLocale = unique.some((u) => !LOCALE_PREFIX.test(new URL(u).pathname));
  const ranked = unique.map((u) => ({ u, path: new URL(u).pathname })).filter((x) => x.path !== "/" && !/\.(xml|pdf|jpg|jpeg|png|gif|svg|webp|zip)$/i.test(x.path) && !SKIP_PATH.test(x.path) && !(homeLocale && LOCALE_PREFIX.test(x.path))).sort((a, b) => pathScore(b.path) - pathScore(a.path));
  const picked = [];
  const perFolder = /* @__PURE__ */ new Map();
  let posts = 0;
  const folderCap = Math.max(2, Math.ceil(maxPages / 6));
  for (const x of ranked) {
    if (picked.length >= maxPages) break;
    const segs = x.path.split("/").filter(Boolean);
    const folder = segs.length > 1 ? segs[0].toLowerCase() : "";
    const isPost = sectionFor(x.path) === "Blog and guides";
    if (folder && (perFolder.get(folder) ?? 0) >= folderCap) continue;
    if (isPost && posts >= Math.ceil(maxPages / 3)) continue;
    if (folder) perFolder.set(folder, (perFolder.get(folder) ?? 0) + 1);
    if (isPost) posts++;
    picked.push(x);
  }
  const pages = [];
  for (let i = 0; i < picked.length; i += 6) {
    const batch = await Promise.all(
      picked.slice(i, i + 6).map(async ({ u, path }) => {
        const res = await get(u, { maxBytes: 15e5 });
        if (!res.ok || res.status !== 200) return null;
        const facts = pageFacts(res.text, siteName);
        return facts.title ? { url: res.finalUrl, ...facts, section: sectionFor(path) } : null;
      })
    );
    pages.push(...batch.filter(Boolean));
  }
  return { ok: true, domain, siteName, summary, pages, sitemapCount: unique.length, text: renderLlmsTxt({ siteName, domain, summary, pages }) };
}

// src/cli/args.mjs
function parseArgs(argv, { repeat = [] } = {}) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      positionals.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const key = a.slice(2, eq > 0 ? eq : void 0);
    let value = eq > 0 ? a.slice(eq + 1) : true;
    if (value === true && argv[i + 1] !== void 0 && !argv[i + 1].startsWith("--")) value = argv[++i];
    if (repeat.includes(key)) flags[key] = [...Array.isArray(flags[key]) ? flags[key] : [], String(value)];
    else flags[key] = value;
  }
  return { positionals, flags };
}
var footer = (campaign) => `
ShipCite runs this every week across ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and Grok, ships the fixes as pull requests and measures the lift: https://shipcite.com/?utm_source=github&utm_medium=cli&utm_campaign=${campaign}`;
function fail(message) {
  process.stderr.write(`${message}
`);
  process.exitCode = 1;
}

// src/cli/llms-txt.mjs
var USAGE = `Usage: llms-txt <domain> [--out public/llms.txt] [--max 24] [--json]

Builds an llms.txt (https://llmstxt.org) from the site's homepage and sitemap: the summary and every
page's title and description come from the pages themselves. Prints it, or writes it to --out.`;
async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || !positionals[0]) return void process.stdout.write(`${USAGE}
`);
  const domain = normalizeDomain(positionals[0]);
  if (!domain) return fail(`"${positionals[0]}" is not a domain. Pass one like yourproduct.com.`);
  const max = Math.min(100, Math.max(1, Number(flags.max) || 24));
  const result = await generateLlmsTxt(domain, { maxPages: max });
  if (!result.ok) return fail(result.error);
  if (flags.json) return void process.stdout.write(`${JSON.stringify(result, null, 2)}
`);
  if (typeof flags.out === "string") {
    await writeFile(flags.out, result.text);
    process.stdout.write(`Wrote ${flags.out}: ${result.pages.length} pages from a sitemap of ${result.sitemapCount}.
`);
  } else {
    process.stdout.write(result.text);
    process.stderr.write(`
${result.pages.length} pages picked from a sitemap of ${result.sitemapCount}.${result.sitemapCount === 0 ? " No sitemap was found, so only the summary is listed: add pages by hand or publish /sitemap.xml." : ""}
`);
  }
  process.stderr.write(`${footer("llms-txt")}
`);
}

// llms-txt-entry.mjs
await main(process.argv.slice(2));
