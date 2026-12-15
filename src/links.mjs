/**
 * The internal link graph of a site, built on the audit's page model: which pages nothing links to,
 * which sit deep, which have too few links pointing at them, which links are broken, what anchor
 * text each page receives, and where a link could be added. Pure functions; no model, no network.
 */
import { globRegExp, readHref } from "./audit/check.mjs";
import { isNoindex, unresolved } from "./audit/page.mjs";
import { isDynamic, pathOf, routeRegExp } from "./audit/routes.mjs";

/** A page more than this many clicks from the home page is deep. */
export const MAX_DEPTH = 3;
/** A page with fewer inbound links than this is weakly linked. */
export const MIN_INBOUND = 2;

const COMMERCIAL = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(pricing|plans|product|products|features|vs|compare|comparison|comparisons|alternatives|integrations|demo|solutions|use-cases|customers|enterprise)(\/|$)|-vs-|-alternatives?(\/|$)/i;

/** Pages that sell: pricing, product, features, comparisons, alternatives, integrations. They sort first. */
export const isCommercial = (route) => COMMERCIAL.test(route);

const commercialFirst = (a, b) => Number(isCommercial(b.route)) - Number(isCommercial(a.route)) || a.inbound - b.inbound || a.route.localeCompare(b.route);

/**
 * @typedef {{ route: string, file?: string, title: string, inbound: number, outbound: number, depth: number | null, commercial: boolean, from: string[] }} Node
 * @typedef {{ from: string, href: string, text: string, file?: string, line?: number, status?: number, hint?: string }} BrokenLink
 * @typedef {{
 *   hosts?: Iterable<string>, resolve?: (path: string, raw?: string) => { state: string, status?: number, to?: string, how?: string },
 *   counts?: (page: import("./audit/page.mjs").Page) => boolean,
 * }} GraphOptions
 */

function siteFor(pages, options) {
  const hosts = new Set(options.hosts ?? []);
  const exact = new Map();
  const patterns = [];
  for (const p of pages) {
    if (p.dynamic || isDynamic(p.route)) patterns.push({ re: routeRegExp(p.route), page: p });
    else exact.set(pathOf(p.route), p);
  }
  const target = (path) => exact.get(path) ?? patterns.find((x) => x.re.test(path))?.page;
  return { hosts, exact, patterns, target, resolve: options.resolve ?? ((path) => ({ state: target(path) ? "ok" : "unknown" })) };
}

/**
 * The link graph of a set of pages.
 * @param {import("./audit/page.mjs").Page[]} pages
 * @param {GraphOptions} [options] `resolve` says whether a path that is not one of the pages exists (the audit's route index); without it nothing is called broken.
 * @returns {{ nodes: Node[], links: number, complete: boolean, runtimeLinks: string[], runtimeAt: { where: string, pages: number }[], orphans: Node[], possibleOrphans: Node[], deep: Node[], weak: Node[], unreachable: Node[], broken: BrokenLink[], anchors: Record<string, { text: string, count: number }[]> }}
 *   `complete` is false when some pages build links at run time (`runtimeLinks`, read from source only):
 *   a page without a link in the source may still be linked from one of those, so it is listed
 *   under `possibleOrphans`, never under `orphans`, and inbound counts are lower bounds.
 */
