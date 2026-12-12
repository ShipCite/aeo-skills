/**
 * AI search readiness of a website: can the crawlers behind ChatGPT, Perplexity, Claude, Google AI
 * and Copilot fetch it, can they find its pages, and does the server HTML say what the product is?
 * Every check carries the evidence it was decided on and, when it fails, the fix.
 *
 * Ported from ShipCite's readiness checks (the engine behind shipcite.com/tools/ai-crawler-checker).
 */
import { AI_CRAWLERS, CRAWLER_WEIGHTS } from "./bots.mjs";
import { decodeEntities, elementTexts, hasEmptyAppRoot, metaContent, rawElements, startTags, visibleText } from "./html.mjs";
import { get } from "./http.mjs";
import { isAllowed, robotsForResponse } from "./robots.mjs";

/**
 * @typedef {"pass" | "warn" | "fail" | "info"} Status
 * @typedef {"crawlers" | "discovery" | "content" | "structured_data"} Group
 * @typedef {{ id: string, group: Group, label: string, status: Status, weight: number, detail: string, fix?: string, evidence?: string }} Check
 * @typedef {{ bot: string, owner: string, purpose: string, allowed: boolean | null, rule?: string }} CrawlerAccess
 */

// ─── Page analysis ────────────────────────────────────────────

const ORG_TYPES = /(^|[^a-z])(organization|corporation|localbusiness|onlinebusiness|ngo|store|airline|school|university)$/i;
const APP_TYPES = new Set(["softwareapplication", "webapplication", "mobileapplication", "product", "service", "saasapplication"]);
const NOINDEX_RE = /(^|[\s,])(noindex|none)(?![a-z-])/i;

