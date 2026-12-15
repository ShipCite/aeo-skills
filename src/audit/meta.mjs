/**
 * Head tags, page by page: title, description, canonical, `<html lang>`, viewport, robots, Open
 * Graph and the Twitter card. A value the source sets but only knows at run time is never reported
 * as missing.
 */
import { bareHost, finding, groupBy, isIndexable, plural, quote } from "./check.mjs";
import { headFix, shellFix } from "./fixes.mjs";
import { isNoindex, unresolved } from "./page.mjs";
import { pathOf } from "./routes.mjs";

export const CHECKS = {
  "meta.title.missing": "Every indexable page has a title",
  "meta.title.duplicate": "No two indexable pages share a title",
  "meta.title.length": "Titles fit the width Google shows",
  "meta.description.missing": "Every indexable page has a meta description",
  "meta.description.duplicate": "No two indexable pages share a meta description",
  "meta.description.length": "Meta descriptions are between 70 and 165 characters",
  "meta.canonical.missing": "Every indexable page names its canonical URL",
  "meta.canonical.offsite": "No canonical points at another site",
  "meta.canonical.broken": "Every canonical points at a page that exists",
  "meta.lang.missing": "Every page sets `<html lang>`",
  "meta.viewport.missing": "Every page has a viewport tag",
  "meta.noindex.in-sitemap": "No `noindex` page is listed in the sitemap",
  "meta.og-image.missing": "Every indexable page has a social image",
  "meta.og-image.relative": "Social image URLs are absolute",
  "meta.og.missing": "Every indexable page has an Open Graph title and description",
  "meta.twitter-card.missing": "Every indexable page sets a Twitter card",
};

// Google cuts a desktop title at about 580 pixels of 20px Arial. The widths below are estimates of
// that font's advance widths, so the limit leaves a margin: a title is only reported when it is clearly over.
export const TITLE_MAX_PX = 600;
export const TITLE_MIN_CHARS = 10;
export const DESCRIPTION_MIN = 70;
export const DESCRIPTION_MAX = 165;

const NARROW = new Set("iljtfrI.,:;'|!()[] -·".split(""));
const WIDE = new Set("mwMW@%—".split(""));

/** The approximate width of a title in Google's result, in pixels. */
export function titleWidth(title) {
  let px = 0;
  for (const ch of title) {
    if (NARROW.has(ch)) px += ch === " " ? 5.6 : 6;
    else if (WIDE.has(ch)) px += 17;
    else if (/[A-Z]/.test(ch)) px += 13.4;
    else if (/[0-9a-z]/.test(ch)) px += 10.6;
    else if (ch.codePointAt(0) > 0x2e80) px += 20;
    else px += 11;
  }
  return Math.round(px);
}

/** Pages whose canonical names another URL hand their title and description to that URL on purpose. */
function canonicalElsewhere(page, site) {
  if (!page.canonical) return false;
  const p = canonicalPath(page, site);
  return p !== null && p !== pathOf(page.route);
}

function canonicalPath(page, site) {
  try {
    const url = new URL(page.canonical, `http://self.invalid${page.route}`);
    const host = bareHost(url.hostname);
    if (host !== "self.invalid" && site.hosts.size && !site.hosts.has(host)) return null;
    return pathOf(url.pathname);
  } catch {
    return null;
  }
}

function duplicates(pages, field, id, label, site) {
  const out = [];
  const known = pages.filter((p) => p[field] && !unresolved(p, field) && !(p.approx ?? []).includes(field) && !canonicalElsewhere(p, site));
  for (const [, group] of groupBy(known, (p) => p[field].trim().toLowerCase())) {
    if (group.length < 2) continue;
    for (const page of group) {
      const others = group.filter((p) => p !== page).map((p) => p.route);
      out.push(
        finding(id, "warn", `Same ${label} as ${others[0]}${others.length > 1 ? ` and ${plural(others.length - 1, "other page")}` : ""}: ${quote(page[field])}.`, headFix(field, page, site, "that says what only this page is about"), { page, target: "" }),
      );
    }
  }
  return out;
}

/**
 * @param {import("./page.mjs").Page[]} pages
 * @param {any} site
 * @returns {import("./check.mjs").Check[]}
 */
