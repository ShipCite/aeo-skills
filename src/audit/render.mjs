/**
 * The rendered side of the audit: real HTML, either from a build folder already on disk or fetched
 * from a server the user names with `--url`. The crawler only issues GET requests, stays on the
 * one host, follows robots.txt, never opens `/api/`, and stops at `maxPages`.
 */
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { get } from "../http.mjs";
import { isAllowed, parseRobots } from "../robots.mjs";
import { pageFromHtml } from "./page.mjs";
import { pathOf } from "./routes.mjs";
import { parseSitemap } from "./static.mjs";

/** Where each framework leaves static HTML after a build, most specific first. */
const BUILD_DIRS = [
  { dir: "out", frameworks: ["nextjs"] },
  { dir: ".next/server/app", frameworks: ["nextjs"], next: true },
  { dir: ".output/public", frameworks: ["nuxt"] },
  { dir: ".svelte-kit/output/prerendered/pages", frameworks: ["sveltekit"] },
  { dir: "build/client", frameworks: ["remix"] },
  { dir: "_site", frameworks: ["jekyll", "eleventy"] },
  { dir: "public", frameworks: ["hugo", "gatsby"] },
  { dir: "dist", frameworks: ["astro", "eleventy", "nuxt", "other", "html"] },
  { dir: "build", frameworks: ["sveltekit", "remix", "other", "html"] },
  { dir: "_site", frameworks: ["other", "html"] },
];

async function exists(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function walk(dir, max) {
  const out = [];
  const visit = async (abs, rel) => {
    if (out.length >= max) return;
    let entries;
    try {
      entries = await readdir(abs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= max) return;
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name === "_next" || e.name === "chunks") continue;
        await visit(join(abs, e.name), `${rel}${e.name}/`);
      } else if (e.isFile()) out.push(`${rel}${e.name}`);
    }
  };
  await visit(dir, "");
  return out;
}

/** The build folder with HTML in it for this framework, or null. */
export async function findBuild(root, framework) {
  for (const b of BUILD_DIRS) {
    if (!b.frameworks.includes(framework)) continue;
    const abs = join(root, b.dir);
    if (b.next) {
      const files = await walk(abs, 5000);
      const html = files.find((f) => f.endsWith(".html") && !/^_/.test(f));
      if (html) return { dir: b.dir, abs, next: true, builtAt: await modified(join(abs, html)) };
    } else if (await exists(join(abs, "index.html"))) return { dir: b.dir, abs, next: false, builtAt: await modified(join(abs, "index.html")) };
  }
  return null;
}

/** When a file was last written, in milliseconds; 0 when it cannot be read. */
async function modified(path) {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return 0;
  }
}

/** The route an HTML file in a build folder is served at. */
export function buildRoute(file) {
  const route = `/${file}`.replace(/\.html?$/, "").replace(/\/index$/, "");
  return route || "/";
}

/**
 * Reads the HTML pages of a build folder.
 * @returns {Promise<Rendered>}
 */
