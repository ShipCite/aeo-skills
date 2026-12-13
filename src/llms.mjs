/**
 * Builds an llms.txt (https://llmstxt.org) from a site's own homepage and sitemap. No AI is used:
 * titles and descriptions come straight from the pages, so the file says what the site says.
 */
import { decodeEntities, elementTexts, metaContent, rawElements, squash, startTags } from "./html.mjs";
import { brandFromDomain, get } from "./http.mjs";

const locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));

/** Page URLs from the sitemap (following one level of sitemap index). */
export async function sitemapUrls(origin) {
  const robots = await get(`${origin}/robots.txt`, { maxBytes: 500_000 });
  const declared = robots.ok && robots.status === 200 ? [...robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]) : [];
  for (const candidate of [...new Set([...declared.slice(0, 2), `${origin}/sitemap.xml`])]) {
    const res = await get(candidate, { maxBytes: 5_000_000 });
    if (!res.ok || res.status !== 200 || !/<(urlset|sitemapindex)/i.test(res.text)) continue;
    if (/<sitemapindex/i.test(res.text)) {
      const out = [];
      for (const child of locs(res.text).slice(0, 3)) {
        const c = await get(child, { maxBytes: 5_000_000 });
        if (c.ok && c.status === 200) out.push(...locs(c.text));
        if (out.length > 500) break;
      }
      return out;
    }
    return locs(res.text);
  }
  return [];
}

/** A language folder (/de, /pt-br, /zh-hans): real language codes only, so /vs/ and /ai/ are not taken for one. */
export const LOCALE_PREFIX = /^\/(?:en|de|fr|es|pt|it|nl|pl|sv|da|no|nb|fi|ja|ko|zh|ru|tr|ar|he|cs|hu|ro|uk|el|id|th|vi|ms|hi|bg|hr|sk|sl|lt|lv|et|ca|sr)(?:[-_][a-z]{2,4})?(?:\/|$)/i;
const SKIP_PATH = /^\/(login|log-in|signin|sign-in|signup|sign-up|register|logout|account|cart|checkout|search|thank-you|thanks)(\/|$)/i;

const clean = (s, max) => squash(s ?? "").slice(0, max);

export function sectionFor(path) {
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

/** Ranks paths so the pages an AI agent most needs come first: short, product, pricing, docs; dated posts and changelogs last. */
export function pathScore(path) {
  const segs = path.split("/").filter(Boolean);
  const first = segs[0]?.toLowerCase() ?? "";
  let score = 10 - segs.length * 2;
  // Bonuses go to the section pages themselves (/pricing, /customers), not to everything under them.
  if (segs.length === 1 && /^(pricing|plans)$/.test(first)) score += 6;
  if (segs.length === 1 && /^(features?|product|vs|compare|alternatives?|integrations?|docs?|about|customers?|solutions?|use-cases?)$/.test(first)) score += 3;
  if (segs.length > 1 && /^(vs|compare|alternatives?|docs?|features?)$/.test(first)) score += 2;
  if (/(tag|category|author)s?$|^page$/.test(first) || /page\/\d|\?|#/i.test(path)) score -= 8;
  if (/^(changelog|release-notes|releases|news|press)$/.test(first) || /(^|\/)\d{4}[-/]\d{2}/.test(path)) score -= 5;
  return score;
}

/** A page's title and description as the page itself states them. */
export function pageFacts(html, siteName) {
  const metas = startTags(html, "meta");
  // The page's own <title> first: many sites leave og:title at the site-wide default.
  const raw = decodeEntities(rawElements(html, "title")[0]?.body ?? "").trim() || metaContent(metas, "property", "og:title") || elementTexts(html, ["h1"])[0] || "";
  const suffix = new RegExp(`\\s*[|·–—-]\\s*${siteName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
  return {
    title: clean(raw, 90).replace(suffix, ""),
    description: clean(metaContent(metas, "name", "description") || metaContent(metas, "property", "og:description"), 180),
  };
}

const ORDER = ["Main pages", "Product", "Comparisons", "Documentation", "Blog and guides", "Optional"];

/** The llms.txt text for a site summary and its pages. Pure. */
export function renderLlmsTxt({ siteName, domain, summary, pages }) {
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

export async function generateLlmsTxt(domain, { maxPages = 24 } = {}) {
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
  // Translated copies (/de, /fr/...) repeat the main pages; llms.txt lists the site in its main language.
  const homeLocale = unique.some((u) => !LOCALE_PREFIX.test(new URL(u).pathname));
  const ranked = unique
    .map((u) => ({ u, path: new URL(u).pathname }))
    .filter((x) => x.path !== "/" && !/\.(xml|pdf|jpg|jpeg|png|gif|svg|webp|zip)$/i.test(x.path) && !SKIP_PATH.test(x.path) && !(homeLocale && LOCALE_PREFIX.test(x.path)))
    .sort((a, b) => pathScore(b.path) - pathScore(a.path));
  // No folder takes over the list (case studies, changelogs, posts): at most a sixth of it each,
  // and posts at most a third in all, so the product pages come first.
  const picked = [];
  const perFolder = new Map();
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
        const res = await get(u, { maxBytes: 1_500_000 });
        if (!res.ok || res.status !== 200) return null;
        const facts = pageFacts(res.text, siteName);
        return facts.title ? { url: res.finalUrl, ...facts, section: sectionFor(path) } : null;
      }),
    );
    pages.push(...batch.filter(Boolean));
  }
  return { ok: true, domain, siteName, summary, pages, sitemapCount: unique.length, text: renderLlmsTxt({ siteName, domain, summary, pages }) };
}