export function linkGraph(pages, options = {}) {
  const site = siteFor(pages, options);
  const counts = options.counts ?? ((p) => p.status === 200 && !isNoindex(p));
  /** @type {Map<string, Set<string>>} */
  const inbound = new Map(pages.map((p) => [p.route, new Set()]));
  /** @type {Map<string, Set<string>>} */
  const outbound = new Map(pages.map((p) => [p.route, new Set()]));
  /** @type {Map<string, Map<string, number>>} */
  const anchors = new Map();
  /** @type {BrokenLink[]} */
  const broken = [];
  const seenBroken = new Set();
  let links = 0;

  const connect = (from, to, text) => {
    if (from.route === to.route) return;
    outbound.get(from.route).add(to.route);
    inbound.get(to.route).add(from.route);
    const label = text.trim();
    if (label) {
      if (!anchors.has(to.route)) anchors.set(to.route, new Map());
      const map = anchors.get(to.route);
      map.set(label, (map.get(label) ?? 0) + 1);
    }
  };

  for (const page of pages) {
    if (page.status !== 200) continue;
    for (const link of page.links) {
      const ref = readHref(link, page, site);
      if (ref.kind === "pattern") {
        // A link whose slug comes from data (`/guides/${slug}`) reaches every page under it.
        const re = globRegExp(ref.glob);
        for (const p of pages) if (re.test(pathOf(p.route)) || (p.dynamic && re.test(p.route.replace(/\[[^\]]+\]/g, "x")))) connect(page, p, "");
        continue;
      }
      if (ref.kind !== "internal") continue;
      links++;
      const to = site.target(ref.path);
      if (to) {
        connect(page, to, link.textKnown === false ? "" : link.text);
        continue;
      }
      const r = site.resolve(ref.path, ref.raw);
      if (r.state !== "missing") continue;
      const key = `${page.route}|${ref.path}|${link.file ?? ""}:${link.line ?? 0}`;
      if (seenBroken.has(key)) continue;
      seenBroken.add(key);
      broken.push({ from: page.route, href: ref.path, text: link.text, ...(link.file ?? page.file ? { file: link.file ?? page.file } : {}), ...(link.line ? { line: link.line } : {}), ...(r.status ? { status: r.status } : {}), ...(r.how === "case" && r.to ? { hint: `${r.to} exists with different letter case` } : {}) });
    }
  }

  // Clicks from the home page, breadth first.
  const depth = new Map();
  const home = pages.find((p) => p.route === "/");
  if (home) {
    depth.set("/", 0);
    for (let queue = ["/"], d = 1; queue.length; d++) {
      const next = [];
      for (const route of queue) {
        for (const to of outbound.get(route) ?? []) {
          if (depth.has(to)) continue;
          depth.set(to, d);
          next.push(to);
        }
      }
      queue = next;
    }
  }

  /** @type {Node[]} */
  const nodes = pages
    .filter((p) => p.status === 200)
    .map((p) => ({ route: p.route, ...(p.file ? { file: p.file } : {}), title: p.title, inbound: inbound.get(p.route).size, outbound: outbound.get(p.route).size, depth: depth.get(p.route) ?? null, commercial: isCommercial(p.route), from: [...inbound.get(p.route)].sort().slice(0, 5) }))
    .sort((a, b) => a.route.localeCompare(b.route));
  const counted = new Set(pages.filter(counts).map((p) => p.route));
  const real = nodes.filter((n) => n.route !== "/" && counted.has(n.route));
  const runtimeLinks = pages.filter((p) => p.status === 200 && (p.unknownLinks ?? 0) > 0).map((p) => p.route).sort();
  const complete = runtimeLinks.length === 0;
  // Where those links are built (a Markdown renderer, raw HTML, a list read per request), with how many pages each place is on.
  const places = new Map();
  for (const p of pages) if (p.status === 200) for (const where of new Set(p.unknownAt ?? [])) places.set(where, (places.get(where) ?? 0) + 1);
  const runtimeAt = [...places].map(([where, count]) => ({ where, pages: count })).sort((a, b) => b.pages - a.pages || a.where.localeCompare(b.where));
  const alone = real.filter((n) => n.inbound === 0).sort(commercialFirst);
  const byAnchor = {};
  for (const [route, map] of [...anchors].sort((a, b) => a[0].localeCompare(b[0]))) byAnchor[route] = [...map].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
  return {
    nodes,
    links,
    complete,
    runtimeLinks,
    runtimeAt,
    orphans: complete ? alone : [],
    possibleOrphans: complete ? [] : alone,
    deep: real.filter((n) => n.depth !== null && n.depth > MAX_DEPTH).sort((a, b) => b.depth - a.depth || a.route.localeCompare(b.route)),
    weak: real.filter((n) => n.inbound < MIN_INBOUND).sort(commercialFirst),
    unreachable: home ? real.filter((n) => n.depth === null && n.inbound > 0).sort(commercialFirst) : [],
    broken: broken.sort((a, b) => a.from.localeCompare(b.from) || a.href.localeCompare(b.href)),
    anchors: byAnchor,
  };
}

// ─── Suggestions ──────────────────────────────────────────────

