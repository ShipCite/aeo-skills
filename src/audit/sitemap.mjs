/**
 * The sitemap against the routes: is there one, does it list the pages that should be found, does
 * it list URLs that are not pages, does it carry dates, and does robots.txt point at it.
 */
import { finding, isIndexable, plural } from "./check.mjs";
import { robotsFile, sitemapFix } from "./fixes.mjs";
import { unresolved } from "./page.mjs";
import { pathOf } from "./routes.mjs";
import { parseRobots } from "../robots.mjs";

export const CHECKS = {
  "sitemap.missing": "The site has a sitemap",
  "sitemap.route-missing": "Every indexable page is in the sitemap",
  "sitemap.url-no-route": "Every sitemap URL is a page of the site",
  "sitemap.lastmod.missing": "The sitemap carries `lastmod` dates",
  "sitemap.not-in-robots": "robots.txt points at the sitemap",
};

/**
 * @param {import("./page.mjs").Page[]} pages
 * @param {any} site
 * @returns {import("./check.mjs").Check[]}
 */
// Sign-in and account pages are reachable and indexable, and nobody searches for them: leaving them out of a sitemap is a choice, not a gap.
const UTILITY = /(^|\/)(log-?in|log-?out|sign-?in|sign-?up|sign-?out|register|auth|account|password|reset-password|forgot-password|404|500|offline)(\/|\.html?)?$/i;

export function sitemapChecks(pages, site) {
  const out = [];
  const sm = site.sitemap;
  const source = sm.source ?? "static";
  const indexable = pages.filter((p) => isIndexable(p, site));
  if (!sm.found) {
    out.push(finding("sitemap.missing", indexable.length >= 10 ? "fail" : "warn", `No sitemap found${site.rendered ? " at /sitemap.xml" : " in the repository"}; the site has ${plural(indexable.length, "indexable page")}.`, sitemapFix(site), { source }));
    return out;
  }
  const where = sm.file ? { file: sm.file } : {};
  const edit = sm.kind === "file" && sm.file ? `Add it to ${sm.file}` : sm.file ? `Add it to the list ${sm.file} builds` : "Add it to the sitemap";

  if (sm.urls) {
    const listed = new Set(sm.urls.map((u) => u.path));
    if (sm.complete) {
      for (const page of indexable) {
        if (listed.has(pathOf(page.route)) || unresolved(page, "robots") || UTILITY.test(page.route)) continue;
        // A page that names another URL as canonical is a copy; the canonical is the one to list.
        if (page.canonical && pathOf(new URL(page.canonical, "http://self.invalid").pathname) !== pathOf(page.route) && !unresolved(page, "canonical")) continue;
        out.push(finding("sitemap.route-missing", "warn", "Indexable page that the sitemap does not list.", `${edit}, or mark the page \`noindex\` if it should not be found.`, { page, ...where }));
      }
    }
    for (const u of sm.urls) {
      const r = site.resolve(u.path);
      if (r.state === "missing") out.push(finding("sitemap.url-no-route", "fail", `The sitemap lists ${u.path}, which ${site.rendered && r.status ? `answers ${r.status}` : "is not a route of this site"}.`, `Remove ${u.path} from ${sm.file || "the sitemap"}, or restore the page.`, { route: u.path, ...where, source }));
      else if (r.state === "redirect") out.push(finding("sitemap.url-no-route", "fail", `The sitemap lists ${u.path}, which redirects to ${r.to}.`, `List ${r.to} in ${sm.file || "the sitemap"} instead.`, { route: u.path, ...where, source }));
    }
    const dated = sm.urls.filter((u) => u.lastmod).length;
    const undated = sm.urls.filter((u) => u.lastmod === "").length;
    if (dated === 0 && undated === sm.urls.length && sm.urls.length) out.push(finding("sitemap.lastmod.missing", "warn", `None of the sitemap's ${plural(sm.urls.length, "URL")} has a \`lastmod\`; Google and Bing use it to decide what to crawl again.`, lastmodFix(site, sm), { ...where, source }));
  } else if (sm.lastmod === false) out.push(finding("sitemap.lastmod.missing", "warn", "The sitemap is built without `lastmod` dates.", lastmodFix(site, sm), { ...where, source }));

  if (site.robots.found && typeof site.robots.text === "string" && parseRobots(site.robots.text).sitemaps.length === 0) {
    out.push(finding("sitemap.not-in-robots", "warn", "robots.txt has no `Sitemap:` line, so crawlers that never saw the sitemap in a webmaster tool do not find it.", `Add \`Sitemap: https://your-domain/sitemap.xml\` to ${robotsFile(site)}${/robots\.(ts|js)$/.test(site.robots.file ?? "") ? " (the `sitemap` property of the object it returns)" : ""}.`, { file: site.robots.file || undefined, source: site.robots.source ?? "static" }));
  }
  return out;
}

function lastmodFix(site, sm) {
  if (/sitemap\.(ts|js|tsx|jsx)$/.test(sm.file ?? "") && site.framework === "nextjs") return `Return \`lastModified\` for each entry in ${sm.file}, from the content's own date (not \`new Date()\`).`;
  if (sm.kind === "plugin" && site.framework === "astro") return `Give \`@astrojs/sitemap\` a \`serialize\` function in ${sm.file} that sets \`lastmod\` from each page's date.`;
  if (sm.kind === "file") return `Add \`<lastmod>\` with the date each page last changed to ${sm.file}.`;
  return `Set \`lastmod\` for each URL in ${sm.file || "the sitemap"}, from the date the page last changed.`;
}
