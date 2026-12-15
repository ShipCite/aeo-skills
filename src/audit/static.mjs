/**
 * What a repository's source says about each of its routes, without building or running it: the
 * framework, the routes, a page model per route (title, description, canonical, robots, Open Graph,
 * JSON-LD, hreflang, images, links, as far as the source spells them out), and the site's sitemap,
 * robots.txt and llms.txt. A value only known at run time is listed in the page's `unresolved`.
 */
import { extOf, pickGroup, postGroups, routeUrlPattern, slugFor } from "../conventions.mjs";
import { classifyPath } from "../site.mjs";
import { EXIT, OPEN, UNKNOWN, aliasesFrom, asPattern, bindParams, bodyValue, call, createProject, evaluate, exportedValue, isFunction, isOpen, isPartial, knownTail, returnSpans, valueOf } from "./js.mjs";
import { emptyPage, frontmatter, pageFromHtml, pageFromMarkdown, passagesOf } from "./page.mjs";
import { FRAMEWORK_LABEL, detectSiteFramework, enumerateRoutes, fillRoute, htmlRoot, isDynamic, publicDirs, routeIndex, routeRegExp } from "./routes.mjs";
import { newWalk, walkDecl, walkExport } from "./template.mjs";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !isPartial(v) && !isFunction(v);
const dirOf = (f) => (f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "");
const LARGE_FILE = 300_000;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|tiff?)$/i;

function mark(page, ...fields) {
  for (const f of fields) if (!page.unresolved.includes(f)) page.unresolved.push(f);
}

/** A string value as it is, the known path of a URL whose origin is not known, or UNKNOWN / undefined. */
function text(v) {
  if (typeof v === "string") return v;
  if (v === undefined || v === null || v === false) return undefined;
  if (isPartial(v)) {
    const tail = knownTail(v);
    const pattern = asPattern(v) ?? "";
    if (tail.startsWith("/") && pattern === `*${tail}`) return tail;
  }
  if (isObject(v) && "url" in v) return text(v.url);
  if (isObject(v) && "href" in v) return text(v.href);
  return UNKNOWN;
}

/** Sets a page field from a value read from source: a string is known, anything else that is set is unresolved. */
function put(page, field, v, set) {
  const t = text(v);
  if (typeof t === "string") {
    if (t.trim()) set(t.trim());
  } else if (t === UNKNOWN) mark(page, field);
}

/** A value the source only sets at run time, inside data the checks read as plain JSON. */
export const RUNTIME = "{set at run time}";
/** The key that marks an object whose other properties are only known at run time. */
export const OPEN_KEY = "{more at run time}";

/** Evaluated data as plain JSON: unknown values become RUNTIME, and an object with unknown spreads gets OPEN_KEY. */
export function settle(v, depth = 0) {
  if (v === UNKNOWN || isFunction(v) || depth > 12) return RUNTIME;
  if (isPartial(v)) return text(v) === UNKNOWN ? RUNTIME : text(v);
  if (Array.isArray(v)) return [...v.map((x) => settle(x, depth + 1)), ...(isOpen(v) ? [RUNTIME] : [])];
  if (v !== null && typeof v === "object") {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = settle(x, depth + 1);
    if (isOpen(v)) out[OPEN_KEY] = true;
    return out;
  }
  return v;
}

// ─── Walk items → page ────────────────────────────────────────

/** The first candidate by rank (the page before its layouts) that is a known string; UNKNOWN when only unknown ones exist. */
function pick(candidates) {
  const sorted = candidates.filter((c) => c.value !== undefined && c.value !== null && c.value !== "").sort((a, b) => a.rank - b.rank);
  if (!sorted.length) return undefined;
  const top = sorted.filter((c) => c.rank === sorted[0].rank);
  const known = top.map((c) => text(c.value)).find((v) => typeof v === "string" && v.trim());
  return known ?? UNKNOWN;
}

/** Folds the elements a template walk found into a page model. With `head`, head tags set the page's head fields. */
function applyItems(page, items, { head = true } = {}) {
  const by = (type) => items.filter((it) => it.type === type);
  const metas = by("meta");
  const meta = (...keys) => pick(metas.filter((m) => keys.includes(m.key)).map((m) => ({ rank: m.rank, value: m.content })));
  const seo = by("seo");
  const field = (name, v) => put(page, name, v, (s) => {
    if (name.startsWith("og.")) page.og[name.slice(3)] = s;
    else if (name === "card") page.og.card = s;
    else page[name] = s;
  });
  const lang = pick(by("lang").map((l) => ({ rank: l.rank, value: l.value })));
  if (lang !== undefined) field("lang", lang);
  if (head) {
    field("title", pick([...by("title").map((t) => ({ rank: t.rank, value: t.value })), ...seo.map((s) => ({ rank: s.rank, value: s.title }))]));
    field("description", pick([...metas.filter((m) => m.key === "description").map((m) => ({ rank: m.rank, value: m.content })), ...seo.map((s) => ({ rank: s.rank, value: s.description }))]));
    field("viewport", meta("viewport"));
    field("robots", meta("robots", "googlebot"));
    field("og.title", meta("og:title"));
    field("og.description", meta("og:description"));
    field("og.image", pick([...metas.filter((m) => m.key === "og:image" || m.key === "og:image:url").map((m) => ({ rank: m.rank, value: m.content })), ...seo.map((s) => ({ rank: s.rank, value: s.image }))]));
    field("og.type", meta("og:type"));
    field("card", meta("twitter:card"));
    if (seo.length) {
      // A packaged SEO component writes the Open Graph and Twitter tags itself.
      mark(page, ...["og.title", "og.description", "og.image", "card"].filter((f) => !(f === "card" ? page.og.card : page.og[f.slice(3)])));
      field("canonical", pick(seo.map((s) => ({ rank: s.rank, value: s.canonical }))));
      if (seo.some((s) => s.noindex === true)) page.robots = "noindex";
    }
    if (metas.some((m) => m.key === "?")) mark(page, "description", "og.title", "og.description", "og.image", "card", "robots");
  }
  for (const l of by("linktag")) {
    if (l.rel === UNKNOWN) {
      mark(page, "canonical", "hreflang");
      continue;
    }
    const rel = String(l.rel).split(/\s+/);
    if (rel.includes("canonical") && head && !page.canonical) field("canonical", l.href);
    if (rel.includes("alternate") && l.hreflang) {
      const href = text(l.href);
      if (typeof l.hreflang === "string" && typeof href === "string") page.hreflang.push({ lang: l.hreflang, href });
      else mark(page, "hreflang");
    }
    if (rel.includes("preload") && l.as === "font") page.fonts.preloads++;
  }
  for (const f of by("fontface")) {
    page.fonts.faces++;
    if (!f.display) page.fonts.noDisplay++;
  }
  for (const h of by("heading")) page.headings.push({ level: h.level, text: h.text, file: h.file, line: h.line, ...(h.known ? {} : { unknown: true }) });
  // Images of the page itself that come before its first H2 are the ones a visitor sees first.
  let pastH2 = false;
  for (const it of items) {
    if (it.type === "heading" && it.rank === 0 && it.level === 2) pastH2 = true;
    if (it.type !== "image") continue;
    page.images.push({ src: it.src, alt: it.alt, width: it.width, height: it.height, loading: it.loading, priority: it.priority, component: it.component, early: it.rank === 0 && !pastH2, file: it.file, line: it.line, ...(it.spread ? { spread: true } : {}), ...(it.small ? { small: true } : {}) });
  }
  for (const l of by("link")) page.links.push({ href: l.href, text: l.text, textKnown: l.textKnown, labelled: l.labelled, file: l.file, line: l.line, ...(l.rel ? { rel: l.rel } : {}), ...(l.pattern ? { pattern: true } : {}), ...(l.component ? { component: true } : {}) });
  for (const s of by("script")) page.scripts.push({ src: s.src, blocking: s.blocking, inHead: s.inHead, file: s.file, line: s.line });
  for (const j of by("jsonld")) {
    if (j.data === UNKNOWN || j.data === undefined || j.data === null) mark(page, "jsonld");
    else if (isObject(j.data) && "__error" in j.data) page.jsonld.push({ data: null, error: String(j.data.__error), file: j.file, line: j.line });
    else page.jsonld.push({ data: settle(j.data), file: j.file, line: j.line });
  }
  if (by("time").length) page.dated = true;
  page.faq = Math.max(page.faq, by("faq").length);
  page.unknownLinks = (page.unknownLinks ?? 0) + by("unknownlink").length;
  for (const u of by("unknownlink")) (page.unknownAt ??= []).push(`${u.file}:${u.line}`);
  return page;
}

