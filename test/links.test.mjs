import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { siteOf } from "../src/audit/check.mjs";
import { loadSite } from "../src/audit/index.mjs";
import { pageFromHtml } from "../src/audit/page.mjs";
import { MAX_DEPTH, MIN_INBOUND, isCommercial, lineOfSentence, linkGraph, suggestLinks, targetPhrases } from "../src/links.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => join(here, "fixtures", name);
const bin = join(here, "..", "bin", "shipcite.mjs");
const run = promisify(execFile);

/** A page with a title, an H1, some text and links: `[href, anchor text]`. */
function page(route, title, links = [], text = "") {
  const body = `<h1>${title}</h1>\n<p>${text}</p>\n${links.map(([href, label]) => `<a href="${href}">${label}</a>`).join("\n")}`;
  return pageFromHtml(`<!doctype html><html lang="en"><head><title>${title} | Shop</title></head><body>${body}</body></html>`, { route, source: "static", file: `${route === "/" ? "index" : route.slice(1)}.html`, lines: true });
}
const graphOf = (pages, facts) => linkGraph(pages, { resolve: siteOf(pages, facts).resolve });
const routes = (nodes) => nodes.map((n) => n.route);

test("commercial pages are told apart by their path", () => {
  for (const path of ["/pricing", "/product/mugs", "/features", "/vs/other", "/compare/a-vs-b", "/alternatives", "/integrations/slack", "/de/pricing", "/acme-vs-other", "/other-alternatives"]) assert.equal(isCommercial(path), true, path);
  for (const path of ["/", "/blog/pricing-your-work", "/about", "/blog/canvas-tips", "/docs/features-flags"]) assert.equal(isCommercial(path), false, path);
});

test("orphans, depth, weak pages, broken links and anchor text", () => {
  const pages = [
    page("/", "Home", [["/a", "Level one"], ["/pricing", "Pricing"], ["/blog", "Blog"]]),
    page("/a", "Level one", [["/b", "Level two"], ["/pricing", "See pricing"], ["/", "Home"]]),
    page("/b", "Level two", [["/c", "Level three"], ["/pricing", "Pricing"]]),
    page("/c", "Level three", [["/d", "Level four"], ["/missing", "A page that is gone"]]),
    page("/d", "Level four", [["/c#top", "Back"], ["https://elsewhere.test/", "Elsewhere"], ["mailto:hi@shop.test", "Mail"]]),
    page("/blog", "Blog", [["/blog/post", "A post"]]),
    page("/blog/post", "A post", []),
    page("/integrations", "Integrations", []),
    page("/lonely", "Lonely", [["/", "Home"]]),
    page("/pricing", "Pricing", []),
  ];
  const g = graphOf(pages);
  assert.equal(g.complete, true);
  // The home page is never an orphan; commercial pages sort first.
  assert.deepEqual(routes(g.orphans), ["/integrations", "/lonely"]);
  assert.deepEqual(g.deep.map((n) => [n.route, n.depth]), [["/d", MAX_DEPTH + 1]]);
  assert.equal(g.nodes.find((n) => n.route === "/c").depth, 3);
  assert.equal(g.nodes.find((n) => n.route === "/lonely").depth, null);
  // Fewer than two inbound links: commercial first, then fewest links, then by route. /pricing has three and is not listed.
  assert.equal(MIN_INBOUND, 2);
  assert.deepEqual(routes(g.weak), ["/integrations", "/lonely", "/a", "/b", "/blog", "/blog/post", "/d"]);
  assert.deepEqual(g.nodes.find((n) => n.route === "/pricing").from, ["/", "/a", "/b"]);
  assert.deepEqual(g.broken, [{ from: "/c", href: "/missing", text: "A page that is gone", file: "c.html", line: 4 }]);
  assert.deepEqual(g.anchors["/pricing"], [{ text: "Pricing", count: 2 }, { text: "See pricing", count: 1 }]);
  // A link to the page itself, a fragment, another site and mailto are not edges.
  assert.equal(g.nodes.find((n) => n.route === "/d").outbound, 1);
  assert.equal(g.links, 13);
});

test("noindex pages and redirects are not reported as orphans, but their links count", () => {
  const hidden = page("/hidden", "Hidden", [["/only-from-hidden", "Deep page"]]);
  hidden.robots = "noindex";
  const pages = [page("/", "Home", []), hidden, page("/only-from-hidden", "Deep page", [])];
  const g = graphOf(pages);
  assert.deepEqual(routes(g.orphans), []);
  assert.equal(g.nodes.find((n) => n.route === "/only-from-hidden").inbound, 1);
});

