/**
 * What a site says about itself and which kinds of pages it has: the homepage's own words, the
 * prices it shows as text, and every sitemap page sorted into the page types that win AI answers
 * (comparisons, alternatives, integrations, use cases, pricing, customers, docs, posts).
 * Comparing those page sets across competitors shows the pages they publish and you do not.
 */
import { decodeEntities, elementTexts, metaContent, rawElements, squash, startTags, visibleText } from "./html.mjs";
import { brandFromDomain, get, normalizeDomain } from "./http.mjs";
import { LOCALE_PREFIX, sitemapUrls } from "./llms.mjs";

/** @typedef {"pricing" | "comparison" | "alternatives" | "integration" | "use_case" | "customers" | "template" | "feature" | "docs" | "post" | "other"} PageType */

/** @type {Record<PageType, string>} */
export const TYPE_LABEL = {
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
  other: "Other pages",
};

/** Why each page type matters for AI answers, in one line. */
export const TYPE_WHY = {
  comparison: "AI answers to \"X vs Y\" and \"is X better than Y\" quote comparison pages, and the vendor's own page is often the one cited.",
  alternatives: "\"Alternatives to X\" is one of the most common buyer questions; answers lean on pages titled that way.",
  integration: "\"Does X work with Y\" questions are answered from integration pages; without one the answer is a guess.",
  use_case: "\"Best X for <team or industry>\" answers pick tools whose pages name that team or industry.",
  customers: "Named customers with numbers are what answers use to back a recommendation.",
  template: "Free tools and templates earn links and citations that product pages do not.",
  pricing: "Answers quote prices; a pricing page with prices as text keeps them right.",
  feature: "One page per main feature lets an answer cite the exact capability.",
  docs: "Docs answer the detailed questions buyers ask before they switch.",
  post: "Posts answer the questions around the product, where most citations come from.",
};

const SEG = (path) => path.toLowerCase().split("/").filter(Boolean);

/** The page type of a URL path. Pure. */
export function classifyPath(path) {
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

/**
 * The products a comparison or alternatives URL names: "/vs/zendesk" → ["zendesk"],
 * "/compare/intercom-vs-zendesk" → ["intercom", "zendesk"], "/zendesk-alternatives" → ["zendesk"].
 * Pure; slugs only, so names come back lowercased with hyphens.
 */
export function namedInPath(path) {
  const segs = SEG(path);
  const out = new Set();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (/^(vs|versus|compare|comparison|comparisons|alternatives?)$/.test(s)) {
      const next = segs[i + 1];
      if (next) for (const part of next.split(/-vs-|-versus-/)) if (part && !/^(vs|alternatives?|the|best|top)$/.test(part)) out.add(part.replace(/-alternatives?$/, "").replace(/^(best|top)-/, ""));
      continue;
    }
    if (/-vs-|-versus-/.test(s)) for (const part of s.split(/-vs-|-versus-/)) out.add(part.replace(/^(compare-)/, ""));
    const alt = /^(?:best-|top-|\d+-)*(.+?)-alternatives?(?:-.*)?$/.exec(s);
    if (alt) out.add(alt[1]);
  }
  return [...out].filter((x) => x.length > 1 && x.length < 40);
}

/** The last path segment as words, for listing integrations and use cases: "/integrations/google-sheets" → "google sheets". */
export const slugWords = (path) => (SEG(path).slice(-1)[0] ?? "").replace(/\.[a-z]+$/, "").replace(/[-_]+/g, " ").trim();

/** Prices written as text on a page: "$29", "€19/mo", "29 USD". Pure. */
export function pricesIn(text) {
  const found = new Set();
  for (const m of text.matchAll(/(?:[$€£]\s?\d[\d,.]*(?:\s?(?:\/|per\s)\s?(?:month|mo|user|seat|year|yr))?)|(?:\d[\d,.]*\s?(?:USD|EUR|GBP)\b)/gi)) found.add(squash(m[0]).replace(/[.,]+$/, ""));
  return [...found].slice(0, 12);
}

/**
 * Sitemap URLs on the site's own host, without translated copies, files and account pages,
 * classified. Pure.
 */
export function classifyUrls(urls, host) {
  const sameHost = [];
  for (const u of urls) {
    try {
      const url = new URL(u);
      if (url.host.replace(/^www\./, "") === host) sameHost.push(url);
    } catch {
      /* not a URL */
    }
  }
  const homeLocale = sameHost.some((u) => !LOCALE_PREFIX.test(u.pathname));
  const seen = new Set();
  const pages = [];
  for (const url of sameHost) {
    // Some sites list a Markdown copy of each page (/blog/x.md) beside it: count the page once.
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

/** Counts per page type. Pure. */
export function typeCounts(pages) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const p of pages) out[p.type] = (out[p.type] ?? 0) + 1;
  return out;
}

