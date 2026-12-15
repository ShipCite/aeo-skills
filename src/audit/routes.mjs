/**
 * The routes a repository serves, read from its file system: pages, route handlers and public
 * files, for Next.js (app and pages routers), Astro, SvelteKit, Nuxt, Remix, Gatsby, Eleventy,
 * Hugo, Jekyll and plain HTML. Pure functions over the file list; nothing is read from disk here.
 */
import { detectFramework } from "../conventions.mjs";

export const FRAMEWORK_LABEL = { nextjs: "Next.js", astro: "Astro", sveltekit: "SvelteKit", nuxt: "Nuxt", remix: "Remix", gatsby: "Gatsby", eleventy: "Eleventy", hugo: "Hugo", jekyll: "Jekyll", html: "Plain HTML", other: "Unknown framework" };

/**
 * @typedef {"next-app" | "next-pages" | "astro" | "svelte" | "vue" | "remix" | "gatsby" | "markdown" | "html" | "template"} Builder
 * @typedef {{ route: string, file: string, kind: "page" | "handler" | "asset", dynamic: boolean, builder?: Builder, params?: Record<string, string> }} Route
 */

/** The site's framework: the ones `repo-post` knows, plus SvelteKit, Nuxt, Remix and plain HTML. */
export function detectSiteFramework(files, packageJson) {
  const known = detectFramework(files, packageJson);
  if (known !== "other") return known;
  let deps = {};
  try {
    const pkg = packageJson ? JSON.parse(packageJson) : {};
    deps = { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    deps = {};
  }
  const has = (re) => files.some((f) => re.test(f));
  if ("@sveltejs/kit" in deps || has(/^svelte\.config\.(js|ts|mjs)$/)) return "sveltekit";
  if ("nuxt" in deps || "nuxt3" in deps || has(/^nuxt\.config\.(js|ts|mjs)$/)) return "nuxt";
  if (Object.keys(deps).some((d) => d.startsWith("@remix-run/")) || ("@react-router/dev" in deps && has(/^app\/routes\//))) return "remix";
  if (has(/^(content|archetypes)\/.*\.md$/) && has(/^(layouts|themes)\//)) return "hugo";
  if (has(/^config\/_default\/(hugo|config|params|module)\.(toml|ya?ml|json)$/) && has(/^content\//)) return "hugo";
  if (has(/(^|\/)index\.html?$/)) return "html";
  return "other";
}

const SKIP = /(^|\/)(node_modules|\.[^/]+|dist|build|out|_site|coverage|vendor|__tests__|test|tests|fixtures|e2e)(\/|$)/;
const PAGE_EXT = /\.(tsx|jsx|ts|js|mdx|md)$/;

const clean = (route) => {
  const r = `/${route}`.replace(/\/+/g, "/").replace(/\/$/, "");
  return r || "/";
};

/** `[slug]`, `[...rest]` and `[[...rest]]` segments make a route dynamic. */
export const isDynamic = (route) => /\[[^\]]+\]/.test(route);

/** A regular expression that matches the concrete paths of a route pattern. */
export function routeRegExp(route) {
  const source = route
    .split("/")
    .map((seg) => {
      if (/^\[\[\.\.\.[^\]]+\]\]$/.test(seg)) return "(?:.*)?";
      if (/^\[\.\.\.[^\]]+\]$/.test(seg)) return ".+";
      return seg.replace(/[.*+?^${}()|\\]/g, "\\$&").replace(/\[[^\]]+\]/g, "[^/]+");
    })
    .join("/")
    .replace(/\/\(\?:\.\*\)\?$/, "(?:/.*)?");
  return new RegExp(`^${source || "/"}/?$`);
}

/** The route with its parameters filled in: ("/guides/[slug]", { slug: "a" }) → "/guides/a". Null when one is missing. */
export function fillRoute(route, params) {
  let ok = true;
  const out = route.replace(/\[\[?(?:\.\.\.)?([^\]]+)\]\]?/g, (_, name) => {
    const v = params[name];
    if (typeof v === "string" && v) return v;
    if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v.join("/");
    ok = false;
    return "";
  });
  return ok ? clean(out) : null;
}

function nextApp(files, base) {
  /** @type {Route[]} */
  const out = [];
  for (const f of files) {
    if (!f.startsWith(base)) continue;
    const rel = f.slice(base.length);
    const segs = rel.split("/");
    const last = segs.pop() ?? "";
    if (segs.some((s) => s.startsWith("_") || /^\(\.{1,3}\)/.test(s))) continue;
    const path = clean(segs.filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@")).join("/"));
    const dynamic = isDynamic(path);
    if (/^page\.(tsx|jsx|ts|js|mdx|md)$/.test(last)) out.push({ route: path, file: f, kind: "page", dynamic, builder: /\.mdx?$/.test(last) ? "markdown" : "next-app" });
    else if (/^route\.(ts|js|tsx|jsx)$/.test(last)) out.push({ route: path, file: f, kind: "handler", dynamic });
    else if (/^sitemap\.(ts|js|tsx|jsx|xml)$/.test(last)) out.push({ route: clean(`${path}/sitemap.xml`), file: f, kind: "handler", dynamic });
    else if (/^robots\.(ts|js|txt)$/.test(last)) out.push({ route: "/robots.txt", file: f, kind: "handler", dynamic: false });
    else if (/^manifest\.(ts|js|json|webmanifest)$/.test(last)) out.push({ route: /json$/.test(last) ? "/manifest.json" : "/manifest.webmanifest", file: f, kind: "handler", dynamic: false });
    else if (/^(opengraph-image|twitter-image|icon|apple-icon)\d*\.(tsx|jsx|ts|js|png|jpe?g|gif|svg|ico)$/.test(last)) out.push({ route: clean(`${path}/${last.replace(/\.[^.]+$/, "")}`), file: f, kind: "handler", dynamic });
    else if (last === "favicon.ico") out.push({ route: "/favicon.ico", file: f, kind: "asset", dynamic: false });
  }
  return out;
}

function fileRoutes(files, base, { ext, builder, handlers = /$^/, skip = /$^/ }) {
  /** @type {Route[]} */
  const out = [];
  for (const f of files) {
    if (!f.startsWith(base)) continue;
    const rel = f.slice(base.length);
    if (rel.split("/").some((s) => s.startsWith("_")) || skip.test(rel)) continue;
    if (handlers.test(rel)) {
      const route = clean(rel.replace(/\.(ts|js|mjs)$/, "").replace(/(^|\/)index$/, ""));
      out.push({ route, file: f, kind: "handler", dynamic: isDynamic(route) });
      continue;
    }
    if (!ext.test(rel)) continue;
    const route = clean(rel.replace(ext, "").replace(/(^|\/)index$/, ""));
    out.push({ route, file: f, kind: "page", dynamic: isDynamic(route), builder: typeof builder === "function" ? builder(rel) : builder });
  }
  return out;
}

/** Remix flat routes: `blog.$slug.tsx` → /blog/[slug], `_index.tsx` → /, `_auth.login.tsx` → /login. */
function remixRoute(name) {
  const segs = name.replace(/\[([^\]]+)\]/g, (_, lit) => lit.replace(/\./g, "\u0000")).split(".");
  const out = [];
  for (const raw of segs) {
    const seg = raw.replace(/\u0000/g, ".");
    if (seg === "_index" || seg === "index" || seg === "route") continue;
    if (seg.startsWith("_")) continue;
    const s = seg.replace(/_$/, "");
    if (s === "$") out.push("[...splat]");
    else if (s.startsWith("($") && s.endsWith(")")) out.push(`[[...${s.slice(2, -1)}]]`);
    else if (s.startsWith("$")) out.push(`[${s.slice(1)}]`);
    else out.push(s.replace(/^\((.*)\)$/, "$1"));
  }
  return clean(out.join("/"));
}

/** Folders of template pieces (Hugo, Jekyll, Nunjucks, Liquid themes): their HTML files are not pages. */
const TEMPLATE_DIR = /(^|\/)(_?layouts|_?includes|_?partials|_?templates|snippets|shortcodes|archetypes)\//i;

/** The folder a plain HTML site is served from: the shallowest one holding an index.html. */
export function htmlRoot(files) {
  const roots = files.filter((f) => /(^|\/)index\.html?$/.test(f) && !SKIP.test(f) && !TEMPLATE_DIR.test(f)).map((f) => f.replace(/index\.html?$/, ""));
  return roots.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))[0] ?? "";
}

function htmlRoutes(files, base) {
  /** @type {Route[]} */
  const out = [];
  for (const f of files) {
    if (!f.startsWith(base) || !/\.html?$/.test(f)) continue;
    const rel = f.slice(base.length);
    if (SKIP.test(rel) || TEMPLATE_DIR.test(rel) || /^(404|500|50x)\.html?$/.test(rel)) continue;
    out.push({ route: clean(rel.replace(/(^|\/)index\.html?$/, "$1")), file: f, kind: "page", dynamic: false, builder: "html" });
  }
  return out;
}

/** Folders whose files are served as they are, per framework. */
export function publicDirs(framework, files) {
  const has = (dir) => files.some((f) => f.startsWith(dir));
  const candidates = { nextjs: ["public/"], astro: ["public/"], nuxt: ["public/", "static/"], remix: ["public/"], gatsby: ["static/"], sveltekit: ["static/"], hugo: ["static/"], eleventy: ["public/", "static/"], jekyll: ["assets/"], other: ["public/", "static/"], html: [] };
  return (candidates[framework] ?? []).filter(has);
}

/**
 * Every route the repository serves.
 * @param {string[]} files repository files, relative, forward slashes
 * @param {string} framework from `detectSiteFramework`
 * @param {{ input?: string }} [options] `input`: the folder Eleventy's config names, with its slash
 * @returns {{ routes: Route[], router: string }}
 */
export function enumerateRoutes(files, framework, options = {}) {
  /** @type {Route[]} */
  let routes = [];
  let router = "";
  const src = (dir) => (files.some((f) => f.startsWith(`src/${dir}`)) ? `src/${dir}` : dir);
  if (framework === "nextjs") {
    const app = src("app/");
    const pages = src("pages/");
    const hasApp = files.some((f) => f.startsWith(app) && /(^|\/)(page|layout)\.(tsx|jsx|ts|js|mdx)$/.test(f));
    if (hasApp) routes.push(...nextApp(files, app));
    const pageRoutes = fileRoutes(files, pages, { ext: PAGE_EXT, builder: (rel) => (/\.mdx?$/.test(rel) ? "markdown" : "next-pages"), skip: /^(api\/|404\.|500\.)|\.(test|spec|d)\.[jt]sx?$/ });
    for (const f of files) if (f.startsWith(`${pages}api/`) && PAGE_EXT.test(f)) routes.push({ route: clean(`api/${f.slice(pages.length + 4).replace(PAGE_EXT, "").replace(/(^|\/)index$/, "")}`), file: f, kind: "handler", dynamic: isDynamic(f) });
    routes.push(...pageRoutes);
    router = hasApp && pageRoutes.length ? "app and pages routers" : hasApp ? "app router" : "pages router";
  } else if (framework === "astro") {
    routes = fileRoutes(files, "src/pages/", { ext: /\.(astro|md|mdx|html)$/, builder: (rel) => (/\.mdx?$/.test(rel) ? "markdown" : rel.endsWith(".html") ? "html" : "astro"), handlers: /\.(ts|js|mjs)$/ });
  } else if (framework === "sveltekit") {
    for (const f of files) {
      const m = /^src\/routes\/(.*?)\/?\+(page|server)(@[^.]*)?\.(svelte|md|svx|ts|js)$/.exec(f);
      if (!m || (m[2] === "page" && /^(ts|js)$/.test(m[4]))) continue;
      const route = clean(m[1].split("/").filter((s) => !/^\(.*\)$/.test(s)).join("/").replace(/\[\[([^\]]+)\]\]/g, "[[...$1]]").replace(/=[^\]]+\]/g, "]"));
      routes.push({ route, file: f, kind: m[2] === "page" ? "page" : "handler", dynamic: isDynamic(route), ...(m[2] === "page" ? { builder: m[4] === "svelte" ? "svelte" : "markdown" } : {}) });
    }
  } else if (framework === "nuxt") {
    const pages = files.some((f) => f.startsWith("app/pages/")) ? "app/pages/" : src("pages/");
    routes = fileRoutes(files, pages, { ext: /\.vue$/, builder: "vue" });
    for (const f of files) if (/^content\/.*\.(md|mdx)$/.test(f)) routes.push({ route: clean(f.slice(8).replace(/\.mdx?$/, "").replace(/(^|\/)\d+\./g, "$1").replace(/(^|\/)index$/, "")), file: f, kind: "page", dynamic: false, builder: "markdown" });
    for (const f of files) if (/^server\/(routes|api)\//.test(f)) routes.push({ route: clean(f.replace(/^server\/routes\//, "").replace(/^server\//, "").replace(/(\.(get|post))?\.(ts|js)$/, "")), file: f, kind: "handler", dynamic: isDynamic(f) });
  } else if (framework === "remix") {
    for (const f of files) {
      const m = /^app\/routes\/(.+?)\.(tsx|jsx|ts|js|mdx|md)$/.exec(f);
      if (!m) continue;
      const parts = m[1].split("/");
      if (parts.length > 1 && !/^(route|index|_index)$/.test(parts[parts.length - 1])) continue;
      const route = remixRoute(parts.length > 1 ? parts.slice(0, -1).join(".") : parts[0]);
      const handler = /\.(ts|js)$/.test(f) || /\[\.\]|\.xml|\.txt|\.json/.test(m[1]);
      routes.push({ route, file: f, kind: handler ? "handler" : "page", dynamic: isDynamic(route), ...(handler ? {} : { builder: /\.mdx?$/.test(f) ? "markdown" : "remix" }) });
    }
    if (files.includes("app/root.tsx") && !routes.some((r) => r.route === "/") && files.some((f) => /^app\/routes\/_index\./.test(f))) routes.push({ route: "/", file: files.find((f) => /^app\/routes\/_index\./.test(f)), kind: "page", dynamic: false, builder: "remix" });
  } else if (framework === "gatsby") {
    routes = fileRoutes(files, "src/pages/", { ext: PAGE_EXT, builder: (rel) => (/\.mdx?$/.test(rel) ? "markdown" : "gatsby"), skip: /^404\.|\.(test|spec|d)\.[jt]sx?$/ }).map((r) => ({ ...r, route: r.route.replace(/\{[^}]+\}/g, "[id]"), dynamic: r.dynamic || /\{[^}]+\}/.test(r.route) }));
  } else if (framework === "hugo") {
    for (const f of files) {
      const m = /^content\/(.*)\.(md|markdown|html)$/.exec(f);
      if (m) routes.push({ route: clean(m[1].replace(/(^|\/)_?index$/, "").toLowerCase()), file: f, kind: "page", dynamic: false, builder: m[2] === "html" ? "template" : "markdown" });
    }
  } else if (framework === "jekyll") {
    for (const f of files) {
      if (SKIP.test(f) || /^(_layouts|_includes|_sass|_data|_drafts|_plugins|assets)\//.test(f) || /^(README|LICENSE|CHANGELOG|HISTORY|CONTRIBUTING|CODE_OF_CONDUCT|SECURITY|404)\b/i.test(f)) continue;
      const post = /^(?:.*\/)?_posts\/(\d{4})-(\d{1,2})-(\d{1,2})-(.+)\.(md|markdown|html)$/.exec(f);
      if (post) routes.push({ route: `/${post[1]}/${post[2].padStart(2, "0")}/${post[3].padStart(2, "0")}/${post[4]}.html`, file: f, kind: "page", dynamic: false, builder: "markdown", params: { year: post[1], month: post[2].padStart(2, "0"), day: post[3].padStart(2, "0"), title: post[4] } });
      else if (/^_/.test(f)) continue;
      else if (/\.(md|markdown)$/.test(f)) routes.push({ route: clean(f.replace(/\.(md|markdown)$/, "").replace(/(^|\/)index$/, "")), file: f, kind: "page", dynamic: false, builder: "markdown" });
      else if (/\.html?$/.test(f)) routes.push({ route: clean(f.replace(/(^|\/)index\.html?$/, "$1")), file: f, kind: "page", dynamic: false, builder: "template" });
    }
  } else if (framework === "eleventy") {
    const input = options.input ?? (files.some((f) => /^src\/.*\.(md|njk|liquid|html|11ty\.js)$/.test(f)) && !files.some((f) => /^[^/]+\.(njk|liquid)$/.test(f)) ? "src/" : "");
    for (const f of files) {
      if (!f.startsWith(input) || SKIP.test(f)) continue;
      const rel = f.slice(input.length);
      if (/(^|\/)_/.test(rel) || /^(README|LICENSE|CHANGELOG|CONTRIBUTING|404)\b/i.test(rel)) continue;
      const m = /^(.*)\.(md|markdown|njk|liquid|html|webc)$/.exec(rel);
      if (!m || /\.(xml|txt|json)$/.test(m[1])) continue;
      routes.push({ route: clean(m[1].replace(/(^|\/)index$/, "")), file: f, kind: "page", dynamic: false, builder: m[2] === "md" || m[2] === "markdown" ? "markdown" : "template" });
    }
  } else {
    routes = htmlRoutes(files, htmlRoot(files));
  }

  for (const dir of publicDirs(framework, files)) {
    for (const f of files) {
      if (!f.startsWith(dir)) continue;
      const rel = f.slice(dir.length);
      if (/\.html?$/.test(rel)) routes.push({ route: clean(rel.replace(/(^|\/)index\.html?$/, "$1")), file: f, kind: "page", dynamic: false, builder: "html" });
      else routes.push({ route: clean(rel), file: f, kind: "asset", dynamic: false });
    }
  }
  const seen = new Set();
  routes = routes.filter((r) => {
    const key = `${r.kind === "asset" ? "a" : "p"}:${r.route}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  routes.sort((a, b) => a.route.localeCompare(b.route) || a.file.localeCompare(b.file));
  return { routes, router };
}

// ─── Matching ─────────────────────────────────────────────────

/** "/Docs/Intro/?x=1#top" → "/Docs/Intro": the path of an internal URL, without query, fragment or trailing slash. */
export function pathOf(href) {
  let p = href.replace(/[?#].*$/, "");
  try {
    p = decodeURI(p);
  } catch {
    /* keep it as written */
  }
  p = p.replace(/\/index\.html?$/, "/").replace(/\/+$/, "");
  return p || "/";
}

/**
 * An index of routes for looking paths up.
 * @param {Route[]} routes
 */
export function routeIndex(routes) {
  const exact = new Map();
  const lower = new Map();
  const patterns = [];
  for (const r of routes) {
    if (r.dynamic && r.closed) continue;
    if (r.dynamic) patterns.push({ re: routeRegExp(r.route), route: r });
    else {
      if (!exact.has(r.route) || r.kind === "page") exact.set(r.route, r);
      lower.set(r.route.toLowerCase(), r);
    }
  }
  // The most specific pattern first: more fixed segments, fewer catch-alls.
  const fixed = (route) => route.split("/").filter((s) => s && !s.startsWith("[")).length - (route.includes("[...") ? 0.5 : 0);
  patterns.sort((a, b) => fixed(b.route.route) - fixed(a.route.route));
  return {
    routes,
    /** @returns {{ route: Route, how: "exact" | "html" | "pattern" | "case" } | null} */
    match(path) {
      const p = pathOf(path);
      const hit = exact.get(p);
      if (hit) return { route: hit, how: "exact" };
      const html = exact.get(`${p}.html`) ?? (p.endsWith(".html") ? exact.get(p.slice(0, -5)) : undefined);
      if (html) return { route: html, how: "html" };
      const pattern = patterns.find((x) => x.re.test(p));
      if (pattern) return { route: pattern.route, how: "pattern" };
      const cased = lower.get(p.toLowerCase());
      if (cased) return { route: cased, how: "case" };
      return null;
    },
  };
}
