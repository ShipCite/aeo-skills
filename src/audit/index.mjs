/**
 * The local technical SEO audit. `auditRepo(root)` reads the repository (always) and real HTML
 * (a build folder on disk, or a server named with `url`), merges the two into one page model per
 * route, runs every check group over it and scores the result. Nothing is built, executed or sent
 * anywhere; with `url`, only that host is fetched.
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { listFiles } from "../conventions.mjs";
import { isAllowed, parseRobots } from "../robots.mjs";
import { classifyPath } from "../site.mjs";
import { CHECKS as AI, aiChecks } from "./ai.mjs";
import { GROUPS, bareHost, findingKey, isIndexable } from "./check.mjs";
import { CHECKS as HREFLANG, hreflangChecks } from "./hreflang.mjs";
import { CHECKS as IMAGES, imageChecks } from "./images.mjs";
import { CHECKS as LINKS, linkChecks } from "./links.mjs";
import { CHECKS as META, metaChecks } from "./meta.mjs";
import { unresolved } from "./page.mjs";
import { CHECKS as PERFORMANCE, performanceChecks } from "./performance.mjs";
import { crawl, findBuild, readBuild } from "./render.mjs";
import { CHECKS as ROBOTS, robotsChecks } from "./robots.mjs";
import { pathOf, routeIndex } from "./routes.mjs";
import { CHECKS as SCHEMA, schemaChecks } from "./schema.mjs";
import { WEIGHTS, scoreChecks } from "./score.mjs";
import { CHECKS as SITEMAP, sitemapChecks } from "./sitemap.mjs";
import { readStatic } from "./static.mjs";

export { GROUPS, WEIGHTS, findingKey };

/** Every check the audit can run, by group: `{ id: what a pass means }`. */
export const CHECKS = { meta: META, sitemap: SITEMAP, robots: ROBOTS, schema: SCHEMA, hreflang: HREFLANG, images: IMAGES, links: LINKS, performance: PERFORMANCE, ai: AI };