/**
 * Reads a site: the homepage's own words and the sitemap's pages by type.
 * @returns {Promise<{ ok: true, domain: string, name: string, title: string, description: string, h1: string, opening: string, prices: string[], schemaTypes: string[], pages: { url: string, path: string, type: PageType }[], counts: Record<string, number>, sitemapFound: boolean } | { ok: false, domain: string, error: string }>}
 */
export async function readSite(input) {
  const domain = normalizeDomain(input);
  if (!domain) return { ok: false, domain: String(input), error: `"${input}" is not a domain.` };
  const home = await get(`https://${domain}/`);
  if (!home.ok) return { ok: false, domain, error: `Could not load https://${domain}/ (${home.error}).` };
  if (home.status !== 200) return { ok: false, domain, error: `https://${domain}/ answered HTTP ${home.status}${home.status === 403 || home.status === 503 ? " (likely a bot-protection layer)" : ""}.` };
  const html = home.text;
  const metas = startTags(html, "meta");
  const name = squash(metaContent(metas, "property", "og:site_name") ?? "").slice(0, 80) || brandFromDomain(domain);
  const types = new Set();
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
    sitemapFound: urls.length > 0,
  };
}

/** Comparison slugs that name a category, not a product: "agentic-marketing", "seo-tools". */
const GENERIC_SLUG = /(^|-)(marketing|automation|software|tools?|platforms?|seo|geo|aeo|analytics|optimization|agenc(y|ies)|tracking|trackers?|monitoring|visibility|search|ai|apps?|solutions?|services?|companies|vendors?|providers?)$/;

const GAP_TYPES = /** @type {PageType[]} */ (["comparison", "alternatives", "integration", "use_case", "customers", "template", "pricing", "feature", "docs", "post"]);

/**
 * The pages competitors publish and you do not. Pure.
 * - types: a page type where at least one competitor has pages and you have none (or far fewer);
 * - aboutYou: competitor pages that compare themselves with you or list alternatives to you;
 * - compared: products competitors write comparison and alternatives pages about, and you do not;
 * - topics: integration and use-case pages competitors have, by name, that you lack.
 * @param {{ domain: string, brand: string, pages: { path: string, type: PageType, url: string }[] }} you
 * @param {{ domain: string, name: string, pages: { path: string, type: PageType, url: string }[] }[]} rivals
 */
export function pageGaps(you, rivals) {
  const yourCounts = typeCounts(you.pages);
  const youSlugs = new Set([you.brand, you.domain.split(".")[0]].map((s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-")).filter(Boolean));
  const types = [];
  for (const type of GAP_TYPES) {
    const theirs = rivals.map((r) => ({ name: r.name, count: r.pages.filter((p) => p.type === type).length, examples: r.pages.filter((p) => p.type === type).slice(0, 3).map((p) => p.url) })).filter((r) => r.count > 0);
    if (!theirs.length) continue;
    const mine = yourCounts[type] ?? 0;
    const max = Math.max(...theirs.map((r) => r.count));
    if (mine === 0 || (max >= 5 && mine * 4 <= max)) types.push({ type, label: TYPE_LABEL[type], why: TYPE_WHY[type] ?? "", yours: mine, theirs });
  }
  types.sort((a, b) => Number(b.yours === 0) - Number(a.yours === 0) || Math.max(...b.theirs.map((t) => t.count)) - Math.max(...a.theirs.map((t) => t.count)));

  const aboutYou = [];
  const comparedBy = new Map();
  for (const r of rivals) {
    for (const p of r.pages) {
      if (p.type !== "comparison" && p.type !== "alternatives") continue;
      const named = namedInPath(p.path);
      if (named.some((n) => youSlugs.has(n))) aboutYou.push({ rival: r.name, url: p.url, type: p.type });
      for (const n of named) {
        if (youSlugs.has(n) || n === r.domain.split(".")[0]) continue;
        if (!comparedBy.has(n)) comparedBy.set(n, new Set());
        comparedBy.get(n).add(r.name);
      }
    }
  }
  const yourNamed = new Set(you.pages.filter((p) => p.type === "comparison" || p.type === "alternatives").flatMap((p) => namedInPath(p.path)));
  const compared = [...comparedBy.entries()].filter(([n]) => !yourNamed.has(n) && !GENERIC_SLUG.test(n)).map(([n, by]) => ({ product: n, by: [...by] })).sort((a, b) => b.by.length - a.by.length).slice(0, 15);

  const topicGaps = (type) => {
    const mine = new Set(you.pages.filter((p) => p.type === type).map((p) => slugWords(p.path)));
    const by = new Map();
    for (const r of rivals) for (const p of r.pages.filter((x) => x.type === type && SEG(x.path).length >= 2)) {
      const w = slugWords(p.path);
      if (!w || mine.has(w)) continue;
      if (!by.has(w)) by.set(w, new Set());
      by.get(w).add(r.name);
    }
    return [...by.entries()].map(([topic, s]) => ({ topic, by: [...s] })).sort((a, b) => b.by.length - a.by.length).slice(0, 15);
  };
  return { types, aboutYou, compared, topics: { integration: topicGaps("integration"), use_case: topicGaps("use_case") } };
}
