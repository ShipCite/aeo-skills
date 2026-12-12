import assert from "node:assert/strict";
import { test } from "node:test";
import { robotsPatch } from "../src/cli/crawler-check.mjs";
import { decodeEntities, visibleText } from "../src/html.mjs";
import { analyzePage, crawlerAccess, crawlerChecks, pageChecks, scoreReadiness } from "../src/readiness.mjs";
import { isAllowed, parseRobots, robotsForResponse } from "../src/robots.mjs";

test("robots: the bot's own group wins over *, longest rule wins, Allow wins a tie", () => {
  const r = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /private\nAllow: /private/ok\n");
  assert.equal(isAllowed(r, "OAI-SearchBot", "/").allowed, true);
  assert.equal(isAllowed(r, "OAI-SearchBot", "/private/x").allowed, false);
  assert.equal(isAllowed(r, "OAI-SearchBot", "/private/ok/1").allowed, true);
  assert.equal(isAllowed(r, "GPTBot", "/").allowed, false);
  const tie = parseRobots("User-agent: *\nDisallow: /a\nAllow: /a\n");
  assert.equal(isAllowed(tie, "x", "/a").allowed, true);
});

test("robots: wildcards and $ anchors", () => {
  const r = parseRobots("User-agent: *\nDisallow: /*.pdf$\nDisallow: /search*\n");
  assert.equal(isAllowed(r, "x", "/doc.pdf").allowed, false);
  assert.equal(isAllowed(r, "x", "/doc.pdf?x=1").allowed, true);
  assert.equal(isAllowed(r, "x", "/searching").allowed, false);
});

test("robots: a 404 allows everything, a 5xx blocks everything", () => {
  assert.equal(isAllowed(robotsForResponse(404, ""), "GPTBot", "/").allowed, true);
  assert.equal(isAllowed(robotsForResponse(503, ""), "GPTBot", "/").allowed, false);
});

test("crawler checks fail the blocked search crawlers and only note training crawlers", () => {
  const parsed = parseRobots("User-agent: PerplexityBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /\n");
  const checks = crawlerChecks({ status: 200, text: "", parsed }, crawlerAccess(parsed));
  assert.equal(checks.find((c) => c.id === "robots.perplexitybot").status, "fail");
  assert.equal(checks.find((c) => c.id === "robots.oai-searchbot").status, "pass");
  assert.equal(checks.some((c) => c.id === "robots.gptbot"), false);
  assert.match(checks.find((c) => c.id === "robots.training").detail, /Blocked: GPTBot/);
});

test("robots patch keeps the site's narrower rules and asks to drop the bots' own groups", () => {
  const txt = "User-agent: *\nDisallow: /admin\nDisallow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n";
  const patch = robotsPatch(txt, ["OAI-SearchBot", "PerplexityBot"]);
  assert.equal(patch.group, "User-agent: OAI-SearchBot\nUser-agent: PerplexityBot\nAllow: /\nDisallow: /admin");
  assert.deepEqual(patch.removeGroupsFor, ["PerplexityBot"]);
  assert.equal(robotsPatch(txt, []), null);
});

const PAGE = `<!doctype html><html><head>
<title>Acme &amp; Co — Help desk</title>
<meta name="description" content="Acme is a help desk for small teams.">
<link rel="canonical" href="https://acme.com/">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme","url":"https://acme.com","sameAs":["https://x.com/acme"]},{"@type":"SoftwareApplication","name":"Acme","offers":{"@type":"Offer","price":"0"}}]}</script>
<script type="application/ld+json">{ broken </script>
<script src="/a.js"></script>
</head><body><h1>Acme help desk</h1><p>Acme answers every customer.</p>
<h2>Is there a free plan?</h2><p>Yes.</p><h3>Can I import tickets?</h3>
<script>window.x = 1</script></body></html>`;

test("page analysis reads title, canonical, JSON-LD, FAQ questions and text without scripts", () => {
  const p = analyzePage(PAGE, "https://acme.com/", { brandName: "Acme", domain: "acme.com" });
  assert.equal(p.title, "Acme & Co — Help desk");
  assert.equal(p.canonicalSelf, true);
  assert.equal(p.jsonLdBlocks, 2);
  assert.equal(p.jsonLdErrors, 1);
  assert.deepEqual(p.organization, { name: true, url: true, sameAs: true });
  assert.equal(p.application.hasPrice, true);
  assert.equal(p.visibleFaqCount, 2);
  assert.equal(p.h1Count, 1);
  assert.equal(p.introHasBrand, true);
  assert.equal(p.externalScripts, 1);
  const checks = pageChecks(p, []);
  assert.equal(checks.find((c) => c.id === "jsonld.faq").status, "warn");
  assert.equal(checks.find((c) => c.id === "jsonld.valid").status, "warn");
  assert.equal(checks.find((c) => c.id === "ssr.text").status, "warn");
});

test("a client-rendered shell fails the server HTML check", () => {
  const shell = `<html><head><title>App</title></head><body><div id="root"></div><script src="/1.js"></script><script src="/2.js"></script><script src="/3.js"></script></body></html>`;
  const checks = pageChecks(analyzePage(shell, "https://a.com/"), []);
  assert.equal(checks.find((c) => c.id === "ssr.text").status, "fail");
});

test("noindex from meta or a scoped X-Robots-Tag header", () => {
  const meta = analyzePage('<meta name="robots" content="noindex, follow"><body>x</body>', "https://a.com/");
  assert.equal(meta.noindexSource, "meta");
  const header = analyzePage("<body>x</body>", "https://a.com/", { headers: new Headers({ "x-robots-tag": "googlebot: noindex" }) });
  assert.equal(header.noindexSource, "header");
  const other = analyzePage("<body>x</body>", "https://a.com/", { headers: new Headers({ "x-robots-tag": "otherbot: noindex" }) });
  assert.equal(other.noindexSource, null);
});

test("score: pass counts fully, warn half, info not at all", () => {
  assert.equal(scoreReadiness([{ status: "pass", weight: 10 }, { status: "warn", weight: 10 }, { status: "info", weight: 0 }]), 75);
  assert.equal(scoreReadiness([]), 0);
});

test("html helpers decode entities and drop non-visible elements", () => {
  assert.equal(decodeEntities("a &amp; b &#39;c&#x27; &nbsp;"), "a & b 'c'  ");
  assert.equal(visibleText("<head><title>t</title></head><body><style>.a{}</style><p>Hi <b>there</b></p><svg><text>no</text></svg></body>"), "Hi there");
});
