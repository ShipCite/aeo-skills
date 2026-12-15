/**
 * The page model every check reads, whether the page came from source files or from real HTML:
 * `{ route, file, source, title, description, canonical, robots, lang, headings, images, links,
 * jsonld, hreflang, og, text }` plus what the performance and AI checks need. `unresolved` names
 * the fields the source sets with a value only known at run time, so a check can tell "missing"
 * from "set, but not readable here" and stay silent about the second.
 */
import { decodeEntities, hasEmptyAppRoot, parseAttrs, squash, visibleText } from "../html.mjs";

/**
 * @typedef {{ href: string, text: string, file?: string, line?: number, rel?: string, labelled: boolean, textKnown: boolean, guess?: boolean }} Link
 * @typedef {{ src: string, alt: string | null, width: boolean, height: boolean, loading: string, priority: boolean, component: string, early?: boolean, hidden?: boolean, small?: boolean, file?: string, line?: number }} Image
 * @typedef {{ level: number, text: string, file?: string, line?: number }} Heading
 * @typedef {{ data: unknown, error?: string, file?: string, line?: number }} JsonLd
 * @typedef {{ src: string, blocking: boolean, inHead: boolean, file?: string, line?: number }} Script
 * @typedef {{
 *   route: string, file?: string, source: "static" | "rendered", kind: "page" | "post", status: number,
 *   title: string, description: string, canonical: string, robots: string, lang: string, viewport: string,
 *   headings: Heading[], images: Image[], links: Link[], jsonld: JsonLd[], hreflang: { lang: string, href: string }[],
 *   og: { title: string, description: string, image: string, type: string, card: string },
 *   text: string, words: number, unresolved: string[], scripts: Script[], fonts: { preloads: number, faces: number, noDisplay: number },
 *   intro: string | null, dated: boolean, faq: number, shell: boolean, useClient?: { file: string, line: number },
 *   dynamic?: boolean, approx?: string[], unknownLinks?: number, unknownAt?: string[], builder?: string, metadataFile?: string,
 * }} Page
 */

/** @returns {Page} */
export function emptyPage(route, source, file) {
  return {
    route,
    ...(file ? { file } : {}),
    source,
    kind: "page",
    status: 200,
    title: "",
    description: "",
    canonical: "",
    robots: "",
    lang: "",
    viewport: "",
    headings: [],
    images: [],
    links: [],
    jsonld: [],
    hreflang: [],
    og: { title: "", description: "", image: "", type: "", card: "" },
    text: "",
    words: 0,
    unresolved: [],
    scripts: [],
    fonts: { preloads: 0, faces: 0, noDisplay: 0 },
    intro: null,
    dated: false,
    faq: 0,
    shell: false,
  };
}

const NOINDEX = /(^|[\s,])(noindex|none)(?![a-z-])/i;

/** True when the page tells search engines not to index it. */
export const isNoindex = (page) => NOINDEX.test(page.robots);

/** True when a field's value is set in source but only known at run time. */
export const unresolved = (page, field) => page.unresolved.includes(field);

const blank = (s) => s.replace(/[^\n]/g, " ");

/** The HTML with comments and the bodies of script, style and template elements blanked, offsets kept. */
function withoutCode(html) {
  return html.replace(/<!--[\s\S]*?-->/g, blank).replace(/(<(script|style|template|noscript)\b(?:"[^"]*"|'[^']*'|[^'">])*>)([\s\S]*?)(<\/\2\s*>)/gi, (_, open, _name, body, close) => open + blank(body) + close);
}

function tags(html, names) {
  const re = new RegExp(`<(${names})\\b((?:"[^"]*"|'[^']*'|[^'">])*)>`, "gi");
  return [...html.matchAll(re)].map((m) => ({ name: m[1].toLowerCase(), attrs: parseAttrs(m[2]), index: m.index, end: m.index + m[0].length }));
}

const textOf = (html) => squash(decodeEntities(html.replace(/<[^>]*>/g, " ")));