// ─── Next.js metadata ─────────────────────────────────────────

/** The object a file's `metadata` export or `generateMetadata` function gives, as far as it can be read. */
function nextMetadata(ctx, file, params) {
  const { project } = ctx;
  const gen = project.exported(file, "generateMetadata");
  if (gen?.decl?.kind === "function" && gen.decl.body) {
    const fn = valueOf(project, gen.mod, gen.decl.name);
    if (!isFunction(fn)) return { opaque: true, generated: true };
    const scope = bindParams(project, fn, [{ params: params ?? UNKNOWN, searchParams: UNKNOWN }, UNKNOWN]);
    let value = bodyValue(project, fn, scope);
    if (!isObject(value) || isOpen(value)) {
      // With the route's parameters unknown, the last return is the page's own metadata; earlier ones are "not found" guards.
      const spans = gen.decl.exprBody ? [gen.decl.body] : returnSpans(gen.mod, gen.decl.body);
      const last = spans[spans.length - 1];
      const fallback = last ? evaluate(project, gen.mod, last[0], last[1], scope) : UNKNOWN;
      if (isObject(fallback)) value = fallback;
    }
    return isObject(value) ? { meta: value, generated: true } : { opaque: true, generated: true };
  }
  const value = exportedValue(project, file, "metadata");
  if (value === undefined) return null;
  return isObject(value) ? { meta: value } : { opaque: true };
}

const applyTemplate = (template, title) => (template === null ? title : typeof template === "string" && typeof title === "string" ? template.replace(/%s/g, title) : UNKNOWN);

/** Next.js merges metadata from the root layout down to the page: top-level keys replace, `title.template` applies to children. */
export function mergeNextMetadata(levels) {
  /** @type {Record<string, unknown>} */
  const merged = {};
  let title;
  let template = null;
  let opaque = false;
  for (const lv of levels) {
    if (lv.opaque || !lv.meta) {
      opaque = opaque || Boolean(lv.opaque);
      continue;
    }
    if (isOpen(lv.meta)) opaque = true;
    const t = lv.meta.title;
    if (typeof t === "string") title = applyTemplate(template, t);
    else if (isObject(t)) {
      if (t.absolute !== undefined && t.absolute !== null) title = typeof t.absolute === "string" ? t.absolute : UNKNOWN;
      else if (t.default !== undefined) title = applyTemplate(template, typeof t.default === "string" ? t.default : UNKNOWN);
      if (lv.layout && t.template !== undefined) template = typeof t.template === "string" ? t.template : UNKNOWN;
    } else if (t !== undefined && t !== null) title = UNKNOWN;
    for (const [k, v] of Object.entries(lv.meta)) if (k !== "title" && v !== undefined) merged[k] = v;
  }
  return { merged, title, opaque };
}

function nextRobots(v) {
  if (typeof v === "string") return v;
  if (!isObject(v)) return v === undefined || v === null ? undefined : UNKNOWN;
  const parts = [];
  for (const [key, off] of [["index", "noindex"], ["follow", "nofollow"]]) {
    if (v[key] === false) parts.push(off);
    else if (v[key] !== undefined && v[key] !== true) return UNKNOWN;
  }
  if (v.noindex === true) parts.push("noindex");
  return parts.join(", ") || "index, follow";
}

const firstImage = (v) => (Array.isArray(v) ? (v.length ? v[0] : undefined) : v);

/** Applies merged Next.js metadata to a page, with the framework's own fallbacks (Open Graph inherits the title, a card comes with an image). */
function applyNextMetadata(page, { merged, title, opaque }, files) {
  const set = (name, v) => put(page, name, v, (s) => {
    if (name.startsWith("og.")) page.og[name.slice(3)] = s;
    else if (name === "card") page.og.card = s;
    else page[name] = s;
  });
  set("title", title);
  set("description", merged.description);
  const alternates = merged.alternates;
  // Next.js resolves relative metadata URLs against `metadataBase`; where that is spelled out, so do we.
  const onBase = (v) => (typeof v === "string" && typeof merged.metadataBase === "string" && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(v) ? new URL(v, merged.metadataBase).toString().replace(/(?<=[^/])\/$/, v.endsWith("/") ? "/" : "") : v);
  if (isObject(alternates)) {
    set("canonical", onBase(text(alternates.canonical)));
    const langs = alternates.languages;
    if (isObject(langs) && !isOpen(langs)) {
      for (const [lang, href] of Object.entries(langs)) {
        const h = text(Array.isArray(href) ? href[0] : href);
        if (typeof h === "string") page.hreflang.push({ lang, href: onBase(h) });
        else mark(page, "hreflang");
      }
    } else if (langs !== undefined && langs !== null) mark(page, "hreflang");
    if (isOpen(alternates)) mark(page, ...(page.canonical ? [] : ["canonical"]), "hreflang");
  } else if (alternates !== undefined && alternates !== null) mark(page, "canonical", "hreflang");
  set("robots", nextRobots(merged.robots));

  const base = merged.metadataBase;
  const absolute = (img) => (typeof img !== "string" || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(img) || base === undefined || base === null ? img : typeof base === "string" ? new URL(img, base).toString() : `{metadataBase}${img.startsWith("/") ? "" : "/"}${img}`);
  const og = merged.openGraph;
  const tw = merged.twitter;
  const ogFile = files.og ? `generated:${files.og}` : undefined;
  if (isObject(og)) {
    set("og.title", og.title ?? title);
    set("og.description", og.description ?? merged.description);
    set("og.type", og.type);
    set("og.image", ogFile ?? absolute(text(firstImage(og.images))));
    if (isOpen(og)) mark(page, ...["og.title", "og.description", "og.image"].filter((f) => !page.og[f.slice(3)]));
  } else if (og !== undefined && og !== null) mark(page, "og.title", "og.description", "og.image");
  else if (ogFile) {
    set("og.title", title);
    set("og.description", merged.description);
    set("og.image", ogFile);
  }
  if (isObject(tw)) set("card", tw.card ?? (tw.images !== undefined || page.og.image || files.twitter ? "summary_large_image" : "summary"));
  else if (tw !== undefined && tw !== null) mark(page, "card");
  else if (files.twitter || page.og.image) page.og.card = "summary_large_image";
  else if (isObject(og)) page.og.card = "summary";

  if (opaque) {
    const empty = { title: !page.title, description: !page.description, canonical: !page.canonical, robots: !page.robots, "og.title": !page.og.title, "og.description": !page.og.description, "og.image": !page.og.image, card: !page.og.card };
    mark(page, ...Object.entries(empty).filter(([, missing]) => missing).map(([f]) => f), ...(page.hreflang.length ? [] : ["hreflang"]));
  }
  return typeof base === "string" ? base : base !== undefined && base !== null ? "" : null;
}

