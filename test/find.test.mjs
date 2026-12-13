import assert from "node:assert/strict";
import { test } from "node:test";
import { compareRuns, firstIndex, parseStream, productCandidates, scoreAnswer, splitSources, summarize, urlsIn } from "../src/answers.mjs";
import { measureLift, pageKey, readPageRows } from "../src/lift.mjs";
import { renderReport } from "../src/report.mjs";
import { classifyPath, classifyUrls, namedInPath, pageGaps, pricesIn } from "../src/site.mjs";
import { brandsOf, validateConfig } from "../src/store.mjs";

test("page types from paths", () => {
  assert.equal(classifyPath("/pricing"), "pricing");
  assert.equal(classifyPath("/vs/zendesk"), "comparison");
  assert.equal(classifyPath("/compare/intercom-vs-zendesk"), "comparison");
  assert.equal(classifyPath("/relaydesk-vs-hubdesk"), "comparison");
  assert.equal(classifyPath("/zendesk-alternatives"), "alternatives");
  assert.equal(classifyPath("/alternatives/intercom"), "alternatives");
  assert.equal(classifyPath("/integrations/slack"), "integration");
  assert.equal(classifyPath("/for-startups"), "use_case");
  assert.equal(classifyPath("/solutions/ecommerce"), "use_case");
  assert.equal(classifyPath("/customers/acme"), "customers");
  assert.equal(classifyPath("/blog/how-to-triage"), "post");
  assert.equal(classifyPath("/blog"), "other");
  assert.equal(classifyPath("/docs/api/auth"), "docs");
  assert.equal(classifyPath("/about"), "other");
  // "vs" inside a word is not a comparison.
  assert.equal(classifyPath("/blog/canvas-tips"), "post");
});

test("products named in comparison and alternatives URLs", () => {
  assert.deepEqual(namedInPath("/vs/zendesk"), ["zendesk"]);
  assert.deepEqual(namedInPath("/compare/intercom-vs-zendesk").sort(), ["intercom", "zendesk"]);
  assert.deepEqual(namedInPath("/hubdesk-vs-relaydesk").sort(), ["hubdesk", "relaydesk"]);
  assert.deepEqual(namedInPath("/zendesk-alternatives"), ["zendesk"]);
  assert.deepEqual(namedInPath("/blog/best-intercom-alternatives-2026"), ["intercom"]);
  assert.deepEqual(namedInPath("/alternatives/freshdesk"), ["freshdesk"]);
});

test("sitemap URLs: own host only, no translations, files or account pages", () => {
  const pages = classifyUrls(["https://www.acme.com/", "https://acme.com/pricing", "https://acme.com/de/pricing", "https://acme.com/login", "https://acme.com/a.pdf", "https://other.com/x", "https://acme.com/vs/hubdesk/"], "acme.com");
  assert.deepEqual(pages.map((p) => [p.path, p.type]), [["/", "other"], ["/pricing", "pricing"], ["/vs/hubdesk", "comparison"]]);
});

test("prices written as text", () => {
  assert.deepEqual(pricesIn("Starter $29/month, Team €49 per user, or 290 USD a year"), ["$29/month", "€49 per user", "290 USD"]);
  assert.deepEqual(pricesIn("No prices here"), []);
});

test("gaps: missing page types, competitor pages about you, products they compare with", () => {
  const p = (path) => ({ url: `https://x.com${path}`, path, type: classifyPath(path) });
  const you = { domain: "relaydesk.com", brand: "Relaydesk", pages: ["/pricing", "/blog/a", "/blog/b"].map(p) };
  const rivals = [
    { domain: "hubdesk.com", name: "Hubdesk", pages: ["/pricing", "/vs/relaydesk", "/vs/zendesk", "/integrations/slack", "/integrations/shopify"].map(p) },
    { domain: "supportly.com", name: "Supportly", pages: ["/zendesk-alternatives", "/integrations/slack", "/for-startups"].map(p) },
  ];
  const g = pageGaps(you, rivals);
  assert.deepEqual(g.aboutYou.map((x) => x.rival), ["Hubdesk"]);
  assert.ok(g.types.some((t) => t.type === "comparison" && t.yours === 0));
  assert.ok(g.types.some((t) => t.type === "integration"));
  assert.deepEqual(g.compared[0], { product: "zendesk", by: ["Hubdesk", "Supportly"] });
  assert.deepEqual(g.topics.integration[0], { topic: "slack", by: ["Hubdesk", "Supportly"] });
});

const brands = brandsOf({ domain: "relaydesk.com", brand: "Relaydesk", competitors: [{ name: "Hubdesk", domain: "hubdesk.com" }, { name: "Plain", domain: "plain.com" }], questions: ["q"] });

