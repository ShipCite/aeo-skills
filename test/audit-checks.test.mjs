import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { aiChecks, openingProblem } from "../src/audit/ai.mjs";
import { finding, findingKey, isIndexable, readHref, siteOf } from "../src/audit/check.mjs";
import { hreflangChecks, hreflangProblem } from "../src/audit/hreflang.mjs";
import { imageChecks } from "../src/audit/images.mjs";
import { linkChecks } from "../src/audit/links.mjs";
import { metaChecks, titleWidth } from "../src/audit/meta.mjs";
import { pageFromHtml, pageFromMarkdown, passagesOf } from "../src/audit/page.mjs";
import { performanceChecks } from "../src/audit/performance.mjs";
import { robotsChecks, robotsProblems } from "../src/audit/robots.mjs";
import { schemaChecks, schemaTypes } from "../src/audit/schema.mjs";
import { MIN_SPREAD, SEVERITY, WEIGHTS, scoreChecks } from "../src/audit/score.mjs";
import { sitemapChecks } from "../src/audit/sitemap.mjs";
import { CHECKS, GROUPS } from "../src/audit/index.mjs";

const HEAD = (extra = "") => `<meta name="viewport" content="width=device-width, initial-scale=1">${extra}`;
/** A page from a few lines of HTML, the way the audit reads one from a build or a crawl. */
const html = (route, head, body = "<h1>Heading</h1><p>Text.</p>", opts = {}) => pageFromHtml(`<!doctype html><html lang="en"><head>${HEAD(head)}</head><body>${body}</body></html>`, { route, source: "rendered", file: `${route === "/" ? "index" : route.slice(1)}.html`, lines: true, ...opts });
const full = (route, title, description, extra = "") =>
  html(route, `<title>${title}</title><meta name="description" content="${description}"><link rel="canonical" href="https://shop.test${route}"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:image" content="https://shop.test/og.png"><meta name="twitter:card" content="summary">${extra}`);
const D1 = "Hand-thrown mugs from a two-person studio in Porto, glazed in six colours and shipped in a week.";
const D2 = "Every mug costs twenty-four euros. Shipping inside the European Union is free from two mugs up.";
const ids = (checks, status) => checks.filter((c) => (status ? c.status === status : c.status !== "pass")).map((c) => c.id).sort();
const found = (checks, id) => checks.filter((c) => c.id === id && c.status !== "pass");

test("a finding carries its page's route, file and source, and its key ignores the wording", () => {
  const page = html("/a", "<title>A</title>");
  const f = finding("links.broken", "fail", "Link to /x leads nowhere.", "Fix the href.", { page, line: 12, target: "/x" });
  assert.deepEqual({ group: f.group, route: f.route, file: f.file, line: f.line, source: f.source }, { group: "links", route: "/a", file: "a.html", line: 12, source: "rendered" });
  assert.equal(findingKey(f), "links.broken|/a|/x");
  assert.equal(findingKey({ ...f, detail: "Reworded." }), findingKey(f));
  assert.equal(findingKey(finding("robots.missing", "warn", "d", "f")), "robots.missing||");
});

test("every check id has a title, a group and a weight", () => {
  for (const [group, checks] of Object.entries(CHECKS)) {
    assert.ok(GROUPS.includes(group));
    for (const id of Object.keys(checks)) {
      assert.equal(id.split(".")[0], group, id);
      assert.equal(typeof WEIGHTS[id], "number", `${id} has no weight`);
    }
  }
  const known = new Set(Object.values(CHECKS).flatMap((c) => Object.keys(c)));
  for (const id of Object.keys(WEIGHTS)) assert.ok(known.has(id), `${id} is weighted but no module declares it`);
});

test("hrefs are read against the page and the site's own hosts", () => {
  const page = html("/guides/a", "");
  const site = siteOf([page], { hosts: new Set(["shop.test"]) });
  assert.deepEqual(readHref({ href: "/pricing/?ref=nav#top" }, page, site), { kind: "internal", path: "/pricing", raw: "/pricing/", hash: "#top" });
  assert.equal(readHref({ href: "https://www.shop.test/pricing" }, page, site).kind, "internal");
  assert.equal(readHref({ href: "b" }, page, site).path, "/guides/b");
  assert.deepEqual(readHref({ href: "https://other.test/x" }, page, site), { kind: "external", host: "other.test" });
  assert.equal(readHref({ href: "#faq" }, page, site).kind, "anchor");
  assert.equal(readHref({ href: "" }, page, site).kind, "empty");
  assert.equal(readHref({ href: "javascript:void(0)" }, page, site).kind, "empty");
  assert.equal(readHref({ href: "mailto:a@shop.test" }, page, site).kind, "other");
  assert.deepEqual(readHref({ href: "/blog/*", pattern: true }, page, site), { kind: "pattern", glob: "/blog/*" });
});

