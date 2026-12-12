/**
 * Just enough HTML reading for the checks, without a parser dependency: start tags and their
 * attributes, raw-text elements (script, style, title), heading text and the visible text of a page.
 * It reads server HTML the way a crawler that does not run JavaScript sees it.
 */

const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** @returns {Record<string, string>} lower-cased attribute names → decoded values */
export function parseAttrs(src) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const m of src.matchAll(ATTR_RE)) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Start tags named `name` (meta, link, ...), with their attributes. */
export function startTags(html, name) {
  const re = new RegExp(`<${name}\\b((?:"[^"]*"|'[^']*'|[^'">])*)>`, "gi");
  return [...html.matchAll(re)].map((m) => parseAttrs(m[1]));
}

/** Elements whose content is raw text (script, style, title, textarea): attributes and body. */
export function rawElements(html, name) {
  const re = new RegExp(`<${name}\\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\\s\\S]*?)<\\/${name}\\s*>`, "gi");
  return [...html.matchAll(re)].map((m) => ({ attrs: parseAttrs(m[1]), body: m[2] }));
}

/** Visible text of elements named in `names` (h1, h2, summary, ...), one string per element. */
export function elementTexts(html, names) {
  const re = new RegExp(`<(${names.join("|")})\\b[^>]*>([\\s\\S]*?)<\\/\\1\\s*>`, "gi");
  return [...html.matchAll(re)].map((m) => squash(decodeEntities(m[2].replace(/<[^>]*>/g, " "))));
}

/** The content of the first `<meta>` whose `attr` equals `value` (case-insensitive), or "". */
export function metaContent(metas, attr, value) {
  const hit = metas.find((m) => (m[attr] ?? "").toLowerCase() === value.toLowerCase());
  return (hit?.content ?? "").trim();
}

/** The text a crawler reads without running JavaScript: body only, no scripts, styles, SVG or templates. */
export function visibleText(html) {
  let s = html.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<(script|style|noscript|template|svg|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const body = /<body\b[^>]*>([\s\S]*)$/i.exec(s);
  if (body) s = body[1];
  return squash(decodeEntities(s.replace(/<[^>]*>/g, " ")));
}

/** True when the page's app root (#root, #app, #__next, #__nuxt) is empty in the server HTML. */
export function hasEmptyAppRoot(html) {
  return /<(div|main|section)\b[^>]*\bid\s*=\s*["'](root|app|__next|__nuxt)["'][^>]*>\s*(<\/\1\s*>|<noscript\b)/i.test(html);
}

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™", middot: "·" };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });
}

export const squash = (s) => s.replace(/\s+/g, " ").trim();