test("brand matching: name as written, domain in any case", () => {
  assert.equal(firstIndex("Explain it in plain words.", brands[2]), -1);
  assert.equal(firstIndex("Try Plain for B2B.", brands[2]), 4);
  assert.equal(firstIndex("see PLAIN.COM", brands[2]), 4);
  assert.equal(firstIndex("Hubdesks are tables", brands[1]), -1);
});

test("sources are split off and URLs cleaned", () => {
  const text = "Pick **Hubdesk**. It is great and cheap and it does most things well enough for most small teams.\n\nSources:\n- https://hubdesk.com/pricing?utm_source=x\n- https://g2.com/hubdesk.";
  const { body, sources } = splitSources(text);
  assert.ok(!body.includes("Sources"));
  assert.deepEqual(urlsIn(sources), ["https://hubdesk.com/pricing", "https://g2.com/hubdesk"]);
});

test("one answer: order named, cited and read domains, product-looking names", () => {
  const a = {
    question: "best help desk for a small saas",
    engine: "claude",
    n: 1,
    answer: "**Hubdesk** is the safest default. **Relaydesk** is cheaper. | **Pylon** | B2B |\n\nSources:\nhttps://hubdesk.com/x\nhttps://www.g2.com/y",
    read: [{ title: "r", url: "https://relaydesk.com/pricing" }],
    searches: [],
    cited: [],
  };
  const s = scoreAnswer(a, brands);
  assert.deepEqual(s.named, [{ name: "Hubdesk", position: 1 }, { name: "Relaydesk", position: 2 }]);
  assert.deepEqual(s.cited, [{ name: "Hubdesk", urls: ["https://hubdesk.com/x"] }]);
  assert.deepEqual(s.read, [{ name: "Relaydesk", urls: ["https://relaydesk.com/pricing"] }]);
  assert.deepEqual(s.others, ["Pylon"]);
});

test("product candidates skip headings and numbers", () => {
  assert.deepEqual(productCandidates("**Quick picks**\n**Help Scout** or **Front**\n| If your team… | Pick |\n**$25/user**"), ["Help Scout", "Front"]);
});

test("summary: rates, losses, open questions, cited domains", () => {
  const mk = (n, answer) => ({ question: `q${n}`, engine: "claude", n, answer, searches: [], read: [], cited: [] });
  const s = summarize(
    [mk(1, "Hubdesk first, then Relaydesk.\nhttps://g2.com/a"), mk(2, "Hubdesk is best.\nhttps://g2.com/b https://hubdesk.com"), mk(3, "Nothing fits."), { ...mk(4, ""), error: "timeout" }],
    brands,
  );
  assert.equal(s.answers, 3);
  assert.equal(s.failed, 1);
  const me = s.brands.find((b) => b.you);
  assert.equal(me?.named, 1);
  assert.equal(me?.namedPct, 33);
  assert.equal(s.brands[0].name, "Hubdesk");
  assert.equal(s.brands[0].first, 2);
  assert.deepEqual(s.loses.map((l) => l.n), [2]);
  assert.deepEqual(s.behind.map((l) => l.ahead), [["Hubdesk"]]);
  assert.deepEqual(s.open.map((o) => o.n), [3]);
  assert.deepEqual(s.citedDomains[0], { domain: "g2.com", answers: 2 });
  const report = renderReport(s, { brand: "Relaydesk", run: "r1", questions: ["q1", "q2", "q3", "q4"] });
  assert.match(report, /Relaydesk is named in 1 of 3 answers \(33%\)/);
  assert.match(report, /Hubdesk is named in 2 \(67%\)/);
  const delta = compareRuns(s, s);
  assert.equal(delta.find((r) => r.you)?.namedDelta, 0);
});

