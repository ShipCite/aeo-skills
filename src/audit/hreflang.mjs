/**
 * hreflang annotations: valid codes, a self reference, an `x-default`, alternates that point back,
 * and no alternates that are `noindex`. Only pages that declare alternates are checked.
 */
import { bareHost, finding, isIndexable } from "./check.mjs";
import { headFix } from "./fixes.mjs";
import { isNoindex, unresolved } from "./page.mjs";
import { pathOf } from "./routes.mjs";

export const CHECKS = {
  "hreflang.invalid-code": "hreflang codes are valid",
  "hreflang.no-self": "Pages with hreflang list themselves",
  "hreflang.no-x-default": "Pages with hreflang have an `x-default`",
  "hreflang.not-reciprocal": "hreflang alternates point back",
  "hreflang.noindex": "No hreflang alternate is `noindex`",
};

// ISO 639-1.
const LANGS = new Set("aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu".split(" "));
// Region codes people write that ISO 3166-1 does not have, with the one they mean.
const WRONG_REGION = { UK: "GB", EN: "", LA: "419 (Latin America) or a country", EU: "" };

/** Why an hreflang value is not valid, or "" when it is. */
export function hreflangProblem(code) {
  if (code.toLowerCase() === "x-default") return "";
  if (code.includes("_")) return `uses an underscore; write ${code.replace(/_/g, "-")}`;
  const m = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/i.exec(code);
  if (!m) return "is not a language code, optionally followed by a script and a region (en, en-GB, zh-Hant-TW)";
  if (m[1].length === 2 && !LANGS.has(m[1].toLowerCase())) return `starts with "${m[1]}", which is not an ISO 639-1 language${/^(uk|us|gb)$/i.test(m[1]) && !m[3] ? " (a country code goes after the language: en-GB)" : ""}`;
  const region = (m[3] ?? "").toUpperCase();
  if (region in WRONG_REGION) return `uses the region "${m[3]}", which is not an ISO 3166-1 country${WRONG_REGION[region] ? `; use ${WRONG_REGION[region]}` : ""}`;
  return "";
}

function targetPath(href, page, site) {
  try {
    const url = new URL(href, `http://self.invalid${page.route}`);
    const host = bareHost(url.hostname);
    if (host !== "self.invalid" && site.canonicalHosts.size && !site.canonicalHosts.has(host) && !site.hosts.has(host)) return null;
    return pathOf(url.pathname);
  } catch {
    return null;
  }
}

/**
 * @param {import("./page.mjs").Page[]} pages
 * @param {any} site
 * @returns {import("./check.mjs").Check[]}
 */
export function hreflangChecks(pages, site) {
  const out = [];
  for (const page of pages) {
    if (!isIndexable(page, site) || !page.hreflang.length || unresolved(page, "hreflang")) continue;
    const fix = (what) => headFix("hreflang", page, site, what);
    for (const alt of page.hreflang) {
      const problem = hreflangProblem(alt.lang);
      if (problem) out.push(finding("hreflang.invalid-code", "fail", `hreflang "${alt.lang}" ${problem}; engines ignore the whole annotation.`, fix("with a valid code"), { page, target: alt.lang }));
    }
    const paths = page.hreflang.map((alt) => ({ ...alt, path: targetPath(alt.href, page, site) }));
    const self = pathOf(page.route);
    if (!paths.some((a) => a.path === self && a.lang.toLowerCase() !== "x-default") && !paths.some((a) => a.path === self)) out.push(finding("hreflang.no-self", "warn", `The page lists ${page.hreflang.length} language versions but not itself.`, fix("that includes the page's own URL and language"), { page }));
    if (!page.hreflang.some((a) => a.lang.toLowerCase() === "x-default")) out.push(finding("hreflang.no-x-default", "warn", "No `x-default` alternate: visitors whose language is not listed get whichever version the engine picks.", fix("with an `x-default` entry for the fallback version"), { page }));
    for (const alt of paths) {
      if (alt.path === null || alt.path === self || alt.lang.toLowerCase() === "x-default") continue;
      const other = site.page(alt.path);
      if (!other || other.dynamic) continue;
      if (isNoindex(other)) out.push(finding("hreflang.noindex", "fail", `The ${alt.lang} alternate, ${alt.path}, is \`noindex\`.`, `Remove the ${alt.lang} entry, or make ${alt.path} indexable.`, { page, target: alt.lang }));
      if (!other.hreflang.length && unresolved(other, "hreflang")) continue;
      const back = other.hreflang.some((b) => targetPath(b.href, other, site) === self);
      if (!back) out.push(finding("hreflang.not-reciprocal", "fail", `${alt.path} (${alt.lang}) does not list this page back, so engines drop the pair.`, `Give ${other.metadataFile ?? other.file ?? alt.path} the same set of alternates, including ${self}.`, { page, target: alt.lang }));
    }
  }
  return out;
}
