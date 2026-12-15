/**
 * What every check module shares: the shape of a finding, the key `ci` diffs findings by, which
 * pages count as indexable, and how a link's href is read against the page it sits on.
 */
import { isNoindex } from "./page.mjs";
import { pathOf } from "./routes.mjs";

export const GROUPS = ["meta", "sitemap", "robots", "schema", "hreflang", "images", "links", "performance", "ai"];

/**
 * @typedef {{
 *   id: string, group: string, status: "pass" | "warn" | "fail", route?: string, file?: string, line?: number,
 *   target?: string, detail: string, fix: string, source: "static" | "rendered", routes?: number,
 * }} Check
 */

/**
 * One finding. `at.page` gives the route, file and source; `at.target` names what the finding is
 * about when a route can have several of the same check (a link, an image, a schema type).
 * @returns {Check}
 */
export function finding(id, status, detail, fix, at = {}) {
  const page = at.page;
  const file = at.file ?? page?.file;
  return {
    id,
    group: id.slice(0, id.indexOf(".")),
    status,
    ...(page ? { route: page.route } : at.route ? { route: at.route } : {}),
    ...(file ? { file } : {}),
    ...(at.line ? { line: at.line } : {}),
    ...(at.target ? { target: at.target } : {}),
    detail,
    fix,
    source: at.source ?? page?.source ?? "static",
  };
}

/** The identity of a finding across runs: the check, the route and what it is about. Never the wording. */
export const findingKey = (check) => `${check.id}|${check.route ?? ""}|${check.target ?? ""}`;

/** A page search engines may index: it answered 200, is one URL (not a route template), and neither `noindex` nor robots.txt keeps it out. */
export function isIndexable(page, site) {
  return page.status === 200 && !page.dynamic && !page.redirected && !isNoindex(page) && !site.blocked(page.route);
}

export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export const quote = (s, max = 70) => `"${s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s}"`;
export const bareHost = (host) => host.toLowerCase().replace(/^www\./, "");

/**
 * How a link's href reads from the page it is on.
 * @returns {{ kind: "internal", path: string, raw: string, hash: string } | { kind: "external", host: string } | { kind: "pattern", glob: string } | { kind: "anchor" | "empty" | "other" }}
 */
export function readHref(link, page, site) {
  const h = (link.href ?? "").trim();
  if (!h) return { kind: "empty" };
  if (link.pattern) return h.startsWith("/") ? { kind: "pattern", glob: h } : { kind: "other" };
  if (h === "#" || /^javascript:/i.test(h)) return { kind: "empty" };
  if (h.startsWith("#")) return { kind: "anchor" };
  if (/^[a-z][a-z0-9+.-]*:/i.test(h) && !/^https?:/i.test(h)) return { kind: "other" };
  if (/\{\{|\{%|\$\{|<%/.test(h)) return { kind: "other" };
  let url;
  try {
    url = new URL(h, `http://self.invalid${page.base ?? page.route}`);
  } catch {
    return { kind: "other" };
  }
  const host = bareHost(url.hostname);
  if (host !== "self.invalid" && !site.hosts.has(host)) return { kind: "external", host };
  return { kind: "internal", path: pathOf(url.pathname), raw: url.pathname, hash: url.hash };
}

/** A glob with `*` as a regular expression over paths. */
export const globRegExp = (glob) => new RegExp(`^${glob.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}/?$`);

/** Groups items by a key, keeping first-seen order. */
export function groupBy(items, keyOf) {
  const map = new Map();
  for (const it of items) {
    const k = keyOf(it);
    if (k === null || k === undefined) continue;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(it);
  }
  return map;
}

/**
 * The site facts the checks read, for a caller that has pages but no repository behind them (a test,
 * a list of pages from somewhere else). `facts` overrides any of them. `auditRepo` builds the full
 * one: this is the same shape with nothing known beyond the pages.
 * @param {import("./page.mjs").Page[]} pages
 * @param {Record<string, unknown>} [facts]
 */
export function siteOf(pages, facts = {}) {
  const byRoute = new Map(pages.map((p) => [pathOf(p.route), p]));
  return {
    framework: "html",
    label: "Plain HTML",
    rendered: false,
    renderedFrom: "",
    crawled: false,
    hosts: new Set(),
    canonicalHosts: new Set(),
    origin: null,
    sitemap: { found: false, file: "", kind: "", urls: null, complete: false, lastmod: null, source: "static" },
    robots: { found: false, file: "", text: null, source: "static" },
    llms: { found: false, file: "", source: "static" },
    assets: [],
    assetBytes: new Map(),
    fonts: { files: 0, faces: 0, noDisplay: [] },
    imageComponent: false,
    trailingSlash: "",
    routesComplete: true,
    page: (path) => byRoute.get(pathOf(path)),
    blocked: () => false,
    resolve: (path) => ({ state: byRoute.has(path) ? "ok" : "missing" }),
    ...facts,
  };
}