test("stream-json: answer, searches, pages read, cost", () => {
  const lines = [
    { type: "system", subtype: "init", model: "claude-x" },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "WebSearch", input: { query: "best help desk" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", content: 'Web search results\n\nLinks: [{"title":"Top 10","url":"https://g2.com/top"},{"title":"Hubdesk","url":"https://hubdesk.com/"}]' }] } },
    { type: "assistant", message: { content: [{ type: "text", text: "Use Hubdesk.\n\nSources:\nhttps://g2.com/top" }] } },
    { type: "result", result: "Use Hubdesk.\n\nSources:\nhttps://g2.com/top", total_cost_usd: 0.1, is_error: false },
  ];
  const p = parseStream(lines.map((l) => JSON.stringify(l)).join("\n"));
  assert.equal(p.model, "claude-x");
  assert.deepEqual(p.searches, ["best help desk"]);
  assert.deepEqual(p.read.map((r) => r.url), ["https://g2.com/top", "https://hubdesk.com/"]);
  assert.deepEqual(p.cited, ["https://g2.com/top"]);
  assert.equal(p.costUsd, 0.1);
  assert.equal(p.error, undefined);
  assert.equal(parseStream("").error, "no answer came back");
});

test("config validation names what is wrong", () => {
  assert.deepEqual(validateConfig({ domain: "a.com", brand: "A", competitors: [], questions: ["q"] }), []);
  const errs = validateConfig({ domain: "a.com", competitors: [{}], questions: [] });
  assert.equal(errs.length, 3);
});

test("lift: changed pages against the control group", () => {
  const before = [
    { page: "https://acme.com/a", clicks: 100 },
    { page: "https://acme.com/b/", clicks: 50 },
    { page: "https://acme.com/c", clicks: 1000 },
    { page: "https://acme.com/d", clicks: 1000 },
  ];
  const after = [
    { page: "https://www.acme.com/a", clicks: 200 },
    { page: "https://acme.com/b", clicks: 55 },
    { page: "https://acme.com/c", clicks: 1100 },
    { page: "https://acme.com/d", clicks: 1100 },
    { page: "https://acme.com/new", clicks: 40 },
  ];
  const r = measureLift(before, after, ["https://acme.com/a", "https://acme.com/new"]);
  // Control: c, d and b went from 2050 to 2255 (+10%).
  assert.equal(r.controlChangePct, 10);
  const a = r.pages.find((p) => p.page === "acme.com/a");
  assert.equal(a?.expected, 110);
  assert.equal(a?.lift, 90);
  assert.equal(r.pages.find((p) => p.page === "acme.com/new")?.isNew, true);
  assert.equal(r.verdict, "lift");
  assert.equal(pageKey("https://WWW.Acme.com/x/"), "acme.com/x");
});

test("lift: too little control data says so", () => {
  const r = measureLift([{ page: "https://a.com/x", clicks: 5 }], [{ page: "https://a.com/x", clicks: 9 }], ["https://a.com/x"]);
  assert.equal(r.controlChangePct, null);
  assert.equal(r.verdict, "too_small");
  assert.ok(r.notes.length >= 1);
});

test("Search Console Pages.csv", () => {
  const rows = readPageRows("Top pages,Clicks,Impressions,CTR,Position\nhttps://acme.com/a,\"1,234\",5000,2%,3.1\n", "Pages.csv");
  assert.deepEqual(rows, [{ page: "https://acme.com/a", clicks: 1234, impressions: 5000 }]);
});

test("alternatives under /compare, guides about X vs Y, Markdown copies, generic comparison slugs", () => {
  assert.equal(classifyPath("/compare/profound-alternatives"), "alternatives");
  assert.equal(classifyPath("/guides/geo-vs-seo"), "post");
  const pages = classifyUrls(["https://a.com/blog/x", "https://a.com/blog/x.md"], "a.com");
  assert.equal(pages.length, 1);
  const p = (path) => ({ url: `https://x.com${path}`, path, type: classifyPath(path) });
  const g = pageGaps({ domain: "a.com", brand: "A", pages: [] }, [{ domain: "b.com", name: "B", pages: ["/compare/agentic-marketing", "/vs/scrunch"].map(p) }]);
  assert.deepEqual(g.compared.map((c) => c.product), ["scrunch"]);
  assert.deepEqual(pricesIn("Plans from $49. Billed monthly."), ["$49"]);
});

test("other names leave out tracked products' plans and generic words", () => {
  const s = scoreAnswer({ question: "q", engine: "claude", answer: "**Hubdesk Pro** or **Tool** or **LLMrefs**", searches: [], read: [], cited: [] }, brands);
  assert.deepEqual(s.others, ["LLMrefs"]);
});

test("steadiness when a question is asked twice", () => {
  const mk = (n, answer) => ({ question: `q${n}`, engine: "claude", n, answer, searches: [], read: [], cited: [] });
  const s = summarize([mk(1, "Hubdesk and Relaydesk"), mk(1, "Hubdesk only"), mk(2, "Hubdesk"), mk(2, "Hubdesk")], brands);
  const me = s.steadiness.find((x) => x.you);
  assert.deepEqual([me?.always, me?.sometimes, me?.never], [0, 1, 1]);
  assert.deepEqual(s.steadiness.find((x) => x.name === "Hubdesk")?.always, 2);
  assert.match(renderReport(s, { brand: "Relaydesk", run: "r", questions: ["q1", "q2"] }), /How steady the answers are/);
  assert.deepEqual(summarize([mk(1, "x")], brands).steadiness, []);
});

test("other names skip sentence fragments and list markers", () => {
  const body = "**What it does** and **Paid plans**. **D. Server logs** · **Save a baseline** · **AI Mode)** · **Semrush AI Visibility Toolkit** · **ZipTie.dev** · **Peec AI** · **1. Scrunch**";
  assert.deepEqual(productCandidates(body).sort(), ["Peec AI", "Scrunch", "Semrush AI Visibility Toolkit", "ZipTie.dev"]);
});