test("links built at run time make the graph incomplete: possible orphans, never orphans", () => {
  const pages = [page("/", "Home", [["/a", "A"]]), page("/a", "A", []), page("/b", "B", [])];
  pages[0].unknownLinks = 2;
  pages[0].unknownAt = ["components/article.tsx:12", "components/article.tsx:12"];
  const g = graphOf(pages);
  assert.equal(g.complete, false);
  assert.deepEqual(g.runtimeLinks, ["/"]);
  assert.deepEqual(g.runtimeAt, [{ where: "components/article.tsx:12", pages: 1 }]);
  assert.deepEqual(g.orphans, []);
  assert.deepEqual(routes(g.possibleOrphans), ["/b"]);
});

test("a link whose slug comes from data reaches every page under its pattern", () => {
  const index = page("/blog", "Blog", []);
  index.links.push({ href: "/blog/*", text: "", pattern: true });
  const pages = [page("/", "Home", [["/blog", "Blog"]]), index, page("/blog/one", "One", []), page("/blog/two", "Two", []), page("/other", "Other", [])];
  const g = graphOf(pages);
  assert.deepEqual(routes(g.orphans), ["/other"]);
  assert.equal(g.nodes.find((n) => n.route === "/blog/two").depth, 2);
});

test("nothing is called broken when the source cannot know every route", () => {
  const pages = [page("/", "Home", [["/made-at-build-time", "Built later"]])];
  assert.deepEqual(linkGraph(pages).broken, []);
  assert.deepEqual(graphOf(pages, { resolve: () => ({ state: "unknown" }) }).broken, []);
  assert.equal(graphOf(pages).broken.length, 1);
  const cased = linkGraph(pages, { resolve: () => ({ state: "missing", how: "case", to: "/Made-At-Build-Time" }) }).broken[0];
  assert.match(cased.hint, /different letter case/);
});

test("the phrases a page can be named by: title and H1 parts and slug words, longest first", () => {
  const p = page("/guides/descaling-guide", "Descaling guide: how often to descale a kettle");
  assert.deepEqual(targetPhrases(p), ["how often to descale a kettle", "descaling guide"]);
  // The site's name after the separator is not a phrase for the page; one generic word is not either.
  assert.deepEqual(targetPhrases(page("/blog", "Blog")), []);
  assert.deepEqual(targetPhrases(page("/about", "About")), []);
  assert.deepEqual(targetPhrases(page("/pricing", "Pricing")), ["pricing"]);
  assert.deepEqual(targetPhrases(page("/integrations", "Integrations")), ["integrations"]);
  assert.deepEqual(targetPhrases(page("/cold-water-shock", "Cold water shock")), ["cold water shock"]);
});

test("suggestions: a page that names another without linking to it, with the sentence and the anchor", () => {
  const pages = [
    page("/", "Home", [["/guides/descaling-guide", "Descaling guide"], ["/about", "About"], ["/hard-water-map", "Map"], ["/kettle-care", "Care"]]),
    page("/about", "About us", [], "We are three people in Leeds. Our descaling guide explains how often a kettle needs cleaning. We also sell kits."),
    page("/hard-water-map", "Hard water map", [["/guides/descaling-guide", "the guide"]], "Read the descaling guide before you look at the hard water map of your region."),
    page("/kettle-care", "Kettle care", [], "Descaling Guide"),
    page("/guides/descaling-guide", "Descaling guide", [], "Check the Hard Water Map to see how hard your water is, then descale once a month."),
  ];
  const all = suggestLinks(pages, undefined, { resolve: siteOf(pages).resolve });
  // The target with the fewest links pointing at it comes first.
  assert.deepEqual(all, [
    { target: "/hard-water-map", from: "/guides/descaling-guide", file: "guides/descaling-guide.html", line: 2, sentence: "Check the Hard Water Map to see how hard your water is, then descale once a month.", anchor: "Hard Water Map" },
    { target: "/guides/descaling-guide", from: "/about", file: "about.html", line: 2, sentence: "Our descaling guide explains how often a kettle needs cleaning.", anchor: "descaling guide" },
  ]);
  // /hard-water-map already links to the guide; /kettle-care only has the bare phrase, which is no sentence to link from.
  assert.deepEqual(suggestLinks(pages, "/hard-water-map").map((s) => s.from), ["/guides/descaling-guide"]);
  assert.deepEqual(suggestLinks(pages, "/kettle-care"), []);
  // A word inside another word is not a mention.
  const inside = [page("/", "Home", []), page("/a", "A", [], "We love predescaling guidebooks more than anything else in the world."), page("/guides/descaling-guide", "Descaling guide", [])];
  assert.deepEqual(suggestLinks(inside), []);
});