const RUNNERS = { meta: metaChecks, sitemap: sitemapChecks, robots: robotsChecks, schema: schemaChecks, hreflang: hreflangChecks, images: imageChecks, links: linkChecks, performance: performanceChecks, ai: aiChecks };
const ORDER = { fail: 0, warn: 1, pass: 2 };
const LOCAL_HOST = /^(localhost|127\.|0\.0\.0\.0|\[?::1\]?|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.(local|localhost|test|internal)$/;

/** Reads the repository's files from disk, once each, as the static reader wants them: synchronously. */
function diskReader(root) {
  const cache = new Map();
  return {
    read(file) {
      if (!cache.has(file)) {
        let text = null;
        try {
          const abs = join(root, file);
          if (statSync(abs).size <= 1_500_000) text = readFileSync(abs, "utf8");
        } catch {
          text = null;
        }
        cache.set(file, text);
      }
      return cache.get(file);
    },
    size(file) {
      try {
        return statSync(join(root, file)).size;
      } catch {
        return 0;
      }
    },
    /** The source files read so far that were written after `time`. */
    changedSince(time) {
      const out = [];
      for (const [file, text] of cache) {
        if (text === null) continue;
        try {
          if (statSync(join(root, file)).mtimeMs > time) out.push(file);
        } catch {
          // A file that vanished mid-run changes nothing here.
        }
      }
      return out.sort();
    },
  };
}

/** A build this much older than a source file still counts as current: build tools touch files as they go. */
const STALE_SLACK_MS = 60_000;

/** Rendered HTML has no file names: a rendered link or image takes its `file:line` from the same element in source. */
function locate(page, fromSource) {
  if (!fromSource) return;
  const links = new Map();
  for (const l of fromSource.links) if (l.file && !links.has(l.href)) links.set(l.href, l);
  for (const l of page.links) {
    const hit = links.get(l.href) ?? links.get(l.href.replace(/^https?:\/\/[^/]+/, "") || "/");
    if (hit) Object.assign(l, { file: hit.file, line: hit.line });
  }
  const name = (src) => {
    let s = src;
    const inner = /[?&]url=([^&]+)/.exec(src);
    if (inner) {
      try {
        s = decodeURIComponent(inner[1]);
      } catch {
        s = inner[1];
      }
    }
    return s.replace(/[?#].*$/, "").split("/").pop() ?? "";
  };
  const images = new Map();
  for (const i of fromSource.images) if (i.file && name(i.src) && !images.has(name(i.src))) images.set(name(i.src), i);
  for (const i of page.images) {
    const hit = images.get(name(i.src));
    if (hit) Object.assign(i, { file: hit.file, line: hit.line });
  }
}

/** Folders of a monorepo that hold a site of their own, the shallowest first. */
function siteFolders(files) {
  const config = /^(.+)\/(?:(?:next|astro|nuxt|svelte|gatsby|eleventy|react-router)[.-]config\.(?:js|ts|mjs|cjs)|\.eleventy\.c?js|hugo\.(?:toml|ya?ml)|_config\.ya?ml)$/;
  const found = new Set(files.filter((f) => !/(^|\/)(node_modules|tests?|fixtures|examples?|templates?)\//.test(f)).map((f) => config.exec(f)?.[1]).filter((d) => d !== undefined));
  return [...found].sort((x, y) => x.split("/").length - y.split("/").length || x.localeCompare(y));
}

/**
 * Reads a repository and, when there is one, its rendered HTML, into one list of pages and the
 * site facts the checks need. `shipcite links` builds its graph on the same result.
 * @param {string} root
 * @param {AuditOptions} [options]
 */
export async function loadSite(root, options = {}) {
  const { url, maxPages = 200, concurrency = 6, timeoutMs, exclude = [], build = true, fetch } = options;
  const files = options.files ?? (await listFiles(root));
  const disk = options.read ? { read: options.read, size: options.size ?? (() => 0) } : diskReader(root);
  const stat = readStatic({ files, read: disk.read, size: disk.size, maxPages, include: options.include ?? [] });
  const inside = stat.framework === "other" ? siteFolders(files) : [];
  if (inside.length) throw new Error(`No pages found in ${root} itself: the site is in a folder of it. Run the command there: ${inside.slice(0, 3).join(" or ")}${inside.length > 3 ? `, or one of ${inside.length - 3} more` : ""}.`);
  const index = routeIndex(stat.routes);
  const notes = [];

  /** @type {import("./render.mjs").Rendered | null} */
  let rendered = null;
  if (url) {
    const seeds = stat.pages.filter((p) => !p.dynamic).map((p) => p.route);
    rendered = await crawl(url, { maxPages, concurrency, exclude, seeds, ...(timeoutMs ? { timeoutMs } : {}), ...(fetch ? { fetch } : {}), ...(options.onFetch ? { onFetch: options.onFetch } : {}) });
    if (rendered.stopped) notes.push(`Crawled ${rendered.from}: ${rendered.pages.length} pages read, then stopped because the server no longer answered (${rendered.stopped}); ${rendered.truncated} paths were left unread.`);
    else notes.push(`Crawled ${rendered.from}: ${rendered.pages.length} pages read${rendered.truncated ? `, ${rendered.truncated} more queued when --max-pages (${maxPages}) was reached` : ""}.`);
    const blocked = rendered.skipped.filter((s) => s.why !== "is an API route");
    if (blocked.length) notes.push(`Not fetched: ${blocked.length} paths that robots.txt disallows or --exclude names (${blocked.slice(0, 3).map((s) => s.path).join(", ")}${blocked.length > 3 ? ", …" : ""}).`);
    const failed = [...rendered.statuses].filter(([, s]) => s.status === 0);
    if (failed.length) notes.push(`${failed.length} requests failed (${failed[0][0]}: ${failed[0][1].error}); those routes were read from source instead.`);
    // A crawl that read no page proves nothing about the HTML: the checks that need it are reported as not run.
    if (!rendered.pages.length) {
      notes.push(`No page of ${rendered.from} could be read, so everything below comes from the source only.`);
      rendered = null;
    }
  } else if (build && !options.read) {
    const found = await findBuild(root, stat.framework);
    // A build older than the source describes a site that no longer exists: its findings would contradict the code.
    const changed = found && options.staleBuild !== true ? disk.changedSince(found.builtAt + STALE_SLACK_MS).filter((f) => !f.startsWith(`${found.dir}/`)) : [];
    if (found && changed.length) {
      notes.push(`Not read: the build in ${found.dir}/ is older than ${changed.length === 1 ? changed[0] : `${changed.length} source files (${changed[0]}, …)`}. Rebuild it, or pass --url, to have the HTML checked; --stale-build reads it as it is.`);
    } else if (found) {
      rendered = await readBuild(found, { maxPages });
      notes.push(`Read ${rendered.pages.length} built pages from ${found.dir}/${rendered.truncated ? ` (${rendered.truncated} more past --max-pages)` : ""}.`);
    }
  }
  if (stat.truncated) notes.push(`${stat.truncated} routes were not read from source: raise --max-pages (${maxPages}) to cover them.`);

  // Rendered overrides static for the same route; what the HTML cannot say (the file) comes from source.
  const sourcePages = new Map(stat.pages.map((p) => [p.route, p]));
  const templates = new Map(stat.pages.filter((p) => p.dynamic).map((p) => [p.file, p]));
  const pages = [];
  const seen = new Set();
  for (const page of rendered?.pages ?? []) {
    const match = index.match(page.route);
    const from = sourcePages.get(page.route) ?? (match ? templates.get(match.route.file) : undefined);
    if (from) {
      page.file = from.file;
      page.builder = from.builder;
      if (from.metadataFile) page.metadataFile = from.metadataFile;
      if (from.useClient) page.useClient = from.useClient;
      if (from.kind === "post") page.kind = "post";
      locate(page, from);
    } else if (match?.route.kind === "page") page.file = match.route.file;
    if (classifyPath(page.route) === "post") page.kind = "post";
    seen.add(page.route);
    pages.push(page);
  }
  for (const page of stat.pages) {
    if (seen.has(page.route)) continue;
    const status = rendered?.statuses.get(page.route);
    // The server answered for this route with something other than a page (a redirect, an error): that is the truth.
    if (status && status.status !== 0) continue;
    if (page.dynamic && rendered && rendered.pages.some((p) => p.file === page.file)) continue;
    pages.push(page);
  }
  pages.sort((a, b) => a.route.localeCompare(b.route));

  const pick = (name) => (rendered && rendered[name].found ? { ...rendered[name], file: stat[name].file, source: "rendered" } : { ...stat[name], source: "static" });
  const robots = pick("robots");
  const sitemap = pick("sitemap");
  if (sitemap.source === "rendered" && !sitemap.file) sitemap.kind = stat.sitemap.kind || sitemap.kind;
  const llms = pick("llms");
  const parsedRobots = typeof robots.text === "string" ? parseRobots(robots.text) : null;

  // The hosts that are this site: the one crawled, the one the source names, and the one canonicals agree on.
  const hosts = new Set();
  const canonicalHosts = new Set();
  const crawledHost = url ? bareHost(new URL(url).hostname) : "";
  if (crawledHost) hosts.add(crawledHost);
  if (crawledHost && !LOCAL_HOST.test(crawledHost)) canonicalHosts.add(crawledHost);
  if (stat.origin) {
    try {
      canonicalHosts.add(bareHost(new URL(stat.origin).hostname));
    } catch {
      /* not a URL */
    }
  }
  const tally = new Map();
  for (const p of pages) {
    for (const u of [p.canonical, ...((sitemap.urls ?? []).slice(0, 1).map((x) => (x.host ? `https://${x.host}/` : "")))]) {
      if (!/^https?:\/\//i.test(u ?? "")) continue;
      try {
        const h = bareHost(new URL(u).hostname);
        tally.set(h, (tally.get(h) ?? 0) + 1);
      } catch {
        /* not a URL */
      }
    }
  }
  const top = [...tally].sort((a, b) => b[1] - a[1])[0];
  if (top && !canonicalHosts.size) canonicalHosts.add(top[0]);
  else if (top && top[1] >= Math.max(2, pages.length / 2)) canonicalHosts.add(top[0]);
  for (const h of canonicalHosts) hosts.add(h);

  const byRoute = new Map(pages.map((p) => [pathOf(p.route), p]));
  const staticMissing = stat.routesComplete ? "missing" : "unknown";
  const site = {
    framework: stat.framework,
    label: stat.label,
    rendered: Boolean(rendered),
    renderedFrom: rendered?.from ?? "",
    crawled: Boolean(url),
    hosts,
    canonicalHosts,
    origin: stat.origin,
    sitemap,
    robots,
    llms,
    assets: stat.assets,
    assetBytes: stat.assetBytes,
    fonts: stat.fonts,
    imageComponent: stat.imageComponent,
    trailingSlash: stat.trailingSlash,
    routesComplete: stat.routesComplete,
    page: (path) => byRoute.get(pathOf(path)),
    blocked: (path) => Boolean(parsedRobots) && !isAllowed(parsedRobots, "Googlebot", path).allowed,
    /** Where an internal path leads: a page, a redirect, nothing, or not knowable from here. */
    resolve(path, raw) {
      const st = rendered?.statuses.get(path);
      if (st && st.status !== 0) {
        if (st.to) return { state: "redirect", to: st.to, status: st.status };
        return st.status >= 400 ? { state: "missing", status: st.status } : { state: "ok", status: st.status };
      }
      if (rendered?.exists?.(path)) return { state: "ok" };
      const known = byRoute.get(path);
      if (known?.redirected) return typeof known.redirected === "string" ? { state: "redirect", to: known.redirected } : { state: "ok" };
      if (known?.status === 404) return { state: "missing", status: 404 };
      const m = index.match(path);
      if (m) {
        if (m.how === "case") return { state: "missing", how: "case", to: m.route.route };
        if (raw && raw.length > 1 && m.route.kind === "page") {
          if (stat.trailingSlash === "never" && raw.endsWith("/")) return { state: "redirect", to: path };
          if (stat.trailingSlash === "always" && !raw.endsWith("/") && !/\.[a-z0-9]+$/i.test(raw)) return { state: "redirect", to: `${raw}/` };
        }
        return { state: "ok" };
      }
      if (byRoute.has(path)) return { state: "ok" };
      // A full static build is the whole site; a crawl or a partial build is not, so the source decides.
      if (rendered?.exists && rendered.from !== ".next/server/app") return { state: "missing" };
      return { state: staticMissing };
    },
  };
  return { stat, rendered, pages, site, notes };
}

/** Findings for one element shared by many routes (a link in the footer) become one finding that says how many. */
function collapse(findings) {
  const groups = new Map();
  const out = [];
  for (const f of findings) {
    if (!["links", "images", "performance", "schema"].includes(f.group) || !f.route || f.target === undefined) {
      out.push(f);
      continue;
    }
    const key = `${f.id}|${f.target}|${f.line ? `${f.file}:${f.line}` : f.source === "rendered" ? "" : `${f.file ?? ""}`}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  for (const list of groups.values()) {
    const routes = [...new Set(list.map((f) => f.route))].sort();
    if (routes.length === 1) {
      out.push(list[0]);
      continue;
    }
    const { route: _route, ...rest } = list[0];
    out.push({ ...rest, ...(list[0].line ? {} : { file: undefined }), routes: routes.length, examples: routes.slice(0, 5) });
  }
  return out.map((f) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)));
}

/** Checks that cannot say anything on this run, with the reason. */
function notRun(pages, site, groups) {
  /** @type {Map<string, string>} */
  const skip = new Map();
  const indexable = pages.filter((p) => isIndexable(p, site));
  const needHtml = "needs real HTML: pass --url, or build the site first";
  if (!site.rendered) skip.set("ai.client-rendered", needHtml);
  if (!indexable.some((p) => p.hreflang.length && !unresolved(p, "hreflang"))) {
    const why = indexable.some((p) => unresolved(p, "hreflang")) ? `hreflang is set at run time here; ${needHtml.slice(6)}` : "no page declares hreflang alternates";
    for (const id of Object.keys(HREFLANG)) skip.set(id, why);
  }
  if (site.sitemap.found && !site.sitemap.urls) {
    const why = `the sitemap is generated at build time (${site.sitemap.file || "by a plugin"}); ${needHtml.slice(6)}`;
    skip.set("sitemap.route-missing", why);
    skip.set("sitemap.url-no-route", why);
    if (site.sitemap.lastmod === null) skip.set("sitemap.lastmod.missing", why);
  } else if (site.sitemap.found && !site.sitemap.complete) skip.set("sitemap.route-missing", "part of the sitemap is only known at run time; pass --url");
  if (!site.sitemap.found) for (const id of ["sitemap.route-missing", "sitemap.url-no-route", "sitemap.lastmod.missing", "sitemap.not-in-robots"]) skip.set(id, "there is no sitemap");
  if (site.robots.found && typeof site.robots.text !== "string") {
    for (const id of ["robots.parse", "robots.disallow-all", "robots.ai-crawler-blocked", "sitemap.not-in-robots"]) skip.set(id, `robots.txt is generated at run time (${site.robots.file}); ${needHtml.slice(6)}`);
  }
  if (!site.robots.found) {
    for (const id of ["robots.parse", "robots.disallow-all", "robots.ai-crawler-blocked"]) skip.set(id, "there is no robots.txt");
    skip.set("sitemap.not-in-robots", "there is no robots.txt");
  }
  if (!indexable.some((p) => p.kind === "post")) for (const id of ["schema.post.missing-article", "ai.post.no-date", "ai.post.no-question-heading", "ai.no-direct-answer", "ai.no-citations"]) skip.set(id, "no posts found");
  else if (!indexable.some((p) => p.kind === "post" && !unresolved(p, "text"))) for (const id of ["ai.post.no-date", "ai.no-direct-answer", "ai.no-citations"]) skip.set(id, `post text is put together at run time; ${needHtml.slice(6)}`);
  // A field no page settles in the source cannot pass: the theme or layout decides it.
  const settled = (f) => indexable.some((p) => !unresolved(p, f) || (f.startsWith("og.") ? p.og[f.slice(3)] : f === "card" ? p.og.card : p[f]));
  for (const [id, f] of [["meta.title.missing", "title"], ["meta.description.missing", "description"], ["meta.canonical.missing", "canonical"], ["meta.lang.missing", "lang"], ["meta.viewport.missing", "viewport"], ["meta.og-image.missing", "og.image"], ["meta.og.missing", "og.title"], ["meta.twitter-card.missing", "card"]]) {
    if (indexable.length && !settled(f)) skip.set(id, `the theme or layout decides this; ${needHtml.slice(6)}`);
  }
  if (!indexable.some((p) => p.route === "/")) skip.set("schema.home.missing-org", "no home page found");
  if (!site.rendered && !site.routesComplete) skip.set("links.broken", `${site.label} creates routes at build time, so a missing route cannot be told from source; ${needHtml.slice(6)}`);
  if (site.framework !== "nextjs") skip.set("performance.use-client-page", "applies to Next.js app router pages");
  return new Map([...skip].filter(([id]) => groups.includes(id.slice(0, id.indexOf(".")))));
}

/**
 * @typedef {{
 *   url?: string, only?: string[], maxPages?: number, concurrency?: number, timeoutMs?: number, exclude?: string[],
 *   build?: boolean, staleBuild?: boolean, include?: string[], onFetch?: (info: { path: string, status: number, error?: string, done: number, of: number }) => void, fetch?: typeof import("../http.mjs").get, files?: string[], read?: (file: string) => string | null, size?: (file: string) => number,
 * }} AuditOptions
 */

/**
 * Audits a repository.
 * @param {string} root
 * @param {AuditOptions} [options]
 * @returns {Promise<{
 *   framework: string, source: { static: true, rendered: boolean, from?: string }, score: number,
 *   counts: { fail: number, warn: number, pass: number, pages: number, routes: number },
 *   checks: import("./check.mjs").Check[], routes: object[], skipped: { id: string, reason: string }[],
 *   fixFirst: { id: string, points: number, cost: number, status: string, count: number }[], notes: string[],
 * }>}
 */
export async function auditRepo(root, options = {}) {
  const groups = (options.only?.length ? options.only : GROUPS).filter((g) => GROUPS.includes(g));
  const { stat, pages, site, notes } = await loadSite(root, options);
  if (!pages.length) throw new Error(`No pages found in ${root}: expected a Next.js, Astro, SvelteKit, Nuxt, Remix, Gatsby, Eleventy, Hugo or Jekyll site, or a folder with an index.html.`);

  const skip = notRun(pages, site, groups);
  let findings = [];
  for (const g of groups) findings.push(...RUNNERS[g](pages, site).filter((f) => !skip.has(f.id)));
  findings = collapse(findings);
  const found = new Set(findings.map((f) => f.id));
  for (const g of groups) {
    for (const [id, detail] of Object.entries(CHECKS[g])) {
      if (!found.has(id) && !skip.has(id)) findings.push({ id, group: g, status: "pass", detail: `${detail}.`, fix: "", source: site.rendered ? "rendered" : "static" });
    }
  }
  findings.sort((a, b) => ORDER[a.status] - ORDER[b.status] || GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.id.localeCompare(b.id) || (a.route ?? "").localeCompare(b.route ?? "") || (a.target ?? "").localeCompare(b.target ?? "") || (a.file ?? "").localeCompare(b.file ?? ""));

  const indexable = pages.filter((p) => isIndexable(p, site));
  const scored = scoreChecks(findings, indexable.length);
  return {
    framework: stat.label,
    source: { static: true, rendered: site.rendered, ...(site.rendered ? { from: site.renderedFrom } : {}) },
    score: scored.score,
    counts: { fail: findings.filter((f) => f.status === "fail").length, warn: findings.filter((f) => f.status === "warn").length, pass: findings.filter((f) => f.status === "pass").length, pages: pages.length, routes: stat.routes.filter((r) => r.kind === "page").length },
    checks: findings,
    routes: pages.map((p) => ({ route: p.route, ...(p.file ? { file: p.file } : {}), source: p.source, kind: p.kind, indexable: isIndexable(p, site), ...(p.dynamic ? { template: true } : {}), ...(p.status !== 200 ? { status: p.status } : {}), title: p.title, description: p.description, canonical: p.canonical, ...(p.robots ? { robots: p.robots } : {}), ...(p.unresolved.length ? { unresolved: p.unresolved } : {}) })),
    skipped: [...skip].map(([id, reason]) => ({ id, reason })).sort((a, b) => a.id.localeCompare(b.id)),
    fixFirst: scored.lost.slice(0, 3),
    notes,
  };
}
