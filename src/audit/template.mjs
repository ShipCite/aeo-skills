/**
 * Reads the markup a component would render, without running it. Starting from a page component it
 * walks JSX, Astro, Svelte and Vue templates, follows the components they use into their own files
 * with the props they were given, and unrolls `.map()` over arrays whose items the source spells
 * out. What comes back is a flat list of the elements the checks care about (links, images,
 * headings, head tags, JSON-LD), each with the file and line it was written at.
 */
import { decodeEntities, squash } from "../html.mjs";
import { OPEN, UNKNOWN, asPattern, bindParams, dataKey, evaluate, isFunction, isPartial, lineOf, matchClose, scopeOf, skipToken } from "./js.mjs";

/**
 * @typedef {{ type: string, rank: number, file: string, line: number, fromProp?: boolean, [key: string]: unknown }} Item
 * @typedef {{ project: ReturnType<typeof import("./js.mjs").createProject>, items: Item[], stack: string[], count: number, cache: Map<string, Item[]>, rank: number }} Walk
 */

/** @returns {Walk} */
export function newWalk(project, cache = new Map()) {
  return { project, items: [], stack: [], count: 0, cache, rank: 0 };
}

const MAX_COMPONENTS = 4000;
const MAX_UNROLL = 120;
const isSpace = (c) => c === " " || c === "\t" || c === "\n" || c === "\r";
const ID_CHAR = /[\w$]/;
const LINK_COMPONENTS = /^(Link|NavLink|NuxtLink|RouterLink|nuxt-link|router-link|A|Anchor|LocalizedLink|TransitionLink)$/;
const IMAGE_COMPONENTS = /^(Image|NextImage|Picture|StaticImage|GatsbyImage|NuxtImg|NuxtPicture|nuxt-img|nuxt-picture|enhanced:img|ExportedImage|CldImage)$/;
const SEO_COMPONENTS = /seo|^(Meta|MetaTags|Helmet|BaseHead|HeadSeo|PageHead)$/i;
const RAW_HTML = /^(dangerouslySetInnerHTML|set:html|v-html|:innerHTML|innerHTML)$/;
// Components from packages that render markup the source does not spell out.
const RENDERERS = /^(ReactMarkdown|Markdown|MDXRemote|MDXContent|MDXProvider|Content|ContentRenderer|ContentDoc|NuxtContent|PortableText|RichText|Prose|StructuredText|BlocksRenderer)$/;
const isComponentName = (name) => /^[A-Z]/.test(name) || (name.includes(".") && !name.includes(":"));

// ─── Tags ─────────────────────────────────────────────────────

/**
 * The tag that opens at `i`: its name, attributes (`a="x"`, `a={expr}`, `:a="expr"`, `{...spread}`,
 * `{shorthand}`), and whether it closes itself. Null when the `<` is not a tag.
 */