test("meta: a complete page passes; missing, duplicate and out-of-range tags are found", () => {
  const home = full("/", "Porto Mugs: hand-thrown stoneware mugs", D1);
  const pricing = full("/pricing", "Pricing and shipping for Porto Mugs", D2);
  assert.deepEqual(ids(metaChecks([home, pricing], siteOf([home, pricing]))), []);

  const bare = html("/bare", "");
  const copy = full("/copy", "Porto Mugs: hand-thrown stoneware mugs", D1);
  const long = full("/long", "A title that goes on well past the width a search result has room for on any screen", "Too short.");
  const pages = [home, pricing, bare, copy, long];
  const checks = metaChecks(pages, siteOf(pages));
  assert.deepEqual(found(checks, "meta.title.missing").map((c) => c.route), ["/bare"]);
  assert.deepEqual(found(checks, "meta.description.missing").map((c) => c.route), ["/bare"]);
  assert.deepEqual(found(checks, "meta.canonical.missing").map((c) => c.route), ["/bare"]);
  assert.deepEqual(found(checks, "meta.og-image.missing").map((c) => c.route), ["/bare"]);
  assert.deepEqual(found(checks, "meta.title.duplicate").map((c) => c.route).sort(), ["/", "/copy"]);
  assert.deepEqual(found(checks, "meta.description.duplicate").map((c) => c.route).sort(), ["/", "/copy"]);
  assert.deepEqual(found(checks, "meta.title.length").map((c) => c.route), ["/long"]);
  assert.match(found(checks, "meta.description.length")[0].detail, /only 10 characters/);
  assert.equal(found(checks, "meta.title.missing")[0].status, "fail");
  assert.match(found(checks, "meta.title.missing")[0].fix, /<title>.*bare\.html/);
});

test("meta: a value only known at run time is never called missing", () => {
  const page = html("/later", "");
  page.unresolved = ["title", "description", "canonical", "og.image", "og.title", "og.description", "card"];
  assert.deepEqual(ids(metaChecks([page], siteOf([page]))), []);
});

test("meta: canonicals that leave the site or point at nothing fail; noindex pages in the sitemap fail", () => {
  const away = full("/away", "Away page with a canonical elsewhere", D1).canonical;
  assert.equal(away, "https://shop.test/away");
  const a = full("/a", "A page whose canonical is another site", D1);
  a.canonical = "https://elsewhere.test/a";
  const b = full("/b", "A page whose canonical is a missing page", D2);
  b.canonical = "https://shop.test/gone";
  const hidden = full("/hidden", "A page that asks not to be indexed", `${D1} Hidden.`, '<meta name="robots" content="noindex">');
  const pages = [a, b, hidden];
  const site = siteOf(pages, { hosts: new Set(["shop.test"]), canonicalHosts: new Set(["shop.test"]), sitemap: { found: true, file: "sitemap.xml", kind: "file", urls: [{ path: "/hidden", lastmod: "set", host: "shop.test" }], complete: true, lastmod: true, source: "static" } });
  const checks = metaChecks(pages, site);
  assert.deepEqual(found(checks, "meta.canonical.offsite").map((c) => c.route), ["/a"]);
  assert.deepEqual(found(checks, "meta.canonical.broken").map((c) => c.route), ["/b"]);
  assert.deepEqual(found(checks, "meta.noindex.in-sitemap").map((c) => c.route), ["/hidden"]);
  assert.equal(isIndexable(hidden, site), false);
});

test("title width follows the letters, not the count", () => {
  assert.ok(titleWidth("WWWWWWWWWW") > titleWidth("iiiiiiiiii") * 2);
  assert.ok(titleWidth("Pricing") < 100);
});