const schemaTypeNames = (t) => (Array.isArray(t) ? t : [t]).filter((x) => typeof x === "string").map((x) => x.replace(/^https?:\/\/schema\.org\//i, ""));

function present(v) {
  if (typeof v === "string") return v.trim().length > 0;
  if (Array.isArray(v)) return v.some(present);
  if (v && typeof v === "object") return Object.keys(v).length > 0;
  return false;
}

function hasPrice(offers) {
  const list = Array.isArray(offers) ? offers : [offers];
  return list.some((o) => {
    if (!o || typeof o !== "object") return false;
    if (o.price !== undefined || o.lowPrice !== undefined || o.priceSpecification !== undefined) return true;
    return hasPrice(o.offers);
  });
}

function normalizeUrlForCompare(raw, base) {
  try {
    const u = new URL(raw, base);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "") || ""}${u.search}`;
  } catch {
    return null;
  }
}

/** X-Robots-Tag may be scoped to a bot (`googlebot: noindex`); only scopes for search engines count. */
function xRobotsNoindex(value) {
  if (!value) return false;
  return value.split(/\r?\n|,(?=\s*[a-z0-9-]+\s*:)/i).some((part) => {
    const m = /^\s*([a-z0-9-]+)\s*:(.*)$/i.exec(part);
    if (!m) return NOINDEX_RE.test(part);
    const bot = m[1].toLowerCase();
    if (["googlebot", "bingbot", "*"].includes(bot)) return NOINDEX_RE.test(m[2]);
    return false;
  });
}

/** What a crawler can read from one page's server HTML. */
export function analyzePage(html, url, opts = {}) {
  let jsonLdBlocks = 0;
  let jsonLdErrors = 0;
  const types = new Set();
  let organization = null;
  let application = null;
  let faqSchema = false;
  let modifiedSignal = null;
  const visit = (node, depth) => {
    if (depth > 8 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) visit(n, depth + 1);
      return;
    }
    const names = schemaTypeNames(node["@type"]);
    for (const n of names) types.add(n);
    if (names.some((n) => ORG_TYPES.test(n))) {
      const candidate = { name: present(node.name), url: present(node.url), sameAs: present(node.sameAs) };
      const score = (c) => Number(c.name) + Number(c.url) + Number(c.sameAs);
      if (!organization || score(candidate) > score(organization)) organization = candidate;
    }
    const app = names.find((n) => APP_TYPES.has(n.toLowerCase()));
    if (app) {
      const candidate = { type: app, hasOffers: present(node.offers), hasPrice: hasPrice(node.offers) };
      if (!application || Number(candidate.hasPrice) > Number(application.hasPrice)) application = candidate;
    }
    if (names.includes("FAQPage")) faqSchema = true;
    if (!modifiedSignal && typeof node.dateModified === "string" && node.dateModified.trim()) modifiedSignal = `dateModified ${node.dateModified.trim()}`;
    for (const [k, v] of Object.entries(node)) if (k === "@graph" || (v && typeof v === "object" && k !== "@context")) visit(v, depth + 1);
  };

  let externalScripts = 0;
  let inlineScriptBytes = 0;
  for (const s of rawElements(html, "script")) {
    if ((s.attrs.type ?? "").toLowerCase() === "application/ld+json") {
      jsonLdBlocks++;
      try {
        visit(JSON.parse(s.body), 0);
      } catch {
        jsonLdErrors++;
      }
    } else if (s.attrs.src) externalScripts++;
    else inlineScriptBytes += s.body.length;
  }

  const metas = startTags(html, "meta");
  const title = (decodeEntities(rawElements(html, "title")[0]?.body ?? "").replace(/\s+/g, " ").trim() || metaContent(metas, "property", "og:title")).trim();
  const metaDescription = metaContent(metas, "name", "description") || metaContent(metas, "property", "og:description");
  const canonical = (startTags(html, "link").find((l) => (l.rel ?? "").toLowerCase().split(/\s+/).includes("canonical"))?.href ?? "").trim() || null;
  const canonicalSelf = canonical ? normalizeUrlForCompare(canonical, url) === normalizeUrlForCompare(url, url) : null;

  let noindexSource = null;
  if (metas.some((m) => ["robots", "googlebot", "bingbot"].includes((m.name ?? "").toLowerCase()) && NOINDEX_RE.test(m.content ?? ""))) noindexSource = "meta";
  if (!noindexSource && xRobotsNoindex(opts.headers?.get("x-robots-tag") ?? null)) noindexSource = "header";

  if (!modifiedSignal) {
    const meta =
      metaContent(metas, "property", "article:modified_time") || metaContent(metas, "property", "og:updated_time") || metaContent(metas, "name", "last-modified") || metaContent(metas, "itemprop", "dateModified");
    const header = opts.headers?.get("last-modified") ?? "";
    if (meta) modifiedSignal = `modified ${meta}`;
    else if (header) modifiedSignal = `Last-Modified header ${header}`;
  }

  const visibleFaqCount = elementTexts(html, ["h2", "h3", "h4", "summary", "dt"]).filter((t) => /\?\s*$/.test(t)).length;
  const h1Count = startTags(html, "h1").length;
  const text = visibleText(html);
  const wordCount = text ? text.split(" ").length : 0;
  const intro = text.slice(0, 600).toLowerCase();
  const brandNeedles = [opts.brandName, opts.domain?.replace(/^www\./, "").split(".")[0]].filter((s) => s && s.trim().length >= 2).map((s) => s.trim().toLowerCase());

  return {
    url,
    wordCount,
    externalScripts,
    inlineScriptBytes,
    emptyAppRoot: hasEmptyAppRoot(html),
    title,
    metaDescription,
    h1Count,
    canonical,
    canonicalSelf,
    noindexSource,
    introHasBrand: brandNeedles.some((n) => intro.includes(n)),
    modifiedSignal,
    jsonLdBlocks,
    jsonLdErrors,
    jsonLdTypes: [...types],
    organization,
    application,
    faqSchema,
    visibleFaqCount,
  };
}

// ─── Checks ───────────────────────────────────────────────────

const pathOf = (url) => {
  try {
    return new URL(url).pathname || "/";
  } catch {
    return url;
  }
};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** @returns {CrawlerAccess[]} */
export function crawlerAccess(parsed, path = "/") {
  return AI_CRAWLERS.map((c) => {
    if (!parsed) return { bot: c.bot, owner: c.owner, purpose: c.purpose, allowed: null };
    const r = isAllowed(parsed, c.bot, path);
    return { bot: c.bot, owner: c.owner, purpose: c.purpose, allowed: r.allowed, ...(r.rule ? { rule: r.rule } : {}) };
  });
}

/** @returns {Check[]} */
export function crawlerChecks(res, crawlers) {
  /** @type {Check[]} */
  const out = [];
  const group = "crawlers";
  if (res.status === null || !res.parsed) {
    out.push({ id: "robots.file", group, label: "robots.txt reachable", status: "warn", weight: 10, detail: `robots.txt could not be fetched (${res.error ?? "no response"}), so crawler access could not be verified.`, fix: "Make sure https://yourdomain/robots.txt responds quickly with a 200 or a 404." });
  } else if (res.status >= 500 || res.status === 429) {
    out.push({ id: "robots.file", group, label: "robots.txt reachable", status: "fail", weight: 10, detail: `robots.txt returned HTTP ${res.status}. Crawlers treat a server error there as "disallow everything", so AI search engines may skip the whole site.`, fix: "Fix the server error on /robots.txt, or serve a plain robots.txt with a 200." });
  } else if (res.status >= 200 && res.status < 300) {
    const rules = res.parsed.groups.reduce((n, g) => n + g.rules.length, 0);
    out.push({ id: "robots.file", group, label: "robots.txt reachable", status: "pass", weight: 10, detail: `robots.txt returned 200 with ${plural(res.parsed.groups.length, "user-agent group")}, ${plural(rules, "rule")} and ${plural(res.parsed.sitemaps.length, "sitemap line")}.` });
  } else {
    out.push({ id: "robots.file", group, label: "robots.txt reachable", status: "pass", weight: 10, detail: `robots.txt returned HTTP ${res.status}. Crawlers read that as "no restrictions", so every crawler may fetch every page.`, evidence: `HTTP ${res.status}` });
  }
  for (const c of AI_CRAWLERS.filter((x) => x.purpose !== "training")) {
    const access = crawlers.find((a) => a.bot === c.bot);
    const weight = CRAWLER_WEIGHTS[c.bot] ?? 3;
    const label = `${c.bot} (${c.owner}) can crawl`;
    const id = `robots.${c.bot.toLowerCase()}`;
    if (!access || access.allowed === null) {
      out.push({ id, group, label, status: "warn", weight, detail: `Could not read robots.txt, so access for ${c.bot} is unknown.` });
    } else if (access.allowed) {
      out.push({ id, group, label, status: "pass", weight, detail: `${c.bot} ${c.note}. robots.txt allows it${access.rule ? ` (${access.rule})` : ""}.`, ...(access.rule ? { evidence: access.rule } : {}) });
    } else {
      const consequence = c.purpose === "search" ? `${c.owner}'s answers cannot include your pages` : `${c.owner}'s assistant cannot open your pages when a person asks about them`;
      out.push({ id, group, label, status: "fail", weight, detail: `${c.bot} ${c.note}. robots.txt blocks it (${access.rule ?? "no rule recorded"}), so ${consequence}.`, fix: `Remove or narrow the rule that blocks ${c.bot}, or add "User-agent: ${c.bot}" with "Allow: /".`, ...(access.rule ? { evidence: access.rule } : {}) });
    }
  }
  const training = AI_CRAWLERS.filter((x) => x.purpose === "training");
  const known = crawlers.filter((a) => training.some((t) => t.bot === a.bot));
  if (known.every((a) => a.allowed === null)) {
    out.push({ id: "robots.training", group, label: "Training crawlers", status: "info", weight: 0, detail: "Could not read robots.txt, so training-crawler access is unknown." });
  } else {
    const blocked = known.filter((a) => a.allowed === false).map((a) => a.bot);
    const open = known.filter((a) => a.allowed).map((a) => a.bot);
    out.push({ id: "robots.training", group, label: "Training crawlers", status: "info", weight: 0, detail: `${blocked.length ? `Blocked: ${blocked.join(", ")}. ` : ""}${open.length ? `Allowed: ${open.join(", ")}. ` : ""}Blocking training crawlers is a legitimate choice and does not stop AI search engines from recommending you.` });
  }
  return out;
}

/** @returns {Check[]} */
export function discoveryChecks(r) {
  const group = "discovery";
  /** @type {Check[]} */
  const out = [];
  if (r.llms.status === null) {
    out.push({ id: "llms_txt", group, label: "llms.txt", status: "warn", weight: 2, detail: `/llms.txt could not be fetched (${r.llms.error ?? "no response"}). The file is optional and Google ignores it.` });
  } else if (r.llms.status === 200 && r.llms.isText && r.llms.bytes > 0) {
    out.push({ id: "llms_txt", group, label: "llms.txt", status: "pass", weight: 2, detail: `/llms.txt exists (${r.llms.bytes} bytes). It is optional and Google does not use it, but some AI tools read it.` });
  } else {
    out.push({ id: "llms_txt", group, label: "llms.txt", status: "warn", weight: 2, detail: `/llms.txt is missing (HTTP ${r.llms.status}${r.llms.status === 200 ? ", an HTML page instead of a text file" : ""}). It is optional, Google ignores it and no major engine has said it requires it, so this matters little.`, fix: "Optionally publish /llms.txt: a short markdown file with your product summary and links to your key pages (the llms-txt skill writes one)." });
  }
  if (r.sitemap.url && r.sitemap.urlCount !== null && r.sitemap.urlCount > 0) {
    out.push({ id: "sitemap", group, label: "XML sitemap", status: "pass", weight: 6, detail: `${r.sitemap.url} lists ${r.sitemap.urlCount} ${r.sitemap.isIndex ? `URLs in its first child sitemap (index of ${r.sitemap.childSitemaps})` : "URLs"}.` });
  } else if (r.sitemap.url) {
    out.push({ id: "sitemap", group, label: "XML sitemap", status: "warn", weight: 6, detail: `${r.sitemap.url} responded but contains no URLs.`, fix: "Publish a sitemap that lists your indexable pages." });
  } else {
    out.push({ id: "sitemap", group, label: "XML sitemap", status: "warn", weight: 6, detail: `No sitemap found: robots.txt has no working Sitemap line and ${r.sitemap.tried.join(", ") || "/sitemap.xml"} did not return XML${r.sitemap.error ? ` (${r.sitemap.error})` : ""}.`, fix: "Publish /sitemap.xml and add a Sitemap line to robots.txt so crawlers find new pages." });
  }
  const h = r.home;
  if (h.status === null) {
    out.push({ id: "homepage.status", group, label: "Homepage responds", status: "warn", weight: 8, detail: `The homepage could not be fetched (${h.error ?? "no response"}).`, fix: "Make sure the homepage loads over HTTPS from a plain request." });
  } else if (h.status !== 200) {
    out.push({ id: "homepage.status", group, label: "Homepage responds", status: "fail", weight: 8, detail: `The homepage returned HTTP ${h.status}${h.finalUrl ? ` at ${h.finalUrl}` : ""}. Crawlers will not index an error page.${h.status === 403 || h.status === 503 ? " A bot-protection page (Cloudflare, a WAF) often answers like this: check that it lets AI crawlers through." : ""}`, fix: "Serve the homepage with HTTP 200 to crawlers." });
  } else if (h.redirects > 2) {
    out.push({ id: "homepage.status", group, label: "Homepage responds", status: "warn", weight: 8, detail: `The homepage returns 200 but only after ${h.redirects} redirects (final URL ${h.finalUrl}). Long chains waste crawl budget and some crawlers give up.`, fix: "Redirect straight to the final URL in a single hop." });
  } else {
    out.push({ id: "homepage.status", group, label: "Homepage responds", status: "pass", weight: 8, detail: `The homepage returns 200${h.redirects ? ` after ${plural(h.redirects, "redirect")} (final URL ${h.finalUrl})` : " without redirects"}.` });
  }
  return out;
}

/** Content and structured-data checks. `home` is null when the homepage could not be fetched. @returns {Check[]} */
export function pageChecks(home, others) {
  const content = "content";
  const sd = "structured_data";
  const skip = (id, group, label, weight) => ({ id, group, label, status: "warn", weight, detail: "Not checked: the homepage could not be fetched." });
  if (!home) {
    return [
      skip("noindex", "discovery", "Pages can be indexed", 10),
      skip("canonical", "discovery", "Canonical tag", 4),
      skip("ssr.text", content, "Text in the server HTML", 12),
      skip("meta.title_description", content, "Title and meta description", 5),
      skip("h1", content, "One H1", 3),
      skip("brand.intro", content, "States what the product is", 5),
      skip("freshness", content, "Last-modified signal", 3),
      skip("jsonld.present", sd, "JSON-LD present", 5),
      skip("jsonld.organization", sd, "Organization schema", 5),
      skip("jsonld.application", sd, "Product schema with price", 5),
      skip("jsonld.faq", sd, "FAQPage schema", 2),
      skip("jsonld.valid", sd, "JSON-LD parses", 2),
    ];
  }
  const all = [home, ...others];
  /** @type {Check[]} */
  const out = [];

  const noindexed = all.filter((p) => p.noindexSource);
  out.push(
    noindexed.length
      ? { id: "noindex", group: "discovery", label: "Pages can be indexed", status: "fail", weight: 10, detail: `noindex found on ${noindexed.map((p) => `${pathOf(p.url)} (${p.noindexSource === "header" ? "X-Robots-Tag header" : "meta robots"})`).join(", ")}. Search engines will drop these pages.`, fix: "Remove the noindex directive from pages you want recommended." }
      : { id: "noindex", group: "discovery", label: "Pages can be indexed", status: "pass", weight: 10, detail: `No noindex in meta robots or X-Robots-Tag on ${plural(all.length, "key page")} (${all.map((p) => pathOf(p.url)).join(", ")}).` },
  );

  const bad = all.filter((p) => p.canonicalSelf !== true);
  if (!bad.length) out.push({ id: "canonical", group: "discovery", label: "Canonical tag", status: "pass", weight: 4, detail: `Every key page has a self-referencing canonical (${home.canonical}).` });
  else {
    const missing = bad.filter((p) => !p.canonical);
    const other = bad.filter((p) => p.canonical);
    out.push({ id: "canonical", group: "discovery", label: "Canonical tag", status: "warn", weight: 4, detail: [missing.length ? `No canonical tag on ${missing.map((p) => pathOf(p.url)).join(", ")}.` : "", other.length ? `Canonical points elsewhere on ${other.map((p) => `${pathOf(p.url)} → ${p.canonical}`).join(", ")}.` : ""].filter(Boolean).join(" "), fix: 'Add <link rel="canonical"> pointing at the page\'s own URL.' });
  }

  const scripts = home.externalScripts >= 3 || home.inlineScriptBytes > 30_000 || home.emptyAppRoot;
  if (home.wordCount < 150 && scripts) {
    out.push({ id: "ssr.text", group: content, label: "Text in the server HTML", status: "fail", weight: 12, detail: `The homepage HTML has only ${home.wordCount} words of visible text but ${plural(home.externalScripts, "script file")} and ${Math.round(home.inlineScriptBytes / 1000)} KB of inline script: the page appears to render client-side, and most AI crawlers do not run JavaScript.`, fix: "Render the page on the server (SSR or static generation) so the main text is in the first HTML response." });
  } else if (home.wordCount < 150) {
    out.push({ id: "ssr.text", group: content, label: "Text in the server HTML", status: "warn", weight: 12, detail: `The homepage HTML has only ${home.wordCount} words of visible text. That is thin for an AI engine to quote.`, fix: "Say what the product does, who it is for and what it costs in plain text on the page." });
  } else {
    out.push({ id: "ssr.text", group: content, label: "Text in the server HTML", status: "pass", weight: 12, detail: `The homepage HTML contains ${home.wordCount} words of visible text without running JavaScript.` });
  }

  const missingMeta = [!home.title && "title", !home.metaDescription && "meta description"].filter(Boolean);
  out.push(
    missingMeta.length
      ? { id: "meta.title_description", group: content, label: "Title and meta description", status: "warn", weight: 5, detail: `The homepage has no ${missingMeta.join(" and ")}.${home.title ? ` Title: "${home.title}".` : ""}`, fix: "Add a title and a one or two sentence meta description that says what the product is." }
      : { id: "meta.title_description", group: content, label: "Title and meta description", status: "pass", weight: 5, detail: `Title "${home.title.slice(0, 80)}" (${home.title.length} characters); meta description of ${home.metaDescription.length} characters.` },
  );

  out.push(
    home.h1Count === 1
      ? { id: "h1", group: content, label: "One H1", status: "pass", weight: 3, detail: "The homepage has exactly one H1." }
      : { id: "h1", group: content, label: "One H1", status: "warn", weight: 3, detail: `The homepage has ${home.h1Count} H1 elements.`, fix: home.h1Count === 0 ? "Add one H1 that states what the product is." : "Keep a single H1 and make the others H2." },
  );

  out.push(
    home.introHasBrand
      ? { id: "brand.intro", group: content, label: "States what the product is", status: "pass", weight: 5, detail: "The brand name appears in the first 600 characters of visible text." }
      : { id: "brand.intro", group: content, label: "States what the product is", status: "warn", weight: 5, detail: "The brand name does not appear in the first 600 characters of visible text, so a crawler reading the top of the page cannot tell whose product it is.", fix: "Open the page with one sentence naming the product and what it does." },
  );

  const dated = all.find((p) => p.modifiedSignal);
  out.push(
    dated
      ? { id: "freshness", group: content, label: "Last-modified signal", status: "pass", weight: 3, detail: `${pathOf(dated.url)}: ${dated.modifiedSignal}.` }
      : { id: "freshness", group: content, label: "Last-modified signal", status: "warn", weight: 3, detail: "No dateModified, article:modified_time or Last-Modified header found on the key pages.", fix: "Expose dateModified in JSON-LD or send a Last-Modified header so engines can see the page is maintained." },
  );

  const blocks = all.reduce((n, p) => n + p.jsonLdBlocks, 0);
  const types = [...new Set(all.flatMap((p) => p.jsonLdTypes))];
  out.push(
    blocks
      ? { id: "jsonld.present", group: sd, label: "JSON-LD present", status: "pass", weight: 5, detail: `${plural(blocks, "JSON-LD block")} with types ${types.join(", ") || "none declared"}.` }
      : { id: "jsonld.present", group: sd, label: "JSON-LD present", status: "warn", weight: 5, detail: "No JSON-LD structured data on the key pages.", fix: "Add JSON-LD for Organization and for your product." },
  );

  const org = all.find((p) => p.organization)?.organization ?? null;
  if (org?.name && org.url && org.sameAs) out.push({ id: "jsonld.organization", group: sd, label: "Organization schema", status: "pass", weight: 5, detail: "An Organization with name, url and sameAs links is declared." });
  else if (org) {
    const lacking = [!org.name && "name", !org.url && "url", !org.sameAs && "sameAs"].filter(Boolean);
    out.push({ id: "jsonld.organization", group: sd, label: "Organization schema", status: "warn", weight: 5, detail: `An Organization is declared but has no ${lacking.join(", ")}.`, fix: "Add name, url and sameAs (your LinkedIn, X, GitHub, Crunchbase profiles) so engines can tie mentions to one entity." });
  } else out.push({ id: "jsonld.organization", group: sd, label: "Organization schema", status: "warn", weight: 5, detail: "No Organization (or subtype) JSON-LD found.", fix: "Add an Organization with name, url, logo and sameAs links." });

  const app = all.map((p) => p.application).filter(Boolean).sort((a, b) => Number(b.hasPrice) - Number(a.hasPrice))[0];
  if (app?.hasPrice) out.push({ id: "jsonld.application", group: sd, label: "Product schema with price", status: "pass", weight: 5, detail: `${app.type} with offers and a price is declared.` });
  else if (app) out.push({ id: "jsonld.application", group: sd, label: "Product schema with price", status: "warn", weight: 5, detail: `${app.type} is declared but ${app.hasOffers ? "its offers carry no price" : "it has no offers"}.`, fix: "Add offers with price and priceCurrency (a free plan is price 0)." });
  else out.push({ id: "jsonld.application", group: sd, label: "Product schema with price", status: "warn", weight: 5, detail: "No SoftwareApplication, WebApplication or Product JSON-LD found on the key pages.", fix: "Add SoftwareApplication (or Product) JSON-LD with name, description, applicationCategory and offers." });

  const visibleFaq = Math.max(...all.map((p) => p.visibleFaqCount));
  if (all.some((p) => p.faqSchema)) out.push({ id: "jsonld.faq", group: sd, label: "FAQPage schema", status: "pass", weight: 2, detail: "FAQPage JSON-LD is declared." });
  else if (visibleFaq >= 2) out.push({ id: "jsonld.faq", group: sd, label: "FAQPage schema", status: "warn", weight: 2, detail: `${visibleFaq} visible questions found but no FAQPage JSON-LD.`, fix: "Mark up the visible questions and answers as FAQPage." });
  else out.push({ id: "jsonld.faq", group: sd, label: "FAQPage schema", status: "info", weight: 0, detail: "No visible question-and-answer section found, so there is nothing to mark up." });

  const errors = all.reduce((n, p) => n + p.jsonLdErrors, 0);
  out.push(
    errors
      ? { id: "jsonld.valid", group: sd, label: "JSON-LD parses", status: "warn", weight: 2, detail: `${plural(errors, "JSON-LD block")} could not be parsed as JSON, so engines ignore ${errors === 1 ? "it" : "them"}.`, fix: "Validate the JSON-LD (trailing commas and unescaped quotes are the usual cause)." }
      : { id: "jsonld.valid", group: sd, label: "JSON-LD parses", status: blocks ? "pass" : "info", weight: blocks ? 2 : 0, detail: blocks ? "All JSON-LD blocks parse." : "No JSON-LD to validate." },
  );
  return out;
}

const POINTS = { pass: 1, warn: 0.5, fail: 0, info: 0 };

/** 0–100: the weighted share of passed checks (a warning counts half). */
export function scoreReadiness(checks) {
  let total = 0;
  let earned = 0;
  for (const c of checks) {
    if (c.status === "info" || c.weight <= 0) continue;
    total += c.weight;
    earned += c.weight * POINTS[c.status];
  }
  return total === 0 ? 0 : Math.round((earned / total) * 100);
}

// ─── Runner ───────────────────────────────────────────────────

const countLocs = (xml) => ({ count: (xml.match(/<loc>/gi) ?? []).length, isIndex: /<sitemapindex[\s>]/i.test(xml) });

async function readSitemap(candidates) {
  const tried = [];
  let lastError;
  for (const url of candidates) {
    tried.push(url);
    const res = await get(url, { maxBytes: 5_000_000 });
    if (!res.ok) {
      lastError = res.error;
      continue;
    }
    if (res.status !== 200 || !/^\s*<(\?xml|urlset|sitemapindex)/i.test(res.text)) {
      lastError = `HTTP ${res.status}${res.status === 200 ? ", not XML" : ""}`;
      continue;
    }
    const { count, isIndex } = countLocs(res.text);
    if (isIndex) {
      const first = /<loc>\s*([^<\s]+)\s*<\/loc>/i.exec(res.text)?.[1];
      let urlCount = count;
      if (first) {
        const child = await get(first.replace(/&amp;/g, "&"), { maxBytes: 5_000_000 });
        if (child.ok && child.status === 200) urlCount = countLocs(child.text).count;
      }
      return { url, urlCount, isIndex: true, childSitemaps: count, tried };
    }
    return { url, urlCount: count, isIndex: false, childSitemaps: 0, tried };
  }
  return { url: null, urlCount: null, isIndex: false, childSitemaps: 0, tried, ...(lastError ? { error: lastError } : {}) };
}

/**
 * Fetches a site and runs every check. `pageUrls` are up to two more key pages (pricing, a
 * comparison) checked alongside the homepage.
 */
export async function collectReadiness(domain, brandName, pageUrls = []) {
  const origin = `https://${domain}`;
  const homeUrl = `${origin}/`;
  const urls = pageUrls
    .filter((u) => /^https?:\/\//i.test(u))
    .filter((u) => u.replace(/\/+$/, "") !== homeUrl.replace(/\/+$/, ""))
    .slice(0, 2);

  const [robotsRes, llmsRes, homeRes, ...pageRes] = await Promise.all([get(`${origin}/robots.txt`, { maxBytes: 1_000_000 }), get(`${origin}/llms.txt`, { maxBytes: 500_000 }), get(homeUrl), ...urls.map((u) => get(u))]);

  const robots = robotsRes.ok ? { status: robotsRes.status, text: robotsRes.text, parsed: robotsForResponse(robotsRes.status, robotsRes.text) } : { status: null, error: robotsRes.error, text: "", parsed: null };
  const llms = llmsRes.ok
    ? { status: llmsRes.status, isText: !/html/i.test(llmsRes.headers.get("content-type") ?? "") && !/^\s*<(!doctype|html)/i.test(llmsRes.text), bytes: Buffer.byteLength(llmsRes.text) }
    : { status: null, error: llmsRes.error, isText: false, bytes: 0 };
  const sitemap = await readSitemap([...new Set([...(robots.parsed?.sitemaps ?? []).slice(0, 2), `${origin}/sitemap.xml`])]);
  const home = homeRes.ok ? { status: homeRes.status, finalUrl: homeRes.finalUrl, redirects: homeRes.redirects } : { status: null, error: homeRes.error, finalUrl: null, redirects: 0 };

  const analyze = (res) => (res.ok && res.status === 200 ? analyzePage(res.text, res.finalUrl, { brandName, domain, headers: res.headers }) : null);
  const homeSignals = analyze(homeRes);
  const otherSignals = pageRes.map(analyze).filter(Boolean);

  const crawlers = crawlerAccess(robots.parsed);
  const checks = [...crawlerChecks(robots, crawlers), ...discoveryChecks({ robots, llms, sitemap, home }), ...pageChecks(homeSignals, otherSignals)];
  return { domain, score: scoreReadiness(checks), checkedAt: new Date().toISOString(), url: homeUrl, checks, crawlers, robotsTxt: robots.text };
}