test("a suggested sentence is found again in its source file", () => {
  const md = "# About\n\nWe are three people in Leeds.\nOur **descaling guide** explains how often\na kettle needs cleaning.\n";
  assert.equal(lineOfSentence(md, "Our descaling guide explains how often a kettle needs cleaning.", "descaling guide"), 4);
  assert.equal(lineOfSentence("Nothing here.", "Our descaling guide explains how often.", "descaling guide"), null);
});

test("fixtures: the graph of a plain HTML site and of a Next.js app", async () => {
  const html = await loadSite(fixture("html"));
  const g = linkGraph(html.pages, { hosts: html.site.hosts, resolve: html.site.resolve });
  assert.equal(g.complete, true);
  assert.deepEqual(routes(g.orphans), ["/de", "/wholesale.html"]);
  assert.deepEqual(g.deep.map((n) => [n.route, n.depth]), [["/guides/kettle-care.html", 5], ["/guides/vinegar-or-citric-acid.html", 4]]);
  assert.deepEqual(g.broken, [{ from: "/about.html", href: "/team.html", text: "The team", file: "about.html", line: 18 }]);
  assert.deepEqual(g.anchors["/guides"], [{ text: "Guides", count: 9 }, { text: "here", count: 1 }]);
  assert.deepEqual(suggestLinks(html.pages, undefined, { hosts: html.site.hosts, resolve: html.site.resolve }).map((s) => [s.target, s.from, s.anchor]), [["/guides/descaling-guide.html", "/about.html", "descaling guide"]]);

  const next = await loadSite(fixture("next-app"));
  const n = linkGraph(next.pages, { hosts: next.site.hosts, resolve: next.site.resolve });
  // /dashboard is noindex, so only /orphan is reported; the blog posts are reached through the `.map()` over POSTS.
  assert.deepEqual(routes(n.orphans), ["/orphan"]);
  assert.equal(n.nodes.find((x) => x.route === "/blog/late-payment-fees").depth, 2);
  assert.deepEqual(n.broken, [{ from: "/features", href: "/pricng", text: "See what it costs", file: "app/(marketing)/features/page.tsx", line: 13 }]);
  assert.equal(n.weak[0].route, "/features");
});

test("CLI: links prints the graph, --suggest adds file and line, --page narrows to one target, --json is stable", async () => {
  const text = (await run(process.execPath, [bin, "links", fixture("astro"), "--suggest"])).stdout;
  assert.match(text, /^Internal links: Astro, 5 pages, \d+ internal links \(source only\)\n/);
  assert.match(text, /Broken internal links: 1\n {4}\/ → \/contact {2}"Contact" {2}src\/pages\/index\.astro:8\n/);
  assert.match(text, /Suggested links: 1\n {2}to \/blog\/cold-water-shock\n {4}from \/blog\/reading-a-tide-table {2}src\/pages\/blog\/reading-a-tide-table\.md:16\n {6}"If the sea is under twelve degrees, read about cold water shock before you get in\."\n {6}anchor: "cold water shock"\n/);

  const json = JSON.parse((await run(process.execPath, [bin, "links", fixture("html"), "--page", "/guides/descaling-guide.html", "--json"])).stdout);
  assert.deepEqual(Object.keys(json), ["version", "framework", "source", "pages", "links", "page", "complete", "runtimeLinks", "runtimeAt", "orphans", "possibleOrphans", "deep", "weak", "broken", "anchors", "suggestions", "notes"]);
  assert.equal(json.page.inbound, 1);
  assert.deepEqual(json.page.from, ["/guides"]);
  assert.deepEqual(json.anchors, { "/guides/descaling-guide.html": [{ text: "Descaling guide", count: 1 }] });
  assert.deepEqual(json.suggestions, [{ target: "/guides/descaling-guide.html", from: "/about.html", file: "about.html", sentence: "Our descaling guide explains how often a kettle needs cleaning in a hard water area.", anchor: "descaling guide", line: 17 }]);
  await assert.rejects(run(process.execPath, [bin, "links", fixture("html"), "--page", "/nope"]), (err) => err.code === 1 && /\/nope is not one of the/.test(err.stderr));
});