// ─── Builders ─────────────────────────────────────────────────

/** Files named `name.(tsx|jsx|ts|js)` in the folders from the app root down to a route file's own folder. */
function chainFiles(ctx, base, file, name, exts = ["tsx", "jsx", "ts", "js"]) {
  const out = [];
  const segs = dirOf(file).slice(base.length).split("/").filter(Boolean);
  for (let i = 0; i <= segs.length; i++) {
    const dir = base + segs.slice(0, i).join("/");
    const hit = exts.map((e) => `${dir}${dir.endsWith("/") || !dir ? "" : "/"}${name}.${e}`).find((f) => ctx.project.has(f));
    if (hit) out.push(hit);
  }
  return out;
}

function nextAppPage(ctx, r) {
  const { project } = ctx;
  const page = emptyPage(r.route, "static", r.file);
  const layouts = chainFiles(ctx, ctx.appBase, r.file, "layout");
  const w = newWalk(ctx.project, ctx.walkCache);
  w.rank = 1;
  for (const layout of [...layouts, ...chainFiles(ctx, ctx.appBase, r.file, "template")]) walkExport(w, layout, "default", { children: UNKNOWN, params: r.params ?? UNKNOWN });
  w.rank = 0;
  walkExport(w, r.file, "default", { params: r.params ?? UNKNOWN, searchParams: UNKNOWN });
  applyItems(page, w.items, { head: false });

  const levels = [...layouts.map((f) => ({ file: f, layout: true })), { file: r.file, layout: false }].map((lv) => ({ ...lv, ...(nextMetadata(ctx, lv.file, r.params) ?? {}) }));
  const own = levels[levels.length - 1];
  page.metadataFile = (own.meta || own.opaque ? own : [...levels].reverse().find((lv) => lv.meta || lv.opaque) ?? own).file;
  if (own.generated) page.generated = true;
  const convention = (name) => chainFiles(ctx, ctx.appBase, r.file, name, ["tsx", "jsx", "ts", "js", "png", "jpg", "jpeg", "gif"]).pop();
  const base = applyNextMetadata(page, mergeNextMetadata(levels), { og: convention("opengraph-image"), twitter: convention("twitter-image") });
  if (typeof base === "string" && base && !ctx.origin) ctx.origin = base.replace(/\/$/, "");
  page.viewport = "width=device-width, initial-scale=1";
  mark(page, "text");
  // A page that calls `redirect()` or `notFound()` before it renders, for these parameters, is not a page.
  if (!isDynamic(r.route)) {
    const component = exportedValue(project, r.file, "default");
    if (isFunction(component) && component.decl?.body && !component.decl.exprBody) {
      const result = bodyValue(project, component, bindParams(project, component, [{ params: r.params ?? {}, searchParams: UNKNOWN }]));
      if (result !== null && typeof result === "object" && result[EXIT]) {
        if (result[EXIT] === "notFound") page.status = 404;
        else page.redirected = typeof text(result.to) === "string" ? text(result.to) : true;
      }
    }
  }
  if (isDynamic(r.route) && own.generated) {
    // One template for many URLs: what `generateMetadata` returns depends on the parameters.
    page.title = "";
    page.description = "";
    page.canonical = "";
    page.og.title = "";
    page.og.description = "";
    mark(page, "title", "description", "canonical", "og.title", "og.description", "hreflang");
  }
  return page;
}

function clientDirective(ctx, file) {
  const src = ctx.read(file) ?? "";
  const m = /^(?:\s|\/\/.*\n|\/\*[\s\S]*?\*\/)*["']use client["']/.exec(src);
  if (!m) return undefined;
  const interactive = /\buse[A-Z]\w*\s*\(|\bon[A-Z]\w*=\{|\b(window|document|localStorage)\./.test(src);
  return interactive ? undefined : { file, line: src.slice(0, m.index + m[0].length).split("\n").length };
}

function walked(ctx, r, layers, opts = {}) {
  const page = emptyPage(r.route, "static", r.file);
  const w = newWalk(ctx.project, ctx.walkCache);
  for (const [rank, file, name, props] of layers) {
    w.rank = rank;
    if (file && ctx.project.has(file)) walkExport(w, file, name ?? "default", props ?? {});
  }
  if (opts.items) w.items.push(...opts.items);
  applyItems(page, w.items);
  mark(page, "text");
  return page;
}

const firstFile = (ctx, candidates) => candidates.find((f) => ctx.project.has(f));

/** Head tags given as data (`useSeoMeta({ … })`, Remix `meta`, `app.head`) as walk items. */
function headItems(value, rank, file) {
  const items = [];
  const add = (item) => items.push({ rank, file, line: 1, ...item });
  if (Array.isArray(value)) {
    for (const d of value) {
      if (!isObject(d)) continue;
      if ("title" in d) add({ type: "title", value: d.title });
      else if (d.tagName === "link") add({ type: "linktag", rel: typeof d.rel === "string" ? d.rel : UNKNOWN, href: d.href ?? "", hreflang: d.hrefLang ?? d.hreflang ?? "", as: "" });
      else if (typeof (d.name ?? d.property) === "string") add({ type: "meta", key: String(d.name ?? d.property).toLowerCase(), content: d.content ?? "" });
    }
    if (isOpen(value)) add({ type: "meta", key: "?", content: UNKNOWN });
    return items;
  }
  if (!isObject(value)) return items;
  const direct = { description: "description", ogTitle: "og:title", ogDescription: "og:description", ogImage: "og:image", ogType: "og:type", twitterCard: "twitter:card", robots: "robots" };
  if (value.title !== undefined) add({ type: "title", value: value.title });
  for (const [key, name] of Object.entries(direct)) if (value[key] !== undefined) add({ type: "meta", key: name, content: value[key] });
  if (isObject(value.htmlAttrs) && value.htmlAttrs.lang !== undefined) add({ type: "lang", value: value.htmlAttrs.lang });
  for (const m of Array.isArray(value.meta) ? value.meta : []) if (isObject(m) && typeof (m.name ?? m.property) === "string") add({ type: "meta", key: String(m.name ?? m.property).toLowerCase(), content: m.content ?? "" });
  for (const l of Array.isArray(value.link) ? value.link : []) if (isObject(l)) add({ type: "linktag", rel: typeof l.rel === "string" ? l.rel : UNKNOWN, href: l.href ?? "", hreflang: l.hreflang ?? "", as: typeof l.as === "string" ? l.as : "" });
  if (isOpen(value)) add({ type: "meta", key: "?", content: UNKNOWN });
  return items;
}

/** The first argument of each call to one of `names` in a file, evaluated. */
function callArguments(ctx, file, names) {
  const mod = ctx.project.module(file);
  if (!mod) return [];
  const out = [];
  const re = new RegExp(`\\b(${names.join("|")})\\s*\\(`, "g");
  for (const m of mod.code.matchAll(re)) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let end = open;
    for (let i = open; i < mod.code.length; i++) {
      const c = mod.code[i];
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c) && --depth === 0) {
        end = i;
        break;
      }
    }
    let v = evaluate(ctx.project, mod, open + 1, end);
    if (isFunction(v)) v = call(ctx.project, v, []);
    out.push({ name: m[1], value: v });
  }
  return out;
}

