#!/usr/bin/env node
// Built from src/ by scripts/build.mjs. Edit the source, not this file.
// MIT License. https://github.com/ShipCite/aeo-skills
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/http.mjs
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
var USER_AGENT;
var init_http = __esm({
  "src/http.mjs"() {
    USER_AGENT = "Mozilla/5.0 (compatible; ShipCiteAEO/0.2; +https://github.com/ShipCite/aeo-skills)";
  }
});

// src/html.mjs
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
function visibleText(html) {
  let s = html.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<(script|style|noscript|template|svg|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const body = /<body\b[^>]*>([\s\S]*)$/i.exec(s);
  if (body) s = body[1];
  return squash(decodeEntities(s.replace(/<[^>]*>/g, " ")));
}
function hasEmptyAppRoot(html) {
  return /<(div|main|section)\b[^>]*\bid\s*=\s*["'](root|app|__next|__nuxt)["'][^>]*>\s*(<\/\1\s*>|<noscript\b)/i.test(html);
}
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 1114112 ? String.fromCodePoint(n) : whole;
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });
}
var ATTR_RE, NAMED, squash;
var init_html = __esm({
  "src/html.mjs"() {
    ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201D", ldquo: "\u201C", copy: "\xA9", reg: "\xAE", trade: "\u2122", middot: "\xB7" };
    squash = (s) => s.replace(/\s+/g, " ").trim();
  }
});

// src/llms.mjs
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
  let score2 = 10 - segs.length * 2;
  if (segs.length === 1 && /^(pricing|plans)$/.test(first)) score2 += 6;
  if (segs.length === 1 && /^(features?|product|vs|compare|alternatives?|integrations?|docs?|about|customers?|solutions?|use-cases?)$/.test(first)) score2 += 3;
  if (segs.length > 1 && /^(vs|compare|alternatives?|docs?|features?)$/.test(first)) score2 += 2;
  if (/(tag|category|author)s?$|^page$/.test(first) || /page\/\d|\?|#/i.test(path)) score2 -= 8;
  if (/^(changelog|release-notes|releases|news|press)$/.test(first) || /(^|\/)\d{4}[-/]\d{2}/.test(path)) score2 -= 5;
  return score2;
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
var locs, LOCALE_PREFIX, SKIP_PATH, clean, ORDER;
var init_llms = __esm({
  "src/llms.mjs"() {
    init_html();
    init_http();
    locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
    LOCALE_PREFIX = /^\/(?:en|de|fr|es|pt|it|nl|pl|sv|da|no|nb|fi|ja|ko|zh|ru|tr|ar|he|cs|hu|ro|uk|el|id|th|vi|ms|hi|bg|hr|sk|sl|lt|lv|et|ca|sr)(?:[-_][a-z]{2,4})?(?:\/|$)/i;
    SKIP_PATH = /^\/(login|log-in|signin|sign-in|signup|sign-up|register|logout|account|cart|checkout|search|thank-you|thanks)(\/|$)/i;
    clean = (s, max) => squash(s ?? "").slice(0, max);
    ORDER = ["Main pages", "Product", "Comparisons", "Documentation", "Blog and guides", "Optional"];
  }
});

// src/site.mjs
function classifyPath(path) {
  const segs = SEG(path);
  const first = segs[0] ?? "";
  const all = segs.join("/");
  if (!segs.length) return "other";
  if (/^(pricing|plans|prices)$/.test(first) && segs.length <= 2) return "pricing";
  if (/(^|[-/])alternatives?([-/]|$)/.test(all)) return "alternatives";
  const blogFolder = /^(blog|articles?|posts?|news|insights|guides?|learn|resources|academy|library)$/.test(first);
  if (!blogFolder && /(^|[-/])vs([-/]|$)|(^|\/)(compare|comparison|comparisons|versus)(\/|$)/.test(all)) return "comparison";
  if (/^(integrations?|apps|marketplace|connectors?|plugins?)$/.test(first)) return "integration";
  if (/^(use-cases?|solutions?|industries|industry|teams?|for|who-its-for|roles?)$/.test(first) || /^for-[a-z]/.test(first)) return "use_case";
  if (/^(customers?|case-stud(y|ies)|stories|success-stories|testimonials|reviews)$/.test(first)) return "customers";
  if (/^(templates?|tools?|calculators?|generators?|free-tools?|checkers?|examples)$/.test(first)) return "template";
  if (/^(features?|product|platform|capabilities)$/.test(first)) return "feature";
  if (/^(docs?|documentation|help|support|kb|knowledge-base|api|developers?|guides?\/docs)$/.test(first)) return "docs";
  if (blogFolder || /^\d{4}$/.test(first)) return segs.length > 1 ? "post" : "other";
  return "other";
}
function namedInPath(path) {
  const segs = SEG(path);
  const out = /* @__PURE__ */ new Set();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (/^(vs|versus|compare|comparison|comparisons|alternatives?)$/.test(s)) {
      const next = segs[i + 1];
      if (next) {
        for (const part of next.split(/-vs-|-versus-/)) if (part && !/^(vs|alternatives?|the|best|top)$/.test(part)) out.add(part.replace(/-alternatives?$/, "").replace(/^(best|top)-/, ""));
      }
      continue;
    }
    if (/-vs-|-versus-/.test(s)) for (const part of s.split(/-vs-|-versus-/)) out.add(part.replace(/^(compare-)/, ""));
    const alt = /^(?:best-|top-|\d+-)*(.+?)-alternatives?(?:-.*)?$/.exec(s);
    if (alt) out.add(alt[1]);
  }
  return [...out].filter((x) => x.length > 1 && x.length < 40);
}
function pricesIn(text) {
  const found = /* @__PURE__ */ new Set();
  for (const m of text.matchAll(/(?:[$€£]\s?\d[\d,.]*(?:\s?(?:\/|per\s)\s?(?:month|mo|user|seat|year|yr))?)|(?:\d[\d,.]*\s?(?:USD|EUR|GBP)\b)/gi)) found.add(squash(m[0]).replace(/[.,]+$/, ""));
  return [...found].slice(0, 12);
}
function classifyUrls(urls, host) {
  const sameHost = [];
  for (const u of urls) {
    try {
      const url = new URL(u);
      if (url.host.replace(/^www\./, "") === host) sameHost.push(url);
    } catch {
    }
  }
  const homeLocale = sameHost.some((u) => !LOCALE_PREFIX.test(u.pathname));
  const seen = /* @__PURE__ */ new Set();
  const pages = [];
  for (const url of sameHost) {
    const path = url.pathname.replace(/\/+$/, "").replace(/\.(md|mdx|html?)$/i, "") || "/";
    if (seen.has(path)) continue;
    seen.add(path);
    if (/\.(xml|pdf|jpg|jpeg|png|gif|svg|webp|zip|txt)$/i.test(path)) continue;
    if (/^\/(login|signin|sign-in|signup|sign-up|register|account|cart|checkout|search|tag|tags|category|categories|author|authors|page)(\/|$)/i.test(path)) continue;
    if (homeLocale && LOCALE_PREFIX.test(path)) continue;
    pages.push({ url: url.toString(), path, type: classifyPath(path) });
  }
  return pages;
}
function typeCounts(pages) {
  const out = {};
  for (const p of pages) out[p.type] = (out[p.type] ?? 0) + 1;
  return out;
}
async function readSite(input) {
  const domain = normalizeDomain(input);
  if (!domain) return { ok: false, domain: String(input), error: `"${input}" is not a domain.` };
  const home = await get(`https://${domain}/`);
  if (!home.ok) return { ok: false, domain, error: `Could not load https://${domain}/ (${home.error}).` };
  if (home.status !== 200) return { ok: false, domain, error: `https://${domain}/ answered HTTP ${home.status}${home.status === 403 || home.status === 503 ? " (likely a bot-protection layer)" : ""}.` };
  const html = home.text;
  const metas = startTags(html, "meta");
  const name = squash(metaContent(metas, "property", "og:site_name") ?? "").slice(0, 80) || brandFromDomain(domain);
  const types = /* @__PURE__ */ new Set();
  for (const block of rawElements(html, "script")) {
    if ((block.attrs.type ?? "").toLowerCase() !== "application/ld+json") continue;
    for (const m of block.body.matchAll(/"@type"\s*:\s*(\[[^\]]*\]|"[^"]+")/g)) for (const t of m[1].matchAll(/"([^"]+)"/g)) types.add(t[1].replace(/^https?:\/\/schema\.org\//i, ""));
  }
  const text = visibleText(html);
  const finalUrl = new URL(home.finalUrl);
  const host = finalUrl.host.replace(/^www\./, "");
  const urls = await sitemapUrls(finalUrl.origin);
  const pages = classifyUrls(urls, host);
  return {
    ok: true,
    domain,
    name,
    title: squash(decodeEntities(rawElements(html, "title")[0]?.body ?? "")).slice(0, 160),
    description: squash(metaContent(metas, "name", "description") ?? metaContent(metas, "property", "og:description") ?? "").slice(0, 300),
    h1: squash(elementTexts(html, ["h1"])[0] ?? "").slice(0, 200),
    opening: text.slice(0, 600),
    prices: pricesIn(text),
    schemaTypes: [...types].slice(0, 20),
    pages,
    counts: typeCounts(pages),
    sitemapFound: urls.length > 0
  };
}
function pageGaps(you, rivals) {
  const yourCounts = typeCounts(you.pages);
  const youSlugs = new Set([you.brand, you.domain.split(".")[0]].map((s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-")).filter(Boolean));
  const types = [];
  for (const type of GAP_TYPES) {
    const theirs = rivals.map((r) => ({ name: r.name, count: r.pages.filter((p) => p.type === type).length, examples: r.pages.filter((p) => p.type === type).slice(0, 3).map((p) => p.url) })).filter((r) => r.count > 0);
    if (!theirs.length) continue;
    const mine = yourCounts[type] ?? 0;
    const max = Math.max(...theirs.map((r) => r.count));
    if (mine === 0 || max >= 5 && mine * 4 <= max) types.push({ type, label: TYPE_LABEL[type], why: TYPE_WHY[type] ?? "", yours: mine, theirs });
  }
  types.sort((a, b) => Number(b.yours === 0) - Number(a.yours === 0) || Math.max(...b.theirs.map((t) => t.count)) - Math.max(...a.theirs.map((t) => t.count)));
  const aboutYou = [];
  const comparedBy = /* @__PURE__ */ new Map();
  for (const r of rivals) {
    for (const p of r.pages) {
      if (p.type !== "comparison" && p.type !== "alternatives") continue;
      const named = namedInPath(p.path);
      if (named.some((n) => youSlugs.has(n))) aboutYou.push({ rival: r.name, url: p.url, type: p.type });
      for (const n of named) {
        if (youSlugs.has(n) || n === r.domain.split(".")[0]) continue;
        if (!comparedBy.has(n)) comparedBy.set(n, /* @__PURE__ */ new Set());
        comparedBy.get(n).add(r.name);
      }
    }
  }
  const yourNamed = new Set(you.pages.filter((p) => p.type === "comparison" || p.type === "alternatives").flatMap((p) => namedInPath(p.path)));
  const compared = [...comparedBy.entries()].filter(([n]) => !yourNamed.has(n) && !GENERIC_SLUG.test(n)).map(([n, by]) => ({ product: n, by: [...by] })).sort((a, b) => b.by.length - a.by.length).slice(0, 15);
  const topicGaps = (type) => {
    const mine = new Set(you.pages.filter((p) => p.type === type).map((p) => slugWords(p.path)));
    const by = /* @__PURE__ */ new Map();
    for (const r of rivals) for (const p of r.pages.filter((x) => x.type === type && SEG(x.path).length >= 2)) {
      const w = slugWords(p.path);
      if (!w || mine.has(w)) continue;
      if (!by.has(w)) by.set(w, /* @__PURE__ */ new Set());
      by.get(w).add(r.name);
    }
    return [...by.entries()].map(([topic, s]) => ({ topic, by: [...s] })).sort((a, b) => b.by.length - a.by.length).slice(0, 15);
  };
  return { types, aboutYou, compared, topics: { integration: topicGaps("integration"), use_case: topicGaps("use_case") } };
}
var TYPE_LABEL, TYPE_WHY, SEG, slugWords, GENERIC_SLUG, GAP_TYPES;
var init_site = __esm({
  "src/site.mjs"() {
    init_html();
    init_http();
    init_llms();
    TYPE_LABEL = {
      pricing: "Pricing",
      comparison: "Comparison pages (X vs Y)",
      alternatives: "Alternatives pages",
      integration: "Integration pages",
      use_case: "Use case and industry pages",
      customers: "Customer stories",
      template: "Templates and free tools",
      feature: "Feature pages",
      docs: "Docs and help",
      post: "Blog posts and guides",
      other: "Other pages"
    };
    TYPE_WHY = {
      comparison: `AI answers to "X vs Y" and "is X better than Y" quote comparison pages, and the vendor's own page is often the one cited.`,
      alternatives: '"Alternatives to X" is one of the most common buyer questions; answers lean on pages titled that way.',
      integration: '"Does X work with Y" questions are answered from integration pages; without one the answer is a guess.',
      use_case: '"Best X for <team or industry>" answers pick tools whose pages name that team or industry.',
      customers: "Named customers with numbers are what answers use to back a recommendation.",
      template: "Free tools and templates earn links and citations that product pages do not.",
      pricing: "Answers quote prices; a pricing page with prices as text keeps them right.",
      feature: "One page per main feature lets an answer cite the exact capability.",
      docs: "Docs answer the detailed questions buyers ask before they switch.",
      post: "Posts answer the questions around the product, where most citations come from."
    };
    SEG = (path) => path.toLowerCase().split("/").filter(Boolean);
    slugWords = (path) => (SEG(path).slice(-1)[0] ?? "").replace(/\.[a-z]+$/, "").replace(/[-_]+/g, " ").trim();
    GENERIC_SLUG = /(^|-)(marketing|automation|software|tools?|platforms?|seo|geo|aeo|analytics|optimization|agenc(y|ies)|tracking|trackers?|monitoring|visibility|search|ai|apps?|solutions?|services?|companies|vendors?|providers?)$/;
    GAP_TYPES = /** @type {PageType[]} */
    ["comparison", "alternatives", "integration", "use_case", "customers", "template", "pricing", "feature", "docs", "post"];
  }
});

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
function fail(message) {
  process.stderr.write(`${message}
`);
  process.exitCode = 1;
}
var footer;
var init_args = __esm({
  "src/cli/args.mjs"() {
    footer = (campaign) => `
ShipCite runs this every week across ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and Grok, ships the fixes as pull requests and measures the lift: https://shipcite.com/?utm_source=github&utm_medium=cli&utm_campaign=${campaign}`;
  }
});

// src/cli/site.mjs
var site_exports = {};
__export(site_exports, {
  gaps: () => gaps,
  site: () => site
});
async function site(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || !positionals[0]) return void process.stdout.write(`${SITE_USAGE}
`);
  const s = await readSite(positionals[0]);
  if (!s.ok) return fail(s.error);
  if (flags.json) return void process.stdout.write(`${JSON.stringify(s, null, 2)}
`);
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
  process.stdout.write(`${out.join("\n")}
`);
}
async function gaps(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || positionals.length < 2) return void process.stdout.write(`${GAPS_USAGE}
`);
  const domains = positionals.map((d) => normalizeDomain(d));
  const bad = positionals.filter((_, i) => !domains[i]);
  if (bad.length) return fail(`Not a domain: ${bad.join(", ")}.`);
  const sites = await Promise.all(domains.map((d) => readSite(
    /** @type {string} */
    d
  )));
  const [you, ...rivals] = sites;
  if (!you.ok) return fail(`Your site: ${you.error}`);
  const okRivals = rivals.filter((r) => r.ok);
  const failed = rivals.filter((r) => !r.ok);
  if (!okRivals.length) return fail(`No competitor could be read: ${failed.map((f) => `${f.domain} (${f.error})`).join("; ")}`);
  const brand = typeof flags.brand === "string" ? flags.brand : you.name;
  const g = pageGaps({ domain: you.domain, brand, pages: you.pages }, okRivals.map((r) => ({ domain: r.domain, name: r.name, pages: r.pages })));
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ you: { domain: you.domain, counts: you.counts }, competitors: okRivals.map((r) => ({ domain: r.domain, name: r.name, counts: r.counts })), unreadable: failed, ...g }, null, 2)}
`);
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
  process.stdout.write(`${out.join("\n")}
`);
}
var SITE_USAGE, GAPS_USAGE, list;
var init_site2 = __esm({
  "src/cli/site.mjs"() {
    init_http();
    init_site();
    init_args();
    SITE_USAGE = `Usage: site <domain> [--json]

What the site says about itself (title, description, H1, the opening text, prices shown as text,
structured data types) and its sitemap pages by type: comparisons, alternatives, integrations, use
cases, customers, pricing, docs, posts.`;
    GAPS_USAGE = `Usage: gaps <your-domain> <competitor-domain>... [--brand "Name"] [--json]

The pages competitors publish and you do not: page types you have none of, competitor pages that
compare themselves with you, products they write comparison pages about, and the integrations and
use cases they have pages for. Reads every site's sitemap; no API keys.`;
    list = (items, n = 8) => items.slice(0, n).join(", ") + (items.length > n ? `, and ${items.length - n} more` : "");
  }
});