export async function readBuild(build, { maxPages = 200 } = {}) {
  const files = await walk(build.abs, 20_000);
  const html = files.filter((f) => /\.html?$/.test(f) && !/(^|\/)(404|500|_not-found|_error|_global-error|50x)\.html?$/.test(f) && !/(^|\/)_/.test(f));
  html.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  const text = async (f) => {
    try {
      return await readFile(join(build.abs, f), "utf8");
    } catch {
      return null;
    }
  };
  const pages = [];
  for (const f of html.slice(0, maxPages)) {
    const body = await text(f);
    if (body === null) continue;
    // A meta-refresh stub is a redirect, not a page.
    const refresh = /<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'\s>]+)/i.exec(body);
    const route = buildRoute(f);
    if (refresh) {
      pages.push({ redirect: { from: route, to: pathOf(refresh[1].replace(/^https?:\/\/[^/]+/, "")) } });
      continue;
    }
    const page = pageFromHtml(body, { route, source: "rendered" });
    page.base = /(^|\/)index\.html?$/.test(f) && route !== "/" ? `${route}/` : route;
    pages.push({ page });
  }
  const set = new Set(files.map((f) => `/${f}`));
  const statuses = new Map();
  for (const p of pages) {
    if (p.page) statuses.set(p.page.route, { status: 200 });
    else statuses.set(p.redirect.from, { status: 301, to: p.redirect.to });
  }
  const name = (n) => (build.next ? [`${n}.body`, n] : [n]).find((f) => set.has(`/${f}`));
  const sitemapFile = name("sitemap.xml") ?? name("sitemap-index.xml") ?? name("sitemap_index.xml");
  let sitemap = { found: false, file: "", kind: "", urls: null, complete: false, lastmod: null };
  if (sitemapFile) {
    const first = parseSitemap((await text(sitemapFile)) ?? "");
    const urls = [...first.urls];
    for (const child of first.children.slice(0, 20)) {
      const childFile = pathOf(child.replace(/^https?:\/\/[^/]+/, "")).slice(1);
      if (set.has(`/${childFile}`)) urls.push(...parseSitemap((await text(childFile)) ?? "").urls);
    }
    sitemap = { found: true, file: "", kind: "file", urls, complete: true, lastmod: urls.some((u) => u.lastmod) };
  }
  const robotsFile = name("robots.txt");
  return {
    pages: pages.flatMap((p) => (p.page ? [p.page] : [])),
    statuses,
    exists: (path) => set.has(path) || set.has(`${path}.html`) || set.has(`${path === "/" ? "" : path}/index.html`) || (build.next && set.has(`${path}.body`)),
    sitemap,
    robots: robotsFile ? { found: true, file: "", text: await text(robotsFile) } : { found: false, file: "", text: null },
    llms: { found: Boolean(name("llms.txt")), file: "" },
    truncated: Math.max(0, html.length - maxPages),
    skipped: [],
    from: build.dir,
  };
}

/**
 * @typedef {{
 *   pages: import("./page.mjs").Page[], statuses: Map<string, { status: number, to?: string, error?: string }>,
 *   exists?: (path: string) => boolean, sitemap: any, robots: any, llms: any, truncated: number,
 *   skipped: { path: string, why: string }[], from: string, stopped?: string,
 * }} Rendered
 */

const ASSET_EXT = /\.(png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|map|json|xml|txt|pdf|zip|gz|mp4|webm|mp3|woff2?|ttf|otf|eot|webmanifest|wasm|csv|rss|atom)$/i;

/** True when a path matches one of the `--exclude` prefixes (`/app` covers `/app` and `/app/…`, not `/apple`). */
export function isExcluded(path, exclude) {
  return exclude.some((prefix) => {
    const p = prefix.replace(/\/+$/, "") || "/";
    return p === "/" ? true : path === p || path.startsWith(`${p}/`);
  });
}

/** The crawl gives up after this many page requests in a row got no answer. */
export const MAX_FAILURES_IN_A_ROW = 8;

/**
 * Crawls a site the user named: the home page, its sitemap, the routes the repository declares and
 * the internal links found on the way, breadth first.
 * @param {string} baseUrl
 * @param {{ maxPages?: number, concurrency?: number, timeoutMs?: number, exclude?: string[], seeds?: string[], fetch?: typeof get,
 *   onFetch?: (info: { path: string, status: number, error?: string, done: number, of: number }) => void }} [options]
 *   `onFetch` is called after every page request, for progress.
 * @returns {Promise<Rendered>}
 */
