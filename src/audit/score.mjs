/**
 * The audit score: 100 minus what the findings cost. Each check has a weight; a failing check loses
 * its weight, a warning half of it, scaled by the share of pages it touches.
 */

/**
 * Points per check. They follow what a finding costs a site in search: being closed to crawlers or
 * serving broken links and missing titles weighs most, hints and nice-to-haves least. A check that
 * did not run (wrong source, group left out with `--only`) is left out of the total.
 */
export const WEIGHTS = {
  "meta.title.missing": 12,
  "meta.title.duplicate": 6,
  "meta.title.length": 3,
  "meta.description.missing": 8,
  "meta.description.duplicate": 4,
  "meta.description.length": 2,
  "meta.canonical.missing": 4,
  "meta.canonical.offsite": 6,
  "meta.canonical.broken": 6,
  "meta.lang.missing": 2,
  "meta.viewport.missing": 6,
  "meta.noindex.in-sitemap": 4,
  "meta.og-image.missing": 2,
  "meta.og-image.relative": 2,
  "meta.og.missing": 2,
  "meta.twitter-card.missing": 1,

  "sitemap.missing": 10,
  "sitemap.route-missing": 4,
  "sitemap.url-no-route": 6,
  "sitemap.lastmod.missing": 2,
  "sitemap.not-in-robots": 2,

  "robots.missing": 2,
  "robots.parse": 2,
  "robots.disallow-all": 16,
  "robots.ai-crawler-blocked": 8,
  "robots.llms-txt.missing": 1,

  "schema.parse-error": 6,
  "schema.required": 6,
  "schema.recommended": 2,
  "schema.home.missing-org": 4,
  "schema.post.missing-article": 2,

  "hreflang.invalid-code": 4,
  "hreflang.no-self": 2,
  "hreflang.no-x-default": 1,
  "hreflang.not-reciprocal": 4,
  "hreflang.noindex": 2,

  "images.alt.missing": 6,
  "images.dimensions.missing": 4,
  "images.large-file": 2,
  "images.format": 2,

  "links.broken": 12,
  "links.redirect": 2,
  "links.empty-href": 2,
  "links.no-text": 3,
  "links.generic-anchor": 1,

  "performance.blocking-script": 2,
  "performance.font-files": 1,
  "performance.font-display": 1,
  "performance.use-client-page": 2,
  "performance.hero-image": 2,
  "performance.lazy-loading": 1,

  "ai.client-rendered": 10,
  "ai.post.no-date": 2,
  "ai.post.no-question-heading": 2,
  "ai.no-direct-answer": 3,
  "ai.no-citations": 2,
  "ai.faq-no-schema": 2,
};

/** The share of a check's weight a finding costs: all of it for a failure, half for a warning. */
export const SEVERITY = { fail: 1, warn: 0.5, pass: 0 };
/** A finding on a single page still costs this share of the weight; one on every page costs all of it. */
export const MIN_SPREAD = 0.5;

/**
 * @param {import("./check.mjs").Check[]} checks every check, passes included
 * @param {number} pageCount how many pages page-level checks apply to
 * @returns {{ score: number, total: number, lost: { id: string, points: number, cost: number, status: "fail" | "warn", count: number }[] }}
 */
export function scoreChecks(checks, pageCount) {
  const byId = new Map();
  for (const c of checks) {
    if (!byId.has(c.id)) byId.set(c.id, []);
    byId.get(c.id).push(c);
  }
  let total = 0;
  const lost = [];
  for (const [id, list] of byId) {
    const weight = WEIGHTS[id] ?? 0;
    total += weight;
    const found = list.filter((c) => c.status !== "pass");
    if (!found.length) continue;
    const status = found.some((c) => c.status === "fail") ? "fail" : "warn";
    const routes = new Set(found.flatMap((c) => (c.route ? [c.route] : [])));
    const affected = Math.max(routes.size, ...found.map((c) => c.routes ?? 0));
    // A finding with no route is about the site as a whole.
    const spread = affected === 0 ? 1 : Math.min(1, Math.max(MIN_SPREAD, affected / Math.max(1, pageCount)));
    lost.push({ id, points: Math.round(weight * SEVERITY[status] * spread * 100) / 100, status, count: found.length });
  }
  const points = lost.reduce((sum, l) => sum + l.points, 0);
  lost.sort((a, b) => b.points - a.points || a.id.localeCompare(b.id));
  // `cost` is what the check takes off the 0 to 100 score; `points` is the same in weight units.
  for (const l of lost) l.cost = total ? Math.round((1000 * l.points) / total) / 10 : 0;
  return { score: total ? Math.max(0, Math.round(100 * (1 - points / total))) : 100, total, lost };
}