// src/answers.mjs
function splitSources(text) {
  const m = /^[ \t>#*_-]*(sources|references|citations|links)\b[*_ ]*:?[*_ ]*$/im.exec(text);
  if (!m || m.index < text.length * 0.3) return { body: text, sources: "" };
  return { body: text.slice(0, m.index), sources: text.slice(m.index) };
}
function urlsIn(text) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const m of text.matchAll(URL_RE)) {
    let u;
    try {
      u = new URL(m[0]);
    } catch {
      continue;
    }
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|ref$|fbclid$|gclid$|srsltid$)/i.test(k)) u.searchParams.delete(k);
    u.hash = "";
    const s = u.toString();
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}
function firstIndex(text, brand) {
  const hits = [];
  const exact = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(brand.name)}(?![\\p{L}\\p{N}])`, "u");
  const m = exact.exec(text);
  if (m) hits.push(m.index);
  for (const term of [brand.domain, ...brand.aliases ?? []].filter(Boolean)) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(String(term))}(?![\\p{L}\\p{N}])`, "iu");
    const t = re.exec(text);
    if (t) hits.push(t.index);
  }
  return hits.length ? Math.min(...hits) : -1;
}
function productCandidates(body) {
  const found = /* @__PURE__ */ new Set();
  const add = (raw) => {
    const s = raw.replace(/[*_`]/g, "").replace(/^\s*(?:[A-Za-z]|\d{1,2})[.)]\s+/, "").replace(/\s*\(.*\)\s*$/, "").replace(/[:.,;]+$/, "").trim();
    if (!s || s.length > 40 || !/^[A-Z0-9]/.test(s)) return;
    if ((s.match(/\(/g) ?? []).length !== (s.match(/\)/g) ?? []).length) return;
    const words = s.split(/\s+/);
    if (words.length > 4) return;
    if (words.slice(1).some((w) => /^[a-z]/.test(w) && !/[.\d]/.test(w))) return;
    if (/^(what|how|why|where|which|who|yes|no)\b/i.test(s)) return;
    if (NOT_PRODUCTS.has(s.toLowerCase())) return;
    if (/^(the|a|an|if|for|when|best|most|use|choose|go|start|avoid|skip|consider|try|pick)\b/i.test(s)) return;
    if (/^\d+([.,]\d+)?\s*(%|\$|€|£|users?|seats?|months?|days?)?$/i.test(s) || /^[$€£]/.test(s)) return;
    found.add(s);
  };
  for (const m of body.matchAll(/\*\*([^*\n]{1,60})\*\*/g)) for (const part of m[1].split(/\s+(?:or|and|\/)\s+|\s*\/\s*/)) add(part);
  for (const line of body.split("\n")) {
    const cells = /^\s*\|([^|]+)\|/.exec(line);
    if (cells && !/^[\s:-]+$/.test(cells[1])) add(cells[1]);
  }
  return [...found];
}
function scoreAnswer(a, brands) {
  const { body, sources } = splitSources(a.answer ?? "");
  const cited = [.../* @__PURE__ */ new Set([...a.cited ?? [], ...urlsIn(body), ...urlsIn(sources)])];
  const named = brands.map((b) => ({ name: b.name, at: firstIndex(body, b) })).filter((x) => x.at >= 0).sort((x, y) => x.at - y.at).map((x, i) => ({ name: x.name, position: i + 1 }));
  const known = new Set(brands.flatMap((b) => [b.name, ...b.aliases ?? []].map((s) => s.toLowerCase())));
  return {
    question: a.question,
    engine: a.engine,
    n: a.n,
    named,
    cited: brands.map((b) => ({ name: b.name, urls: cited.filter((u) => onDomain(u, b.domain)) })).filter((x) => x.urls.length),
    read: brands.map((b) => ({ name: b.name, urls: (a.read ?? []).map((r) => r.url).filter((u) => onDomain(u, b.domain)) })).filter((x) => x.urls.length),
    citedUrls: cited,
    readUrls: (a.read ?? []).map((r) => r.url),
    // Leave out tracked products and their plans or editions ("Peec AI Starter", "Otterly.AI Lite").
    others: productCandidates(body).filter((n) => {
      const l = n.toLowerCase();
      return ![...known].some((k) => l === k || l.startsWith(`${k} `) || l.startsWith(`${k}.`));
    }),
    error: a.error
  };
}
function summarize(answers, brands) {
  const ok = answers.filter((a) => !a.error && (a.answer ?? "").trim());
  const scored = ok.map((a) => scoreAnswer(a, brands));
  const you = brands.find((b) => b.you);
  const perBrand = brands.map((b) => {
    const named = scored.filter((s) => s.named.some((x) => x.name === b.name));
    const positions = named.map((s) => s.named.find((x) => x.name === b.name)?.position ?? 0);
    const citedIn = scored.filter((s) => s.cited.some((c) => c.name === b.name));
    const readIn = scored.filter((s) => s.read.some((c) => c.name === b.name));
    return {
      name: b.name,
      you: Boolean(b.you),
      named: named.length,
      namedPct: pct(named.length, scored.length),
      first: scored.filter((s) => s.named[0]?.name === b.name).length,
      avgPosition: positions.length ? Math.round(positions.reduce((x, y) => x + y, 0) / positions.length * 10) / 10 : null,
      cited: citedIn.length,
      read: readIn.length,
      citedPages: [...new Set(citedIn.flatMap((s) => s.cited.find((c) => c.name === b.name)?.urls ?? []))].slice(0, 10)
    };
  });
  perBrand.sort((x, y) => y.named - x.named || y.first - x.first || Number(y.you) - Number(x.you));
  const loses = you ? scored.filter((s) => !s.named.some((x) => x.name === you.name) && s.named.length > 0).map((s) => ({ n: s.n, question: s.question, engine: s.engine, named: s.named.map((x) => x.name), citedDomains: [...new Set(s.citedUrls.map(hostOf))].slice(0, 8), citedUrls: s.citedUrls.slice(0, 12) })) : [];
  const behind = you ? scored.filter((s) => {
    const mine = s.named.find((x) => x.name === you.name);
    return mine && mine.position > 1;
  }).map((s) => ({ n: s.n, question: s.question, engine: s.engine, ahead: s.named.filter((x) => x.position < (s.named.find((y) => y.name === you.name)?.position ?? 0)).map((x) => x.name) })) : [];
  const open = scored.filter((s) => s.named.length === 0).map((s) => ({ n: s.n, question: s.question, engine: s.engine, others: s.others.slice(0, 6) }));
  const domainCount = /* @__PURE__ */ new Map();
  for (const s of scored) for (const h of new Set(s.citedUrls.map(hostOf).filter(Boolean))) domainCount.set(h, (domainCount.get(h) ?? 0) + 1);
  const citedDomains = [...domainCount.entries()].map(([domain, answersCiting]) => ({ domain, answers: answersCiting })).sort((a, b) => b.answers - a.answers).slice(0, 20);
  const otherCount = /* @__PURE__ */ new Map();
  for (const s of scored) for (const n of new Set(s.others)) otherCount.set(n, (otherCount.get(n) ?? 0) + 1);
  const others = [...otherCount.entries()].filter(([, c]) => c >= 2).map(([name, count]) => ({ name, answers: count })).sort((a, b) => b.answers - a.answers).slice(0, 15);
  const engines = {};
  for (const s of scored) engines[s.engine] = (engines[s.engine] ?? 0) + 1;
  return { answers: scored.length, failed: answers.length - ok.length, engines, brands: perBrand, loses, behind, open, citedDomains, others, steadiness: steadiness(scored, brands), scored };
}
function steadiness(scored, brands) {
  const groups = /* @__PURE__ */ new Map();
  for (const s of scored) {
    const k = `${s.engine}|${s.n ?? s.question}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  const repeated = [...groups.values()].filter((g) => g.length > 1);
  if (!repeated.length) return [];
  return brands.map((b) => {
    let always = 0;
    let sometimes = 0;
    let never = 0;
    for (const g of repeated) {
      const hits = g.filter((s) => s.named.some((x) => x.name === b.name)).length;
      if (hits === g.length) always++;
      else if (hits > 0) sometimes++;
      else never++;
    }
    return { name: b.name, you: Boolean(b.you), always, sometimes, never, questions: repeated.length };
  });
}
function parseStream(text) {
  const out = { answer: "", searches: [], read: [], cited: [] };
  const seen = /* @__PURE__ */ new Set();
  let lastText = "";
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type === "system" && o.subtype === "init") out.model = o.model;
    if (o.type === "assistant") {
      for (const c of o.message?.content ?? []) {
        if (c.type === "tool_use" && /websearch/i.test(c.name ?? "") && c.input?.query) out.searches.push(String(c.input.query));
        if (c.type === "text" && c.text?.trim()) lastText = c.text;
      }
    }
    if (o.type === "user") {
      for (const c of o.message?.content ?? []) {
        if (c?.type !== "tool_result") continue;
        const body = typeof c.content === "string" ? c.content : JSON.stringify(c.content ?? "");
        for (const m of body.matchAll(/\\?"title\\?"\s*:\s*\\?"((?:[^"\\]|\\.)*?)\\?"\s*,\s*\\?"url\\?"\s*:\s*\\?"(https?:[^"\\]+)/g)) {
          if (seen.has(m[2])) continue;
          seen.add(m[2]);
          out.read.push({ title: m[1].replace(/\\+"/g, '"').slice(0, 200), url: m[2] });
        }
      }
    }
    if (o.type === "result") {
      if (typeof o.result === "string" && o.result.trim()) lastText = o.result;
      if (typeof o.total_cost_usd === "number") out.costUsd = o.total_cost_usd;
      if (o.is_error) out.error = typeof o.result === "string" && o.result ? o.result.slice(0, 300) : "the engine returned an error";
    }
  }
  out.answer = lastText.trim();
  out.cited = urlsIn(out.answer);
  if (!out.answer && !out.error) out.error = "no answer came back";
  return out;
}
function byEngine(summary, name) {
  const out = {};
  for (const s of summary.scored) {
    out[s.engine] ??= { named: 0, answers: 0 };
    out[s.engine].answers++;
    if (s.named.some((x) => x.name === name)) out[s.engine].named++;
  }
  return out;
}
function compareRuns(before, after) {
  return after.brands.map((b) => {
    const was = before.brands.find((x) => x.name === b.name);
    return {
      name: b.name,
      you: b.you,
      namedPct: b.namedPct,
      namedDelta: was ? b.namedPct - was.namedPct : null,
      first: b.first,
      firstDelta: was ? b.first - was.first : null,
      cited: b.cited,
      citedDelta: was ? b.cited - was.cited : null
    };
  });
}
var URL_RE, hostOf, onDomain, escapeRe, NOT_PRODUCTS, pct;
var init_answers = __esm({
  "src/answers.mjs"() {
    URL_RE = /https?:\/\/[^\s<>()[\]"'`]+[^\s<>()[\]"'`.,;:!?*]/g;
    hostOf = (url) => {
      try {
        return new URL(url).host.toLowerCase().replace(/^www\./, "");
      } catch {
        return "";
      }
    };
    onDomain = (url, domain) => {
      if (!domain) return false;
      const h = hostOf(url);
      const d = domain.toLowerCase().replace(/^www\./, "");
      return h === d || h.endsWith(`.${d}`);
    };
    escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    NOT_PRODUCTS = new Set(
      "quick picks|why|pick|best for|bottom line|summary|verdict|pros|cons|price|pricing|cost|features|note|tip|recommendation|recommendations|my recommendation|short answer|tl;dr|tldr|overview|conclusion|key features|best overall|best value|free|paid|yes|no|caveat|caveats|example|if your team|if you|option|options|alternatives|considerations|budget|setup|support|ai|email|chat|slack|teams|b2b|b2c|saas|crm|api|sla|slas|faq|step|steps|today|important|warning|tool|tools|platform|software|app|best pick|top pick|winner|runner-up|honorable mention".split("|")
    );
    pct = (x, n) => n ? Math.round(x / n * 100) : 0;
  }
});

// src/ask.mjs
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
async function askClaude(question, opts = {}) {
  const { model, timeoutMs = 24e4, bin = process.env.SHIPCITE_CLAUDE_BIN || "claude" } = opts;
  const cwd = await mkdtemp(join(tmpdir(), "shipcite-ask-"));
  const args = [
    "-p",
    question,
    "--safe-mode",
    "--tools",
    "WebSearch",
    "--allowedTools",
    "WebSearch",
    "--no-session-persistence",
    "--permission-prompts",
    "none",
    "--system-prompt",
    ASSISTANT_PROMPT,
    "--output-format",
    "stream-json",
    "--verbose",
    ...model ? ["--model", model] : []
  ];
  const askedAt = (/* @__PURE__ */ new Date()).toISOString();
  try {
    const { stdout, stderr, code, error } = await run(bin, args, cwd, timeoutMs);
    if (error) return { question, engine: "claude", answer: "", searches: [], read: [], cited: [], askedAt, error };
    const parsed = parseStream(stdout);
    if (!parsed.answer && code !== 0) parsed.error = (stderr.trim().split("\n").slice(-3).join(" ") || `claude exited with code ${code}`).slice(0, 300);
    return { question, engine: "claude", askedAt, ...parsed };
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {
    });
  }
}
function run(bin, args, cwd, timeoutMs) {
  return new Promise((resolve2) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(bin, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: "shipcite-ask" } });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish({ stdout, stderr, code: null, error: `no answer within ${Math.round(timeoutMs / 1e3)}s` });
    }, timeoutMs);
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve2(r);
    };
    child.stdout.on("data", (d) => stdout += d);
    child.stderr.on("data", (d) => stderr += d);
    child.on("error", (err) => {
      const code = (
        /** @type {NodeJS.ErrnoException} */
        err.code
      );
      finish({ stdout, stderr, code: null, error: code === "ENOENT" ? `"${bin}" was not found. Install Claude Code (https://claude.com/claude-code) and sign in, or answer the questions by hand with the paste pack.` : err.message });
    });
    child.on("close", (code) => finish({ stdout, stderr, code }));
  });
}
async function askAll(questions, opts = {}) {
  const { concurrency = 3, onAnswer } = opts;
  const out = new Array(questions.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < questions.length) {
      const i = next++;
      const a = { ...await askClaude(questions[i], opts), n: i + 1 };
      out[i] = a;
      done++;
      onAnswer?.(a, done, questions.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, questions.length)) }, worker));
  return out;
}
var ASSISTANT_PROMPT;
var init_ask = __esm({
  "src/ask.mjs"() {
    init_answers();
    ASSISTANT_PROMPT = "You are a helpful assistant in a chat app. Answer the person's question the way you normally would, with specific products and a clear recommendation when they ask for one. Search the web when current information helps. After the answer, list the URLs you relied on under a line that says Sources:";
  }
});

// src/gsc.mjs
function expectedCtr(position) {
  if (position <= 0) return 0;
  const curve = [0.28, 0.157, 0.11, 0.08, 0.072, 0.051, 0.04, 0.032, 0.028, 0.025];
  if (position <= 10) return curve[Math.max(0, Math.round(position) - 1)];
  if (position <= 20) return 0.012;
  return 4e-3;
}
function isBrandQuery(query, brandName, domain) {
  const squash2 = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const q = squash2(query);
  const brand = squash2(brandName ?? "");
  const root = squash2((domain ?? "").replace(/^www\./, "").split(".")[0] ?? "");
  return brand.length >= 3 && q.includes(brand) || root.length >= 3 && q.includes(root);
}
function findOpportunities(rows, brand = {}) {
  const byQuery = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const key = r.query.trim().toLowerCase();
    if (!key) continue;
    const agg = byQuery.get(key) ?? { query: r.query.trim(), impressions: 0, clicks: 0, pages: [] };
    agg.impressions += r.impressions;
    agg.clicks += r.clicks;
    agg.pages.push(r);
    byQuery.set(key, agg);
  }
  const out = [];
  for (const q of byQuery.values()) {
    q.pages.sort((a, b) => b.impressions - a.impressions || a.position - b.position);
    const best = q.pages[0];
    const isBrand = isBrandQuery(q.query, brand.brandName, brand.domain);
    const ctr = q.impressions > 0 ? q.clicks / q.impressions : 0;
    const base = { query: q.query, page: best.page ?? null, pages: q.pages.map((p) => p.page).filter(Boolean), impressions: q.impressions, clicks: q.clicks, ctr };
    const sharers = q.pages.filter((p) => p.page && p.impressions / q.impressions >= RULES.split.minShare && p.position <= RULES.split.maxPosition);
    if (sharers.length >= 2 && q.impressions >= RULES.split.minImpressions) {
      const top = Math.min(...sharers.map((p) => p.position));
      const extra = gain(q.impressions, top, q.clicks);
      if (extra > 0) {
        out.push({ ...base, kind: "split", position: top, extraClicks: extra, targetPosition: Math.round(top) });
        continue;
      }
    }
    if (isBrand) continue;
    const position = best.position;
    if (position <= RULES.title.maxPosition && q.impressions >= RULES.title.minImpressions && ctr < expectedCtr(position) * RULES.title.ctrShare) {
      out.push({ ...base, kind: "title", position, extraClicks: gain(q.impressions, position, q.clicks), targetPosition: Math.round(position) });
      continue;
    }
    if (position > RULES.pageOne.from && position <= RULES.pageOne.to && q.impressions >= RULES.pageOne.minImpressions) {
      const target = position <= 10.5 ? 3 : 8;
      const extra = gain(q.impressions, target, q.clicks);
      if (extra > 0) out.push({ ...base, kind: "page_one", position, extraClicks: extra, targetPosition: target });
      continue;
    }
    if (position > RULES.newPage.minPosition && q.impressions >= RULES.newPage.minImpressions) {
      const extra = gain(q.impressions, RULES.newPage.targetPosition, q.clicks);
      if (extra > 0) out.push({ ...base, kind: "new_page", position, extraClicks: extra, targetPosition: RULES.newPage.targetPosition });
    }
  }
  return out.sort((a, b) => b.extraClicks - a.extraClicks || b.impressions - a.impressions);
}
function parseCsv(text) {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = [",", "	", ";"].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
function num(raw) {
  const s = String(raw ?? "").trim().replace(/%$/, "");
  if (!s) return 0;
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ""));
  return Number(s.replace(",", ".")) || 0;
}
function readRows(text, filename = "") {
  const trimmed = text.trim();
  if (/\.json$/i.test(filename) || trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const data = JSON.parse(trimmed);
    const list2 = Array.isArray(data) ? data : Array.isArray(data.rows) ? data.rows : null;
    if (!list2) throw new Error("JSON input must be an array of rows or an object with a rows array.");
    return list2.map((r) => {
      const keys = Array.isArray(r.keys) ? r.keys : null;
      return { query: String(r.query ?? keys?.[0] ?? ""), page: r.page ?? keys?.[1] ?? null, clicks: num(r.clicks), impressions: num(r.impressions), position: num(r.position) };
    }).filter((r) => r.query);
  }
  const rows = parseCsv(text);
  const header = (rows[0] ?? []).map((h) => h.trim());
  const col = (name) => header.findIndex((h) => HEADERS[name].test(h));
  const idx = { query: col("query"), page: col("page"), clicks: col("clicks"), impressions: col("impressions"), position: col("position") };
  if (idx.query < 0 || idx.impressions < 0 || idx.position < 0) {
    throw new Error(`Could not find query, impressions and position columns in the header: ${header.join(", ")}. Use the Queries.csv file from the Search Console export.`);
  }
  return rows.slice(1).map((r) => ({ query: (r[idx.query] ?? "").trim(), page: idx.page >= 0 ? (r[idx.page] ?? "").trim() || null : null, clicks: idx.clicks >= 0 ? num(r[idx.clicks]) : 0, impressions: num(r[idx.impressions]), position: num(r[idx.position]) })).filter((r) => r.query);
}
var RULES, KIND_LABEL, KIND_ACTION, gain, HEADERS;
var init_gsc = __esm({
  "src/gsc.mjs"() {
    RULES = {
      /** Ranks between these positions with enough impressions: moving to #3 (from page 1) or #8 (from page 2) is the estimate. */
      pageOne: { from: 3.5, to: 20.5, minImpressions: 50 },
      /** Ranks in the top 5 but gets under half the usual click-through rate for its position. */
      title: { maxPosition: 5.5, minImpressions: 100, ctrShare: 0.5 },
      /** Shows up, but the best page ranks below 20: a page written for the search would compete. */
      newPage: { minPosition: 20.5, minImpressions: 30, targetPosition: 8 },
      /** Two or more pages each take this share of the search's impressions. */
      split: { minShare: 0.2, minImpressions: 100, maxPosition: 30 }
    };
    KIND_LABEL = {
      split: "Two pages compete",
      title: "Ranks well, few clicks",
      page_one: "Close to the top",
      new_page: "Needs its own page"
    };
    KIND_ACTION = {
      split: "Pick one page for this search: merge the other into it or point it there with a canonical, and link to the winner with the search words.",
      title: "Rewrite the title and meta description so they answer the search directly (people see the result and skip it).",
      page_one: "Strengthen the page for this search: answer it in the first paragraph, add the missing subtopics, and link to it from related pages.",
      new_page: "Write a page aimed at this search; nothing on the site answers it well yet."
    };
    gain = (impressions, position, clicks) => Math.max(0, Math.round(impressions * expectedCtr(position) - clicks));
    HEADERS = {
      query: /^(top )?(queries|query|search query|suchanfragen|requêtes|consultas|keyword)$/i,
      page: /^(top )?(pages?|url|landing page|seiten)$/i,
      clicks: /^(clicks|klicks|clics|cliques)$/i,
      impressions: /^(impressions|impressionen|impresiones|impressões)$/i,
      position: /^(position|avg\.? position|average position|posición|posição)$/i
    };
  }
});