export async function crawl(baseUrl, options = {}) {
  const { maxPages = 200, concurrency = 6, timeoutMs = 20_000, exclude = [], seeds = [], fetch = get, onFetch } = options;
  const base = new URL(baseUrl);
  const origin = base.origin;
  const opts = { timeoutMs, maxBytes: 3_000_000 };
  /** @type {Rendered["statuses"]} */
  const statuses = new Map();
  const skipped = [];
  const pages = [];

  const robotsRes = await fetch(`${origin}/robots.txt`, { ...opts, accept: "text/plain,*/*;q=0.5" });
  if (!robotsRes.ok) throw new Error(`Could not reach ${origin}: ${robotsRes.error}.`);
  const robotsFound = robotsRes.status === 200 && !/<(!doctype|html)\b/i.test(robotsRes.text.slice(0, 500));
  const robots = { found: robotsFound, file: "", text: robotsFound ? robotsRes.text : null };
  const parsed = robotsFound ? parseRobots(robotsRes.text) : null;

  const smRes = await fetch(`${origin}/sitemap.xml`, { ...opts, accept: "application/xml,text/xml,*/*;q=0.5" });
  let sitemap = { found: false, file: "", kind: "", urls: null, complete: false, lastmod: null };
  if (smRes.ok && smRes.status === 200 && /<(urlset|sitemapindex)\b/i.test(smRes.text)) {
    const first = parseSitemap(smRes.text);
    const urls = [...first.urls];
    let complete = true;
    for (const child of first.children.slice(0, 10)) {
      // Child sitemaps are read from the server being audited, whatever host the index names.
      const res = await fetch(`${origin}${new URL(child, origin).pathname}`, { ...opts, accept: "application/xml,text/xml,*/*;q=0.5" });
      if (res.ok && res.status === 200) urls.push(...parseSitemap(res.text).urls);
      else complete = false;
    }
    if (first.children.length > 10) complete = false;
    sitemap = { found: true, file: "", kind: "file", urls, complete, lastmod: urls.some((u) => u.lastmod) };
  }
  const llmsRes = await fetch(`${origin}/llms.txt`, { ...opts, accept: "text/plain,*/*;q=0.5" });
  const llms = { found: llmsRes.ok && llmsRes.status === 200 && !/<(!doctype|html)\b/i.test(llmsRes.text.slice(0, 500)) && llmsRes.text.trim().length > 0, file: "" };

  const queue = [];
  const queued = new Set();
  const allowed = (path) => {
    if (path === "/api" || path.startsWith("/api/")) return "is an API route";
    if (isExcluded(path, exclude)) return "is excluded";
    if (parsed && !isAllowed(parsed, "*", path).allowed) return "is disallowed in robots.txt";
    return "";
  };
  const enqueue = (path) => {
    if (queued.has(path)) return;
    queued.add(path);
    const why = allowed(path);
    if (why) skipped.push({ path, why });
    else queue.push(path);
  };
  const startPath = pathOf(base.pathname);
  enqueue(startPath);
  for (const u of sitemap.urls ?? []) enqueue(u.path);
  for (const s of seeds) enqueue(pathOf(s));

  let fetched = 0;
  let truncated = 0;
  let done = 0;
  let failedInARow = 0;
  let stopped = "";
  const visit = async (path) => {
    const res = await fetch(`${origin}${encodeURI(path)}`, opts);
    done++;
    onFetch?.({ path, status: res.ok ? res.status : 0, ...(res.ok ? {} : { error: res.error }), done, of: Math.min(maxPages, fetched + queue.length) });
    if (!res.ok) {
      statuses.set(path, { status: 0, error: res.error });
      failedInARow++;
      stopped = res.error;
      return;
    }
    failedInARow = 0;
    const final = new URL(res.finalUrl);
    const finalPath = pathOf(final.pathname);
    if (final.origin !== origin) {
      statuses.set(path, { status: res.status, to: res.finalUrl });
      return;
    }
    if (finalPath !== path) {
      statuses.set(path, { status: 301, to: finalPath });
      if (statuses.has(finalPath) && statuses.get(finalPath).status !== undefined && queued.has(finalPath)) return;
      queued.add(finalPath);
    }
    statuses.set(finalPath, { status: res.status });
    const type = res.headers.get("content-type") ?? "";
    if (res.status !== 200 || !/html/i.test(type)) return;
    const page = pageFromHtml(res.text, { route: finalPath, source: "rendered", headers: res.headers, status: res.status });
    page.base = final.pathname;
    pages.push(page);
    for (const link of page.links) {
      const h = link.href.trim();
      if (!h || h.startsWith("#") || (/^[a-z][a-z0-9+.-]*:/i.test(h) && !/^https?:/i.test(h))) continue;
      let url;
      try {
        url = new URL(h, final);
      } catch {
        continue;
      }
      if (url.origin !== origin) continue;
      const next = pathOf(url.pathname);
      if (!ASSET_EXT.test(next)) enqueue(next);
    }
  };

  // Breadth first, a few requests at a time, so the pages closest to the home page are read first.
  while (queue.length) {
    const room = maxPages - fetched;
    // A server that stopped answering is not asked another few hundred times.
    if (room <= 0 || failedInARow >= MAX_FAILURES_IN_A_ROW) {
      truncated = queue.length;
      break;
    }
    const batch = queue.splice(0, Math.min(concurrency, room));
    fetched += batch.length;
    await Promise.all(batch.map(visit));
  }
  pages.sort((a, b) => a.route.localeCompare(b.route));
  return { pages, statuses, sitemap, robots, llms, truncated, skipped, from: origin, ...(failedInARow >= MAX_FAILURES_IN_A_ROW ? { stopped } : {}) };
}