function nuxtPage(ctx, r) {
  const app = firstFile(ctx, ["app.vue", "app/app.vue"]);
  const layout = firstFile(ctx, ["layouts/default.vue", "app/layouts/default.vue"]);
  const items = [];
  for (const [rank, file] of [[0, r.file], [1, layout], [2, app]]) {
    if (!file) continue;
    for (const c of callArguments(ctx, file, ["useSeoMeta", "useServerSeoMeta", "useHead", "useServerHead"])) items.push(...(isObject(c.value) ? headItems(c.value, rank, file) : [{ type: "meta", key: "?", content: UNKNOWN, rank, file, line: 1 }]));
  }
  const config = firstFile(ctx, ["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs"]);
  const head = config ? callArguments(ctx, config, ["defineNuxtConfig"])[0]?.value : undefined;
  if (isObject(head) && isObject(head.app) && isObject(head.app.head)) items.push(...headItems(head.app.head, 3, config));
  const page = walked(ctx, r, [[2, app], [1, layout], [0, r.file]], { items });
  if (!page.viewport) page.viewport = "width=device-width, initial-scale=1";
  return page;
}

function remixPage(ctx, r) {
  const root = firstFile(ctx, ["app/root.tsx", "app/root.jsx"]);
  const items = [];
  for (const [rank, file] of [[0, r.file], [1, root]]) {
    const fn = file ? exportedValue(ctx.project, file, "meta") : undefined;
    if (fn === undefined) continue;
    const value = isFunction(fn) ? call(ctx.project, fn, [{ data: UNKNOWN, params: r.params ?? UNKNOWN, matches: UNKNOWN, location: UNKNOWN }]) : fn;
    items.push(...(Array.isArray(value) || isObject(value) ? headItems(value, rank, file) : [{ type: "title", value: UNKNOWN, rank, file, line: 1 }, { type: "meta", key: "?", content: UNKNOWN, rank, file, line: 1 }]));
    // A route's own meta replaces its parent's.
    break;
  }
  return walked(ctx, r, [[1, root], [0, r.file]], { items });
}

function sveltePage(ctx, r) {
  const layouts = chainFiles(ctx, "src/routes/", r.file, "+layout", ["svelte"]);
  const shell = ctx.read("src/app.html");
  const items = [];
  if (shell) {
    const p = pageFromHtml(shell, { route: r.route, source: "static" });
    if (p.lang) items.push({ type: "lang", value: p.lang, rank: 3, file: "src/app.html", line: 1 });
    if (p.viewport) items.push({ type: "meta", key: "viewport", content: p.viewport, rank: 3, file: "src/app.html", line: 1 });
  }
  return walked(ctx, r, [...layouts.map((f) => [1, f]), [0, r.file]], { items });
}

/** The page model of a Markdown route, inside the layout or route template that renders it when that can be read. */
function markdownPage(ctx, r) {
  const src = ctx.read(r.file) ?? "";
  const page = pageFromMarkdown(src, { route: r.route, file: r.file });
  const { data } = frontmatter(src);
  const layoutFile = ctx.framework === "astro" && data.layout ? ctx.project.resolve(r.file, data.layout) : null;
  const template = r.template ? ctx.routes.find((x) => x.route === r.template && x.kind === "page") : null;
  let shell = null;
  if (layoutFile) {
    const mod = ctx.project.module(layoutFile);
    const w = newWalk(ctx.project, ctx.walkCache);
    if (mod) walkDecl(w, mod, null, { frontmatter: { ...data, [OPEN]: true }, ...data });
    shell = applyItems(emptyPage(r.route, "static", r.file), w.items);
  } else if (template && BUILDERS[template.builder] && template.builder !== "markdown") {
    // A content entry: the route's template receives it, by whichever of the usual prop names it uses.
    const entry = { data: { ...data, [OPEN]: true }, slug: r.params?.slug ?? "", id: r.params?.slug ?? "", body: "", [OPEN]: true };
    shell = BUILDERS[template.builder](ctx, { ...template, route: r.route, params: r.params, props: { ...data, entry, post: entry, page: entry, article: entry, doc: entry, item: entry, frontmatter: entry.data } });
  } else if (ctx.framework === "nextjs" && r.file.startsWith(ctx.appBase)) shell = nextAppPage(ctx, r);
  if (shell) overlay(page, shell);
  else {
    if (page.title) page.approx = ["title"];
    // The theme or layout around the file usually falls back to something: the first heading, the file
    // name, the site's own description. Without reading it, a field the file leaves out is not known to be missing.
    if (ctx.framework !== "astro") mark(page, ...["title", "description"].filter((f) => !page[f]));
  }
  return page;
}

const HEAD_FIELDS = ["lang", "viewport", "canonical", "robots", "og.title", "og.description", "og.image", "og.type", "card"];
const getField = (page, f) => (f.startsWith("og.") ? page.og[f.slice(3)] : f === "card" ? page.og.card : page[f]);
const setField = (page, f, v) => {
  if (f.startsWith("og.")) page.og[f.slice(3)] = v;
  else if (f === "card") page.og.card = v;
  else page[f] = v;
};

/**
 * Fills what a Markdown file cannot say about itself (the `<html>` tag, canonical, Open Graph, the
 * site's navigation) from the template around it. What the template settles stops being unresolved;
 * what it leaves to run time stays so.
 */
function overlay(page, shell) {
  for (const f of HEAD_FIELDS) if (!getField(page, f) && getField(shell, f)) setField(page, f, getField(shell, f));
  const own = { title: page.title, description: page.description };
  for (const f of ["title", "description"]) if (shell[f] && !shell.unresolved.includes(f) && (f === "title" || !page[f])) page[f] = shell[f];
  if (own.title && page.title === own.title && shell.unresolved.includes("title")) page.approx = ["title"];
  if (!page.hreflang.length) page.hreflang = shell.hreflang;
  page.links.push(...shell.links);
  page.images.push(...shell.images);
  page.scripts.push(...shell.scripts);
  page.jsonld.push(...shell.jsonld);
  page.fonts = shell.fonts;
  page.unknownLinks = shell.unknownLinks;
  // Lists (JSON-LD, hreflang, scripts) stay unresolved while part of them is: an empty one settles nothing.
  page.unresolved = shell.unresolved.filter((f) => f !== "text" && (Array.isArray(getField(page, f)) || !getField(page, f)));
  if (shell.metadataFile) page.metadataFile = shell.metadataFile;
}