export function parseTag(src, i) {
  if (src[i] !== "<" || !/[A-Za-z]/.test(src[i + 1] ?? "")) return null;
  const prev = src[i - 1] ?? " ";
  if (ID_CHAR.test(prev) || prev === ")" || prev === "]") return null;
  const name = /^[A-Za-z][\w.:-]*/.exec(src.slice(i + 1, i + 80))[0];
  let j = i + 1 + name.length;
  const attrs = [];
  for (;;) {
    while (j < src.length && isSpace(src[j])) j++;
    const c = src[j];
    if (c === undefined) return null;
    if (c === "/" && (src[j + 1] === "/" || src[j + 1] === "*")) {
      // A comment between attributes.
      const t = skipToken(src, j);
      if (t === j) return null;
      j = t;
      continue;
    }
    if (c === ">") return { name, attrs, selfClosing: false, start: i, end: j + 1 };
    if (c === "/" && src[j + 1] === ">") return { name, attrs, selfClosing: true, start: i, end: j + 2 };
    if (c === "{") {
      const close = matchClose(src, j);
      if (close >= src.length) return null;
      const inner = src.slice(j + 1, close).trim();
      if (inner.startsWith("...")) attrs.push({ name: "...", kind: "expr", span: [j + 1 + src.slice(j + 1, close).indexOf("...") + 3, close] });
      else if (/^[\w$]+$/.test(inner)) attrs.push({ name: inner, kind: "expr", span: [j + 1, close] });
      j = close + 1;
      continue;
    }
    const m = /^[^\s=/>"'{}<]+/.exec(src.slice(j, j + 120));
    if (!m) return null;
    const attr = m[0];
    j += attr.length;
    let k = j;
    while (k < src.length && isSpace(src[k])) k++;
    if (src[k] !== "=") {
      attrs.push({ name: attr, kind: "bare" });
      continue;
    }
    k++;
    while (k < src.length && isSpace(src[k])) k++;
    const q = src[k];
    if (q === '"' || q === "'") {
      const close = src.indexOf(q, k + 1);
      if (close < 0) return null;
      attrs.push({ name: attr, kind: "string", value: src.slice(k + 1, close), span: [k + 1, close] });
      j = close + 1;
    } else if (q === "{") {
      const close = matchClose(src, k);
      if (close >= src.length) return null;
      attrs.push({ name: attr, kind: "expr", span: [k + 1, close] });
      j = close + 1;
    } else if (q === "`") {
      const close = skipToken(src, k);
      attrs.push({ name: attr, kind: "expr", span: [k, close] });
      j = close;
    } else {
      const bare = /^[^\s>]+/.exec(src.slice(k, k + 200));
      if (!bare) return null;
      attrs.push({ name: attr, kind: "string", value: bare[0], span: [k, k + bare[0].length] });
      j = k + bare[0].length;
    }
  }
}

/** Index of the `</name>` that closes `tag`, or -1. */
function closeOf(src, tag, limit) {
  if (tag.selfClosing) return -1;
  const re = new RegExp(`<(/?)${tag.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[\\s>/])`, "g");
  re.lastIndex = tag.end;
  let depth = 1;
  for (let m; (m = re.exec(src)) && m.index < limit; ) {
    if (m[1]) {
      if (--depth === 0) return m.index;
    } else {
      const inner = parseTag(src, m.index);
      if (inner && !inner.selfClosing) depth++;
    }
  }
  return -1;
}

function matchOpen(src, close) {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    const c = src[i];
    if (c === ")" || c === "]" || c === "}") depth++;
    else if ((c === "(" || c === "[" || c === "{") && --depth === 0) return i;
  }
  return 0;
}

/** Where the expression that ends just before the `.` at `dot` starts: `GUIDES.filter(…)` in `GUIDES.filter(…).map(`. */
function chainStart(src, dot) {
  let i = dot;
  for (;;) {
    let j = i - 1;
    while (j >= 0 && isSpace(src[j])) j--;
    if (j < 0) return i;
    const c = src[j];
    if (c === ")" || c === "]") {
      i = matchOpen(src, j);
      continue;
    }
    if (c === ".") {
      i = src[j - 1] === "?" ? j - 1 : j;
      continue;
    }
    // A name belongs to the chain only when a member access, call or index follows it.
    if (!ID_CHAR.test(c) || !".?([".includes(src[i])) return i;
    let k = j;
    while (k >= 0 && ID_CHAR.test(src[k])) k--;
    if (/^(return|await|yield|typeof|case|in|of|new)$/.test(src.slice(k + 1, j + 1))) return i;
    i = k + 1;
  }
}

// ─── Values ───────────────────────────────────────────────────

function attrValue(w, mod, a, scope) {
  if (a.kind === "bare") return true;
  if (a.kind === "expr") return evaluate(w.project, mod, a.span[0], a.span[1], scope);
  if (/^(:|v-bind:)/.test(a.name)) return evaluate(w.project, mod, a.span[0], a.span[1], scope);
  if (a.value.includes("{") && /\.(svelte|astro)$/.test(mod.file)) return UNKNOWN;
  return decodeEntities(a.value);
}

const attrName = (a) => a.name.replace(/^(:|v-bind:)/, "");