test("sitemap: missing, listed-but-gone, unlisted pages, no lastmod and no robots reference", () => {
  const pages = [full("/", "Home page of the mug shop in Porto", D1), full("/pricing", "Pricing and shipping for Porto Mugs", D2), full("/new", "A new page nobody listed yet", `${D2} New.`)];
  assert.deepEqual(ids(sitemapChecks(pages, siteOf(pages))), ["sitemap.missing"]);

  const sitemap = { found: true, file: "public/sitemap.xml", kind: "file", urls: [{ path: "/", lastmod: "", host: "shop.test" }, { path: "/pricing", lastmod: "", host: "shop.test" }, { path: "/old", lastmod: "", host: "shop.test" }], complete: true, lastmod: false, source: "static" };
  const robots = { found: true, file: "public/robots.txt", text: "User-agent: *\nAllow: /\n", source: "static" };
  const checks = sitemapChecks(pages, siteOf(pages, { sitemap, robots }));
  assert.deepEqual(found(checks, "sitemap.url-no-route").map((c) => c.route), ["/old"]);
  assert.equal(found(checks, "sitemap.url-no-route")[0].status, "fail");
  assert.deepEqual(found(checks, "sitemap.route-missing").map((c) => c.route), ["/new"]);
  assert.equal(found(checks, "sitemap.lastmod.missing").length, 1);
  assert.equal(found(checks, "sitemap.not-in-robots").length, 1);

  // A sitemap whose URL list is built at run time is found, and nothing is diffed against it.
  const open = sitemapChecks(pages, siteOf(pages, { sitemap: { ...sitemap, urls: null, complete: false, lastmod: null }, robots: { ...robots, text: `${robots.text}Sitemap: https://shop.test/sitemap.xml\n` } }));
  assert.deepEqual(ids(open), []);
});

test("robots: a missing file warns, a blanket Disallow fails, a blocked AI search crawler fails, training crawlers are left alone", () => {
  const pages = [full("/", "Home page of the mug shop in Porto", D1)];
  const withRobots = (text) => robotsChecks(pages, siteOf(pages, { robots: { found: true, file: "robots.txt", text, source: "static" }, llms: { found: true, file: "llms.txt", source: "static" } }));
  assert.deepEqual(ids(robotsChecks(pages, siteOf(pages))), ["robots.llms-txt.missing", "robots.missing"]);
  assert.deepEqual(ids(withRobots("User-agent: *\nAllow: /\n")), []);
  assert.deepEqual(ids(withRobots("User-agent: *\nDisallow: /\n"), "fail").includes("robots.disallow-all"), true);
  const blocked = withRobots("User-agent: *\nAllow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /\n");
  assert.deepEqual(ids(blocked), ["robots.ai-crawler-blocked"]);
  assert.match(found(blocked, "robots.ai-crawler-blocked")[0].detail, /OAI-SearchBot/);
  assert.doesNotMatch(found(blocked, "robots.ai-crawler-blocked").map((c) => c.detail).join(" "), /GPTBot\b(?!.*training)/);
  assert.ok(robotsProblems("Disallow: /private\nUser-agent: *\nNonsense line\n").length >= 1);
  assert.deepEqual(robotsProblems("# comment\nUser-agent: *\nDisallow: /private\nSitemap: https://shop.test/sitemap.xml\n"), []);
});