const DATE_RE = /\b(19|20)\d{2}-\d{2}-\d{2}\b|\b\d{1,2}[./]\d{1,2}[./](19|20)\d{2}\b|\b\d{1,2}(?:st|nd|rd|th|\.)?\s+(?:de\s+)?\p{L}{3,12}\.?,?\s+(?:de\s+)?(19|20)\d{2}\b|\b\p{L}{3,12}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(19|20)\d{2}\b/u;

/** True when the text shows a full date a reader can see ("12 March 2026", "March 12, 2026", "2026-03-12"). */
export const hasDate = (text) => DATE_RE.test(text);

/** Headings that are questions: they end with a question mark or open with a question word. */
export const isQuestion = (text) => /\?\s*$/.test(text) || /^(how|what|why|when|which|who|where|can|does|do|is|are|should|will)\b/i.test(text.trim());

/** The first paragraph of at least 12 words between the H1 and the next heading, or null. */
function introOf(html) {
  const h1 = /<h1\b[^>]*>[\s\S]*?<\/h1\s*>/i.exec(html);
  if (!h1) return null;
  const rest = html.slice(h1.index + h1[0].length);
  const next = /<h[2-6]\b/i.exec(rest);
  const section = next ? rest.slice(0, next.index) : rest.slice(0, 20_000);
  for (const m of section.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)) {
    const text = textOf(m[1]);
    if (text.split(" ").length >= 12) return text;
  }
  return null;
}