/** The text inside an element: literal text plus expressions the source spells out. `known` is false when part of it is only known at run time. */
function childrenText(w, mod, start, end, scope) {
  const src = mod.src;
  let text = "";
  let known = true;
  let alt = "";
  let label = false;
  let i = start;
  while (i < end) {
    const c = src[i];
    if (c === "{") {
      const close = Math.min(matchClose(src, i), end);
      const mustache = src[i + 1] === "{";
      const inner = src.slice(i + 1, close).trim();
      if (!inner.startsWith("/*") && !/^[#/:@]/.test(inner)) {
        const v = mustache ? evaluate(w.project, mod, i + 2, close - 1, scope) : evaluate(w.project, mod, i + 1, close, scope);
        if (typeof v === "string" || typeof v === "number") text += ` ${v} `;
        else if (v !== null && v !== undefined && v !== false && v !== true) known = false;
      } else if (/^@(html|render)\b/.test(inner)) known = false;
      i = close + 1;
    } else if (c === "<") {
      if (src[i + 1] === "/") {
        const gt = src.indexOf(">", i);
        i = gt < 0 ? end : gt + 1;
        text += " ";
        continue;
      }
      const tag = parseTag(src, i);
      if (!tag) {
        text += c;
        i++;
        continue;
      }
      if (tag.name === "img" || IMAGE_COMPONENTS.test(tag.name)) {
        const a = tag.attrs.find((x) => attrName(x) === "alt");
        const v = a ? attrValue(w, mod, a, scope) : "";
        if (typeof v === "string") alt += v;
        else if (a) known = false;
      } else if (tag.name === "svg") {
        if (tag.attrs.some((x) => x.name === "aria-label")) label = true;
        const close = closeOf(src, tag, end);
        if (close > 0 && /<title\b/.test(src.slice(tag.end, close))) label = true;
        i = close > 0 ? close : tag.end;
        continue;
      } else if (tag.name === "slot" || (isComponentName(tag.name) && tag.selfClosing)) known = false;
      else if (tag.attrs.some((x) => x.name === "aria-label" || x.name === "dangerouslySetInnerHTML" || x.name === "set:html" || x.name === "v-html" || x.name === "v-text")) label = true;
      text += " ";
      i = tag.end;
    } else {
      text += c;
      i++;
    }
  }
  return { text: squash(decodeEntities(text)), known, alt: squash(alt), label };
}

// ─── Walking ──────────────────────────────────────────────────

function push(w, mod, index, item, site) {
  const at = item.fromProp && site ? site : { file: mod.file, line: lineOf(mod, index) };
  w.items.push({ rank: w.rank, ...at, ...item });
}

/** True when `name` is a prop of the component being walked (not a `.map()` item or a local). */
function isProp(scope, name) {
  for (let s = scope; s; s = s.parent) if (s.vars.has(name)) return s.component === true;
  return false;
}

/** The declaration a component name leads to: one in this module, or one imported from a repository file. Null for packages. */
function resolveComponent(w, mod, name) {
  const [root, memberName] = name.split(".");
  const local = mod.decls.get(root);
  if (local && !memberName) return { mod, decl: local };
  const imp = mod.imports.get(root);
  if (!imp) return null;
  const target = w.project.resolve(mod.file, imp.spec);
  if (!target) return null;
  if (imp.name === "*") return memberName ? w.project.exported(target, memberName) : null;
  return memberName ? null : w.project.exported(target, imp.name);
}

/** True for a width that makes an image an icon; a width only known at run time says nothing. */
const small = (width) => (typeof width === "number" || typeof width === "string") && Number(width) > 0 && Number(width) < 160;

function element(w, mod, tag, limit, scope, ctx) {
  const src = mod.src;
  const name = tag.name;
  const lower = name.toLowerCase();
  const find = (n) => tag.attrs.find((a) => attrName(a) === n);
  const value = (n) => {
    const a = find(n);
    return a ? attrValue(w, mod, a, scope) : undefined;
  };
  const str = (n) => {
    const v = value(n);
    return typeof v === "string" ? v : "";
  };
  const fromProp = (n) => {
    const a = find(n);
    if (!a || a.kind !== "expr") return false;
    const root = /^\s*([A-Za-z_$][\w$]*)/.exec(src.slice(a.span[0], a.span[1]))?.[1];
    return Boolean(root && isProp(scope, root));
  };
  const inHead = tag.start < ctx.headUntil;
  const raw = lower === "script" || lower === "style" ? undefined : tag.attrs.find((a) => RAW_HTML.test(a.name));
  if (raw) {
    // Markup injected as a string: its links are read when the string is spelled out, and unknown otherwise.
    const v = attrValue(w, mod, raw, scope);
    const html = typeof v === "string" ? v : v && typeof v === "object" && typeof v.__html === "string" ? v.__html : null;
    if (html === null) push(w, mod, tag.start, { type: "unknownlink" });
    else for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1]);
      if (href) push(w, mod, tag.start, { type: "link", href: decodeEntities(href[1] ?? href[2] ?? href[3] ?? ""), text: squash(decodeEntities(m[2].replace(/<[^>]+>/g, " "))), textKnown: true, labelled: true });
    }
  }
  const kids = () => {
    const close = closeOf(src, tag, limit);
    // `<a {...rest} />`: the text may be among the props passed on.
    return close < 0 ? { text: "", known: !find("..."), alt: "", label: false, end: tag.end } : { ...childrenText(w, mod, tag.end, close, scope), end: close };
  };
  const link = (hrefName) => {
    const href = value(hrefName);
    const pattern = isPartial(href) ? asPattern(href) : null;
    if (typeof href !== "string" && !pattern) {
      // A link whose target is only known at run time; an object `{ pathname }` is read when it is spelled out.
      const path = href && typeof href === "object" && typeof href.pathname === "string" ? href.pathname : null;
      if (!path) {
        push(w, mod, tag.start, { type: "unknownlink" });
        return false;
      }
      const k = kids();
      push(w, mod, tag.start, { type: "link", href: path, text: k.text || k.alt, textKnown: k.known, labelled: true, fromProp: fromProp(hrefName) }, ctx.site);
      return true;
    }
    const k = kids();
    const labelled = Boolean(k.text || k.alt || k.label || !k.known || tag.attrs.some((a) => /^(aria-label|aria-labelledby|title)$/.test(attrName(a))));
    const rel = str("rel");
    push(w, mod, tag.start, { type: "link", href: pattern ?? href, ...(pattern ? { pattern: true } : {}), text: k.text || k.alt, textKnown: k.known, labelled, ...(rel ? { rel } : {}), ...(name === "a" ? {} : { component: true }), fromProp: fromProp(hrefName) }, ctx.site);
    return true;
  };

  if (lower === "head" || name === "svelte:head" || name === "Head" || name === "Helmet") {
    const close = closeOf(src, tag, limit);
    if (close > 0) ctx.headUntil = Math.max(ctx.headUntil, close);
    return tag.end;
  }
  if (name === "style") {
    const close = closeOf(src, tag, limit);
    if (close > 0) {
      const css = src.slice(tag.end, close);
      for (const m of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) push(w, mod, tag.end + m.index, { type: "fontface", display: /font-display\s*:/i.test(m[1]) });
    }
    return close > 0 ? close : tag.end;
  }
  if (name === "script" || name === "Script") {
    const type = str("type").toLowerCase();
    const close = closeOf(src, tag, limit);
    if (type === "application/ld+json") {
      const holder = tag.attrs.find((a) => /^(dangerouslySetInnerHTML|set:html|v-html|:innerHTML|innerHTML)$/.test(a.name));
      const body = holder?.span ? holder.span : close > 0 ? [tag.end, close] : null;
      let data = UNKNOWN;
      if (body) {
        const text = src.slice(body[0], body[1]);
        const call = text.indexOf("JSON.stringify(");
        if (call >= 0) {
          const open = body[0] + call + "JSON.stringify".length;
          const end = matchClose(src, open);
          const first = (() => {
            // The first argument: up to the first top-level comma.
            let depth = 0;
            for (let i = open + 1; i < end; i++) {
              const t = skipToken(src, i);
              if (t !== i) {
                i = t - 1;
                continue;
              }
              if ("{[(".includes(src[i])) depth++;
              else if ("}])".includes(src[i])) depth--;
              else if (src[i] === "," && depth === 0) return i;
            }
            return end;
          })();
          data = evaluate(w.project, mod, open + 1, first, scope);
        } else if (holder) {
          const v = attrValue(w, mod, holder, scope);
          const raw = typeof v === "string" ? v : v && typeof v === "object" && typeof v.__html === "string" ? v.__html : null;
          if (raw !== null) data = parseJson(raw);
        } else if (text.trim().startsWith("{") && !/^\{\s*[@`A-Za-z_$(]/.test(text.trim())) data = parseJson(text);
        else if (/^\{/.test(text.trim())) {
          const open = body[0] + text.indexOf("{");
          const v = evaluate(w.project, mod, open + 1, matchClose(src, open), scope);
          data = typeof v === "string" ? parseJson(v) : UNKNOWN;
        }
      }
      // A `<JsonLd data={…} />` helper: the markup belongs to the place that passed the data in.
      const names = src.slice(tag.start, Math.max(tag.end, close)).match(/[A-Za-z_$][\w$]*/g) ?? [];
      push(w, mod, tag.start, { type: "jsonld", data, fromProp: names.some((n) => isProp(scope, n)) }, ctx.site);
    } else {
      const scriptSrc = value("src");
      if (scriptSrc !== undefined) {
        const strategy = str("strategy");
        const blocking = name === "Script" ? strategy === "beforeInteractive" : !find("async") && !find("defer") && !find("noModule") && !find("nomodule") && type !== "module";
        push(w, mod, tag.start, { type: "script", src: typeof scriptSrc === "string" ? scriptSrc : "", blocking, inHead: inHead || name === "Script" });
      }
    }
    return close > 0 ? close : tag.end;
  }
  if (name === "title") {
    const k = kids();
    push(w, mod, tag.start, { type: "title", value: k.known ? k.text : UNKNOWN });
    return tag.end;
  }
  if (name === "meta") {
    const key = (str("name") || str("property") || str("itemprop") || str("itemProp")).toLowerCase();
    if (key) push(w, mod, tag.start, { type: "meta", key, content: value("content") ?? "" });
    else if (find("name") || find("property")) push(w, mod, tag.start, { type: "meta", key: "?", content: UNKNOWN });
    return tag.end;
  }
  if (name === "link") {
    const rel = value("rel");
    push(w, mod, tag.start, { type: "linktag", rel: typeof rel === "string" ? rel.toLowerCase() : UNKNOWN, href: value("href") ?? "", hreflang: value("hreflang") ?? value("hrefLang") ?? "", as: str("as") });
    return tag.end;
  }
  if (lower === "html") {
    const a = find("lang");
    push(w, mod, tag.start, { type: "lang", value: a ? attrValue(w, mod, a, scope) : "" });
    return tag.end;
  }
  if (/^h[1-6]$/.test(name)) {
    const k = kids();
    push(w, mod, tag.start, { type: "heading", level: Number(name[1]), text: k.known ? k.text : "", known: k.known });
    return tag.end;
  }
  if (name === "time") push(w, mod, tag.start, { type: "time" });
  if (name === "summary" || name === "dt") {
    const k = kids();
    if (k.known && /\?\s*$/.test(k.text)) push(w, mod, tag.start, { type: "faq" });
    return tag.end;
  }
  if (name === "img") {
    const alt = find("alt");
    const altValue = alt ? attrValue(w, mod, alt, scope) : null;
    const imgSrc = value("src");
    const style = str("style") + str("class") + str("className");
    // Classes or styles put together at run time may size the image: nothing can be said about it here.
    const styled = ["style", "class", "className", "class:list"].some((n) => find(n) && typeof value(n) !== "string");
    const w0 = value("width");
    push(w, mod, tag.start, {
      type: "image",
      src: typeof imgSrc === "string" ? imgSrc : isPartial(imgSrc) ? asPattern(imgSrc) : "",
      alt: alt ? (typeof altValue === "string" ? altValue : "?") : null,
      width: Boolean(find("width")) || styled || /aspect-|\bsize-|\bw-\d|\bh-\d/.test(style),
      height: Boolean(find("height")) || styled || /aspect-|\bsize-|\bw-\d|\bh-\d/.test(style),
      ...(small(w0) ? { small: true } : {}),
      loading: str("loading").toLowerCase(),
      priority: /high/i.test(str("fetchpriority") + str("fetchPriority")),
      component: "",
      spread: Boolean(find("...")),
    });
    return tag.end;
  }
  if (name === "a") {
    if (find("href")) link("href");
    else if (find("...")) push(w, mod, tag.start, { type: "unknownlink" });
    return tag.end;
  }

  if (!isComponentName(name) && !LINK_COMPONENTS.test(name) && !IMAGE_COMPONENTS.test(name)) return tag.end;

  const target = resolveComponent(w, mod, name);
  if (target) {
    /** @type {Record<string | symbol, unknown>} */
    const props = {};
    for (const a of tag.attrs) {
      if (a.name === "...") {
        const v = attrValue(w, mod, a, scope);
        if (v && typeof v === "object" && !Array.isArray(v) && !isFunction(v) && !isPartial(v)) Object.assign(props, v);
        else props[OPEN] = true;
      } else props[attrName(a)] = attrValue(w, mod, a, scope);
    }
    const close = closeOf(src, tag, limit);
    if (close > 0 && close - tag.end < 600) {
      const k = childrenText(w, mod, tag.end, close, scope);
      props.children = k.known && k.text ? k.text : UNKNOWN;
    } else if (close > 0) props.children = UNKNOWN;
    const before = w.items.length;
    walkDecl(w, target.mod, target.decl, props, { file: mod.file, line: lineOf(mod, tag.start) });
    const href = typeof props.href === "string" ? props.href : typeof props.to === "string" ? props.to : null;
    // A wrapper around the anchor (`<a {...rest} />`, `<a><slot /></a>`): its text is what was passed in.
    if (href !== null) {
      const same = (it) => it.type === "link" && it.href === href;
      // `Link` for internal targets and `<a>` for the rest: every branch is read, and the framework's link is the one used.
      const component = w.items.slice(before).some((it) => same(it) && it.component);
      for (let i = before; i < w.items.length; i++) {
        const it = w.items[i];
        if (!same(it)) continue;
        const named = typeof props.children === "string" && !it.textKnown && !it.text;
        if (component || named) w.items[i] = { ...it, ...(component ? { component: true } : {}), ...(named ? { text: props.children, textKnown: true, labelled: true } : {}) };
      }
    }
    if (href !== null && /^([/#?]|https?:|mailto:|tel:)/.test(href) && !w.items.slice(before).some((it) => it.type === "link" && it.href === href)) {
      // The component takes a link target and passes it on in a way that is not spelled out (a spread, a wrapper).
      const k = kids();
      push(w, mod, tag.start, { type: "link", href, text: k.text || k.alt, textKnown: k.known, labelled: true });
    }
    return tag.end;
  }

  if (IMAGE_COMPONENTS.test(name)) {
    const alt = find("alt");
    const altValue = alt ? attrValue(w, mod, alt, scope) : null;
    const imgSrc = value("src");
    const w0 = value("width");
    push(w, mod, tag.start, { type: "image", src: typeof imgSrc === "string" ? imgSrc : "", alt: alt ? (typeof altValue === "string" ? altValue : "?") : find("...") ? "?" : null, width: true, height: true, loading: "lazy", priority: Boolean(find("priority")) || str("loading") === "eager", component: name, ...(small(w0) ? { small: true } : {}) });
    return tag.end;
  }
  const hrefName = find("href") ? "href" : find("to") && (LINK_COMPONENTS.test(name) || /link|button|nav/i.test(name)) ? "to" : null;
  if (hrefName) {
    link(hrefName);
    return tag.end;
  }
  if (RENDERERS.test(name)) push(w, mod, tag.start, { type: "unknownlink" });
  if (SEO_COMPONENTS.test(name) && (find("title") || find("description"))) {
    push(w, mod, tag.start, { type: "seo", title: value("title"), description: value("description"), canonical: value("canonical") ?? value("canonicalUrl") ?? value("canonicalURL"), image: value("image") ?? value("ogImage"), noindex: value("noindex") ?? value("noIndex") });
  }
  return tag.end;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    return { __error: err instanceof Error ? err.message : "not valid JSON" };
  }
}

/** Walks `mod.src[start, end)`, recording elements and following components. */
function walkSpan(w, mod, start, end, scope, ctx) {
  const src = mod.src;
  let i = start;
  while (i < end) {
    const c = src[i];
    if (c === "<") {
      const tag = parseTag(src, i);
      if (tag && tag.end <= end) {
        i = Math.max(tag.end, element(w, mod, tag, end, scope, ctx));
        continue;
      }
      i++;
      continue;
    }
    if (c === "{" && src.startsWith("{@html", i)) push(w, mod, i, { type: "unknownlink" });
    if (c === "." && (src.startsWith(".map(", i) || src.startsWith(".flatMap(", i))) {
      const open = src.indexOf("(", i);
      const close = Math.min(matchClose(src, open), end);
      const from = chainStart(src, i);
      const fn = from >= start ? evaluate(w.project, mod, open + 1, close, scope) : UNKNOWN;
      if (isFunction(fn) && fn.decl?.body) {
        const list = evaluate(w.project, mod, from, i, scope);
        const items = Array.isArray(list) && list.length <= MAX_UNROLL ? list : null;
        const run = (item, index) => walkSpan(w, mod, fn.decl.body[0], fn.decl.body[1], bindParams(w.project, fn, [item, index]), ctx);
        if (items) items.forEach(run);
        else run(UNKNOWN, UNKNOWN);
        i = close + 1;
        continue;
      }
      i = open + 1;
      continue;
    }
    const t = skipToken(src, i);
    i = t !== i ? t : i + 1;
  }
}

/**
 * Walks one component (or a single-file component's template) with the props it was given.
 * @param {Walk} w
 * @param {import("./js.mjs").Module} mod
 * @param {import("./js.mjs").Decl | null} decl
 * @param {Record<string | symbol, unknown>} props
 */
export function walkDecl(w, mod, decl, props = {}, site = null) {
  const id = `${mod.file}#${decl?.name ?? ""}`;
  if (w.stack.includes(id) || w.stack.length > 24 || ++w.count > MAX_COMPONENTS) return;
  const propsKey = dataKey(props);
  const key = propsKey === null ? null : `${id}|${propsKey}`;
  // A component that read the page's own path (`usePathname()`) is remembered for that path only.
  const pathKey = key ? `${key}@${String(w.project.pathname)}` : null;
  const forPath = pathKey ? w.cache.get(pathKey) : undefined;
  if (forPath) w.project.pathReads++;
  const cached = forPath ?? (key ? w.cache.get(key) : undefined);
  if (cached) {
    for (const it of cached) w.items.push({ ...it, rank: w.rank, ...(it.fromProp && site ? site : {}) });
    return;
  }
  const before = w.items.length;
  const reads = w.project.pathReads;
  w.stack.push(id);
  const ctx = { site, headUntil: -1 };
  if (!decl || mod.sfc) {
    // A single-file component: its props are read through `Astro.props`, `$props()`, `export let` or `defineProps()`.
    const bag = { ...props, [OPEN]: true };
    const scope = scopeOf({ ...props, Astro: { props: bag, [OPEN]: true }, $props: () => bag, $$props: bag, defineProps: () => bag, props: bag, $page: UNKNOWN });
    scope.component = true;
    if (mod.template) walkSpan(w, mod, mod.template[0], mod.template[1], scope, ctx);
  } else if (decl.kind === "function" && decl.body) {
    const scope = bindParams(w.project, { mod, decl, scope: null }, [{ ...props, [OPEN]: true }]);
    scope.component = true;
    walkSpan(w, mod, decl.body[0], decl.body[1], scope, ctx);
  } else if (decl.init) walkSpan(w, mod, decl.init[0], decl.init[1], null, ctx);
  w.stack.pop();
  if (key) w.cache.set(w.project.pathReads === reads ? key : pathKey, w.items.slice(before));
}

/** Walks the component a file exports under `name` ("default" for a page). False when the file has no such export. */
export function walkExport(w, file, name = "default", props = {}) {
  const hit = w.project.exported(file, name);
  if (!hit) return false;
  walkDecl(w, hit.mod, hit.decl, props, null);
  return true;
}