/** A template file (Liquid, Nunjucks, Go templates): its frontmatter, and the links and images of its own markup. */
function templatePage(ctx, r) {
  const src = ctx.read(r.file) ?? "";
  const { data, body } = frontmatter(src);
  const hasDoc = /<html\b/i.test(body);
  const page = pageFromHtml(body, { route: r.route, source: "static", file: r.file, lines: true });
  const tagged = (s) => /\{\{|\{%|<%/.test(s);
  page.links = page.links.filter((l) => !tagged(l.href));
  page.images = page.images.filter((i) => !tagged(i.src));
  if (data.title) page.title = data.title;
  else if (tagged(page.title)) page.title = "";
  if (data.description) page.description = data.description;
  else if (tagged(page.description)) page.description = "";
  const head = ["title", "description", "canonical", "lang", "viewport", "og.title", "og.description", "og.image", "card", "jsonld", "hreflang", "scripts"];
  mark(page, "text", ...head.filter((f) => {
    const v = f.startsWith("og.") ? page.og[f.slice(3)] : f === "card" ? page.og.card : f === "jsonld" || f === "hreflang" || f === "scripts" ? "" : page[f];
    return !hasDoc || tagged(String(v ?? "")) || (!v && /\{%\s*(include|extends|block|render)|\{\{\s*(partial|template|block)/.test(src));
  }).filter((f) => !((f === "title" && data.title) || (f === "description" && data.description))));
  for (const f of ["canonical", "lang", "viewport"]) if (tagged(page[f])) page[f] = "";
  for (const f of ["title", "description", "image"]) if (tagged(page.og[f])) page.og[f] = "";
  return page;
}

const BUILDERS = {
  "next-app": nextAppPage,
  "next-pages": (ctx, r) => {
    const base = r.file.startsWith("src/") ? "src/pages/" : "pages/";
    const page = walked(ctx, r, [[2, firstFile(ctx, ["tsx", "jsx", "js"].map((e) => `${base}_document.${e}`))], [1, firstFile(ctx, ["tsx", "jsx", "js"].map((e) => `${base}_app.${e}`))], [0, r.file]]);
    page.viewport = page.viewport || "width=device-width";
    return page;
  },
  astro: (ctx, r) => walked(ctx, r, [[0, r.file, "default", r.props]]),
  svelte: sveltePage,
  vue: nuxtPage,
  remix: remixPage,
  gatsby: (ctx, r) => {
    const page = walked(ctx, r, [[0, r.file], [0, r.file, "Head"]]);
    page.viewport = page.viewport || "width=device-width, initial-scale=1, shrink-to-fit=no";
    if (!page.lang) mark(page, "lang");
    return page;
  },
  markdown: markdownPage,
  html: (ctx, r) => {
    const page = pageFromHtml(ctx.read(r.file) ?? "", { route: r.route, source: "static", file: r.file, lines: true });
    // Relative links resolve against the file's own folder.
    page.base = /(^|\/)index\.html?$/.test(r.file) && r.route !== "/" ? `${r.route}/` : r.route;
    return page;
  },
  template: templatePage,
};

// ─── Dynamic routes ───────────────────────────────────────────

/** Concrete routes for a dynamic one: `generateStaticParams` when its list can be read, else the posts of the matching content folder. */
function expand(ctx, r, groups) {
  const out = [];
  if (r.builder === "next-app" || r.builder === "next-pages") {
    const name = r.builder === "next-app" ? "generateStaticParams" : "getStaticPaths";
    const fn = exportedValue(ctx.project, r.file, name);
    let list = isFunction(fn) ? call(ctx.project, fn, [{ params: UNKNOWN }]) : undefined;
    if (isObject(list) && Array.isArray(list.paths)) list = list.paths.map((p) => (isObject(p) ? p.params : p));
    if (Array.isArray(list) && !isOpen(list)) {
      for (const params of list.slice(0, 2000)) {
        const route = isObject(params) ? fillRoute(r.route, params) : null;
        if (route) out.push({ ...r, route, dynamic: false, params, template: r.route });
      }
      // `dynamicParams = false`: the listed paths are the only ones that exist, so any other is a 404.
      if (list.length && out.length === list.length && /^export\s+const\s+dynamicParams\s*=\s*false\b/m.test(ctx.read(r.file) ?? "")) r.closed = true;
    }
  }
  if (out.length) return out;
  // `/posts/[...page]` lists the posts; the route next to it shows them.
  if (/\[(?:\.\.\.)?(page|pageNum|pageNumber|num)\]/i.test(r.route)) return out;
  for (const g of groups) {
    if (g.pattern !== r.route.replace(/\[\[?(?:\.\.\.)?[^\]]+\]\]?/g, "{slug}") || (r.route.match(/\[/g) ?? []).length !== 1) continue;
    for (const file of g.files) {
      const slug = slugFor(file, ctx.read(file) ?? "");
      out.push({ route: g.pattern.replace("{slug}", slug), file, kind: "page", dynamic: false, builder: "markdown", params: { slug }, template: r.route, post: true });
    }
  }
  return out;
}

// ─── Sitemap, robots.txt, llms.txt ────────────────────────────

const locsOf = (xml) => [...xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)].map((m) => ({ loc: /<loc>\s*([^<\s]+)\s*<\/loc>/i.exec(m[1])?.[1]?.replace(/&amp;/g, "&") ?? "", lastmod: /<lastmod>\s*([^<\s]+)/i.exec(m[1])?.[1] ?? "" })).filter((u) => u.loc);

/** The path of a sitemap or canonical URL, whatever its host. */
export function urlPath(url) {
  try {
    const u = new URL(url, "https://site.invalid");
    return decodeURI(u.pathname).replace(/\/+$/, "") || "/";
  } catch {
    return url;
  }
}

/** Sitemap entries from XML: `{ path, lastmod, host }` per `<url>`, and the child sitemaps of an index. */
export function parseSitemap(xml) {
  const urls = locsOf(xml).map((u) => {
    let host = "";
    try {
      host = new URL(u.loc).host;
    } catch {
      /* a relative loc */
    }
    return { path: urlPath(u.loc), lastmod: u.lastmod, host };
  });
  const children = /<sitemapindex[\s>]/i.test(xml) ? [...xml.matchAll(/<sitemap>[\s\S]*?<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&")) : [];
  return { urls, children };
}

/** "set" when a sitemap entry carries a date, "" when it has none, null when that depends on run time. */
function lastmodOf(entry) {
  const v = entry.lastModified;
  if (v === undefined || v === null) return isOpen(entry) ? null : "";
  return v === UNKNOWN ? null : "set";
}

function staticSitemap(ctx) {
  const { files, read, framework } = ctx;
  const none = { found: false, file: "", kind: "", urls: null, complete: false, lastmod: null };
  const fileHit = ctx.routes.find((r) => r.kind === "asset" && /^\/sitemap(-index|_index)?\.xml$/.test(r.route)) ?? (ctx.project.has("sitemap.xml") ? { file: "sitemap.xml" } : null);
  if (fileHit) {
    const first = parseSitemap(read(fileHit.file) ?? "");
    const urls = [...first.urls];
    for (const child of first.children.slice(0, 20)) {
      const name = urlPath(child).slice(1);
      const childFile = [`${dirOf(fileHit.file)}/${name}`.replace(/^\//, ""), name].find((f) => ctx.project.has(f));
      if (childFile) urls.push(...parseSitemap(read(childFile) ?? "").urls);
    }
    return { found: true, file: fileHit.file, kind: "file", urls, complete: first.children.length === 0 || urls.length > first.urls.length, lastmod: urls.some((u) => u.lastmod) };
  }
  const generated = ctx.routes.find((r) => r.kind === "handler" && r.route === "/sitemap.xml");
  if (generated && /(^|\/)app\/sitemap\.(ts|js|tsx|jsx)$/.test(generated.file)) {
    const fn = exportedValue(ctx.project, generated.file, "default");
    const list = isFunction(fn) ? call(ctx.project, fn, []) : fn;
    if (Array.isArray(list)) {
      const urls = [];
      let complete = !isOpen(list);
      for (const e of list) {
        const u = isObject(e) ? text(e.url) : UNKNOWN;
        if (typeof u === "string") urls.push({ path: urlPath(u), lastmod: lastmodOf(e), host: "" });
        else complete = false;
      }
      return { found: true, file: generated.file, kind: "generated", urls: urls.length ? urls : null, complete: complete && urls.length > 0, lastmod: urls.some((x) => x.lastmod) ? true : urls.length && urls.every((x) => x.lastmod === "") ? false : null };
    }
    return { found: true, file: generated.file, kind: "generated", urls: null, complete: false, lastmod: /lastModified/.test(read(generated.file) ?? "") ? true : null };
  }
  if (generated) return { found: true, file: generated.file, kind: "generated", urls: null, complete: false, lastmod: /lastmod|lastModified/i.test(read(generated.file) ?? "") ? true : null };
  const config = (names) => names.find((f) => ctx.project.has(f));
  const mentions = (file, re) => Boolean(file && re.test(read(file) ?? ""));
  const plugin = (file, lastmod) => ({ found: true, file, kind: "plugin", urls: null, complete: false, lastmod });
  const astro = config(["astro.config.mjs", "astro.config.ts", "astro.config.js", "astro.config.cjs"]);
  if (mentions(astro, /@astrojs\/sitemap|astro-sitemap/)) return plugin(astro, mentions(astro, /lastmod/) ? true : null);
  const nextSitemap = config(["next-sitemap.config.js", "next-sitemap.config.mjs", "next-sitemap.config.cjs"]);
  if (nextSitemap) return plugin(nextSitemap, mentions(nextSitemap, /autoLastmod\s*:\s*false/) ? false : true);
  const gatsby = config(["gatsby-config.js", "gatsby-config.ts", "gatsby-config.mjs"]);
  if (mentions(gatsby, /gatsby-plugin-(advanced-)?sitemap/)) return plugin(gatsby, null);
  const nuxt = config(["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs"]);
  if (mentions(nuxt, /@nuxtjs\/sitemap|nuxt-simple-sitemap|@nuxtjs\/seo/)) return plugin(nuxt, null);
  if (framework === "jekyll" && (mentions(config(["_config.yml", "_config.yaml"]), /jekyll-sitemap/) || mentions(config(["Gemfile"]), /jekyll-sitemap|github-pages/))) return plugin(config(["_config.yml", "_config.yaml", "Gemfile"]), true);
  if (framework === "hugo") {
    const hugo = config(["hugo.toml", "hugo.yaml", "hugo.yml", "hugo.json", "config.toml", "config.yaml", "config.yml"]);
    if (!mentions(hugo, /disableKinds[^\n]*sitemap/i)) return plugin(hugo ?? "", true);
  }
  const template = files.find((f) => /(^|\/)sitemap(\.xml)?\.(njk|liquid|11ty\.js|11ty\.cjs|hbs|ejs|xml\.ts|xml\.js)$/.test(f) && !/node_modules/.test(f));
  if (template) return { found: true, file: template, kind: "generated", urls: null, complete: false, lastmod: /lastmod/i.test(read(template) ?? "") ? true : null };
  return none;
}

const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** robots.txt text for the object a Next.js `app/robots.ts` returns; null when part of it is only known at run time. */
export function robotsTextFrom(value) {
  if (!isObject(value) || isOpen(value) || isOpen(value.rules)) return null;
  const lines = [];
  for (const rule of list(value.rules)) {
    if (!isObject(rule)) return null;
    const agents = list(rule.userAgent ?? "*");
    const allow = list(rule.allow);
    const disallow = list(rule.disallow);
    if ([agents, allow, disallow].some((l) => isOpen(l) || l.some((x) => typeof x !== "string")) || isOpen(rule)) return null;
    lines.push(...agents.map((a) => `User-agent: ${a}`), ...allow.map((a) => `Allow: ${a}`), ...disallow.map((d) => `Disallow: ${d}`), "");
  }
  for (const s of list(value.sitemap)) {
    const t = text(s);
    lines.push(`Sitemap: ${typeof t === "string" ? t : "(set at run time)"}`);
  }
  return lines.join("\n");
}

function staticRobots(ctx) {
  const { read } = ctx;
  const asset = ctx.routes.find((r) => r.route === "/robots.txt" && r.kind === "asset") ?? (ctx.project.has("robots.txt") ? { file: "robots.txt" } : null) ?? (ctx.project.has(`${ctx.webRoot}robots.txt`) ? { file: `${ctx.webRoot}robots.txt` } : null);
  if (asset) {
    const body = read(asset.file) ?? "";
    const { body: withoutFrontmatter } = frontmatter(body);
    return { found: true, file: asset.file, text: /\{\{|\{%/.test(withoutFrontmatter) ? null : withoutFrontmatter };
  }
  const handler = ctx.routes.find((r) => r.route === "/robots.txt" && r.kind === "handler");
  if (handler && /(^|\/)app\/robots\.(ts|js)$/.test(handler.file)) {
    const fn = exportedValue(ctx.project, handler.file, "default");
    return { found: true, file: handler.file, text: robotsTextFrom(isFunction(fn) ? call(ctx.project, fn, []) : fn) };
  }
  if (handler) return { found: true, file: handler.file, text: null };
  if (ctx.framework === "hugo") {
    const layout = ["layouts/robots.txt", "static/robots.txt"].find((f) => ctx.project.has(f));
    if (layout) return { found: true, file: layout, text: layout.startsWith("static/") ? read(layout) : null };
  }
  const nextSitemap = ["next-sitemap.config.js", "next-sitemap.config.mjs", "next-sitemap.config.cjs"].find((f) => ctx.project.has(f));
  if (nextSitemap && /generateRobotsTxt\s*:\s*true/.test(read(nextSitemap) ?? "")) return { found: true, file: nextSitemap, text: null };
  return { found: false, file: "", text: null };
}

function siteOrigin(ctx) {
  const { read } = ctx;
  const grab = (file, re) => (ctx.project.has(file) ? re.exec(read(file) ?? "")?.[1] : undefined);
  const candidates = [
    ...["astro.config.mjs", "astro.config.ts", "astro.config.js"].map((f) => grab(f, /\bsite\s*:\s*["'`](https?:\/\/[^"'`]+)["'`]/)),
    ...["hugo.toml", "config.toml"].map((f) => grab(f, /^\s*baseURL\s*=\s*["'](https?:\/\/[^"']+)["']/im)),
    ...["hugo.yaml", "hugo.yml", "config.yaml", "config.yml"].map((f) => grab(f, /^\s*baseURL\s*:\s*["']?(https?:\/\/[^"'\s]+)/im)),
    ...["_config.yml", "_config.yaml"].map((f) => grab(f, /^\s*url\s*:\s*["']?(https?:\/\/[^"'\s]+)/m)),
    ...["gatsby-config.js", "gatsby-config.ts"].map((f) => grab(f, /siteUrl\s*:\s*["'`](https?:\/\/[^"'`]+)["'`]/)),
    ...["next-sitemap.config.js", "next-sitemap.config.mjs"].map((f) => grab(f, /siteUrl\s*:\s*(?:[^"'`\n]*\|\|\s*)?["'`](https?:\/\/[^"'`]+)["'`]/)),
    grab("package.json", /"homepage"\s*:\s*"(https?:\/\/(?!github\.com)[^"]+)"/),
    ctx.project.has("CNAME") ? `https://${(read("CNAME") ?? "").trim().split(/\s/)[0]}` : undefined,
    ctx.project.has(`${ctx.publicDir}CNAME`) && ctx.publicDir ? `https://${(read(`${ctx.publicDir}CNAME`) ?? "").trim().split(/\s/)[0]}` : undefined,
  ];
  const hit = candidates.find((c) => c && /^https?:\/\/[^/\s]+\.[a-z]{2,}/i.test(c));
  return hit ? hit.replace(/\/+$/, "") : null;
}

function trailingSlash(ctx) {
  const { read, framework } = ctx;
  const cfg = (names) => read(names.find((f) => ctx.project.has(f)) ?? "") ?? "";
  if (framework === "nextjs") return /trailingSlash\s*:\s*true/.test(cfg(["next.config.ts", "next.config.js", "next.config.mjs", "next.config.cjs"])) ? "always" : "never";
  if (framework === "astro") return /trailingSlash\s*:\s*["'](always|never)["']/.exec(cfg(["astro.config.mjs", "astro.config.ts", "astro.config.js"]))?.[1] ?? null;
  if (framework === "gatsby") return /trailingSlash\s*:\s*["`'](always|never)["`']/.exec(cfg(["gatsby-config.js", "gatsby-config.ts"]))?.[1] ?? null;
  return null;
}

/** `@font-face` blocks and web-font files in the repository's own stylesheets and `next/font` calls. */
function fontStats(ctx) {
  const urls = new Set();
  let faces = 0;
  const noDisplay = [];
  for (const f of ctx.files.filter((x) => /\.(css|scss|sass|less|pcss)$/.test(x) && !/(^|\/)(node_modules|dist|build|out|\.next)\//.test(x)).slice(0, 80)) {
    const css = ctx.read(f);
    if (!css) continue;
    for (const m of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
      faces++;
      for (const u of m[1].matchAll(/url\(\s*["']?([^"')]+\.(?:woff2?|ttf|otf|eot))/gi)) urls.add(u[1]);
      if (!/font-display\s*:/i.test(m[1])) noDisplay.push({ file: f, line: css.slice(0, m.index).split("\n").length });
    }
  }
  let nextFonts = 0;
  for (const f of ctx.files.filter((x) => /\.(tsx?|jsx?|mjs)$/.test(x) && /(^|\/)(fonts?\.[jt]sx?|layout\.[jt]sx?|_app\.[jt]sx?|_document\.[jt]sx?)$/.test(x))) {
    const src = ctx.read(f) ?? "";
    if (!/next\/font\/(google|local)/.test(src)) continue;
    const local = [...src.matchAll(/\bpath\s*:\s*["'`]|\bsrc\s*:\s*["'`]/g)].length;
    const google = /next\/font\/google/.test(src) ? [...src.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']next\/font\/google["']/g)].reduce((n, m) => n + m[1].split(",").filter((s) => s.trim()).length, 0) : 0;
    nextFonts += local + google;
  }
  return { files: urls.size + nextFonts, faces, noDisplay };
}

// ─── Entry ────────────────────────────────────────────────────

/** The folder Eleventy reads pages from, when its config names one (`dir: { input: "content" }`, `setInputDirectory("content")`). */
function eleventyInput(files, read) {
  const config = [".eleventy.js", ".eleventy.cjs", "eleventy.config.js", "eleventy.config.mjs", "eleventy.config.cjs"].find((f) => files.includes(f));
  const m = /(?:^\s*|[{,]\s*)input\s*:\s*["'`]([^"'`]+)["'`]|setInputDirectory\(\s*["'`]([^"'`]+)["'`]/m.exec(config ? (read(config) ?? "") : "");
  const dir = (m?.[1] ?? m?.[2] ?? "").replace(/^\.?\/+|\/+$/g, "");
  return dir && dir !== "." ? `${dir}/` : undefined;
}

/**
 * Reads a repository.
 * @param {{ files: string[], read: (file: string) => string | null, size?: (file: string) => number, maxPages?: number, include?: string[] }} input
 *   `include`: files whose pages are read even past `maxPages` (the files a change touched).
 */
export function readStatic({ files, read, size = () => 0, maxPages = 200, include = [] }) {
  const packageJson = files.includes("package.json") ? read("package.json") : null;
  const framework = detectSiteFramework(files, packageJson);
  const tsconfig = ["tsconfig.json", "jsconfig.json"].find((f) => files.includes(f));
  const project = createProject({ files, read, aliases: aliasesFrom(tsconfig ? (read(tsconfig) ?? "") : "", files) });
  const { routes: listed, router } = enumerateRoutes(files, framework, { input: framework === "eleventy" ? eleventyInput(files, read) : undefined });
  const pub = publicDirs(framework, files);
  /** @type {any} */
  const ctx = { files, read, project, framework, routes: listed, walkCache: new Map(), appBase: files.some((f) => f.startsWith("src/app/")) ? "src/app/" : "app/", origin: null, webRoot: framework === "html" || framework === "other" ? htmlRoot(files) : "", publicDir: pub[0] ?? "" };

  // Markdown and MDX content folders, with the URL pattern their route file gives them.
  const groups = postGroups(files)
    .filter((g) => g.format === "md" || g.format === "mdx")
    .map((g) => ({ ...g, pattern: routeUrlPattern(files, framework === "sveltekit" || framework === "nuxt" || framework === "remix" || framework === "html" ? "other" : framework, g) }))
    .filter((g) => g.pattern && !g.pattern.includes(":"));
  const main = pickGroup(groups);
  const routes = [];
  for (const r of listed) {
    // Jekyll copies a file without front matter as it is; it is not a page.
    if (framework === "jekyll" && r.kind === "page" && !/^\uFEFF?---[ \t]*\r?\n/.test(read(r.file) ?? "")) continue;
    routes.push(r);
    if (r.kind !== "page" || !r.dynamic) continue;
    const concrete = expand(ctx, r, groups.filter((g) => !g.lang || g === main || g.lang === main?.lang));
    if (concrete.length) {
      r.expanded = concrete.length;
      routes.push(...concrete);
    }
  }
  // Frontmatter permalinks (Jekyll, Eleventy, Hugo `url`) move a page.
  if (framework === "jekyll" || framework === "eleventy" || framework === "hugo") {
    const permalink = framework === "jekyll" ? /^\s*permalink\s*:\s*["']?([^"'\s]+)/m.exec(read(["_config.yml", "_config.yaml"].find((f) => files.includes(f)) ?? "") ?? "")?.[1] : undefined;
    for (const r of routes) {
      if (r.kind !== "page" || (r.builder !== "markdown" && r.builder !== "template")) continue;
      const { data } = frontmatter(read(r.file) ?? "");
      const own = data.permalink || data.url;
      const pattern = own || (r.params ? ({ pretty: "/:year/:month/:day/:title/", date: "/:year/:month/:day/:title.html", none: "/:title.html" }[permalink] ?? permalink) : undefined);
      if (!pattern || /\{\{|\{%/.test(pattern)) continue;
      const filled = pattern.replace(/:(year|month|day|title|slug)/g, (_, k) => r.params?.[k === "slug" ? "title" : k] ?? `:${k}`);
      if (/:[a-z_]+/.test(filled)) r.dynamic = true;
      else r.route = `/${filled}`.replace(/^\/{2,}/, "/").replace(/\/index\.html$/, "/").replace(/(.)\/$/, "$1");
    }
  }
  ctx.routes = routes;

  const pageRoutes = routes.filter((r) => !/^\/(404|500)(\.html)?$/.test(r.route) && r.kind === "page" && r.builder && !(r.dynamic && r.expanded));
  const depth = (r) => (r.dynamic ? 1000 : 0) + r.route.split("/").length;
  const ordered = [...pageRoutes].sort((a, b) => depth(a) - depth(b) || a.route.localeCompare(b.route));
  const chosen = [...ordered.slice(0, maxPages), ...(include.length ? ordered.slice(maxPages).filter((r) => include.includes(r.file)) : [])];
  const pages = [];
  for (const r of chosen) {
    project.ops = 0;
    project.pathname = isDynamic(r.route) ? null : r.route;
    const page = BUILDERS[r.builder](ctx, r);
    page.builder = r.builder;
    if (r.dynamic) page.dynamic = true;
    if (r.post || classifyPath(r.route) === "post") page.kind = "post";
    if (r.builder !== "markdown" && r.builder !== "html" && r.builder !== "template") {
      const client = clientDirective(ctx, r.file);
      if (client) page.useClient = client;
      // The page's whole text is only known at run time; the prose its own file spells out is known now.
      if (!r.dynamic && page.unresolved.includes("text")) page.passages = passagesOf(read(r.file) ?? "").map((x) => ({ ...x, file: r.file }));
    }
    pages.push(page);
  }
  pages.sort((a, b) => a.route.localeCompare(b.route));

  const assets = [];
  /** @type {Map<string, number>} */
  const assetBytes = new Map();
  for (const dir of pub.length ? pub : ctx.webRoot || framework === "html" ? [ctx.webRoot] : []) {
    for (const f of files) {
      if (!f.startsWith(dir) || !IMAGE_FILE.test(f) || /(^|\/)node_modules\//.test(f)) continue;
      const bytes = size(f);
      assetBytes.set(`/${f.slice(dir.length)}`, bytes);
      if (bytes > LARGE_FILE) assets.push({ file: f, bytes });
    }
  }
  assets.sort((a, b) => b.bytes - a.bytes || a.file.localeCompare(b.file));

  // Routes the file system does not show: Next.js rewrites and redirects, and pages made by build scripts.
  if (framework === "nextjs") {
    const config = ["next.config.ts", "next.config.js", "next.config.mjs", "next.config.cjs"].find((f) => files.includes(f));
    const source = config ? (read(config) ?? "") : "";
    for (const m of source.matchAll(/\bsource\s*:\s*["'`](\/[^"'`]*)["'`]/g)) {
      // `headers()` entries have a source too (`/(.*)` for security headers) and serve nothing.
      const entry = source.slice(m.index, m.index + m[0].length + source.slice(m.index + m[0].length).search(/\bsource\s*:|$/));
      if (/\bheaders\s*[:,}]/.test(entry) && !/\bdestination\s*[:,}]/.test(entry)) continue;
      const route = m[1].replace(/\/:([\w]+)\*/g, "/[[...$1]]").replace(/\/:([\w]+)\+/g, "/[...$1]").replace(/:([\w]+)(\([^)]*\))?\??/g, "[$1]").replace(/\(\.\*\)/g, "[[...rest]]").replace(/\/+$/, "") || "/";
      if (!/[()*?]/.test(route)) routes.push({ route, file: config, kind: "handler", dynamic: isDynamic(route) });
    }
  }
  const scripted = {
    gatsby: () => ["gatsby-node.js", "gatsby-node.ts", "gatsby-node.mjs"].some((f) => files.includes(f) && /createPage\s*\(/.test(read(f) ?? "")),
    hugo: () => true,
    jekyll: () => true,
    eleventy: () => true,
    other: () => true,
  }[framework];
  const routesComplete = !(scripted && scripted());

  project.ops = 0;
  const sitemap = staticSitemap(ctx);
  // A sitemap plugin writes its files at build time; a footer link to one is not broken.
  if (sitemap.kind === "plugin") for (const route of ["/sitemap.xml", "/sitemap-index.xml", "/sitemap-0.xml"]) if (!routes.some((r) => r.route === route)) routes.push({ route, file: sitemap.file, kind: "handler", dynamic: false });
  project.ops = 0;
  const robots = staticRobots(ctx);
  const llmsFile = routes.find((r) => r.route === "/llms.txt")?.file ?? (files.includes(`${ctx.webRoot}llms.txt`) ? `${ctx.webRoot}llms.txt` : "");
  return {
    framework,
    label: `${FRAMEWORK_LABEL[framework]}${router ? ` (${router})` : ""}`,
    routes,
    pages,
    truncated: Math.max(0, pageRoutes.length - chosen.length),
    sitemap,
    robots,
    llms: { found: Boolean(llmsFile), file: llmsFile },
    assets,
    assetBytes,
    routesComplete,
    origin: ctx.origin ?? siteOrigin(ctx),
    trailingSlash: trailingSlash(ctx),
    fonts: fontStats(ctx),
    imageComponent: { nextjs: "next/image", astro: "astro:assets <Image>", gatsby: "gatsby-plugin-image", nuxt: packageJson && /"@nuxt\/image"/.test(packageJson) ? "<NuxtImg>" : "", sveltekit: packageJson && /"@sveltejs\/enhanced-img"/.test(packageJson) ? "<enhanced:img>" : "" }[framework] ?? "",
  };
}

export { extOf, isDynamic, routeIndex, routeRegExp };