export function metaChecks(pages, site) {
  const out = [];
  const indexable = pages.filter((p) => isIndexable(p, site));
  const sitemapPaths = new Set((site.sitemap.urls ?? []).map((u) => u.path));

  for (const page of indexable) {
    const missing = (field) => !unresolved(page, field);
    if (!page.title && missing("title")) out.push(finding("meta.title.missing", "fail", "No `<title>`: search results and AI answers fall back to the URL.", headFix("title", page, site), { page }));
    else if (page.title && !(page.approx ?? []).includes("title")) {
      const px = titleWidth(page.title);
      if (px > TITLE_MAX_PX) out.push(finding("meta.title.length", "warn", `Title is ${page.title.length} characters, about ${px}px wide; Google cuts titles near 580px: ${quote(page.title, 90)}.`, headFix("title", page, site, "of at most about 60 characters, with the words that matter first"), { page }));
      else if (page.title.length < TITLE_MIN_CHARS) out.push(finding("meta.title.length", "warn", `Title is only ${page.title.length} characters: ${quote(page.title)}.`, headFix("title", page, site, "that names the page and the site"), { page }));
    }
    if (!page.description && missing("description")) out.push(finding("meta.description.missing", "fail", "No meta description: the snippet under the result is whatever text the engine picks.", headFix("description", page, site), { page }));
    else if (page.description && (page.description.length < DESCRIPTION_MIN || page.description.length > DESCRIPTION_MAX)) {
      const n = page.description.length;
      out.push(finding("meta.description.length", "warn", n > DESCRIPTION_MAX ? `Meta description is ${n} characters; results cut it near 160: ${quote(page.description, 90)}.` : `Meta description is only ${n} characters: ${quote(page.description, 90)}.`, headFix("description", page, site, `of ${DESCRIPTION_MIN} to 160 characters`), { page }));
    }

    if (!page.canonical && missing("canonical")) out.push(finding("meta.canonical.missing", "warn", "No canonical URL: copies of this page (query strings, trailing slashes) can be indexed as separate pages.", headFix("canonical", page, site, "pointing at the page's own URL"), { page }));
    else if (page.canonical && /^https?:\/\//i.test(page.canonical)) {
      let host = "";
      try {
        host = bareHost(new URL(page.canonical).hostname);
      } catch {
        host = "";
      }
      // In a crawl of a local server the canonical names the production host; that is the point of it.
      const own = site.canonicalHosts;
      if (host && own.size && !own.has(host)) out.push(finding("meta.canonical.offsite", "fail", `Canonical points at another site: ${page.canonical}.`, headFix("canonical", page, site, "with this site's own URL"), { page }));
    }
    if (page.canonical) {
      const path = canonicalPath(page, site);
      if (path !== null && path !== pathOf(page.route)) {
        const state = site.resolve(path).state;
        const target = site.page(path);
        if (state === "missing") out.push(finding("meta.canonical.broken", "fail", `Canonical points at ${path}, which is not a page of this site.`, headFix("canonical", page, site, "with a URL that exists"), { page }));
        else if (target && isNoindex(target)) out.push(finding("meta.canonical.broken", "fail", `Canonical points at ${path}, which is \`noindex\`.`, headFix("canonical", page, site, "with an indexable URL"), { page }));
      }
    }

    if (!page.og.image && missing("og.image")) out.push(finding("meta.og-image.missing", "warn", "No `og:image`: the link has no picture when it is shared or shown in a chat answer.", headFix("og:image", page, site), { page }));
    // A path in a Markdown file's frontmatter is what the layout is given, not the URL it prints.
    else if (page.og.image && page.builder !== "markdown" && !/^(https?:)?\/\//i.test(page.og.image) && !page.og.image.startsWith("generated:") && !/^data:/.test(page.og.image)) {
      const placeholder = page.og.image.startsWith("{metadataBase}");
      if (!placeholder) out.push(finding("meta.og-image.relative", "warn", `\`og:image\` is a relative URL (${page.og.image}); most scrapers need an absolute one.`, site.framework === "nextjs" && page.source === "static" ? `Set \`metadataBase: new URL("https://your-domain")\` in the root layout's \`metadata\`, so Next.js writes the image URL in full.` : headFix("og:image", page, site, "as a full https:// URL"), { page }));
    }
    if ((!page.og.title && missing("og.title")) || (!page.og.description && missing("og.description"))) {
      const which = [!page.og.title && missing("og.title") ? "og:title" : "", !page.og.description && missing("og.description") ? "og:description" : ""].filter(Boolean).join("` or `");
      out.push(finding("meta.og.missing", "warn", `No \`${which}\`: shared links and chat answers fall back to whatever text the scraper picks.`, headFix("og:title", page, site), { page }));
    }
    if (!page.og.card && missing("card")) out.push(finding("meta.twitter-card.missing", "warn", "No `twitter:card`: X shows the link as bare text.", headFix("twitter:card", page, site), { page }));
  }

  for (const page of pages) {
    if (page.status !== 200 || page.dynamic) continue;
    if (!page.lang && !unresolved(page, "lang")) out.push(finding("meta.lang.missing", "warn", "`<html>` has no `lang`: screen readers and translators guess the language.", shellFix("lang", page, site), { page }));
    if (!page.viewport && !unresolved(page, "viewport")) out.push(finding("meta.viewport.missing", "fail", "No viewport tag: phones render the page at desktop width, which fails Google's mobile checks.", shellFix("viewport", page, site), { page }));
    if (isNoindex(page) && sitemapPaths.has(pathOf(page.route))) out.push(finding("meta.noindex.in-sitemap", "fail", `The page is \`noindex\` (${page.robots}) and listed in the sitemap: the two tell crawlers opposite things.`, `Take ${page.route} out of ${site.sitemap.file || "the sitemap"}, or drop the \`noindex\` if the page should be found.`, { page }));
  }

  out.push(...duplicates(indexable, "title", "meta.title.duplicate", "title", site));
  out.push(...duplicates(indexable, "description", "meta.description.duplicate", "meta description", site));
  return out;
}