const STOP = new Set("a an and are as at be but by for from has have how in is it its of on or our that the their this to was we what when which who why will with you your vs".split(" "));
const GENERIC_SLUGS = new Set(["blog", "blogs", "guides", "guide", "docs", "about", "home", "index", "tools", "posts", "post", "news", "login", "terms", "privacy", "contact", "articles", "resources", "learn", "help", "support", "legal", "search", "category", "tags"]);
const SEPARATOR = /\s+[·|–—-]\s+|\s*[:?!]\s+|\s*\(|\)\s*/;

const words = (s) => s.trim().split(/\s+/).filter(Boolean);
const meaningful = (phrase) => words(phrase.toLowerCase()).some((w) => w.length >= 4 && !STOP.has(w));

/**
 * The phrases another page might use to name this one: its title and H1 (whole, and their parts
 * around a colon or dash), and the words of its slug. Longest first.
 */
export function targetPhrases(page) {
  const out = new Set();
  const add = (raw) => {
    const phrase = raw.replace(/["“”'‘’]/g, "").replace(/\s+/g, " ").replace(/[.,;:!?]+$/, "").trim();
    const count = words(phrase).length;
    if (count >= 2 && count <= 9 && meaningful(phrase)) out.add(phrase.toLowerCase());
  };
  const h1 = page.headings.find((h) => h.level === 1 && !h.unknown)?.text ?? "";
  const names = [page.title, h1].filter(Boolean);
  for (const text of names) {
    const parts = text.split(SEPARATOR).map((p) => p.trim()).filter(Boolean);
    // The last part of a title is usually the site's name.
    for (const part of text === page.title && parts.length > 1 ? parts.slice(0, -1) : parts) add(part);
    if (parts.length === 1) add(text);
  }
  const slug = (pathOf(page.route).split("/").pop() ?? "").replace(/\.[a-z]+$/, "").replace(/[-_]+/g, " ").trim().toLowerCase();
  if (words(slug).length >= 2) add(slug);
  else if (slug.length >= 7 && !GENERIC_SLUGS.has(slug) && names.some((n) => new RegExp(`(^|[^\\p{L}])${slug}([^\\p{L}]|$)`, "iu").test(n))) out.add(slug);
  return [...out].sort((a, b) => words(b).length - words(a).length || b.length - a.length || a.localeCompare(b));
}

// Legal and sign-in pages are not where a reader goes on from, and a product named in a policy is not a recommendation.
const NOT_A_SOURCE = /(^|\/)(privacy|privacy-policy|terms|terms-of-service|tos|legal|cookies?|cookie-policy|imprint|impressum|gdpr|dpa|log-?in|sign-?in|sign-?up|register)(\/|\.html?)?$/i;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phraseRegExp = (phrase) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(phrase).replace(/ /g, "\\s+")}(?![\\p{L}\\p{N}])`, "iu");

/** The sentence around a match, cut to a readable length. */
function sentenceAt(text, index, length) {
  const before = text.slice(0, index);
  const start = Math.max(before.search(/[^.!?]*$/), 0);
  const rest = text.slice(index + length);
  const stop = rest.search(/[.!?](\s|$)/);
  let sentence = text.slice(start, index + length + (stop < 0 ? Math.min(rest.length, 200) : stop + 1)).trim();
  const list = words(sentence);
  if (list.length > 40) {
    const at = words(text.slice(start, index)).length;
    const from = Math.max(0, at - 14);
    sentence = `${from > 0 ? "… " : ""}${list.slice(from, at + 18).join(" ")}${at + 18 < list.length ? " …" : ""}`;
  }
  return sentence;
}

/**
 * Where a link could be added: pages whose text names a target (by its title, H1 or slug words)
 * and do not link to it yet. One suggestion per pair of pages, the most specific phrase first.
 * @param {import("./audit/page.mjs").Page[]} pages
 * @param {string} [target] a route, to suggest links to that page only
 * @param {GraphOptions & { perTarget?: number }} [options]
 * @returns {{ target: string, from: string, file?: string, line?: number, sentence: string, anchor: string }[]}
 */
export function suggestLinks(pages, target, options = {}) {
  const site = siteFor(pages, options);
  const counts = options.counts ?? ((p) => p.status === 200 && !isNoindex(p));
  const perTarget = options.perTarget ?? (target ? 10 : 3);
  const graph = linkGraph(pages, options);
  const inbound = new Map(graph.nodes.map((n) => [n.route, n.inbound]));
  const linked = new Map(pages.map((p) => [p.route, new Set()]));
  for (const page of pages) {
    for (const link of page.links) {
      const ref = readHref(link, page, site);
      if (ref.kind === "internal") {
        const to = site.target(ref.path);
        if (to) linked.get(page.route).add(to.route);
      } else if (ref.kind === "pattern") {
        const re = globRegExp(ref.glob);
        for (const p of pages) if (re.test(pathOf(p.route))) linked.get(page.route).add(p.route);
      }
    }
  }
  // What a page says: its whole text when that is known, else the prose its source file spells out.
  // What a page says, block by block: its paragraphs when they are known, else its whole text.
  const passages = (p) => (p.passages?.length ? p.passages : p.text && !unresolved(p, "text") ? [{ text: p.text }] : []);
  const sources = pages.filter((p) => counts(p) && !p.dynamic && !NOT_A_SOURCE.test(p.route) && passages(p).length);
  const targets = pages.filter((p) => counts(p) && !p.dynamic && p.route !== "/" && (!target || pathOf(p.route) === pathOf(target)));
  const out = [];
  for (const to of targets) {
    const phrases = targetPhrases(to).map((p) => ({ phrase: p, re: phraseRegExp(p) }));
    if (!phrases.length) continue;
    const found = [];
    for (const from of sources) {
      if (from.route === to.route || linked.get(from.route).has(to.route)) continue;
      pair: for (const { phrase, re } of phrases) {
        for (const part of passages(from)) {
          const m = re.exec(part.text);
          if (!m) continue;
          const sentence = sentenceAt(part.text, m.index, m[0].length);
          // A lone heading or menu label is not a sentence to link from.
          if (words(sentence).length < 6) continue;
          const file = part.file ?? from.file;
          found.push({ target: to.route, from: from.route, ...(file ? { file } : {}), ...(part.line ? { line: part.line } : {}), sentence, anchor: m[0], rank: words(phrase).length });
          break pair;
        }
      }
    }
    // The most specific phrase first; then the pages that already collect the most links, the best stand-in for traffic there is offline.
    found.sort((a, b) => b.rank - a.rank || (inbound.get(b.from) ?? 0) - (inbound.get(a.from) ?? 0) || a.from.localeCompare(b.from));
    out.push(...found.slice(0, perTarget).map(({ rank: _rank, ...s }) => s));
  }
  const order = new Map(graph.nodes.map((n) => [n.route, n]));
  // One link per sentence: when a sentence names several pages, the page with the fewest links pointing at it keeps it.
  const taken = new Set();
  const kept = [];
  for (const s of [...out].sort((a, b) => (order.get(a.target)?.inbound ?? 0) - (order.get(b.target)?.inbound ?? 0) || a.target.localeCompare(b.target))) {
    const key = `${s.from}|${s.sentence}`;
    if (taken.has(key)) continue;
    taken.add(key);
    kept.push(s);
  }
  return kept.sort((a, b) => Number(isCommercial(b.target)) - Number(isCommercial(a.target)) || (order.get(a.target)?.inbound ?? 0) - (order.get(b.target)?.inbound ?? 0) || a.target.localeCompare(b.target) || a.from.localeCompare(b.from));
}

/**
 * The line of a source text where a suggested sentence sits: the first line holding the anchor with
 * the words that follow or precede it in the sentence. Null when the text does not contain it.
 */
export function lineOfSentence(source, sentence, anchor) {
  const at = sentence.toLowerCase().indexOf(anchor.toLowerCase());
  if (at < 0) return null;
  const clean = (s) => s.replace(/^…\s*|\s*…$/g, "");
  const after = words(clean(sentence.slice(at + anchor.length))).slice(0, 3);
  const before = words(clean(sentence.slice(0, at))).slice(-3);
  const probes = [[...before, ...words(anchor), ...after], [...words(anchor), ...after], [...before, ...words(anchor)]].filter((p) => p.length > words(anchor).length);
  for (const probe of probes) {
    const re = new RegExp(probe.map(escape).join("[\\s*_`\\[\\]()>~-]+"), "i");
    const m = re.exec(source);
    if (m) return source.slice(0, m.index + m[0].toLowerCase().indexOf(words(anchor)[0].toLowerCase())).split("\n").length;
  }
  return null;
}