test("schema: unparseable blocks fail, required properties fail, recommended ones warn", () => {
  const ld = (data) => `<script type="application/ld+json">${typeof data === "string" ? data : JSON.stringify(data)}</script>`;
  const home = html("/", ld({ "@context": "https://schema.org", "@type": "Organization", name: "Porto Mugs", url: "https://shop.test/", logo: "https://shop.test/logo.png", sameAs: ["https://example.social/portomugs"] }));
  assert.deepEqual(schemaTypes(home), ["Organization"]);
  assert.deepEqual(ids(schemaChecks([home], siteOf([home]))), []);

  const broken = html("/broken", ld('{"@type":"Article",}'));
  const product = html("/mug", ld({ "@context": "https://schema.org", "@type": "Product", description: "A mug." }));
  const graph = html("/graph", ld({ "@context": "https://schema.org", "@graph": [{ "@type": "FAQPage" }, { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Home", item: "https://shop.test/" }] }] }));
  const post = html("/blog/glazes", "", "<h1>Glazes</h1>");
  post.kind = "post";
  const bareHome = html("/", "");
  const pages = [bareHome, broken, product, graph, post];
  const checks = schemaChecks(pages, siteOf(pages));
  assert.deepEqual(found(checks, "schema.parse-error").map((c) => c.route), ["/broken"]);
  assert.match(found(checks, "schema.required").find((c) => c.route === "/mug").detail, /Product.*`name`/);
  assert.match(found(checks, "schema.required").find((c) => c.route === "/graph").detail, /FAQPage.*`mainEntity`/);
  assert.deepEqual(found(checks, "schema.home.missing-org").map((c) => c.route), ["/"]);
  assert.deepEqual(found(checks, "schema.post.missing-article").map((c) => c.route), ["/blog/glazes"]);
  assert.equal(found(checks, "schema.required")[0].status, "fail");
  // Two findings of one check on one route stay apart by their target.
  assert.equal(new Set(checks.filter((c) => c.status !== "pass").map(findingKey)).size, checks.filter((c) => c.status !== "pass").length);
});

test("hreflang: codes, self reference, x-default and pairs that do not point back", () => {
  for (const code of ["en", "pt-BR", "x-default", "zh-Hant-TW"]) assert.equal(hreflangProblem(code), "", code);
  assert.match(hreflangProblem("en_US"), /underscore; write en-US/);
  assert.ok(hreflangProblem("en-UK"));
  assert.ok(hreflangProblem("english"));

  const alt = (list) => list.map(([lang, path]) => `<link rel="alternate" hreflang="${lang}" href="https://shop.test${path}">`).join("");
  const both = [["en", "/"], ["de", "/de"], ["x-default", "/"]];
  const en = html("/", alt(both));
  const de = html("/de", alt(both));
  assert.deepEqual(ids(hreflangChecks([en, de], siteOf([en, de], { hosts: new Set(["shop.test"]) }))), []);

  const lonely = html("/", alt([["en", "/"], ["de", "/de"]]));
  const noBack = html("/de", alt([["de", "/de"]]));
  const noSelf = html("/fr", alt([["en", "/"], ["en_GB", "/uk"]]));
  const pages = [lonely, noBack, noSelf];
  const checks = hreflangChecks(pages, siteOf(pages, { hosts: new Set(["shop.test"]) }));
  assert.deepEqual(found(checks, "hreflang.not-reciprocal").map((c) => c.route), ["/", "/fr"]);
  assert.deepEqual(found(checks, "hreflang.no-x-default").map((c) => c.route).sort(), ["/", "/de", "/fr"]);
  assert.deepEqual(found(checks, "hreflang.no-self").map((c) => c.route), ["/fr"]);
  assert.deepEqual(found(checks, "hreflang.invalid-code").map((c) => c.route), ["/fr"]);
});

test("images: alt, dimensions, heavy files and old formats", () => {
  const page = html(
    "/",
    "",
    `<h1>Mugs</h1>
<img src="/a.jpg">
<img src="/b.jpg" alt="" width="10" height="10">
<img src="/c.png" alt="A blue mug" width="800" height="600">
<img src="/d.webp" alt="A green mug" style="aspect-ratio: 4 / 3">`,
  );
  const site = siteOf([page], { assets: [{ file: "public/b.jpg", bytes: 400_000 }], assetBytes: new Map([["/a.jpg", 20_000], ["/b.jpg", 400_000], ["/c.png", 150_000], ["/d.webp", 30_000]]) });
  const checks = imageChecks([page], site);
  assert.deepEqual(found(checks, "images.alt.missing").map((c) => c.target), ["/a.jpg"]);
  assert.equal(found(checks, "images.alt.missing")[0].line, 2);
  assert.deepEqual(found(checks, "images.dimensions.missing").map((c) => c.target), ["/a.jpg"]);
  assert.match(found(checks, "images.large-file")[0].detail, /public\/b\.jpg is 400 KB/);
  assert.deepEqual(found(checks, "images.format").map((c) => [c.target, c.line]), [["/c.png", 4]]);
});

test("links: broken, redirected, empty, unlabelled and generic links, each with its line", () => {
  const page = html(
    "/",
    "",
    `<h1>Mugs</h1>
<a href="/pricing">Pricing</a>
<a href="/gone">Old page</a>
<a href="/moved">Moved page</a>
<a href="">Nothing</a>
<a href="/pricing"><img src="/x.png"></a>
<a href="/pricing">click here</a>
<a href="https://other.test/">A site that is not ours</a>`,
  );
  const pricing = html("/pricing", "");
  const site = siteOf([page, pricing], { resolve: (path) => (path === "/moved" ? { state: "redirect", to: "/pricing", status: 308 } : { state: path === "/" || path === "/pricing" ? "ok" : "missing" }) });
  const checks = linkChecks([page, pricing], site);
  const one = (id) => found(checks, id).map((c) => [c.target, c.line]);
  assert.deepEqual(one("links.broken"), [["/gone", 3]]);
  assert.equal(found(checks, "links.broken")[0].status, "fail");
  assert.deepEqual(one("links.redirect"), [["/moved", 4]]);
  assert.equal(found(checks, "links.empty-href")[0].line, 5);
  assert.equal(found(checks, "links.no-text")[0].line, 6);
  assert.equal(found(checks, "links.generic-anchor")[0].line, 7);
  // Where the source cannot say whether a route exists, nothing is called broken.
  assert.deepEqual(found(linkChecks([page, pricing], siteOf([page, pricing], { resolve: () => ({ state: "unknown" }) })), "links.broken"), []);
});

test("performance: every finding is a hint", () => {
  const page = html(
    "/",
    '<script src="/analytics.js"></script><script src="/later.js" defer></script><script type="module" src="/app.js"></script>',
    `<h1>Mugs</h1>
<img src="/hero.jpg" alt="A shelf of mugs" width="1200" height="800" loading="lazy">
<h2>More</h2>
<img src="/one.jpg" alt="Mug one" width="400" height="400">
<img src="/two.jpg" alt="Mug two" width="400" height="400">
<img src="/three.jpg" alt="Mug three" width="400" height="400">
<img src="/four.jpg" alt="Mug four" width="400" height="400">`,
  );
  const checks = performanceChecks([page], siteOf([page], { fonts: { files: 7, faces: 2, noDisplay: ["styles/fonts.css"] } }));
  assert.deepEqual(ids(checks), ["performance.blocking-script", "performance.font-display", "performance.font-files", "performance.hero-image", "performance.lazy-loading"]);
  for (const c of checks.filter((x) => x.status !== "pass")) {
    assert.equal(c.status, "warn");
    assert.match(c.detail, /^Hint: /);
  }
  assert.match(found(checks, "performance.blocking-script")[0].detail, /analytics\.js/);
});

test("ai: an empty app shell fails; posts need a date, a question heading, a direct answer and sources", () => {
  const shell = pageFromHtml('<!doctype html><html lang="en"><head><title>App</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>', { route: "/", source: "rendered" });
  assert.deepEqual(found(aiChecks([shell], siteOf([shell], { rendered: true })), "ai.client-rendered").map((c) => c.status), ["fail"]);

  const filler = "Glazing takes patience and a steady hand. ".repeat(60);
  const good = html("/blog/good", "", `<article><h1>How long does a glaze take to dry?</h1><p>A glaze takes about a day to dry before it can be fired, and two days in a damp studio.</p><h2>What changes the time?</h2><p>${filler} The <a href="https://ceramics.example.org/drying">Ceramic Arts handbook</a> gives the same range.</p><time datetime="2026-02-01">1 February 2026</time></article>`);
  const weak = html("/blog/weak", "", `<article><h1>Thoughts</h1><p>In this post we look at a few things about glazes, firing and what the kiln does to colour.</p><h2>Background</h2><p>${filler}</p><h2>Method</h2><p>Dip it.</p><h2>Results</h2><p>Blue.</p></article>`);
  good.kind = "post";
  weak.kind = "post";
  const checks = aiChecks([good, weak], siteOf([good, weak], { rendered: true }));
  assert.deepEqual(checks.filter((c) => c.status !== "pass" && c.route === "/blog/good"), []);
  assert.deepEqual(ids(checks.filter((c) => c.route === "/blog/weak")), ["ai.no-citations", "ai.no-direct-answer", "ai.post.no-date", "ai.post.no-question-heading"]);
  assert.match(found(checks, "ai.no-direct-answer")[0].detail, /opens with a lead-in/);
  assert.equal(openingProblem(good), "");

  const faq = html("/faq", "", "<h1>Questions</h1><h2>Do the mugs go in a dishwasher?</h2><p>Yes.</p><h2>Can I return a mug?</h2><p>Within 30 days.</p><h2>Do you ship outside Europe?</h2><p>Not yet.</p>");
  assert.deepEqual(ids(aiChecks([faq], siteOf([faq], { rendered: true }))), ["ai.faq-no-schema"]);
});

test("markdown pages: frontmatter fills the head, the body gives headings, links and images with lines", () => {
  const page = pageFromMarkdown(
    `---
title: "Reading a glaze chart"
description: A glaze chart lists cone, colour and finish.
date: 2026-01-05
---

# Reading a glaze chart

See [the pricing](/pricing) and ![](/img/chart.png).

## What is a cone?
`,
    { route: "/blog/glaze-chart", file: "content/blog/glaze-chart.md" },
  );
  assert.equal(page.title, "Reading a glaze chart");
  assert.equal(page.description, "A glaze chart lists cone, colour and finish.");
  assert.deepEqual(page.headings.map((h) => [h.level, h.text]), [[1, "Reading a glaze chart"], [2, "What is a cone?"]]);
  assert.deepEqual(page.links.map((l) => [l.href, l.text, l.line]), [["/pricing", "the pricing", 9]]);
  assert.deepEqual(page.images.map((i) => [i.src, i.alt, i.line]), [["/img/chart.png", "", 9]]);
  assert.equal(page.dated, true);
});

test("prose a component file spells out is read with its line; code is not", () => {
  const src = `export default function Page() {
  const ok = a > 1 && b < 2 ? "this is not prose at all" : "";
  return (
    <main>
      <p>Our descaling guide explains how often a kettle needs cleaning.</p>
      <Button>Go</Button>
    </main>
  );
}`;
  assert.deepEqual(passagesOf(src), [{ text: "Our descaling guide explains how often a kettle needs cleaning.", line: 5 }]);
});

test("score: weights, severity and spread", () => {
  const pass = (id) => ({ id, group: id.split(".")[0], status: "pass", detail: "", fix: "", source: "static" });
  const all = Object.keys(WEIGHTS).map(pass);
  assert.equal(scoreChecks(all, 10).score, 100);
  const total = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
  assert.equal(scoreChecks(all, 10).total, total);

  const withFinding = (f) => [...all.filter((c) => c.id !== f[0].id), ...f];
  const brokenOnOne = scoreChecks(withFinding([{ ...pass("links.broken"), status: "fail", route: "/a" }]), 10);
  assert.equal(brokenOnOne.lost[0].points, WEIGHTS["links.broken"] * SEVERITY.fail * MIN_SPREAD);
  const brokenOnAll = scoreChecks(withFinding(Array.from({ length: 10 }, (_, i) => ({ ...pass("links.broken"), status: "fail", route: `/${i}` }))), 10);
  assert.equal(brokenOnAll.lost[0].points, WEIGHTS["links.broken"]);
  const siteWide = scoreChecks(withFinding([{ ...pass("sitemap.missing"), status: "warn" }]), 10);
  assert.equal(siteWide.lost[0].points, WEIGHTS["sitemap.missing"] * SEVERITY.warn);
  assert.ok(brokenOnAll.score < brokenOnOne.score && brokenOnOne.score < 100);
  // Only the checks that ran count toward the total.
  const few = scoreChecks([pass("meta.title.missing"), { ...pass("meta.description.missing"), status: "fail", route: "/a" }], 1);
  assert.equal(few.total, WEIGHTS["meta.title.missing"] + WEIGHTS["meta.description.missing"]);
  assert.equal(few.score, Math.round(100 * (1 - WEIGHTS["meta.description.missing"] / few.total)));
});

test("the skill's reference documents the weights the code uses", async () => {
  const doc = await readFile(new URL("../plugin/skills/shipcite/references/technical.md", import.meta.url), "utf8");
  for (const group of GROUPS) {
    const row = doc.split("\n").find((line) => line.startsWith(`| ${group} | `));
    assert.ok(row, `no weights row for ${group}`);
    const listed = Object.fromEntries([...row.matchAll(/`([a-z0-9.-]+)` (\d+)/g)].map((m) => [`${group}.${m[1]}`, Number(m[2])]));
    assert.deepEqual(listed, Object.fromEntries(Object.keys(CHECKS[group]).map((id) => [id, WEIGHTS[id]])));
  }
  assert.match(doc, /never less than half/);
  assert.equal(MIN_SPREAD, 0.5);
});