/** How many visible questions sit in an FAQ block: `<summary>` / `<dt>` questions, or question headings under an "FAQ" heading. */
function faqCount(html, headings) {
  const toggles = [...html.matchAll(/<(summary|dt)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].filter((m) => /\?\s*$/.test(textOf(m[2]))).length;
  const start = headings.findIndex((h) => /\b(faqs?|frequently asked|questions)\b/i.test(h.text));
  let under = 0;
  if (start >= 0) {
    for (const h of headings.slice(start + 1)) {
      if (h.level <= headings[start].level) break;
      if (/\?\s*$/.test(h.text)) under++;
    }
  }
  return Math.max(toggles, under);
}

/**
 * The page model of an HTML document.
 * @param {string} html
 * @param {{ route: string, source?: "static" | "rendered", file?: string, lines?: boolean, headers?: Headers, status?: number }} opts
 * @returns {Page}
 */
export function pageFromHtml(html, opts) {
  const page = emptyPage(opts.route, opts.source ?? "rendered", opts.file);
  if (opts.status) page.status = opts.status;
  const clean = withoutCode(html);
  const where = (index) => (opts.lines && opts.file ? { file: opts.file, line: html.slice(0, index).split("\n").length } : {});
  const headEnd = (() => {
    const m = /<\/head\s*>|<body\b/i.exec(clean);
    return m ? m.index : 0;
  })();

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(clean);
  page.title = titleMatch ? squash(decodeEntities(titleMatch[1])) : "";
  page.lang = (tags(clean, "html")[0]?.attrs.lang ?? "").trim();

  const metas = tags(clean, "meta").map((t) => t.attrs);
  const meta = (attr, value) => (metas.find((m) => (m[attr] ?? "").toLowerCase() === value)?.content ?? "").trim();
  page.description = meta("name", "description");
  page.viewport = meta("name", "viewport");
  const robots = metas.filter((m) => ["robots", "googlebot"].includes((m.name ?? "").toLowerCase())).map((m) => m.content ?? "");
  const header = opts.headers?.get("x-robots-tag");
  if (header && !/^\s*[a-z0-9-]+\s*:/i.test(header)) robots.push(header);
  page.robots = robots.join(", ").trim();
  page.og = {
    title: meta("property", "og:title"),
    description: meta("property", "og:description"),
    image: meta("property", "og:image") || meta("property", "og:image:url"),
    type: meta("property", "og:type"),
    card: meta("name", "twitter:card") || meta("property", "twitter:card"),
  };

  for (const l of tags(clean, "link")) {
    const rel = (l.attrs.rel ?? "").toLowerCase().split(/\s+/);
    const href = (l.attrs.href ?? "").trim();
    if (rel.includes("canonical") && !page.canonical) page.canonical = href;
    if (rel.includes("alternate") && l.attrs.hreflang && href) page.hreflang.push({ lang: l.attrs.hreflang.trim(), href });
    if (rel.includes("preload") && (l.attrs.as ?? "").toLowerCase() === "font") page.fonts.preloads++;
  }

  for (const s of tags(clean, "script")) {
    const type = (s.attrs.type ?? "").toLowerCase();
    if (type === "application/ld+json") {
      const close = clean.indexOf("</script", s.end);
      const body = html.slice(s.end, close < 0 ? html.length : close);
      try {
        page.jsonld.push({ data: JSON.parse(body), ...where(s.index) });
      } catch (err) {
        page.jsonld.push({ data: null, error: err instanceof Error ? err.message : "not valid JSON", ...where(s.index) });
      }
    } else if (s.attrs.src) {
      // A `nomodule` script is a fallback for old browsers: current ones never fetch it.
      const blocking = !("async" in s.attrs) && !("defer" in s.attrs) && !("nomodule" in s.attrs) && type !== "module";
      page.scripts.push({ src: s.attrs.src, blocking, inHead: s.index < headEnd, ...where(s.index) });
    }
  }
  for (const m of html.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    page.fonts.faces++;
    if (!/font-display\s*:/i.test(m[1])) page.fonts.noDisplay++;
  }

  for (const m of clean.matchAll(/<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) page.headings.push({ level: Number(m[1][1]), text: textOf(m[2]), ...where(m.index) });

  const firstH2 = /<h2\b/i.exec(clean)?.index ?? Infinity;
  for (const t of tags(clean, "img")) {
    const a = t.attrs;
    // A size from CSS (inline style or utility classes) reserves the space as well as the attributes do.
    const sized = /aspect-ratio|aspect-|\bsize-/.test(`${a.style ?? ""} ${a.class ?? ""}`);
    page.images.push({
      src: (a.src ?? a["data-src"] ?? "").trim(),
      alt: "alt" in a ? a.alt : null,
      width: "width" in a || sized || /width\s*:|\bw-\d/.test(`${a.style ?? ""} ${a.class ?? ""}`),
      height: "height" in a || sized || /height\s*:|\bh-\d/.test(`${a.style ?? ""} ${a.class ?? ""}`),
      loading: (a.loading ?? "").toLowerCase(),
      priority: (a.fetchpriority ?? "").toLowerCase() === "high",
      component: /\/_next\/image\?|\/_image\?|\/_ipx\/|\/_vercel\/image\?/.test(a.src ?? "") || "data-nimg" in a ? "optimised" : "",
      early: t.index < firstH2,
      ...(a["aria-hidden"] === "true" || /^(presentation|none)$/.test(a.role ?? "") ? { hidden: true } : {}),
      ...(Number(a.width) > 0 && Number(a.width) < 160 ? { small: true } : {}),
      ...where(t.index),
    });
  }

  for (const t of tags(clean, "a")) {
    if (!("href" in t.attrs)) continue;
    const close = clean.indexOf("</a", t.end);
    const inner = clean.slice(t.end, close < 0 ? t.end : close);
    const text = textOf(inner);
    const alts = [...inner.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)].map((m) => parseAttrs(m[1]).alt ?? "").join(" ").trim();
    const labelled = Boolean(text || alts || (t.attrs["aria-label"] ?? "").trim() || (t.attrs.title ?? "").trim() || /<svg\b[^>]*aria-label=|<title\b/i.test(inner));
    page.links.push({ href: t.attrs.href.trim(), text: text || alts, rel: (t.attrs.rel ?? "").toLowerCase(), labelled, textKnown: true, ...where(t.index) });
  }

  page.text = visibleText(html);
  page.words = page.text ? page.text.split(" ").length : 0;
  // The page's prose block by block, so a sentence is never glued to the heading before it.
  const seen = new Set();
  for (const m of clean.matchAll(/<(p|li|dd|blockquote|figcaption|td)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
    const text = textOf(m[2]);
    if (text.split(" ").length < 5 || seen.has(text)) continue;
    seen.add(text);
    (page.passages ??= []).push({ text, ...where(m.index + m[0].indexOf(">") + 1 + (m[2].length - m[2].trimStart().length)) });
  }
  page.intro = introOf(clean);
  page.dated = /<time\b/i.test(clean) || hasDate(page.text);
  page.faq = faqCount(clean, page.headings);
  const scripts = page.scripts.length;
  page.shell = page.words < 100 && (hasEmptyAppRoot(html) || scripts >= 3);
  return page;
}

// ─── Markdown ─────────────────────────────────────────────────

/** Frontmatter as a flat map of strings (YAML `key: value` or TOML `key = value`), and where the body starts. */
export function frontmatter(src) {
  const yaml = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  const toml = yaml ? null : /^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+[ \t]*(?:\r?\n|$)/.exec(src);
  const block = yaml ?? toml;
  /** @type {Record<string, string>} */
  const data = {};
  if (!block) return { data, body: src, offset: 0 };
  const re = yaml ? /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/gm : /^([A-Za-z_][\w-]*)[ \t]*=[ \t]*(.*)$/gm;
  for (const m of block[1].matchAll(re)) {
    let v = m[2].trim();
    if (v === ">" || v === "|" || v === ">-" || v === "|-") {
      // A folded or literal block: the indented lines that follow.
      const after = block[1].slice(m.index + m[0].length);
      v = squash((/^((?:\r?\n[ \t]+.*|\r?\n[ \t]*$)*)/m.exec(after)?.[1] ?? "").trim());
    }
    data[m[1]] = v.replace(/^(["'])([\s\S]*)\1$/, "$2");
  }
  return { data, body: src.slice(block[0].length), offset: block[0].length };
}

const first = (data, keys) => {
  for (const k of keys) if (data[k]) return data[k];
  return "";
};

/**
 * The page model of a Markdown or MDX file: frontmatter for the head, the body for headings, links,
 * images and text. What the site's layout adds around it (canonical, Open Graph, the `<html>` tag)
 * is not in the file, so those fields are marked unresolved.
 * @returns {Page}
 */
export function pageFromMarkdown(src, opts) {
  const page = emptyPage(opts.route, "static", opts.file);
  const { data, body: rawBody, offset } = frontmatter(src);
  const lineAt = (index) => src.slice(0, offset + index).split("\n").length;
  // Fenced code and MDX import/export lines are not page content.
  const body = rawBody.replace(/^(```|~~~)[\s\S]*?^\1[ \t]*$/gm, blank).replace(/^(import|export)\s.*$/gm, blank);
  page.title = first(data, ["title", "seoTitle", "metaTitle"]);
  page.description = first(data, ["description", "summary", "excerpt", "metaDescription", "seoDescription"]);
  page.canonical = first(data, ["canonical", "canonicalUrl", "canonical_url", "canonicalURL"]);
  page.og.image = first(data, ["image", "ogImage", "og_image", "cover", "heroImage", "thumbnail", "socialImage"]);
  page.lang = first(data, ["lang", "locale", "language"]);
  if (/^(true|yes)$/i.test(data.noindex ?? "") || /noindex/i.test(data.robots ?? "") || /^(true|yes)$/i.test(data.draft ?? "")) page.robots = "noindex";
  page.unresolved = ["lang", "viewport", "og.title", "og.description", "card", "jsonld", "hreflang", "scripts", ...(page.canonical ? [] : ["canonical"]), ...(page.og.image ? [] : ["og.image"])];

  for (const m of body.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*#*$/gm)) page.headings.push({ level: m[1].length, text: squash(m[2].replace(/[*_`]|\[([^\]]*)\]\([^)]*\)/g, "$1")), file: opts.file, line: lineAt(m.index) });
  if (page.title && !page.headings.some((h) => h.level === 1)) page.headings.unshift({ level: 1, text: page.title, file: opts.file, line: 1 });

  // `<img>` or `[text](url)` inside inline code is an example, not a link or an image.
  const masked = body.replace(/(`+)(?!`)[^`\n]*\1/g, blank);
  const live = body.replace(/(`+)(?!`)[^`\n]*\1/g, (code) => code.replace(/</g, " "));
  for (const m of body.matchAll(/(!?)\[((?:[^\]\\]|\\.)*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) {
    if (masked[m.index] === " ") continue;
    const at = { file: opts.file, line: lineAt(m.index) };
    if (m[1]) page.images.push({ src: m[3], alt: m[2], width: true, height: true, loading: "", priority: false, component: "markdown", early: !/^#{2,6}[ \t]+/m.test(body.slice(0, m.index)), ...at });
    else {
      const text = squash(m[2].replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, ""));
      page.links.push({ href: m[3], text, labelled: Boolean(text), textKnown: true, ...at });
    }
  }
  const html = pageFromHtml(live, { route: opts.route, source: "static", file: opts.file });
  for (const l of html.links) page.links.push({ ...l, file: opts.file, line: lineAt(body.indexOf(`href="${l.href}"`) < 0 ? 0 : body.indexOf(`href="${l.href}"`)) });
  for (const i of html.images) page.images.push({ ...i, file: opts.file, line: lineAt(Math.max(0, body.indexOf(i.src))) });

  const prose = body
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  page.text = squash(prose.replace(/^#{1,6}[ \t]+.*$/gm, " ").replace(/[*_`>|]/g, " "));
  page.words = page.text ? page.text.split(" ").length : 0;
  // Paragraph by paragraph, with the line each starts on. `prose` keeps the body's offsets only up to the first tag or link, so lines come from the body.
  page.passages = [];
  for (const m of body.matchAll(/(?:^|\n[ \t]*\n)([^\n][\s\S]*?)(?=\n[ \t]*\n|$)/g)) {
    const raw = m[1];
    if (/^\s*(#{1,6}[ \t]|[|<]|---|import |export )/.test(raw)) continue;
    const text = squash(raw.replace(/<[^>]+>/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`>|]/g, " ").replace(/^\s*(?:[-+]|\d+\.)\s+/gm, ""));
    if (text.split(" ").length >= 5) page.passages.push({ text, file: opts.file, line: lineAt(m.index + m[0].indexOf(raw)) });
  }
  const opening = prose.split(/^#{2,6}[ \t]+/m)[0].replace(/^#[ \t]+.*$/m, "");
  page.intro = opening.split(/\n\s*\n/).map((p) => squash(p.replace(/[*_`]/g, ""))).find((p) => p.split(" ").length >= 12 && !/^[-*|>]/.test(p)) ?? null;
  page.dated = Object.entries(data).some(([k, v]) => /date|publish|modified|lastmod/i.test(k) && /\d{4}/.test(v)) || hasDate(page.text) || /(^|\/)\d{4}-\d{1,2}-\d{1,2}-/.test(opts.file ?? "");
  page.faq = faqCount(body.replace(/^(#{1,6})[ \t]+(.+)$/gm, (_, h, t) => `<h${h.length}>${t}</h${h.length}>`), page.headings);
  return page;
}

// ─── Text the source spells out ───────────────────────────────

/**
 * The prose a component file writes out between its tags, with the line each piece starts on.
 * Used where the page's full text is only known at run time: it is enough to find a sentence
 * that names another page. Pieces that look like code are left out.
 * @returns {{ text: string, line: number }[]}
 */
export function passagesOf(src) {
  const out = [];
  for (const m of src.matchAll(/>([^<>{}]{20,})</g)) {
    const raw = m[1];
    if (/=>|&&|\|\||[=;]|\breturn\b|\bconst\b|\bimport\b/.test(raw)) continue;
    const text = squash(decodeEntities(raw));
    if (text.split(" ").length < 5) continue;
    out.push({ text, line: src.slice(0, m.index + 1 + (raw.length - raw.trimStart().length)).split("\n").length });
  }
  return out;
}