// src/lift.mjs
function pageKey(url) {
  try {
    const u = new URL(url);
    return `${u.host.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return String(url).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  }
}
function readPageRows(text, filename = "") {
  const trimmed = text.trim();
  if (/\.json$/i.test(filename) || trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const data = JSON.parse(trimmed);
    const list2 = Array.isArray(data) ? data : Array.isArray(data.rows) ? data.rows : null;
    if (!list2) throw new Error("JSON input must be an array of rows or an object with a rows array.");
    return list2.map((r) => ({ page: String(r.page ?? (Array.isArray(r.keys) ? r.keys[0] : "") ?? ""), clicks: num(r.clicks), impressions: num(r.impressions) })).filter((r) => r.page);
  }
  const rows = parseCsv(text);
  const header = (rows[0] ?? []).map((h) => h.trim());
  const col = (name) => header.findIndex((h) => HEADERS[name].test(h));
  const page = col("page");
  const clicks = col("clicks");
  const impressions = col("impressions");
  if (page < 0 || clicks < 0) throw new Error(`Could not find page and clicks columns in: ${header.join(", ")}. Use the Pages.csv file from the Search Console Performance export.`);
  return rows.slice(1).map((r) => ({ page: (r[page] ?? "").trim(), clicks: num(r[clicks]), impressions: impressions >= 0 ? num(r[impressions]) : 0 })).filter((r) => r.page);
}
function measureLift(before, after, changed) {
  const b = sumBy(before);
  const a = sumBy(after);
  const changedKeys = new Set(changed.map(pageKey));
  let controlBefore = 0;
  let controlAfter = 0;
  let controlPages = 0;
  for (const k of /* @__PURE__ */ new Set([...b.keys(), ...a.keys()])) {
    if (changedKeys.has(k)) continue;
    controlPages++;
    controlBefore += b.get(k)?.clicks ?? 0;
    controlAfter += a.get(k)?.clicks ?? 0;
  }
  const notes = [];
  const ratio = controlBefore >= MIN_CONTROL ? controlAfter / controlBefore : null;
  if (ratio === null) notes.push(`The pages you did not change had ${controlBefore} clicks before (under ${MIN_CONTROL}), too few to say what "normal" was. The numbers below compare before and after only.`);
  const pages = [...changedKeys].map((k) => {
    const bc = b.get(k)?.clicks ?? 0;
    const ac = a.get(k)?.clicks ?? 0;
    const expected = ratio === null ? bc : bc * ratio;
    const lift2 = ac - expected;
    return {
      page: k,
      before: bc,
      after: ac,
      expected: Math.round(expected * 10) / 10,
      lift: Math.round(lift2 * 10) / 10,
      liftPct: bc > 0 && expected > 0 ? Math.round(lift2 / expected * 1e3) / 10 : null,
      isNew: bc === 0,
      readable: bc + ac >= MIN_CLICKS,
      inData: b.has(k) || a.has(k)
    };
  });
  const missing = pages.filter((p) => !p.inData).map((p) => p.page);
  if (missing.length) notes.push(`Not in either export (check the URL, or the page has no clicks yet): ${missing.join(", ")}.`);
  if (pages.some((p) => p.inData && !p.readable)) notes.push(`Pages with fewer than ${MIN_CLICKS} clicks across both periods are shown but too small to call.`);
  const tb = pages.reduce((s, p) => s + p.before, 0);
  const ta = pages.reduce((s, p) => s + p.after, 0);
  const te = pages.reduce((s, p) => s + p.expected, 0);
  const total = { before: tb, after: ta, expected: Math.round(te * 10) / 10, lift: Math.round((ta - te) * 10) / 10, liftPct: te > 0 ? Math.round((ta - te) / te * 1e3) / 10 : null };
  const controlChangePct = ratio === null ? null : Math.round((ratio - 1) * 1e3) / 10;
  let verdict = "too_small";
  if (tb + ta >= MIN_CLICKS && ratio !== null) verdict = total.liftPct === null ? ta > 0 ? "new_clicks" : "too_small" : total.liftPct >= 10 ? "lift" : total.liftPct <= -10 ? "decline" : "no_change";
  return { controlPages, controlBefore, controlAfter, controlChangePct, pages: pages.sort((x, y) => y.lift - x.lift), total, verdict, notes };
}
var sumBy, MIN_CLICKS, MIN_CONTROL, VERDICT;
var init_lift = __esm({
  "src/lift.mjs"() {
    init_gsc();
    sumBy = (rows) => {
      const m = /* @__PURE__ */ new Map();
      for (const r of rows) {
        const k = pageKey(r.page);
        const was = m.get(k) ?? { clicks: 0, impressions: 0 };
        m.set(k, { clicks: was.clicks + r.clicks, impressions: was.impressions + r.impressions });
      }
      return m;
    };
    MIN_CLICKS = 30;
    MIN_CONTROL = 100;
    VERDICT = {
      lift: "The changed pages beat the pages you did not change.",
      decline: "The changed pages did worse than the pages you did not change.",
      no_change: "The changed pages moved like the rest of the site (within \xB110%).",
      new_clicks: "The changed pages are new: every click they get is new.",
      too_small: "Too few clicks to tell yet. Wait for more data, or measure a longer window."
    };
  }
});

// src/report.mjs
function renderReport(s, meta) {
  const me = s.brands.find((b) => b.you);
  const out = [];
  const engines = Object.entries(s.engines).map(([e, n]) => `${engineName(e)} ${n}`).join(", ");
  const asked = new Set(s.scored.map((x) => x.n ?? x.question)).size || meta.questions.length;
  out.push(`# Who AI recommends: ${meta.brand}`, "", `Run ${meta.run}: ${s.answers} answer${s.answers === 1 ? "" : "s"} to ${asked} buyer question${asked === 1 ? "" : "s"} (${engines || "none"}).${s.failed ? ` ${s.failed} failed.` : ""}`, "");
  if (me) {
    const leader = s.brands.find((b) => !b.you && b.named > 0);
    let line = `**${me.name} is named in ${me.named} of ${s.answers} answers (${me.namedPct}%)**, first in ${me.first}`;
    line += me.avgPosition !== null ? `, at position ${me.avgPosition} on average` : "";
    line += `, and its site is cited in ${me.cited}.`;
    if (leader && leader.named > me.named) line += ` ${leader.name} is named in ${leader.named} (${leader.namedPct}%).`;
    out.push(line, "");
  }
  out.push("| Product | Named | First | Avg position | Site cited | Site read |", "|---|---|---|---|---|---|");
  for (const b of s.brands) out.push(`| ${b.you ? `**${b.name}** (you)` : b.name} | ${b.named} (${b.namedPct}%) | ${b.first} | ${b.avgPosition ?? "\u2013"} | ${b.cited} | ${b.read} |`);
  out.push("", "Named: the answer names the product. First: named before every other tracked product. Site cited: the answer links to the product's site. Site read: the product's site came back in the engine's own web search for that question.", "");
  if (s.steadiness?.length) {
    out.push("## How steady the answers are", "", `${s.steadiness[0].questions === 1 ? "1 question was" : `${s.steadiness[0].questions} questions were`} asked more than once. "Sometimes" means the product was named in some askings and not others: treat those as open, not won.`, "");
    out.push("| Product | Every time | Sometimes | Never |", "|---|---|---|---|");
    for (const t of s.steadiness.filter((x) => x.always + x.sometimes > 0 || x.you)) out.push(`| ${t.you ? `**${t.name}** (you)` : t.name} | ${t.always} | ${t.sometimes} | ${t.never} |`);
    out.push("");
  }
  if (me && Object.keys(s.engines).length > 1) {
    out.push("## By engine", "");
    for (const [e, v] of Object.entries(byEngine(s, me.name))) out.push(`- ${engineName(e)}: ${me.name} named in ${v.named} of ${v.answers}`);
    out.push("");
  }
  if (s.loses.length) {
    out.push(`## Questions where a competitor is named and ${meta.brand} is not`, "");
    for (const l of s.loses) {
      out.push(`[${l.n}] ${l.question} (${engineName(l.engine)})`, `    Named: ${l.named.join(", ")}`);
      if (l.citedDomains.length) out.push(`    Sources the answer used: ${l.citedDomains.join(", ")}`);
    }
    out.push("");
  }
  if (s.behind.length) {
    out.push(`## Questions where ${meta.brand} is named after a competitor`, "");
    for (const l of s.behind) out.push(`[${l.n}] ${l.question} (${engineName(l.engine)}): after ${l.ahead.join(", ")}`);
    out.push("");
  }
  if (s.open.length) {
    out.push("## Questions where no tracked product is named", "");
    for (const o of s.open) out.push(`[${o.n}] ${o.question}${o.others.length ? ` (names instead: ${o.others.join(", ")})` : ""}`);
    out.push("");
  }
  if (s.citedDomains.length) {
    out.push("## Sites the answers cite most", "", "Getting your product onto these pages (lists, reviews, comparisons, threads) is how you get into the answers that cite them.", "");
    for (const d of s.citedDomains.slice(0, 12)) out.push(`- ${d.domain}: ${d.answers} answer${d.answers === 1 ? "" : "s"}`);
    out.push("");
  }
  if (me?.citedPages.length) out.push(`## ${me.name} pages the answers cite`, "", ...me.citedPages.map((u) => `- ${u}`), "");
  if (s.others.length) {
    out.push("## Other names in the answers", "", "These look like products and appear in two or more answers. If any is a competitor, add it to `competitors` in .shipcite/config.json and run `score` again.", "");
    out.push(s.others.map((o) => `${o.name} (${o.answers})`).join(", "), "");
  }
  return out.join("\n");
}
function renderPastePack(questions, run2) {
  const out = [
    "# Paste pack",
    "",
    "Ask each question in a fresh chat (signed out or in a private window keeps your history out of it), then save the full answer, links included, as a file:",
    "",
    `    .shipcite/runs/${run2}/manual/<engine>-<number>.md`,
    "",
    "Engines: chatgpt, perplexity, gemini, google-ai, copilot, grok. Example: `manual/chatgpt-03.md` is ChatGPT's answer to question 3. Then run `score` to fold them into the report.",
    ""
  ];
  questions.forEach((q, i) => out.push(`${String(i + 1).padStart(2, "0")}. ${q}`));
  return `${out.join("\n")}
`;
}
function renderComparison(rows, before, after) {
  const sign = (n, unit = "") => n === null ? "new" : n > 0 ? `+${n}${unit}` : `${n}${unit}`;
  const out = [`# ${before} \u2192 ${after}`, "", "| Product | Named | Change | First | Change | Site cited | Change |", "|---|---|---|---|---|---|---|"];
  for (const r of rows) out.push(`| ${r.you ? `**${r.name}** (you)` : r.name} | ${r.namedPct}% | ${sign(r.namedDelta, " pt")} | ${r.first} | ${sign(r.firstDelta)} | ${r.cited} | ${sign(r.citedDelta)} |`);
  out.push("", "AI answers vary from one asking to the next. A change of a point or two on ten questions is noise; ask the same questions again before reading much into it.");
  return out.join("\n");
}
var ENGINE, engineName;
var init_report = __esm({
  "src/report.mjs"() {
    init_answers();
    ENGINE = { claude: "Claude (web search)", chatgpt: "ChatGPT", perplexity: "Perplexity", gemini: "Gemini", "google-ai": "Google AI Mode", copilot: "Copilot", grok: "Grok" };
    engineName = (e) => ENGINE[e] ?? e;
  }
});

// src/store.mjs
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join as join2 } from "node:path";
function validateConfig(c) {
  const errors = [];
  if (!c || typeof c !== "object") return ["config.json must be a JSON object."];
  if (typeof c.domain !== "string" || !c.domain) errors.push('"domain" is missing (yoursite.com).');
  if (typeof c.brand !== "string" || !c.brand) errors.push('"brand" is missing (the product name as people write it).');
  if (!Array.isArray(c.competitors)) errors.push('"competitors" must be a list of { "name", "domain" }.');
  else c.competitors.forEach((x, i) => typeof x?.name !== "string" && errors.push(`competitors[${i}] has no "name".`));
  if (!Array.isArray(c.questions) || !c.questions.length) errors.push('"questions" must list the buyer questions to ask.');
  else if (c.questions.some((q) => typeof q !== "string" || !q.trim())) errors.push('"questions" must be strings.');
  return errors;
}
function brandsOf(c) {
  return [{ name: c.brand, domain: c.domain, aliases: c.aliases ?? [], you: true }, ...c.competitors.map((x) => ({ name: x.name, domain: x.domain, aliases: x.aliases ?? [] }))];
}
async function readConfig(root = ".") {
  const path = join2(root, DIR, "config.json");
  let raw;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    throw new Error(`No ${path}. Run /shipcite in Claude Code to set it up, or write it by hand: { "domain", "brand", "competitors": [{ "name", "domain" }], "questions": [] }.`);
  }
  let c;
  try {
    c = JSON.parse(raw);
  } catch (err) {
    throw new Error(`${path} is not valid JSON: ${err instanceof Error ? err.message : err}`);
  }
  const errors = validateConfig(c);
  if (errors.length) throw new Error(`${path}: ${errors.join(" ")}`);
  return (
    /** @type {Config} */
    c
  );
}
async function listRuns(root = ".") {
  try {
    return (await readdir(join2(root, DIR, "runs"), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
}
async function saveAnswer(root, run2, a) {
  const dir = join2(root, DIR, "runs", run2, "answers");
  await mkdir(dir, { recursive: true });
  const sample = a.sample && a.sample > 1 ? `-s${a.sample}` : "";
  await writeFile(join2(dir, `${a.engine}-${String(a.n).padStart(2, "0")}${sample}.json`), `${JSON.stringify(a, null, 2)}
`);
}
async function loadRun(root, run2, questions) {
  const base = join2(root, DIR, "runs", run2);
  const out = [];
  for (const f of (await readdir(join2(base, "answers")).catch(() => [])).filter((x) => x.endsWith(".json")).sort()) {
    out.push(JSON.parse(await readFile(join2(base, "answers", f), "utf8")));
  }
  for (const f of (await readdir(join2(base, "manual")).catch(() => [])).sort()) {
    const m = /^([a-z0-9]+(?:-[a-z]+)*)-(\d+)\.(md|txt)$/i.exec(f);
    if (!m) continue;
    const n = Number(m[2]);
    const text = (await readFile(join2(base, "manual", f), "utf8")).trim();
    if (!text) continue;
    out.push({ question: questions[n - 1] ?? `Question ${n}`, engine: m[1].toLowerCase(), answer: text, searches: [], read: [], cited: urlsIn(text), n });
  }
  return out;
}
async function writeRunFile(root, run2, name, content) {
  const dir = join2(root, DIR, "runs", run2);
  await mkdir(dir, { recursive: true });
  await writeFile(join2(dir, name), content);
}
async function readChanges(root = ".") {
  try {
    const c = JSON.parse(await readFile(join2(root, DIR, "changes.json"), "utf8"));
    return Array.isArray(c) ? c : Array.isArray(c.changes) ? c.changes : [];
  } catch {
    return [];
  }
}
var DIR, stamp;
var init_store = __esm({
  "src/store.mjs"() {
    init_answers();
    DIR = ".shipcite";
    stamp = (d = /* @__PURE__ */ new Date()) => d.toISOString().slice(0, 16).replace(/:/g, "");
  }
});

// src/cli/answers.mjs
var answers_exports = {};
__export(answers_exports, {
  ask: () => ask,
  compare: () => compare,
  lift: () => lift,
  pastePack: () => pastePack,
  score: () => score
});
import { readFile as readFile2 } from "node:fs/promises";
import { basename, join as join3 } from "node:path";
async function scoreRun(root, run2, config) {
  const answers = await loadRun(root, run2, config.questions);
  if (!answers.length) throw new Error(`No answers in ${join3(DIR, "runs", run2)}.`);
  const s = summarize(answers, brandsOf(config));
  const { scored, ...rest } = s;
  await writeRunFile(root, run2, "summary.json", `${JSON.stringify({ run: run2, brand: config.brand, questions: config.questions, ...rest, answersScored: scored }, null, 2)}
`);
  const report = renderReport(s, { brand: config.brand, run: run2, questions: config.questions });
  await writeRunFile(root, run2, "report.md", `${report}
`);
  return { s, report };
}
async function ask(argv) {
  const { flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write(`${ASK_USAGE}
`);
  let config;
  try {
    config = await readConfig(".");
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const only = typeof flags.only === "string" ? new Set(flags.only.split(",").map((x) => Number(x.trim())).filter((x) => x > 0)) : null;
  const samples = Math.min(5, Math.max(1, Number(flags.samples) || 1));
  const picked = config.questions.map((q, i) => ({ q, n: i + 1 })).filter((x) => !only || only.has(x.n)).flatMap((x) => Array.from({ length: samples }, (_, k) => ({ ...x, sample: k + 1 })));
  if (!picked.length) return fail("No question matches --only.");
  const run2 = typeof flags.run === "string" ? flags.run : stamp();
  const model = typeof flags.model === "string" ? flags.model : void 0;
  process.stderr.write(`Asking Claude ${picked.length / samples} question${picked.length / samples === 1 ? "" : "s"}${samples > 1 ? ` ${samples} times each` : ""} (about ${Math.ceil(picked.length * 30 / Math.max(1, Number(flags.concurrency) || 3) / 60)} min)\u2026
`);
  let failed = 0;
  let cost = 0;
  const answers = await askAll(
    picked.map((x) => x.q),
    {
      concurrency: Math.min(5, Math.max(1, Number(flags.concurrency) || 3)),
      model,
      onAnswer: (a, done, total) => {
        if (a.error) failed++;
        cost += a.costUsd ?? 0;
        process.stderr.write(`  [${done}/${total}] ${a.error ? `failed: ${a.error}` : `answered (${a.searches.length} search${a.searches.length === 1 ? "" : "es"}, ${a.read.length} pages read)`}: ${a.question.slice(0, 70)}
`);
      }
    }
  );
  for (let i = 0; i < answers.length; i++) await saveAnswer(".", run2, { ...answers[i], n: picked[i].n, ...samples > 1 ? { sample: picked[i].sample } : {} });
  if (failed === answers.length) return fail(`Every question failed. First error: ${answers[0]?.error ?? "unknown"}`);
  const { s, report } = await scoreRun(".", run2, config);
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ run: run2, ...s, scored: void 0 }, null, 2)}
`);
  process.stdout.write(`${report}
Saved to ${join3(DIR, "runs", run2)}/ (answers, summary.json, report.md).${cost ? ` Model usage: about $${cost.toFixed(2)} at API prices.` : ""}
`);
  process.stdout.write(`Other engines: \`shipcite paste-pack\` lists the questions to paste into ChatGPT, Perplexity or Gemini.${footer("ask")}
`);
}
async function score(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write(`${SCORE_USAGE}
`);
  try {
    const config = await readConfig(".");
    const runs = await listRuns(".");
    const run2 = positionals[0] ?? runs[runs.length - 1];
    if (!run2) return fail("No runs yet. Run `ask` first, or create .shipcite/runs/<name>/manual/ with pasted answers.");
    const { s, report } = await scoreRun(".", run2, config);
    if (flags.json) return void process.stdout.write(`${JSON.stringify({ run: run2, ...s, scored: void 0 }, null, 2)}
`);
    process.stdout.write(`${report}
`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}
async function compare(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write("Usage: compare [<earlier run> <later run>] [--json]\n\nHow each product's numbers moved between two runs (default: the last two).\n");
  try {
    const config = await readConfig(".");
    const runs = await listRuns(".");
    const [a, b] = positionals.length >= 2 ? positionals : runs.slice(-2);
    if (!a || !b) return fail("Compare needs two runs. Run `ask` again after shipping changes.");
    const sa = summarize(await loadRun(".", a, config.questions), brandsOf(config));
    const sb = summarize(await loadRun(".", b, config.questions), brandsOf(config));
    const rows = compareRuns(sa, sb);
    if (flags.json) return void process.stdout.write(`${JSON.stringify({ before: a, after: b, rows }, null, 2)}
`);
    process.stdout.write(`${renderComparison(rows, a, b)}
`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}
async function pastePack(argv) {
  const { flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write("Usage: paste-pack [--run <name>]\n\nThe buyer questions to ask ChatGPT, Perplexity, Gemini and others by hand, and where to save each answer.\n");
  try {
    const config = await readConfig(".");
    const runs = await listRuns(".");
    const run2 = typeof flags.run === "string" ? flags.run : runs[runs.length - 1] ?? stamp();
    const text = renderPastePack(config.questions, run2);
    await writeRunFile(".", run2, "paste-pack.md", text);
    process.stdout.write(`${text}
Saved as ${join3(DIR, "runs", run2, "paste-pack.md")}.
`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}
async function lift(argv) {
  const { flags } = parseArgs(argv, { repeat: ["page"] });
  if (flags.help || typeof flags.before !== "string" || typeof flags.after !== "string") return void process.stdout.write(`${LIFT_USAGE}
`);
  let before;
  let after;
  try {
    before = readPageRows(await readFile2(flags.before, "utf8"), basename(flags.before));
    after = readPageRows(await readFile2(flags.after, "utf8"), basename(flags.after));
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const pages = Array.isArray(flags.page) ? flags.page : (await readChanges(".")).map((c) => c.url);
  if (!pages.length) return fail("Which pages changed? Pass --page <url> (repeatable), or record them in .shipcite/changes.json.");
  const r = measureLift(before, after, pages);
  if (flags.json) return void process.stdout.write(`${JSON.stringify(r, null, 2)}
`);
  const fmt2 = (n) => Math.round(n).toLocaleString("en-US");
  const out = [`# Did the change work?`, "", VERDICT[r.verdict], ""];
  if (r.controlChangePct !== null) out.push(`The ${fmt2(r.controlPages)} pages you did not change went from ${fmt2(r.controlBefore)} to ${fmt2(r.controlAfter)} clicks (${r.controlChangePct > 0 ? "+" : ""}${r.controlChangePct}%). That is what the changed pages were expected to do.`, "");
  out.push(`Changed pages: ${fmt2(r.total.before)} clicks before, ${fmt2(r.total.after)} after, ${fmt2(r.total.expected)} expected: ${r.total.lift >= 0 ? "+" : ""}${fmt2(r.total.lift)} clicks${r.total.liftPct !== null ? ` (${r.total.liftPct > 0 ? "+" : ""}${r.total.liftPct}%)` : ""} against the control group.`, "");
  out.push("| Page | Before | After | Expected | Lift |", "|---|---|---|---|---|");
  for (const p of r.pages) out.push(`| ${p.page}${p.isNew ? " (new)" : ""}${p.readable ? "" : " (too few clicks)"} | ${fmt2(p.before)} | ${fmt2(p.after)} | ${fmt2(p.expected)} | ${p.lift >= 0 ? "+" : ""}${fmt2(p.lift)}${p.liftPct !== null ? ` (${p.liftPct > 0 ? "+" : ""}${p.liftPct}%)` : ""} |`);
  if (r.notes.length) out.push("", ...r.notes);
  out.push(footer("lift"));
  process.stdout.write(`${out.join("\n")}
`);
}
var ASK_USAGE, SCORE_USAGE, LIFT_USAGE;
var init_answers2 = __esm({
  "src/cli/answers.mjs"() {
    init_answers();
    init_ask();
    init_lift();
    init_report();
    init_store();
    init_args();
    ASK_USAGE = `Usage: ask [--samples 2] [--only 1,3,5] [--model sonnet] [--concurrency 3] [--run <name>]

Asks Claude every buyer question in .shipcite/config.json the way a person would: an empty folder,
no project files or plugins, a plain assistant prompt and web search. Saves each answer with the
searches it ran and the pages it read, then scores who gets named and cited. Uses your Claude Code
sign-in (no API key); each question takes about half a minute.

--samples 2 asks every question twice. AI answers vary between askings; two samples show which
results hold and which were luck (the report counts every sample as an answer).`;
    SCORE_USAGE = `Usage: score [<run>] [--json]

Scores a run again: after you add competitors to .shipcite/config.json, or paste answers from other
engines into .shipcite/runs/<run>/manual/. Defaults to the latest run.`;
    LIFT_USAGE = `Usage: lift --before <Pages.csv> --after <Pages.csv> [--page <url>]... [--json]

Clicks on the pages you changed, against the pages you did not change. Export the Search Console
Performance report's Pages tab twice, for two windows of the same length: one before the change and
one after it. Pages come from --page, or from .shipcite/changes.json when --page is not given.`;
  }
});

// src/bots.mjs
var AI_CRAWLERS, CRAWLER_WEIGHTS;
var init_bots = __esm({
  "src/bots.mjs"() {
    AI_CRAWLERS = [
      { bot: "OAI-SearchBot", owner: "OpenAI", purpose: "search", note: "builds the ChatGPT search index" },
      { bot: "ChatGPT-User", owner: "OpenAI", purpose: "user", note: "fetches a page when a ChatGPT user asks about it" },
      { bot: "GPTBot", owner: "OpenAI", purpose: "training", note: "collects data for model training" },
      { bot: "PerplexityBot", owner: "Perplexity", purpose: "search", note: "builds the Perplexity search index" },
      { bot: "Perplexity-User", owner: "Perplexity", purpose: "user", note: "fetches a page when a Perplexity user asks about it" },
      { bot: "Claude-SearchBot", owner: "Anthropic", purpose: "search", note: "builds the search index behind Claude answers" },
      { bot: "Claude-User", owner: "Anthropic", purpose: "user", note: "fetches a page when a Claude user asks about it" },
      { bot: "ClaudeBot", owner: "Anthropic", purpose: "training", note: "collects data for model training" },
      { bot: "Googlebot", owner: "Google", purpose: "search", note: "builds Google's index, which also feeds AI Overviews and AI Mode" },
      { bot: "Google-Extended", owner: "Google", purpose: "training", note: "is a robots.txt token (not a crawler) that controls Gemini training and grounding" },
      { bot: "Bingbot", owner: "Microsoft", purpose: "search", note: "builds Bing's index, which Copilot answers from" },
      { bot: "Applebot-Extended", owner: "Apple", purpose: "training", note: "is a robots.txt token that controls Apple model training" },
      { bot: "meta-externalagent", owner: "Meta", purpose: "training", note: "collects data for Meta's AI models" },
      { bot: "Bytespider", owner: "ByteDance", purpose: "training", note: "collects data for ByteDance's models" },
      { bot: "CCBot", owner: "Common Crawl", purpose: "training", note: "builds the Common Crawl dataset used to train many models" }
    ];
    CRAWLER_WEIGHTS = {
      "OAI-SearchBot": 10,
      Googlebot: 10,
      PerplexityBot: 8,
      Bingbot: 6,
      "Claude-SearchBot": 6,
      "ChatGPT-User": 5,
      "Perplexity-User": 3,
      "Claude-User": 3
    };
  }
});

// src/robots.mjs
function parseRobots(txt) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let collectingAgents = false;
  for (const rawLine of txt.replace(/^﻿/, "").split(/\r\n|\r|\n/)) {
    const hash = rawLine.indexOf("#");
    const line = (hash >= 0 ? rawLine.slice(0, hash) : rawLine).trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!current || !collectingAgents) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      collectingAgents = true;
      if (value) current.agents.push(value.toLowerCase());
    } else if (key === "allow" || key === "disallow") {
      collectingAgents = false;
      if (current && value) current.rules.push({ type: key, pattern: value });
    } else if (key === "sitemap") {
      if (value) sitemaps.push(value);
    }
  }
  return { groups, sitemaps, mode: "parsed" };
}
function robotsForResponse(status, body) {
  if (status >= 200 && status < 300) return parseRobots(body);
  if (status >= 500 || status === 429) return { groups: [], sitemaps: [], mode: "disallow_all" };
  return { groups: [], sitemaps: [], mode: "allow_all" };
}
function patternToRegExp(pattern) {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const source = body.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${source}${anchored ? "$" : ""}`);
}
function isAllowed(robots, userAgentToken, path) {
  const target = path.startsWith("/") ? path : `/${path}`;
  if (target === "/robots.txt") return { allowed: true };
  if (robots.mode === "disallow_all") return { allowed: false, rule: "robots.txt returned a server error" };
  if (robots.mode === "allow_all") return { allowed: true };
  const token = userAgentToken.trim().toLowerCase();
  let matching = robots.groups.filter((g) => g.agents.includes(token));
  if (matching.length === 0) matching = robots.groups.filter((g) => g.agents.includes("*"));
  let best = null;
  for (const group of matching) {
    for (const rule of group.rules) {
      if (!patternToRegExp(rule.pattern).test(target)) continue;
      const length = rule.pattern.length;
      if (!best || length > best.length || length === best.length && rule.type === "allow" && best.rule.type === "disallow") best = { rule, length };
    }
  }
  if (!best) return { allowed: true };
  return { allowed: best.rule.type === "allow", rule: `${best.rule.type === "allow" ? "Allow" : "Disallow"}: ${best.rule.pattern}` };
}
var init_robots = __esm({
  "src/robots.mjs"() {
  }
});

// src/readiness.mjs
function present(v) {
  if (typeof v === "string") return v.trim().length > 0;
  if (Array.isArray(v)) return v.some(present);
  if (v && typeof v === "object") return Object.keys(v).length > 0;
  return false;
}
function hasPrice(offers) {
  const list2 = Array.isArray(offers) ? offers : [offers];
  return list2.some((o) => {
    if (!o || typeof o !== "object") return false;
    if (o.price !== void 0 || o.lowPrice !== void 0 || o.priceSpecification !== void 0) return true;
    return hasPrice(o.offers);
  });
}
function normalizeUrlForCompare(raw, base) {
  try {
    const u = new URL(raw, base);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "") || ""}${u.search}`;
  } catch {
    return null;
  }
}
function xRobotsNoindex(value) {
  if (!value) return false;
  return value.split(/\r?\n|,(?=\s*[a-z0-9-]+\s*:)/i).some((part) => {
    const m = /^\s*([a-z0-9-]+)\s*:(.*)$/i.exec(part);
    if (!m) return NOINDEX_RE.test(part);
    const bot = m[1].toLowerCase();
    if (["googlebot", "bingbot", "*"].includes(bot)) return NOINDEX_RE.test(m[2]);
    return false;
  });
}
function analyzePage(html, url, opts = {}) {
  let jsonLdBlocks = 0;
  let jsonLdErrors = 0;
  const types = /* @__PURE__ */ new Set();
  let organization = null;
  let application = null;
  let faqSchema = false;
  let modifiedSignal = null;
  const visit = (node, depth) => {
    if (depth > 8 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) visit(n, depth + 1);
      return;
    }
    const names = schemaTypeNames(node["@type"]);
    for (const n of names) types.add(n);
    if (names.some((n) => ORG_TYPES.test(n))) {
      const candidate = { name: present(node.name), url: present(node.url), sameAs: present(node.sameAs) };
      const score2 = (c) => Number(c.name) + Number(c.url) + Number(c.sameAs);
      if (!organization || score2(candidate) > score2(organization)) organization = candidate;
    }
    const app = names.find((n) => APP_TYPES.has(n.toLowerCase()));
    if (app) {
      const candidate = { type: app, hasOffers: present(node.offers), hasPrice: hasPrice(node.offers) };
      if (!application || Number(candidate.hasPrice) > Number(application.hasPrice)) application = candidate;
    }
    if (names.includes("FAQPage")) faqSchema = true;
    if (!modifiedSignal && typeof node.dateModified === "string" && node.dateModified.trim()) modifiedSignal = `dateModified ${node.dateModified.trim()}`;
    for (const [k, v] of Object.entries(node)) if (k === "@graph" || v && typeof v === "object" && k !== "@context") visit(v, depth + 1);
  };
  let externalScripts = 0;
  let inlineScriptBytes = 0;
  for (const s of rawElements(html, "script")) {
    if ((s.attrs.type ?? "").toLowerCase() === "application/ld+json") {
      jsonLdBlocks++;
      try {
        visit(JSON.parse(s.body), 0);
      } catch {
        jsonLdErrors++;
      }
    } else if (s.attrs.src) externalScripts++;
    else inlineScriptBytes += s.body.length;
  }
  const metas = startTags(html, "meta");
  const title = (decodeEntities(rawElements(html, "title")[0]?.body ?? "").replace(/\s+/g, " ").trim() || metaContent(metas, "property", "og:title")).trim();
  const metaDescription = metaContent(metas, "name", "description") || metaContent(metas, "property", "og:description");
  const canonical = (startTags(html, "link").find((l) => (l.rel ?? "").toLowerCase().split(/\s+/).includes("canonical"))?.href ?? "").trim() || null;
  const canonicalSelf = canonical ? normalizeUrlForCompare(canonical, url) === normalizeUrlForCompare(url, url) : null;
  let noindexSource = null;
  if (metas.some((m) => ["robots", "googlebot", "bingbot"].includes((m.name ?? "").toLowerCase()) && NOINDEX_RE.test(m.content ?? ""))) noindexSource = "meta";
  if (!noindexSource && xRobotsNoindex(opts.headers?.get("x-robots-tag") ?? null)) noindexSource = "header";
  if (!modifiedSignal) {
    const meta = metaContent(metas, "property", "article:modified_time") || metaContent(metas, "property", "og:updated_time") || metaContent(metas, "name", "last-modified") || metaContent(metas, "itemprop", "dateModified");
    const header = opts.headers?.get("last-modified") ?? "";
    if (meta) modifiedSignal = `modified ${meta}`;
    else if (header) modifiedSignal = `Last-Modified header ${header}`;
  }
  const visibleFaqCount = elementTexts(html, ["h2", "h3", "h4", "summary", "dt"]).filter((t) => /\?\s*$/.test(t)).length;
  const h1Count = startTags(html, "h1").length;
  const text = visibleText(html);
  const wordCount = text ? text.split(" ").length : 0;
  const intro = text.slice(0, 600).toLowerCase();
  const brandNeedles = [opts.brandName, opts.domain?.replace(/^www\./, "").split(".")[0]].filter((s) => s && s.trim().length >= 2).map((s) => s.trim().toLowerCase());
  return {
    url,
    wordCount,
    externalScripts,
    inlineScriptBytes,
    emptyAppRoot: hasEmptyAppRoot(html),
    title,
    metaDescription,
    h1Count,
    canonical,
    canonicalSelf,
    noindexSource,
    introHasBrand: brandNeedles.some((n) => intro.includes(n)),
    modifiedSignal,
    jsonLdBlocks,
    jsonLdErrors,
    jsonLdTypes: [...types],
    organization,
    application,
    faqSchema,
    visibleFaqCount
  };
}
function crawlerAccess(parsed, path = "/") {
  return AI_CRAWLERS.map((c) => {
    if (!parsed) return { bot: c.bot, owner: c.owner, purpose: c.purpose, allowed: null };
    const r = isAllowed(parsed, c.bot, path);
    return { bot: c.bot, owner: c.owner, purpose: c.purpose, allowed: r.allowed, ...r.rule ? { rule: r.rule } : {} };
  });
}
function crawlerChecks(res, crawlers) {
  const out = [];
  const group = "crawlers";
  if (res.status === null || !res.parsed) {
    out.push({ id: "robots.file", group, label: "robots.txt reachable", status: "warn", weight: 10, detail: `robots.txt could not be fetched (${res.error ?? "no response"}), so crawler access could not be verified.`, fix: "Make sure https://yourdomain/robots.txt responds quickly with a 200 or a 404." });
  } else if (res.status >= 500 || res.status === 429) {
    out.push({ id: "robots.file", group, label: "robots.txt reachable", status: "fail", weight: 10, detail: `robots.txt returned HTTP ${res.status}. Crawlers treat a server error there as "disallow everything", so AI search engines may skip the whole site.`, fix: "Fix the server error on /robots.txt, or serve a plain robots.txt with a 200." });
  } else if (res.status >= 200 && res.status < 300) {
    const rules = res.parsed.groups.reduce((n, g) => n + g.rules.length, 0);
    out.push({ id: "robots.file", group, label: "robots.txt reachable", status: "pass", weight: 10, detail: `robots.txt returned 200 with ${plural(res.parsed.groups.length, "user-agent group")}, ${plural(rules, "rule")} and ${plural(res.parsed.sitemaps.length, "sitemap line")}.` });
  } else {
    out.push({ id: "robots.file", group, label: "robots.txt reachable", status: "pass", weight: 10, detail: `robots.txt returned HTTP ${res.status}. Crawlers read that as "no restrictions", so every crawler may fetch every page.`, evidence: `HTTP ${res.status}` });
  }
  for (const c of AI_CRAWLERS.filter((x) => x.purpose !== "training")) {
    const access = crawlers.find((a) => a.bot === c.bot);
    const weight = CRAWLER_WEIGHTS[c.bot] ?? 3;
    const label = `${c.bot} (${c.owner}) can crawl`;
    const id = `robots.${c.bot.toLowerCase()}`;
    if (!access || access.allowed === null) {
      out.push({ id, group, label, status: "warn", weight, detail: `Could not read robots.txt, so access for ${c.bot} is unknown.` });
    } else if (access.allowed) {
      out.push({ id, group, label, status: "pass", weight, detail: `${c.bot} ${c.note}. robots.txt allows it${access.rule ? ` (${access.rule})` : ""}.`, ...access.rule ? { evidence: access.rule } : {} });
    } else {
      const consequence = c.purpose === "search" ? `${c.owner}'s answers cannot include your pages` : `${c.owner}'s assistant cannot open your pages when a person asks about them`;
      out.push({ id, group, label, status: "fail", weight, detail: `${c.bot} ${c.note}. robots.txt blocks it (${access.rule ?? "no rule recorded"}), so ${consequence}.`, fix: `Remove or narrow the rule that blocks ${c.bot}, or add "User-agent: ${c.bot}" with "Allow: /".`, ...access.rule ? { evidence: access.rule } : {} });
    }
  }
  const training = AI_CRAWLERS.filter((x) => x.purpose === "training");
  const known = crawlers.filter((a) => training.some((t) => t.bot === a.bot));
  if (known.every((a) => a.allowed === null)) {
    out.push({ id: "robots.training", group, label: "Training crawlers", status: "info", weight: 0, detail: "Could not read robots.txt, so training-crawler access is unknown." });
  } else {
    const blocked = known.filter((a) => a.allowed === false).map((a) => a.bot);
    const open = known.filter((a) => a.allowed).map((a) => a.bot);
    out.push({ id: "robots.training", group, label: "Training crawlers", status: "info", weight: 0, detail: `${blocked.length ? `Blocked: ${blocked.join(", ")}. ` : ""}${open.length ? `Allowed: ${open.join(", ")}. ` : ""}Blocking training crawlers is a legitimate choice and does not stop AI search engines from recommending you.` });
  }
  return out;
}
function discoveryChecks(r) {
  const group = "discovery";
  const out = [];
  if (r.llms.status === null) {
    out.push({ id: "llms_txt", group, label: "llms.txt", status: "warn", weight: 2, detail: `/llms.txt could not be fetched (${r.llms.error ?? "no response"}). The file is optional and Google ignores it.` });
  } else if (r.llms.status === 200 && r.llms.isText && r.llms.bytes > 0) {
    out.push({ id: "llms_txt", group, label: "llms.txt", status: "pass", weight: 2, detail: `/llms.txt exists (${r.llms.bytes} bytes). It is optional and Google does not use it, but some AI tools read it.` });
  } else {
    out.push({ id: "llms_txt", group, label: "llms.txt", status: "warn", weight: 2, detail: `/llms.txt is missing (HTTP ${r.llms.status}${r.llms.status === 200 ? ", an HTML page instead of a text file" : ""}). It is optional, Google ignores it and no major engine has said it requires it, so this matters little.`, fix: "Optionally publish /llms.txt: a short markdown file with your product summary and links to your key pages (the llms-txt skill writes one)." });
  }
  if (r.sitemap.url && r.sitemap.urlCount !== null && r.sitemap.urlCount > 0) {
    out.push({ id: "sitemap", group, label: "XML sitemap", status: "pass", weight: 6, detail: `${r.sitemap.url} lists ${r.sitemap.urlCount} ${r.sitemap.isIndex ? `URLs in its first child sitemap (index of ${r.sitemap.childSitemaps})` : "URLs"}.` });
  } else if (r.sitemap.url) {
    out.push({ id: "sitemap", group, label: "XML sitemap", status: "warn", weight: 6, detail: `${r.sitemap.url} responded but contains no URLs.`, fix: "Publish a sitemap that lists your indexable pages." });
  } else {
    out.push({ id: "sitemap", group, label: "XML sitemap", status: "warn", weight: 6, detail: `No sitemap found: robots.txt has no working Sitemap line and ${r.sitemap.tried.join(", ") || "/sitemap.xml"} did not return XML${r.sitemap.error ? ` (${r.sitemap.error})` : ""}.`, fix: "Publish /sitemap.xml and add a Sitemap line to robots.txt so crawlers find new pages." });
  }
  const h = r.home;
  if (h.status === null) {
    out.push({ id: "homepage.status", group, label: "Homepage responds", status: "warn", weight: 8, detail: `The homepage could not be fetched (${h.error ?? "no response"}).`, fix: "Make sure the homepage loads over HTTPS from a plain request." });
  } else if (h.status !== 200) {
    out.push({ id: "homepage.status", group, label: "Homepage responds", status: "fail", weight: 8, detail: `The homepage returned HTTP ${h.status}${h.finalUrl ? ` at ${h.finalUrl}` : ""}. Crawlers will not index an error page.${h.status === 403 || h.status === 503 ? " A bot-protection page (Cloudflare, a WAF) often answers like this: check that it lets AI crawlers through." : ""}`, fix: "Serve the homepage with HTTP 200 to crawlers." });
  } else if (h.redirects > 2) {
    out.push({ id: "homepage.status", group, label: "Homepage responds", status: "warn", weight: 8, detail: `The homepage returns 200 but only after ${h.redirects} redirects (final URL ${h.finalUrl}). Long chains waste crawl budget and some crawlers give up.`, fix: "Redirect straight to the final URL in a single hop." });
  } else {
    out.push({ id: "homepage.status", group, label: "Homepage responds", status: "pass", weight: 8, detail: `The homepage returns 200${h.redirects ? ` after ${plural(h.redirects, "redirect")} (final URL ${h.finalUrl})` : " without redirects"}.` });
  }
  return out;
}
function pageChecks(home, others) {
  const content = "content";
  const sd = "structured_data";
  const skip = (id, group, label, weight) => ({ id, group, label, status: "warn", weight, detail: "Not checked: the homepage could not be fetched." });
  if (!home) {
    return [
      skip("noindex", "discovery", "Pages can be indexed", 10),
      skip("canonical", "discovery", "Canonical tag", 4),
      skip("ssr.text", content, "Text in the server HTML", 12),
      skip("meta.title_description", content, "Title and meta description", 5),
      skip("h1", content, "One H1", 3),
      skip("brand.intro", content, "States what the product is", 5),
      skip("freshness", content, "Last-modified signal", 3),
      skip("jsonld.present", sd, "JSON-LD present", 5),
      skip("jsonld.organization", sd, "Organization schema", 5),
      skip("jsonld.application", sd, "Product schema with price", 5),
      skip("jsonld.faq", sd, "FAQPage schema", 2),
      skip("jsonld.valid", sd, "JSON-LD parses", 2)
    ];
  }
  const all = [home, ...others];
  const out = [];
  const noindexed = all.filter((p) => p.noindexSource);
  out.push(
    noindexed.length ? { id: "noindex", group: "discovery", label: "Pages can be indexed", status: "fail", weight: 10, detail: `noindex found on ${noindexed.map((p) => `${pathOf(p.url)} (${p.noindexSource === "header" ? "X-Robots-Tag header" : "meta robots"})`).join(", ")}. Search engines will drop these pages.`, fix: "Remove the noindex directive from pages you want recommended." } : { id: "noindex", group: "discovery", label: "Pages can be indexed", status: "pass", weight: 10, detail: `No noindex in meta robots or X-Robots-Tag on ${plural(all.length, "key page")} (${all.map((p) => pathOf(p.url)).join(", ")}).` }
  );
  const bad = all.filter((p) => p.canonicalSelf !== true);
  if (!bad.length) out.push({ id: "canonical", group: "discovery", label: "Canonical tag", status: "pass", weight: 4, detail: `Every key page has a self-referencing canonical (${home.canonical}).` });
  else {
    const missing = bad.filter((p) => !p.canonical);
    const other = bad.filter((p) => p.canonical);
    out.push({ id: "canonical", group: "discovery", label: "Canonical tag", status: "warn", weight: 4, detail: [missing.length ? `No canonical tag on ${missing.map((p) => pathOf(p.url)).join(", ")}.` : "", other.length ? `Canonical points elsewhere on ${other.map((p) => `${pathOf(p.url)} \u2192 ${p.canonical}`).join(", ")}.` : ""].filter(Boolean).join(" "), fix: `Add <link rel="canonical"> pointing at the page's own URL.` });
  }
  const scripts = home.externalScripts >= 3 || home.inlineScriptBytes > 3e4 || home.emptyAppRoot;
  if (home.wordCount < 150 && scripts) {
    out.push({ id: "ssr.text", group: content, label: "Text in the server HTML", status: "fail", weight: 12, detail: `The homepage HTML has only ${home.wordCount} words of visible text but ${plural(home.externalScripts, "script file")} and ${Math.round(home.inlineScriptBytes / 1e3)} KB of inline script: the page appears to render client-side, and most AI crawlers do not run JavaScript.`, fix: "Render the page on the server (SSR or static generation) so the main text is in the first HTML response." });
  } else if (home.wordCount < 150) {
    out.push({ id: "ssr.text", group: content, label: "Text in the server HTML", status: "warn", weight: 12, detail: `The homepage HTML has only ${home.wordCount} words of visible text. That is thin for an AI engine to quote.`, fix: "Say what the product does, who it is for and what it costs in plain text on the page." });
  } else {
    out.push({ id: "ssr.text", group: content, label: "Text in the server HTML", status: "pass", weight: 12, detail: `The homepage HTML contains ${home.wordCount} words of visible text without running JavaScript.` });
  }
  const missingMeta = [!home.title && "title", !home.metaDescription && "meta description"].filter(Boolean);
  out.push(
    missingMeta.length ? { id: "meta.title_description", group: content, label: "Title and meta description", status: "warn", weight: 5, detail: `The homepage has no ${missingMeta.join(" and ")}.${home.title ? ` Title: "${home.title}".` : ""}`, fix: "Add a title and a one or two sentence meta description that says what the product is." } : { id: "meta.title_description", group: content, label: "Title and meta description", status: "pass", weight: 5, detail: `Title "${home.title.slice(0, 80)}" (${home.title.length} characters); meta description of ${home.metaDescription.length} characters.` }
  );
  out.push(
    home.h1Count === 1 ? { id: "h1", group: content, label: "One H1", status: "pass", weight: 3, detail: "The homepage has exactly one H1." } : { id: "h1", group: content, label: "One H1", status: "warn", weight: 3, detail: `The homepage has ${home.h1Count} H1 elements.`, fix: home.h1Count === 0 ? "Add one H1 that states what the product is." : "Keep a single H1 and make the others H2." }
  );
  out.push(
    home.introHasBrand ? { id: "brand.intro", group: content, label: "States what the product is", status: "pass", weight: 5, detail: "The brand name appears in the first 600 characters of visible text." } : { id: "brand.intro", group: content, label: "States what the product is", status: "warn", weight: 5, detail: "The brand name does not appear in the first 600 characters of visible text, so a crawler reading the top of the page cannot tell whose product it is.", fix: "Open the page with one sentence naming the product and what it does." }
  );
  const dated = all.find((p) => p.modifiedSignal);
  out.push(
    dated ? { id: "freshness", group: content, label: "Last-modified signal", status: "pass", weight: 3, detail: `${pathOf(dated.url)}: ${dated.modifiedSignal}.` } : { id: "freshness", group: content, label: "Last-modified signal", status: "warn", weight: 3, detail: "No dateModified, article:modified_time or Last-Modified header found on the key pages.", fix: "Expose dateModified in JSON-LD or send a Last-Modified header so engines can see the page is maintained." }
  );
  const blocks = all.reduce((n, p) => n + p.jsonLdBlocks, 0);
  const types = [...new Set(all.flatMap((p) => p.jsonLdTypes))];
  out.push(
    blocks ? { id: "jsonld.present", group: sd, label: "JSON-LD present", status: "pass", weight: 5, detail: `${plural(blocks, "JSON-LD block")} with types ${types.join(", ") || "none declared"}.` } : { id: "jsonld.present", group: sd, label: "JSON-LD present", status: "warn", weight: 5, detail: "No JSON-LD structured data on the key pages.", fix: "Add JSON-LD for Organization and for your product." }
  );
  const org = all.find((p) => p.organization)?.organization ?? null;
  if (org?.name && org.url && org.sameAs) out.push({ id: "jsonld.organization", group: sd, label: "Organization schema", status: "pass", weight: 5, detail: "An Organization with name, url and sameAs links is declared." });
  else if (org) {
    const lacking = [!org.name && "name", !org.url && "url", !org.sameAs && "sameAs"].filter(Boolean);
    out.push({ id: "jsonld.organization", group: sd, label: "Organization schema", status: "warn", weight: 5, detail: `An Organization is declared but has no ${lacking.join(", ")}.`, fix: "Add name, url and sameAs (your LinkedIn, X, GitHub, Crunchbase profiles) so engines can tie mentions to one entity." });
  } else out.push({ id: "jsonld.organization", group: sd, label: "Organization schema", status: "warn", weight: 5, detail: "No Organization (or subtype) JSON-LD found.", fix: "Add an Organization with name, url, logo and sameAs links." });
  const app = all.map((p) => p.application).filter(Boolean).sort((a, b) => Number(b.hasPrice) - Number(a.hasPrice))[0];
  if (app?.hasPrice) out.push({ id: "jsonld.application", group: sd, label: "Product schema with price", status: "pass", weight: 5, detail: `${app.type} with offers and a price is declared.` });
  else if (app) out.push({ id: "jsonld.application", group: sd, label: "Product schema with price", status: "warn", weight: 5, detail: `${app.type} is declared but ${app.hasOffers ? "its offers carry no price" : "it has no offers"}.`, fix: "Add offers with price and priceCurrency (a free plan is price 0)." });
  else out.push({ id: "jsonld.application", group: sd, label: "Product schema with price", status: "warn", weight: 5, detail: "No SoftwareApplication, WebApplication or Product JSON-LD found on the key pages.", fix: "Add SoftwareApplication (or Product) JSON-LD with name, description, applicationCategory and offers." });
  const visibleFaq = Math.max(...all.map((p) => p.visibleFaqCount));
  if (all.some((p) => p.faqSchema)) out.push({ id: "jsonld.faq", group: sd, label: "FAQPage schema", status: "pass", weight: 2, detail: "FAQPage JSON-LD is declared." });
  else if (visibleFaq >= 2) out.push({ id: "jsonld.faq", group: sd, label: "FAQPage schema", status: "warn", weight: 2, detail: `${visibleFaq} visible questions found but no FAQPage JSON-LD.`, fix: "Mark up the visible questions and answers as FAQPage." });
  else out.push({ id: "jsonld.faq", group: sd, label: "FAQPage schema", status: "info", weight: 0, detail: "No visible question-and-answer section found, so there is nothing to mark up." });
  const errors = all.reduce((n, p) => n + p.jsonLdErrors, 0);
  out.push(
    errors ? { id: "jsonld.valid", group: sd, label: "JSON-LD parses", status: "warn", weight: 2, detail: `${plural(errors, "JSON-LD block")} could not be parsed as JSON, so engines ignore ${errors === 1 ? "it" : "them"}.`, fix: "Validate the JSON-LD (trailing commas and unescaped quotes are the usual cause)." } : { id: "jsonld.valid", group: sd, label: "JSON-LD parses", status: blocks ? "pass" : "info", weight: blocks ? 2 : 0, detail: blocks ? "All JSON-LD blocks parse." : "No JSON-LD to validate." }
  );
  return out;
}
function scoreReadiness(checks) {
  let total = 0;
  let earned = 0;
  for (const c of checks) {
    if (c.status === "info" || c.weight <= 0) continue;
    total += c.weight;
    earned += c.weight * POINTS[c.status];
  }
  return total === 0 ? 0 : Math.round(earned / total * 100);
}
async function readSitemap(candidates) {
  const tried = [];
  let lastError;
  for (const url of candidates) {
    tried.push(url);
    const res = await get(url, { maxBytes: 5e6 });
    if (!res.ok) {
      lastError = res.error;
      continue;
    }
    if (res.status !== 200 || !/^\s*<(\?xml|urlset|sitemapindex)/i.test(res.text)) {
      lastError = `HTTP ${res.status}${res.status === 200 ? ", not XML" : ""}`;
      continue;
    }
    const { count, isIndex } = countLocs(res.text);
    if (isIndex) {
      const first = /<loc>\s*([^<\s]+)\s*<\/loc>/i.exec(res.text)?.[1];
      let urlCount = count;
      if (first) {
        const child = await get(first.replace(/&amp;/g, "&"), { maxBytes: 5e6 });
        if (child.ok && child.status === 200) urlCount = countLocs(child.text).count;
      }
      return { url, urlCount, isIndex: true, childSitemaps: count, tried };
    }
    return { url, urlCount: count, isIndex: false, childSitemaps: 0, tried };
  }
  return { url: null, urlCount: null, isIndex: false, childSitemaps: 0, tried, ...lastError ? { error: lastError } : {} };
}
async function collectReadiness(domain, brandName, pageUrls = []) {
  const origin = `https://${domain}`;
  const homeUrl = `${origin}/`;
  const urls = pageUrls.filter((u) => /^https?:\/\//i.test(u)).filter((u) => u.replace(/\/+$/, "") !== homeUrl.replace(/\/+$/, "")).slice(0, 2);
  const [robotsRes, llmsRes, homeRes, ...pageRes] = await Promise.all([get(`${origin}/robots.txt`, { maxBytes: 1e6 }), get(`${origin}/llms.txt`, { maxBytes: 5e5 }), get(homeUrl), ...urls.map((u) => get(u))]);
  const robots = robotsRes.ok ? { status: robotsRes.status, text: robotsRes.text, parsed: robotsForResponse(robotsRes.status, robotsRes.text) } : { status: null, error: robotsRes.error, text: "", parsed: null };
  const llms = llmsRes.ok ? { status: llmsRes.status, isText: !/html/i.test(llmsRes.headers.get("content-type") ?? "") && !/^\s*<(!doctype|html)/i.test(llmsRes.text), bytes: Buffer.byteLength(llmsRes.text) } : { status: null, error: llmsRes.error, isText: false, bytes: 0 };
  const sitemap = await readSitemap([.../* @__PURE__ */ new Set([...(robots.parsed?.sitemaps ?? []).slice(0, 2), `${origin}/sitemap.xml`])]);
  const home = homeRes.ok ? { status: homeRes.status, finalUrl: homeRes.finalUrl, redirects: homeRes.redirects } : { status: null, error: homeRes.error, finalUrl: null, redirects: 0 };
  const analyze = (res) => res.ok && res.status === 200 ? analyzePage(res.text, res.finalUrl, { brandName, domain, headers: res.headers }) : null;
  const homeSignals = analyze(homeRes);
  const otherSignals = pageRes.map(analyze).filter(Boolean);
  const crawlers = crawlerAccess(robots.parsed);
  const checks = [...crawlerChecks(robots, crawlers), ...discoveryChecks({ robots, llms, sitemap, home }), ...pageChecks(homeSignals, otherSignals)];
  return { domain, score: scoreReadiness(checks), checkedAt: (/* @__PURE__ */ new Date()).toISOString(), url: homeUrl, checks, crawlers, robotsTxt: robots.text };
}
var ORG_TYPES, APP_TYPES, NOINDEX_RE, schemaTypeNames, pathOf, plural, POINTS, countLocs;
var init_readiness = __esm({
  "src/readiness.mjs"() {
    init_bots();
    init_html();
    init_http();
    init_robots();
    ORG_TYPES = /(^|[^a-z])(organization|corporation|localbusiness|onlinebusiness|ngo|store|airline|school|university)$/i;
    APP_TYPES = /* @__PURE__ */ new Set(["softwareapplication", "webapplication", "mobileapplication", "product", "service", "saasapplication"]);
    NOINDEX_RE = /(^|[\s,])(noindex|none)(?![a-z-])/i;
    schemaTypeNames = (t) => (Array.isArray(t) ? t : [t]).filter((x) => typeof x === "string").map((x) => x.replace(/^https?:\/\/schema\.org\//i, ""));
    pathOf = (url) => {
      try {
        return new URL(url).pathname || "/";
      } catch {
        return url;
      }
    };
    plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
    POINTS = { pass: 1, warn: 0.5, fail: 0, info: 0 };
    countLocs = (xml) => ({ count: (xml.match(/<loc>/gi) ?? []).length, isIndex: /<sitemapindex[\s>]/i.test(xml) });
  }
});

// src/cli/crawler-check.mjs
var crawler_check_exports = {};
__export(crawler_check_exports, {
  main: () => main,
  robotsPatch: () => robotsPatch
});
function robotsPatch(robotsTxt, blocked) {
  if (!blocked.length) return null;
  const parsed = parseRobots(robotsTxt ?? "");
  const star = parsed.groups.filter((g) => g.agents.includes("*")).flatMap((g) => g.rules);
  const keep = star.filter((r) => r.type === "disallow" && isAllowed({ groups: [{ agents: ["*"], rules: [r] }], sitemaps: [], mode: "parsed" }, "*", "/").allowed);
  const own = blocked.filter((b) => parsed.groups.some((g) => g.agents.includes(b.toLowerCase())));
  const lines = [...blocked.map((b) => `User-agent: ${b}`), "Allow: /", ...keep.map((r) => `Disallow: ${r.pattern}`)];
  return { group: lines.join("\n"), removeGroupsFor: own };
}
async function main(argv) {
  const { positionals, flags } = parseArgs(argv, { repeat: ["page"] });
  if (flags.help || !positionals[0]) return void process.stdout.write(`${USAGE}
`);
  const domain = normalizeDomain(positionals[0]);
  if (!domain) return fail(`"${positionals[0]}" is not a domain. Pass one like yourproduct.com.`);
  const brand = typeof flags.brand === "string" ? flags.brand : brandFromDomain(domain);
  const report = await collectReadiness(domain, brand, Array.isArray(flags.page) ? flags.page : []);
  const blocked = report.crawlers.filter((c) => c.allowed === false && c.purpose !== "training").map((c) => c.bot);
  const patch = robotsPatch(report.robotsTxt, blocked);
  if (flags.json) {
    const { robotsTxt, ...rest } = report;
    void robotsTxt;
    process.stdout.write(`${JSON.stringify({ ...rest, blockedCrawlers: blocked, robotsPatch: patch }, null, 2)}
`);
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
  process.stdout.write(`${out.join("\n")}
`);
}
var USAGE, ICON, GROUP;
var init_crawler_check = __esm({
  "src/cli/crawler-check.mjs"() {
    init_http();
    init_readiness();
    init_robots();
    init_args();
    USAGE = `Usage: crawler-check <domain> [--brand "Name"] [--page https://\u2026]\u2026 [--json]

Checks whether the crawlers behind ChatGPT, Perplexity, Claude, Google AI and Copilot can read the
site, and whether the server HTML says what the product is. Scores 0\u2013100 with the fix for each failure.`;
    ICON = { pass: "PASS", warn: "WARN", fail: "FAIL", info: "INFO" };
    GROUP = { crawlers: "AI crawler access", discovery: "Discovery", content: "Content in the server HTML", structured_data: "Structured data" };
  }
});

// src/cli/llms-txt.mjs
var llms_txt_exports = {};
__export(llms_txt_exports, {
  main: () => main2
});
import { writeFile as writeFile2 } from "node:fs/promises";
async function main2(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || !positionals[0]) return void process.stdout.write(`${USAGE2}
`);
  const domain = normalizeDomain(positionals[0]);
  if (!domain) return fail(`"${positionals[0]}" is not a domain. Pass one like yourproduct.com.`);
  const max = Math.min(100, Math.max(1, Number(flags.max) || 24));
  const result = await generateLlmsTxt(domain, { maxPages: max });
  if (!result.ok) return fail(result.error);
  if (flags.json) return void process.stdout.write(`${JSON.stringify(result, null, 2)}
`);
  if (typeof flags.out === "string") {
    await writeFile2(flags.out, result.text);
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
var USAGE2;
var init_llms_txt = __esm({
  "src/cli/llms-txt.mjs"() {
    init_http();
    init_llms();
    init_args();
    USAGE2 = `Usage: llms-txt <domain> [--out public/llms.txt] [--max 24] [--json]

Builds an llms.txt (https://llmstxt.org) from the site's homepage and sitemap: the summary and every
page's title and description come from the pages themselves. Prints it, or writes it to --out.`;
  }
});

// src/conventions.mjs
import { execFile } from "node:child_process";
import { readdir as readdir2, readFile as readFile3, stat } from "node:fs/promises";
import { join as join4, relative, sep } from "node:path";
function extOf(path) {
  const base = path.split("/").pop() ?? "";
  return base.includes(".") ? base.slice(base.lastIndexOf(".") + 1).toLowerCase() : "";
}
function formatOfExt(ext) {
  if (ext === "mdx") return "mdx";
  if (ext === "md" || ext === "markdown") return "md";
  if (ext === "ts" || ext === "js" || ext === "json") return "module";
  return null;
}
function formatLabel(ext) {
  if (ext === "ts") return "TypeScript data module";
  if (ext === "js") return "JavaScript data module";
  if (ext === "json") return "JSON data file";
  return FORMAT_NAME[formatOfExt(ext) ?? "md"];
}
function detectFramework(files, packageJson) {
  let deps = {};
  try {
    const pkg = packageJson ? JSON.parse(packageJson) : {};
    deps = { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    deps = {};
  }
  const has = (re) => files.some((f) => re.test(f));
  if ("astro" in deps || has(/^astro\.config\.(m?js|ts|cjs)$/)) return "astro";
  if ("next" in deps || has(/^next\.config\.(m?js|ts|cjs)$/)) return "nextjs";
  if ("gatsby" in deps || has(/^gatsby-config\.(js|ts)$/)) return "gatsby";
  if ("@11ty/eleventy" in deps || has(/^(\.eleventy\.(c?js)|eleventy\.config\.(c?js|mjs))$/)) return "eleventy";
  if (has(/^(hugo\.(toml|ya?ml|json)|config\.toml)$/) && has(/^(content|archetypes)\//)) return "hugo";
  if (has(/^_config\.ya?ml$/) || has(/^_posts\//)) return "jekyll";
  return "other";
}
function isPostLike(path) {
  const ext = extOf(path);
  if (!EXTS.includes(ext)) return false;
  if (SKIP_DIR.test(path)) return false;
  const base = basename2(path);
  if (/^(readme|changelog|license|contributing|claude|agents|code_of_conduct|security)\./i.test(base)) return false;
  if (/\[|\]|\.d\.ts$|\.(test|spec|config|stories)\.[jt]s$/i.test(path)) return false;
  if (/^(package|tsconfig|jsconfig|composer|manifest|vercel|netlify|renovate)(-lock)?\.json$/i.test(base)) return false;
  const isModule = ext === "ts" || ext === "js" || ext === "json";
  if (isModule && (!/(^|\/)(data|content|posts?|blog[^/]*)\//i.test(path) || /(^|\/)(pages|app|components|lib|utils|hooks|routes|api)\//.test(path))) return false;
  if (isModule && /^(index|types?|schema|config|utils?)\.[jt]s(on)?$/i.test(base)) return false;
  return path.split("/").some((seg) => BLOGGY.test(seg));
}
function postGroups(files) {
  const groups = /* @__PURE__ */ new Map();
  for (const f of files) {
    if (!isPostLike(f)) continue;
    const ext = extOf(f);
    const base = basename2(f);
    let dir = dirname(f);
    if (/^(index|page)\.(mdx?|markdown)$/i.test(base)) {
      const parent = dirname(dir);
      if (!parent || !dir.split("/").slice(-2).some((s) => BLOGGY.test(s))) continue;
      if (BLOGGY.test(basename2(dir)) && !BLOGGY.test(basename2(parent))) continue;
      dir = parent;
    } else if (/^index\./i.test(base)) continue;
    const key = `${dir}|${ext}`;
    const g = groups.get(key) ?? { dir, ext, files: [] };
    g.files.push(f);
    groups.set(key, g);
  }
  const list2 = [...groups.values()].filter((g) => formatOfExt(g.ext) && (g.ext === "md" || g.ext === "mdx" || g.ext === "markdown" || g.files.length >= 2));
  return list2.map((g) => {
    const last = basename2(g.dir);
    const parent = dirname(g.dir);
    const siblings = LOCALE.test(last) ? list2.filter((o) => o.ext === g.ext && dirname(o.dir) === parent && LOCALE.test(basename2(o.dir))) : [];
    const localized = siblings.length >= 2;
    return { dir: g.dir, ext: g.ext, format: formatOfExt(g.ext), files: [...g.files].sort(), lang: localized ? last : null, langs: localized ? siblings.map((s) => basename2(s.dir)).sort() : [] };
  });
}
function pickGroup(groups, preferLang = "en") {
  if (!groups.length) return null;
  const score2 = (g) => {
    let s = g.files.length;
    if (g.dir.split("/").some((x) => /^(blog|blogs|posts|articles|_posts)$|blog-?posts/i.test(x))) s += 5;
    if (g.lang) s += g.lang === preferLang ? 1e3 : -500;
    return s;
  };
  return [...groups].sort((a, b) => score2(b) - score2(a) || a.dir.localeCompare(b.dir))[0];
}
function routeUrlPattern(files, framework, group) {
  const candidates = [];
  for (const f of files) {
    const m = /^(?:src\/)?(pages|app)\/(.+)$/.exec(f);
    if (!m) continue;
    let segs = m[2].split("/");
    const last = segs[segs.length - 1];
    if (m[1] === "app") {
      if (!/^page\.(tsx|jsx|ts|js|mdx)$/.test(last)) continue;
      segs = segs.slice(0, -1);
    } else {
      if (!/\.(astro|tsx|jsx|ts|js|mdx|md)$/.test(last) || /^_/.test(last)) continue;
      segs[segs.length - 1] = last.replace(/\.[^.]+$/, "");
      if (segs[segs.length - 1] === "index") segs = segs.slice(0, -1);
    }
    segs = segs.filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@"));
    const dyn = segs[segs.length - 1];
    if (!dyn || !/^\[(?:\.\.\.)?[A-Za-z_]+\]$/.test(dyn)) continue;
    const head = segs.slice(0, -1);
    if (head.some((s) => /^\[/.test(s))) continue;
    const dirSegs = (group?.dir ?? "").toLowerCase().split(/[/_-]/);
    if (!head.length || !head.some((s) => BLOGGY.test(s) || dirSegs.includes(s.toLowerCase()))) continue;
    const score2 = head.filter((s) => dirSegs.includes(s.toLowerCase()) || /^blog$/i.test(s)).length * 10 - head.length;
    candidates.push({ pattern: `/${[...head, "{slug}"].join("/")}`, score: score2 });
  }
  if (candidates.length) return candidates.sort((a, b) => b.score - a.score || a.pattern.localeCompare(b.pattern))[0].pattern;
  if (framework === "hugo" && group) {
    const rest = group.dir.replace(/^content\/?/, "");
    if (rest && rest !== group.dir) return `/${rest}/{slug}`;
  }
  if (framework === "jekyll" && group?.dir === "_posts") return "/:year/:month/:day/{slug} (Jekyll default; check permalink in _config.yml)";
  return null;
}
function frontmatterFields(src) {
  const yaml = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src);
  const toml = /^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n?/.exec(src);
  const block = yaml ?? toml;
  if (!block) return { style: "none", fields: [], end: 0 };
  const fields = [];
  const re = yaml ? /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/gm : /^([A-Za-z_][\w-]*)[ \t]*=[ \t]*(.*)$/gm;
  for (const m of block[1].matchAll(re)) {
    const v = m[2].trim();
    const kind = v === "" || v.startsWith("[") ? "list" : /^["']?\d{4}-\d{2}-\d{2}/.test(v) ? "date" : v === "true" || v === "false" ? "boolean" : /^-?\d+(\.\d+)?$/.test(v) ? "number" : "string";
    fields.push({ key: m[1], kind, example: v.replace(/^["']|["']$/g, "").slice(0, 80) });
  }
  return { style: yaml ? "yaml" : "toml", fields, end: block[0].length };
}
function skipNonCode(src, i) {
  const c = src[i];
  if (c === "/" && src[i + 1] === "/") {
    const nl = src.indexOf("\n", i);
    return nl === -1 ? src.length : nl;
  }
  if (c === "/" && src[i + 1] === "*") {
    const close = src.indexOf("*/", i + 2);
    return close === -1 ? src.length : close + 2;
  }
  if (c === "'" || c === '"' || c === "`") {
    let j = i + 1;
    while (j < src.length && src[j] !== c) {
      if (src[j] === "\\") j += 2;
      else if (c === "`" && src[j] === "$" && src[j + 1] === "{") j = closeOf(src, j + 1) + 1;
      else j++;
    }
    return j + 1;
  }
  return i;
}
function closeOf(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const skipped = skipNonCode(src, i);
    if (skipped !== i) {
      i = skipped - 1;
      continue;
    }
    if ("{[(".includes(src[i])) depth++;
    else if ("}])".includes(src[i]) && --depth === 0) return i;
  }
  return src.length;
}
function moduleObject(src) {
  const direct = /export\s+default\s+\{/.exec(src);
  let start = direct ? direct.index + direct[0].length - 1 : -1;
  let typeName;
  if (start < 0) {
    const name = /export\s+default\s+([A-Za-z_$][\w$]*)\s*(?:satisfies\s+[\w$]+)?\s*;?/.exec(src)?.[1];
    const decl = name ? new RegExp(`(?:export\\s+)?(?:const|let|var)\\s+${name}\\s*(?::\\s*([A-Z][\\w$]*)\\s*)?=\\s*\\{`).exec(src) : /export\s+const\s+[A-Za-z_$][\w$]*\s*(?::\s*([A-Z][\w$]*)\s*)?=\s*\{/.exec(src);
    if (!decl) return null;
    start = decl.index + decl[0].length - 1;
    typeName = decl[1];
  }
  const end = closeOf(src, start);
  typeName ??= /^\s*satisfies\s+([A-Z][\w$]*)/.exec(src.slice(end + 1))?.[1];
  const keys = [];
  let depth = 0;
  let expectKey = true;
  for (let i = start; i <= end; i++) {
    const skipped = skipNonCode(src, i);
    if (skipped !== i) {
      if (depth === 1 && expectKey && (src[i] === '"' || src[i] === "'")) {
        const after = src.slice(skipped).match(/^\s*:/);
        if (after) {
          keys.push(src.slice(i + 1, skipped - 1));
          expectKey = false;
        }
      }
      i = skipped - 1;
      continue;
    }
    const c = src[i];
    if ("{[(".includes(c)) depth++;
    else if ("}])".includes(c)) depth--;
    else if (depth === 1 && c === ",") expectKey = true;
    else if (depth === 1 && expectKey && /[A-Za-z_$]/.test(c)) {
      const m = /^([A-Za-z_$][\w$]*)\s*(:|,|\})/.exec(src.slice(i));
      if (m) {
        keys.push(m[1]);
        expectKey = false;
        i += m[1].length - 1;
      }
    }
  }
  const typeFrom = typeName ? new RegExp(`import\\s+(?:type\\s+)?\\{[^}]*\\b${typeName}\\b[^}]*\\}\\s+from\\s+["']([^"']+)["']`).exec(src)?.[1] : void 0;
  return { keys, typeName, typeFrom };
}
function sampleShape(path, src) {
  const format = formatOfExt(extOf(path));
  if (format === "md" || format === "mdx") {
    const fm = frontmatterFields(src);
    return { fields: fm.fields, frontmatter: fm.style, body: /<(p|h2|ul)\b/.test(src.slice(fm.end, fm.end + 2e3)) ? "html" : "markdown" };
  }
  if (extOf(path) === "json") {
    try {
      const data = JSON.parse(src);
      if (!data || typeof data !== "object" || Array.isArray(data)) return null;
      const fields = Object.entries(data).map(([key, v]) => ({ key, kind: typeof v === "string" ? "string" : typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : Array.isArray(v) ? "array" : "object", example: typeof v === "string" ? v.slice(0, 80) : "" }));
      const longest = Object.values(data).filter((v) => typeof v === "string").sort((a, b) => b.length - a.length)[0] ?? "";
      return { fields, body: /<(p|h2|ul)\b/.test(longest) ? "html" : "markdown" };
    } catch {
      return null;
    }
  }
  const obj = moduleObject(src);
  if (!obj || !obj.keys.length) return null;
  return { fields: obj.keys.map((key) => ({ key, kind: "see template", example: "" })), typeName: obj.typeName, typeFrom: obj.typeFrom, body: /<(p|h2|ul)\b/.test(src) ? "html" : "markdown" };
}
function resolveImport(fromFile, spec, files) {
  let base;
  if (spec.startsWith("@/") || spec.startsWith("~/")) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith(".")) {
    const parts = dirname(fromFile).split("/").filter(Boolean);
    for (const seg of spec.split("/")) {
      if (seg === "..") parts.pop();
      else if (seg !== ".") parts.push(seg);
    }
    base = parts.join("/");
  } else return null;
  return [base, `${base}.ts`, `${base}.tsx`, `${base}.d.ts`, `${base}.js`, `${base}/index.ts`, `${base}/index.js`].find((t) => files.includes(t)) ?? null;
}
function slugOf(path) {
  const base = basename2(path);
  const name = /^(index|page)\./i.test(base) ? basename2(dirname(path)) : base.replace(/\.[^.]+$/, "");
  return name.replace(/^\d{4}-\d{1,2}-\d{1,2}-/, "");
}
function slugFor(path, src) {
  const fm = /^(?:---|\+\+\+)\r?\n([\s\S]*?)\r?\n(?:---|\+\+\+)/.exec(src)?.[1];
  const fromFm = fm ? /^slug\s*[:=]\s*["']?([^"'\s]+)["']?\s*$/m.exec(fm)?.[1] : void 0;
  const fromModule = !fm && /\.(ts|js|json)$/.test(path) ? /["']?\bslug["']?\s*:\s*(["'`])([^"'`]+)\1/.exec(src)?.[2] : void 0;
  return (fromFm ?? fromModule ?? slugOf(path)).replace(/^\/+|\/+$/g, "");
}
function titleOf(path, src) {
  const fm = /^(?:---|\+\+\+)\r?\n([\s\S]*?)\r?\n(?:---|\+\+\+)/.exec(src)?.[1] ?? "";
  const fromFm = /^title\s*[:=]\s*(.+)$/m.exec(fm)?.[1];
  const fromModule = /\btitle\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(src)?.[2];
  const fromH1 = /^#\s+(.+)$/m.exec(src)?.[1];
  return (fromFm ?? fromModule ?? fromH1 ?? slugOf(path)).trim().replace(/^["']|["']$/g, "");
}
function samplePaths(g) {
  return [...g.files].sort((a, b) => basename2(b).length - basename2(a).length).slice(0, 2);
}
async function listFiles(root, max = 4e4) {
  const fromGit = await new Promise(
    (done) => execFile("git", ["-C", root, "ls-files", "-co", "--exclude-standard", "-z"], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => done(err ? null : stdout.split("\0").filter(Boolean)))
  );
  if (fromGit && fromGit.length) return fromGit.filter((f) => !/(^|\/)\.claude\/worktrees\//.test(f)).slice(0, max).sort();
  const out = [];
  const walk = async (dir) => {
    if (out.length >= max) return;
    let entries;
    try {
      entries = await readdir2(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = join4(dir, e.name);
      const rel = relative(root, abs).split(sep).join("/");
      if (e.isDirectory()) {
        if (/^(node_modules|\.git|\.next|\.next-.*|dist|build|out|\.astro|\.vercel|\.turbo|coverage|vendor|\.cache|\.claude)$/.test(e.name)) continue;
        await walk(abs);
      } else if (e.isFile()) out.push(rel);
      if (out.length >= max) return;
    }
  };
  await walk(root);
  return out.sort();
}
async function readText(root, path) {
  try {
    const abs = join4(root, path);
    if ((await stat(abs)).size > 1e6) return null;
    return await readFile3(abs, "utf8");
  } catch {
    return null;
  }
}
async function detectConventions(root, { preferLang = "en", files: given } = {}) {
  const files = given ?? await listFiles(root);
  const packageJson = files.includes("package.json") ? await readText(root, "package.json") : null;
  const framework = detectFramework(files, packageJson);
  const remaining = postGroups(files);
  let group = null;
  let samples = [];
  while (remaining.length) {
    const g = pickGroup(remaining, preferLang);
    remaining.splice(remaining.indexOf(g), 1);
    const read = [];
    for (const p of samplePaths(g)) {
      const content = await readText(root, p);
      if (content !== null) read.push({ path: p, content });
    }
    if (g.format === "module" && !read.some((s) => sampleShape(s.path, s.content))) continue;
    group = g;
    samples = read.filter((s) => sampleShape(s.path, s.content));
    break;
  }
  const shape = samples[0] ? sampleShape(samples[0].path, samples[0].content) : null;
  const typeFile = shape?.typeFrom && samples[0] ? resolveImport(samples[0].path, shape.typeFrom, files) : null;
  const urlPattern = routeUrlPattern(files, framework, group);
  const sameDir = group ? postGroups(files).filter((g) => g.dir === group.dir) : [];
  const otherExts = sameDir.filter((g) => g.ext !== group?.ext).map((g) => ({ ext: g.ext, count: g.files.length }));
  const posts = [];
  for (const f of sameDir.flatMap((g) => g.files).sort().slice(-80)) {
    const src = await readText(root, f);
    if (src === null) continue;
    const slug = slugFor(f, src);
    posts.push({ path: f, slug, title: titleOf(f, src), url: urlPattern && !urlPattern.includes(":") ? urlPattern.replace("{slug}", slug) : null });
  }
  const fields = shape?.fields.map((f) => f.key) ?? [];
  const summary = group ? `${FRAMEWORK_LABEL[framework]} site. Posts are ${formatLabel(group.ext)}s in ${group.dir}${group.lang ? ` (${group.langs.length} languages; new posts go in ${group.lang})` : ""}${fields.length ? `, with ${fields.slice(0, 10).join(", ")}${fields.length > 10 ? "\u2026" : ""}` : ""}.` : `${FRAMEWORK_LABEL[framework]} site. No existing blog posts were found.`;
  return {
    framework,
    frameworkLabel: FRAMEWORK_LABEL[framework],
    summary,
    posts: group ? { dir: group.dir, ext: group.ext, format: group.format, formatLabel: formatLabel(group.ext), count: group.files.length, lang: group.lang, langs: group.langs, template: samples[0]?.path ?? group.files[0], otherExts, otherSample: samples[1]?.path ?? null, shape, typeFile, fileNaming: namingOf(group.files) } : null,
    urlPattern,
    existingPosts: posts
  };
}
function namingOf(files) {
  const count = (re) => files.filter((f) => re.test(f)).length;
  const dated = count(/(^|\/)\d{4}-\d{1,2}-\d{1,2}-[^/]+$/);
  const folder = count(/\/[^/]+\/(index|page)\.[a-z]+$/i);
  if (dated > files.length / 2) return "YYYY-MM-DD-<slug>.<ext>";
  if (folder > files.length / 2) return "<slug>/index.<ext>";
  return "<slug>.<ext>";
}
var SKIP_DIR, BLOGGY, LOCALE, EXTS, FRAMEWORK_LABEL, FORMAT_NAME, dirname, basename2;
var init_conventions = __esm({
  "src/conventions.mjs"() {
    SKIP_DIR = /(^|\/)(node_modules|dist|build|out|\.next|\.astro|\.vercel|\.git|\.github|vendor|coverage|public|static|assets|__tests__|tests?|fixtures|e2e|scripts|\.changeset)(\/|$)/;
    BLOGGY = /^(blog|blogs|posts?|articles?|guides?|news|journal|stories|insights|updates|_posts)$|blog|posts?$/i;
    LOCALE = /^[a-z]{2}(?:[-_][A-Za-z]{2,4})?$/;
    EXTS = ["md", "mdx", "markdown", "ts", "js", "json"];
    FRAMEWORK_LABEL = { nextjs: "Next.js", astro: "Astro", hugo: "Hugo", jekyll: "Jekyll", gatsby: "Gatsby", eleventy: "Eleventy", other: "Another framework" };
    FORMAT_NAME = { md: "Markdown", mdx: "MDX", module: "data module" };
    dirname = (p) => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
    basename2 = (p) => p.split("/").pop() ?? "";
  }
});

// src/rules.mjs
function rulesFilesIn(files, limit = 5) {
  const set = new Set(files);
  const named = RULES_FILES.filter((f) => set.has(f));
  const guides = files.filter((f) => STYLE_GUIDE.test(f) && !/(^|\/)node_modules\//.test(f)).sort((a, b) => a.split("/").length - b.split("/").length);
  return [.../* @__PURE__ */ new Set([...named, ...guides])].slice(0, limit);
}
function sections(md) {
  const out = [];
  let current = { heading: "", text: "" };
  for (const line of md.split("\n")) {
    const h = /^#{1,4}\s+(.+)$/.exec(line);
    if (h) {
      if (current.text.trim() || current.heading)
        out.push(current);
      current = { heading: h[1].trim(), text: "" };
    } else
      current.text += `${line}
`;
  }
  out.push(current);
  return out;
}
function sentencesOf(text) {
  const out = [];
  for (const block of text.split(/\n\s*\n|\n(?=\s*[-*]\s|\s*\d+\.\s)/)) {
    const flat = block.replace(/^\s*[-*]\s+|^\s*\d+\.\s+/gm, "").replace(/\s*\n\s*/g, " ").trim();
    if (!flat)
      continue;
    let buf = "";
    let inQuote = false;
    for (let i = 0; i < flat.length; i++) {
      const c = flat[i];
      buf += c;
      if (c === '"')
        inQuote = !inQuote;
      const close = /^[*_]*(?=\s|$)/.exec(flat.slice(i + 1));
      if (!inQuote && /[.!?;]/.test(c) && close && !/\b(e\.g|i\.e|etc|vs|incl)\.$/i.test(buf)) {
        buf += close[0];
        i += close[0].length;
        out.push(buf.trim());
        buf = "";
      }
    }
    if (buf.trim())
      out.push(buf.trim());
  }
  return out;
}
function listItems(s) {
  return s.replace(/\([^)]*\)/g, " ").split(/,|\bor\b|\band\b|\bnor\b|\//).map((x) => x.trim().replace(/^["']|["']$/g, "").replace(/[.:;]+$/, "").trim()).filter(Boolean);
}
function pushTerm(out, term, when, source, rule) {
  const t = term.trim().replace(/\s+/g, " ");
  if (t.length < 2 || t.length > 60)
    return;
  if (/^(the|a|an|any|this|that|it|them|they|one|ones|anything|everything)$/i.test(t))
    return;
  const existing = out.find((b) => b.term.toLowerCase() === t.toLowerCase() || fullMatch(termPattern(b.term), t) || fullMatch(termPattern(t), b.term));
  if (existing) {
    if (when === "always")
      existing.when = "always";
    return;
  }
  out.push({ term: t, when, source, rule: rule.slice(0, 300) });
}
function extractRules(path, content) {
  const banned = [];
  const requiredPhrases = [];
  let noFixedPrices = null;
  for (const line of content.split("\n")) {
    if (!/\bgrep\b/.test(line) || !/\b(banned|forbidden|must print nothing|should print nothing|must be empty|never)\b/i.test(line))
      continue;
    for (const m of line.matchAll(/["']([^"']*\|[^"']*)["']/g)) {
      for (const part of m[1].split("|")) {
        const term = part.replace(/\\b|\\s\+?|\\/g, (x) => x.startsWith("\\s") ? " " : "").trim();
        if (term && !/[()[\]{}^$*+?]/.test(term))
          pushTerm(banned, term, "always", path, strip(line.trim()));
      }
    }
  }
  for (const m of content.matchAll(/(?:claim|line|wording|phrase|tagline|sentence|say|use(?: exactly)?)\s*:?\s*\*\*\s*["“]([^"”]{12,240})["”]\s*\*\*/gi)) {
    if (!requiredPhrases.some((r) => r.phrase === m[1]))
      requiredPhrases.push({ phrase: m[1].trim(), source: path });
  }
  const prose = content.replace(/```[\s\S]*?```/g, "\n");
  for (const sec of sections(prose)) {
    if (TECHNICAL.test(sec.heading) && !CONTENT.test(sec.heading.replace(TECHNICAL, "")))
      continue;
    for (const raw of sentencesOf(sec.text)) {
      const s = strip(raw);
      if (s.length > 1200)
        continue;
      const plain = strip(raw.replace(/`[^`]*`/g, " "));
      const bare = /^(?:and\s+)?never\s+(.+?)[.;]?$/i.exec(s);
      if (bare && !VERBS.test(bare[1])) {
        const items = listItems(bare[1]);
        if (items.length && items.every(isName))
          for (const it of items)
            pushTerm(banned, it, "always", path, s);
      }
      for (const m of s.matchAll(/\b(?:never|don't|do not|must not|avoid)\s+(?:mention(?:ing)?|nam(?:e|ing)|say(?:ing)?|us(?:e|ing)|writ(?:e|ing)|includ(?:e|ing)|promis(?:e|ing))\s+((?:[^.;:]|[.:](?=\S))+)/gi)) {
        for (const d of m[1].matchAll(/\(([^)]*)\)/g))
          for (const dom of d[1].matchAll(/\b[a-z0-9-]+\.[a-z]{2,}\b/gi))
            pushTerm(banned, dom[0], "always", path, s);
        if (/^["“]/.test(m[1].trimStart()))
          continue;
        const object = m[1].split(/\s[—–-]\s|\b(?:not about|except|unless|instead|other than|apart from)\b/i)[0] ?? "";
        const body = object.replace(/\([^)]*\)/g, " ").replace(/"[^"]*"|“[^”]*”/g, " ");
        const items = listItems(body).filter((it) => !/^(the|a|an|any|it|them|either|too|also|copy|text|words?|this|that)$/i.test(it));
        const clean2 = items.every((it) => /^[a-z][\w-]*$/i.test(it) || isName(it) && it.split(" ").length <= 3);
        if (clean2)
          for (const it of items)
            pushTerm(banned, it, "always", path, s);
      }
      if (plain.length <= 400 && !ALLOW.test(plain.split('"')[0])) {
        let pos = 0;
        for (const m of plain.matchAll(/"([^"]{2,80})"/g)) {
          const before = plain.slice(pos, m.index);
          const negated = NEG.test(plain.slice(Math.max(0, (m.index ?? 0) - 60), m.index));
          if (negated && !ALLOW.test(before) && !/^[A-Z][^"]{30,}[.!?]$/.test(m[1]))
            pushTerm(banned, m[1], "always", path, s);
          pos = (m.index ?? 0) + m[0].length;
        }
      }
      const only = /^(.+?)\s+only\s+(?:on|in)\s+(?:a\s+|the\s+)?(?:pages?|posts?|articles?)\s+(?:that|which|about)\b/i.exec(s);
      if (only) {
        const names = listItems(only[1].replace(/^.*?:\s*/, "")).map((x) => x.replace(/\s*\([^)]*\)/, "")).filter(isName);
        const domains = [...only[1].matchAll(/\(([a-z0-9-]+\.[a-z]{2,})\)/gi)].map((d) => d[1]);
        for (const n of [...names, ...domains])
          pushTerm(banned, n, "unless_topic", path, s);
      }
      if (!noFixedPrices && (/\b(never|don't|do not|no|avoid)\b[^.]{0,60}\b(fixed|specific|hard-?coded|exact|static)\s+prices?\b/i.test(s) || /\bprices?\s+(?:are|is)\s+regional\b/i.test(s) || /\b(never|don't|do not)\s+(?:write|put|include|state|quote|mention)\s+[^.]{0,40}\bprices?\s+(?:in|into|on)\s+(?:blog\s+)?(?:posts?|articles?|copy|content|pages?)\b/i.test(s))) {
        noFixedPrices = { source: path, rule: s.slice(0, 300) };
      }
    }
  }
  return { banned, noFixedPrices, requiredPhrases };
}
function rulesExcerpt(content, max = 5e3) {
  if (content.length <= max)
    return content.trim();
  const picked = [];
  let size = 0;
  for (const sec of sections(content)) {
    const technical = TECHNICAL.test(sec.heading) && !CONTENT.test(sec.heading.replace(TECHNICAL, ""));
    if (technical || !CONTENT.test(`${sec.heading} ${sec.text}`))
      continue;
    const block = `${sec.heading ? `## ${sec.heading}
` : ""}${sec.text.trim()}
`;
    if (size + block.length > max) {
      if (!picked.length)
        picked.push(block.slice(0, max));
      break;
    }
    picked.push(block);
    size += block.length;
  }
  return picked.join("\n").trim();
}
function buildRepoRules(repo, files, now = /* @__PURE__ */ new Date()) {
  const banned = [];
  const requiredPhrases = [];
  let noFixedPrices = null;
  const excerpts = [];
  const per = Math.max(1500, Math.floor(6e3 / Math.max(1, files.length)));
  for (const f of files) {
    const r = extractRules(f.path, f.content);
    for (const b of r.banned)
      pushTerm(banned, b.term, b.when, b.source, b.rule);
    for (const p of r.requiredPhrases)
      if (!requiredPhrases.some((x) => x.phrase === p.phrase))
        requiredPhrases.push(p);
    noFixedPrices ??= r.noFixedPrices;
    const ex = rulesExcerpt(f.content, per);
    if (ex)
      excerpts.push(`From ${f.path}:
${ex}`);
  }
  return { files: files.map((f) => f.path), banned, noFixedPrices, requiredPhrases, excerpt: excerpts.join("\n\n").slice(0, 6500), repo, fetchedAt: now.toISOString() };
}
function fullMatch(re, s) {
  re.lastIndex = 0;
  const m = re.exec(s);
  return Boolean(m && m.index === 0 && m[0].length === s.length);
}
function termPattern(term) {
  const words = term.trim().split(/\s+/).map(escapeRe2);
  if (words.length === 1 && /^[A-Za-z]{4,}$/.test(term)) {
    const stem = term.replace(/(es|s)$/i, "");
    return new RegExp(`(?<![\\w-])${escapeRe2(stem)}(?:s|es|ed|ing|er|ers)?(?![\\w-])`, "gi");
  }
  return new RegExp(`(?<![\\w-])${words.join("[\\s-]+")}(?![\\w-])`, "gi");
}
function contextOf(text, index) {
  const start = Math.max(text.lastIndexOf("\n", index), text.lastIndexOf(". ", index) + 1, index - 140, 0);
  let end = text.indexOf("\n", index);
  if (end === -1 || end - index > 160)
    end = Math.min(text.length, index + 160);
  return text.slice(start, end).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}
function checkDraftAgainstRules(text, rules, opts = {}) {
  const out = [];
  const title = opts.title ?? "";
  const copy = text.replace(/\]\([^)]*\)/g, "]").replace(/\b(href|src)="[^"]*"/g, "");
  const hits = [];
  for (const b of rules.banned) {
    const re = termPattern(b.term);
    if (b.when === "unless_topic" && termPattern(b.term).test(title))
      continue;
    const m = re.exec(copy);
    if (m && !hits.some((h) => h.at === m.index))
      hits.push({ kind: "banned_term", found: m[0], context: contextOf(copy, m.index), source: b.source, rule: b.rule, at: m.index });
  }
  for (const { at: _at, ...h } of hits.sort((a, b) => a.at - b.at)) {
    void _at;
    out.push(h);
  }
  if (rules.noFixedPrices) {
    const seen = /* @__PURE__ */ new Set();
    for (const m of copy.matchAll(PRICE)) {
      if (seen.has(m[0]) || seen.size >= 5)
        continue;
      seen.add(m[0]);
      out.push({ kind: "fixed_price", found: m[0].trim(), context: contextOf(copy, m.index ?? 0), source: rules.noFixedPrices.source, rule: rules.noFixedPrices.rule });
    }
  }
  return out;
}
function rulesForWriter(rules, title) {
  const always = rules.banned.filter((b) => b.when === "always" || !termPattern(b.term).test(title)).map((b) => b.term);
  const lines = [`The site's repository (${rules.repo}) has its own content rules. Follow them; they override anything else here.`];
  if (always.length)
    lines.push(`Never write these words or names anywhere in the page: ${always.map((t) => `"${t}"`).join(", ")}.`);
  if (rules.noFixedPrices)
    lines.push("Never write a fixed price or currency amount. Point readers to the pricing page instead.");
  for (const p of rules.requiredPhrases)
    lines.push(`When the page talks about this topic, use exactly: "${p.phrase}"`);
  if (rules.excerpt)
    lines.push(`Rules as written in the repository:
${rules.excerpt}`);
  return lines.join("\n");
}
var RULES_FILES, STYLE_GUIDE, TECHNICAL, CONTENT, strip, NEG, ALLOW, VERBS, isName, escapeRe2, PRICE;
var init_rules = __esm({
  "src/rules.mjs"() {
    RULES_FILES = ["CLAUDE.md", "AGENTS.md", "CONTRIBUTING.md", ".github/CONTRIBUTING.md", "docs/CONTRIBUTING.md", "STYLE.md", "STYLEGUIDE.md", ".cursorrules", ".github/copilot-instructions.md"];
    STYLE_GUIDE = /(^|\/)([\w-]*[-_])?(style[-_ ]?guide|content[-_ ]?(guide|rules|style)|writing[-_ ]?(guide|rules|style)|editorial[-_ ]?(guide|rules)?|brand[-_ ]?voice|voice[-_ ]and[-_ ]tone)\.(md|mdx|txt)$/i;
    TECHNICAL = /\b(design|stack|build|deploy|setup|set up|install|develop|testing|tests|ci|infrastructure|architecture|commands?|scripts?|environment|git|database|api|code style|coding|lint|typescript)\b/i;
    CONTENT = /\b(rules?|copy|content|writing|write|style|tone|voice|brand|blog|posts?|seo|wording|words|claims?|naming|competitors?|pricing|prices?|never|hard rules|editorial|guidelines?)\b/i;
    strip = (s) => s.replace(/\*\*|__/g, "").replace(/`([^`]*)`/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    NEG = /\b(never|don't|do not|no|not|avoid|banned|forbidden|must not|mustn't|shouldn't|should not)\b/i;
    ALLOW = /\b(is fine|are fine|is ok|are ok|is okay|allowed|welcome|exception)\b/i;
    VERBS = /^(mention|name|say|use|write|include|cite|recommend|list|promise)\b/i;
    isName = (s) => /^[A-Z0-9][\w.'-]*(?:\s+[A-Z0-9][\w.'-]*){0,3}$/.test(s) || /^[a-z0-9-]+\.[a-z]{2,}$/i.test(s);
    escapeRe2 = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    PRICE = /(?:[$€£¥₹]\s?\d(?:[\d.,]*\d)?|\b\d(?:[\d.,]*\d)?\s?(?:USD|EUR|GBP|dollars|euros)\b|\b(?:USD|EUR|GBP)\s?\d(?:[\d.,]*\d)?)/g;
  }
});

// src/cli/repo-post.mjs
var repo_post_exports = {};
__export(repo_post_exports, {
  main: () => main3
});
import { resolve } from "node:path";
async function loadRules(root, files) {
  const paths = rulesFilesIn(files);
  const read = [];
  for (const p of paths) {
    const content = await readText(root, p);
    if (content) read.push({ path: p, content });
  }
  return buildRepoRules(root.split("/").pop() ?? "repository", read);
}
async function detect(root, flags) {
  const files = await listFiles(root);
  const report = await detectConventions(root, { files, preferLang: typeof flags.lang === "string" ? flags.lang : "en" });
  const rules = await loadRules(root, files);
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ ...report, rules }, null, 2)}
`);
  const p = report.posts;
  const out = [report.summary, ""];
  if (p) {
    out.push(
      "## Where and how new posts go",
      `Folder:        ${p.dir}${p.lang ? ` (one folder per language: ${p.langs.join(", ")})` : ""}`,
      `Format:        ${p.formatLabel}${p.shape?.frontmatter && p.shape.frontmatter !== "none" ? ` with ${p.shape.frontmatter.toUpperCase()} frontmatter` : ""}, body in ${p.shape?.body === "html" ? "HTML" : "Markdown"}`,
      `File name:     ${p.fileNaming.replace("<ext>", p.ext)}${p.otherExts.length ? ` (the folder also has ${p.otherExts.map((o) => `${o.count} .${o.ext}`).join(", ")}: use .${p.otherExts[0].ext} only if the post needs its components)` : ""}`,
      `Copy this:     ${p.template}${p.otherSample ? ` (also look at ${p.otherSample})` : ""}`
    );
    if (p.shape?.typeName) out.push(`Post type:     ${p.shape.typeName}${p.typeFile ? ` in ${p.typeFile} (read it: limits in its comments apply)` : ""}`);
    if (p.shape?.fields.length) out.push(`Fields:        ${p.shape.fields.map((f) => f.kind === "see template" ? f.key : `${f.key} (${f.kind})`).join(", ")}`);
    out.push(`Public URL:    ${report.urlPattern ?? "not found from the route files; check how the site routes posts before linking"}`, "");
  } else {
    out.push("No existing posts were found. Ask where posts should live and how the site renders them before writing one.", "");
  }
  out.push("## The repository's own content rules");
  if (!rules.files.length) out.push("No rules files (CLAUDE.md, AGENTS.md, CONTRIBUTING.md, a style guide) were found.");
  else {
    out.push(`Read: ${rules.files.join(", ")}`);
    out.push(rulesForWriter(rules, ""));
  }
  out.push("");
  if (report.existingPosts.length) {
    out.push(`## Existing posts (${report.existingPosts.length}${p && p.count > report.existingPosts.length ? ` of ${p.count}` : ""}), to link two to four related ones`);
    for (const e of report.existingPosts) out.push(`- ${e.title}${e.url ? ` \u2192 ${e.url}` : ` (${e.path})`}`);
  }
  out.push(footer("repo-post"));
  process.stdout.write(`${out.join("\n")}
`);
}
async function check(file, flags) {
  const root = resolve(typeof flags.dir === "string" ? flags.dir : ".");
  const abs = resolve(file);
  const content = await readText("/", abs);
  if (content === null) return fail(`Could not read ${file}.`);
  const files = await listFiles(root);
  const rules = await loadRules(root, files);
  const report = await detectConventions(root, { files });
  const title = typeof flags.title === "string" ? flags.title : /^title\s*[:=]\s*["']?(.+?)["']?\s*$/m.exec(content)?.[1] ?? /^#\s+(.+)$/m.exec(content)?.[1] ?? "";
  const violations = checkDraftAgainstRules(content, rules, { title });
  const problems = violations.map((v) => v.kind === "fixed_price" ? `Fixed price "${v.found}" (${v.source}: ${v.rule}) in: "${v.context}"` : `"${v.found}" is not allowed (${v.source}: ${v.rule}) in: "${v.context}"`);
  const rel = abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : abs;
  const p = report.posts;
  if (p) {
    if (!rel.startsWith(`${p.dir}/`)) problems.push(`The post is not in ${p.dir}, where the site's other posts are, so the site may not render it.`);
    if (extOf(rel) !== p.ext) problems.push(`The post is .${extOf(rel)}, but existing posts are .${p.ext}.`);
    const templateSrc = await readText(root, p.template);
    const want = templateSrc ? sampleShape(p.template, templateSrc)?.fields.map((f) => f.key) ?? [] : [];
    const have = sampleShape(rel, content)?.fields.map((f) => f.key) ?? [];
    const missing = want.filter((k) => !have.includes(k));
    if (want.length && missing.length) problems.push(`Fields the template has and this post does not: ${missing.join(", ")}. Fill them, or confirm they are optional in the post type.`);
    const extra = have.filter((k) => !want.includes(k));
    if (want.length && extra.length) problems.push(`Fields this post adds that the template does not have: ${extra.join(", ")}.`);
  }
  if (/\[verify:/i.test(content)) problems.push("The post still has [verify: \u2026] markers: check those facts and remove the markers.");
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ ok: problems.length === 0, problems, rulesFiles: rules.files }, null, 2)}
`);
  if (!problems.length) process.stdout.write(`OK: ${rel} matches the template's fields and breaks none of the rules in ${rules.files.join(", ") || "the repository (no rules files found)"}.
`);
  else {
    process.stdout.write(`${problems.length} thing${problems.length === 1 ? "" : "s"} to fix in ${rel}:
${problems.map((x, i) => `[${i + 1}] ${x}`).join("\n")}
`);
    process.exitCode = 1;
  }
}
async function main3(argv) {
  const { positionals, flags } = parseArgs(argv);
  const [cmd, arg] = positionals;
  if (flags.help || !cmd) return void process.stdout.write(`${USAGE3}
`);
  if (cmd === "detect") return detect(resolve(arg ?? "."), flags);
  if (cmd === "check") return arg ? check(arg, flags) : fail("Pass the post file to check.");
  return fail(`Unknown command "${cmd}".
${USAGE3}`);
}
var USAGE3;
var init_repo_post = __esm({
  "src/cli/repo-post.mjs"() {
    init_conventions();
    init_rules();
    init_args();
    USAGE3 = `Usage:
  repo-post detect [repo-dir] [--lang en] [--json]
      How this repository publishes posts: folder, format, file naming, the post to copy, its fields,
      the public URL, the repository's own content rules, and existing posts to link to.
  repo-post check <post-file> [--dir repo-dir] [--title "Post title"] [--json]
      Checks a written post against the template's fields and the repository's content rules.
      Exits with status 1 when something must change before it ships.`;
  }
});

// src/cli/gsc-opportunities.mjs
var gsc_opportunities_exports = {};
__export(gsc_opportunities_exports, {
  main: () => main4
});
import { readFile as readFile4 } from "node:fs/promises";
import { basename as basename3 } from "node:path";
async function main4(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || !positionals[0]) return void process.stdout.write(`${USAGE4}
`);
  let rows;
  try {
    rows = readRows(await readFile4(positionals[0], "utf8"), basename3(positionals[0]));
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const brand = { brandName: typeof flags.brand === "string" ? flags.brand : "", domain: typeof flags.domain === "string" ? flags.domain : "" };
  const all = findOpportunities(rows, brand);
  const limit = Math.max(1, Number(flags.limit) || 25);
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ rows: rows.length, hasPages: rows.some((r) => r.page), opportunities: all.slice(0, limit) }, null, 2)}
`);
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
  process.stdout.write(`${out.join("\n")}
`);
}
var USAGE4, fmt;
var init_gsc_opportunities = __esm({
  "src/cli/gsc-opportunities.mjs"() {
    init_gsc();
    init_args();
    USAGE4 = `Usage: gsc-opportunities <Queries.csv | rows.json> [--brand "Name"] [--domain yoursite.com] [--limit 25] [--json]

Finds the Google searches one change away from more clicks in 28 days of Search Console data:
pages close to the top, results that rank but are skipped, searches that need their own page, and
searches where two of your pages compete. Brand searches are left out unless two pages compete.`;
    fmt = (n) => Math.round(n).toLocaleString("en-US");
  }
});

// src/cli/main.mjs
var COMMANDS = {
  site: async (a) => (await Promise.resolve().then(() => (init_site2(), site_exports))).site(a),
  gaps: async (a) => (await Promise.resolve().then(() => (init_site2(), site_exports))).gaps(a),
  ask: async (a) => (await Promise.resolve().then(() => (init_answers2(), answers_exports))).ask(a),
  score: async (a) => (await Promise.resolve().then(() => (init_answers2(), answers_exports))).score(a),
  compare: async (a) => (await Promise.resolve().then(() => (init_answers2(), answers_exports))).compare(a),
  "paste-pack": async (a) => (await Promise.resolve().then(() => (init_answers2(), answers_exports))).pastePack(a),
  lift: async (a) => (await Promise.resolve().then(() => (init_answers2(), answers_exports))).lift(a),
  check: async (a) => (await Promise.resolve().then(() => (init_crawler_check(), crawler_check_exports))).main(a),
  "crawler-check": async (a) => (await Promise.resolve().then(() => (init_crawler_check(), crawler_check_exports))).main(a),
  "llms-txt": async (a) => (await Promise.resolve().then(() => (init_llms_txt(), llms_txt_exports))).main(a),
  "repo-post": async (a) => (await Promise.resolve().then(() => (init_repo_post(), repo_post_exports))).main(a),
  gsc: async (a) => (await Promise.resolve().then(() => (init_gsc_opportunities(), gsc_opportunities_exports))).main(a)
};
var HELP = `shipcite: find out who AI recommends instead of you, fix it in your code, and measure it. No API keys.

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
async function main5(argv) {
  const [cmd, ...rest] = argv;
  const run2 = cmd ? COMMANDS[
    /** @type {keyof typeof COMMANDS} */
    cmd
  ] : void 0;
  if (!run2) {
    process.stdout.write(`${HELP}
`);
    if (cmd && cmd !== "help" && cmd !== "--help" && cmd !== "-h") process.exitCode = 1;
    return;
  }
  await run2(rest);
}

// shipcite-entry.mjs
await main5(process.argv.slice(2));
