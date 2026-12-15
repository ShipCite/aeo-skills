import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { auditRepo, findingKey } from "../src/audit/index.mjs";
import { MAX_FAILURES_IN_A_ROW, crawl, isExcluded } from "../src/audit/render.mjs";
import { renderAudit } from "../src/cli/audit.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => join(here, "fixtures", name);
const bin = join(here, "..", "bin", "shipcite.mjs");
const run = promisify(execFile);
const found = (report, id) => report.checks.filter((c) => c.id === id && c.status !== "pass");
const routesOf = (report, id) => found(report, id).map((c) => c.route).sort();

/** A repository written to a temporary folder: path → content. */
async function tempRepo(tree) {
  const root = await mkdtemp(join(tmpdir(), "shipcite-audit-"));
  for (const [path, content] of Object.entries(tree)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

test("Next.js app router: routes, metadata inherited from layouts, duplicates, sitemap diff and links", async () => {
  const report = await auditRepo(fixture("next-app"));
  assert.equal(report.framework, "Next.js (app router)");
  assert.deepEqual(report.source, { static: true, rendered: false });
  // The route group `(marketing)` is not part of the URL, and the dynamic route is expanded from generateStaticParams.
  assert.deepEqual(report.routes.map((r) => r.route), ["/", "/about", "/blog", "/blog/how-to-write-an-invoice", "/blog/late-payment-fees", "/dashboard", "/features", "/orphan", "/pricing"]);
  const page = (route) => report.routes.find((r) => r.route === route);
  // /pricing sets its own title: the root layout's template applies, and the layout's og:image is inherited.
  assert.equal(page("/pricing").title, "Pricing · Acme");
  assert.equal(page("/pricing").canonical, "https://acme.test/pricing");
  assert.equal(page("/pricing").file, "app/pricing/page.tsx");
  // generateMetadata is evaluated per expanded route.
  assert.equal(page("/blog/late-payment-fees").title, "Late payment fees · Acme");
  assert.equal(page("/blog/late-payment-fees").canonical, "https://acme.test/blog/late-payment-fees");
  // /about has no metadata: it inherits the layout's default title and description, so it repeats the home page's.
  assert.equal(page("/about").title, "Acme: invoices for freelancers");
  assert.deepEqual(routesOf(report, "meta.title.duplicate"), ["/", "/about"]);
  assert.deepEqual(routesOf(report, "meta.description.duplicate"), ["/", "/about"]);
  assert.deepEqual(routesOf(report, "meta.canonical.missing"), ["/about"]);
  assert.match(found(report, "meta.canonical.missing")[0].fix, /alternates\.canonical.*app\/about\/page\.tsx/);
  assert.deepEqual(found(report, "meta.og-image.missing"), []);
  assert.deepEqual(found(report, "meta.lang.missing"), []);
  // The sitemap is app/sitemap.ts, read without running it.
  assert.deepEqual(routesOf(report, "sitemap.url-no-route"), ["/old-page"]);
  assert.deepEqual(routesOf(report, "sitemap.route-missing"), ["/about", "/features", "/orphan"]);
  assert.deepEqual(routesOf(report, "meta.noindex.in-sitemap"), ["/dashboard"]);
  assert.equal(found(report, "sitemap.route-missing")[0].file, "app/sitemap.ts");
  // Links and images carry the line they are written on.
  assert.deepEqual(found(report, "links.broken").map((c) => [c.route, c.target, c.file, c.line, c.status]), [["/features", "/pricng", "app/(marketing)/features/page.tsx", 13, "fail"]]);
  assert.deepEqual(found(report, "images.alt.missing").map((c) => [c.route, c.line]), [["/features", 11]]);
  assert.deepEqual(found(report, "links.generic-anchor").map((c) => [c.route, c.line]), [["/about", 7]]);
  // What the source cannot show is said, not guessed.
  assert.ok(report.skipped.some((s) => s.id === "ai.client-rendered" && /--url/.test(s.reason)));
  assert.equal(report.counts.fail, report.checks.filter((c) => c.status === "fail").length);
  assert.ok(report.score > 0 && report.score < 100);
  assert.equal(report.fixFirst.length, 3);
  assert.equal(report.fixFirst[0].id, "links.broken");
});

test("findings are stable between runs and unique by id, route and target", async () => {
  const a = await auditRepo(fixture("next-app"));
  const b = await auditRepo(fixture("next-app"));
  assert.deepEqual(a, b);
  const keys = a.checks.filter((c) => c.status !== "pass").map(findingKey);
  assert.equal(new Set(keys).size, keys.length);
  // One pass entry per check that ran clean.
  const passes = a.checks.filter((c) => c.status === "pass").map((c) => c.id);
  assert.equal(new Set(passes).size, passes.length);
  for (const c of a.checks) {
    assert.ok(["pass", "warn", "fail"].includes(c.status));
    assert.ok(c.status === "pass" || (c.detail && c.fix), `${c.id} has no detail or fix`);
    assert.ok(["static", "rendered"].includes(c.source));
  }
});

test("--only runs the named groups and nothing else", async () => {
  const report = await auditRepo(fixture("next-app"), { only: ["links", "images"] });
  assert.deepEqual([...new Set(report.checks.map((c) => c.group))].sort(), ["images", "links"]);
  assert.deepEqual(report.skipped.filter((s) => !/^(links|images)\./.test(s.id)), []);
});

test("Astro: layouts fill the head, markdown pages are read, robots.txt and sitemap.xml come from public/", async () => {
  const report = await auditRepo(fixture("astro"));
  assert.equal(report.framework, "Astro");
  assert.deepEqual(report.routes.map((r) => r.route), ["/", "/blog", "/blog/cold-water-shock", "/blog/reading-a-tide-table", "/pricing"]);
  const page = (route) => report.routes.find((r) => r.route === route);
  // The title is a prop the page passes to its layout; the markdown post's comes from its frontmatter.
  assert.equal(page("/").title, "Tides: a tide table for sea swimmers");
  assert.equal(page("/blog/reading-a-tide-table").title, "Reading a tide table");
  assert.deepEqual(found(report, "meta.title.missing"), []);
  assert.deepEqual(found(report, "meta.description.missing"), []);
  // The layout computes the canonical from the request, so it is not called missing.
  assert.deepEqual(found(report, "meta.canonical.missing"), []);
  assert.deepEqual(found(report, "links.broken").map((c) => [c.target, c.file, c.line]), [["/contact", "src/pages/index.astro", 8]]);
  assert.deepEqual(routesOf(report, "sitemap.route-missing"), ["/blog/cold-water-shock"]);
  assert.equal(found(report, "sitemap.route-missing")[0].file, "public/sitemap.xml");
  assert.match(found(report, "robots.ai-crawler-blocked")[0].detail, /OAI-SearchBot/);
  assert.equal(found(report, "robots.ai-crawler-blocked")[0].file, "public/robots.txt");
  assert.deepEqual(routesOf(report, "schema.post.missing-article"), ["/blog/cold-water-shock", "/blog/reading-a-tide-table"]);
  // The posts are dated, open with an answer and one cites a source.
  assert.deepEqual(found(report, "ai.post.no-date"), []);
  assert.deepEqual(found(report, "ai.no-direct-answer"), []);
});

test("plain HTML: the files are the pages", async () => {
  const report = await auditRepo(fixture("html"));
  assert.equal(report.framework, "Plain HTML");
  assert.equal(report.routes.length, 10);
  assert.deepEqual(routesOf(report, "meta.title.duplicate"), ["/", "/about.html"]);
  assert.deepEqual(routesOf(report, "sitemap.url-no-route"), ["/shop.html"]);
  assert.deepEqual(routesOf(report, "sitemap.route-missing"), ["/wholesale.html"]);
  assert.equal(found(report, "sitemap.lastmod.missing").length, 1);
  assert.deepEqual(found(report, "schema.parse-error").map((c) => [c.route, c.line]), [["/guides/descaling-guide.html", 13]]);
  assert.deepEqual(routesOf(report, "hreflang.not-reciprocal"), ["/"]);
  assert.deepEqual(routesOf(report, "hreflang.no-x-default"), ["/", "/de"]);
  assert.deepEqual(found(report, "links.broken").map((c) => [c.target, c.file, c.line]), [["/team.html", "about.html", 18]]);
  assert.deepEqual(found(report, "links.empty-href").map((c) => c.line), [18]);
  assert.deepEqual(found(report, "images.alt.missing").map((c) => [c.file, c.line]), [["about.html", 19]]);
  assert.deepEqual(routesOf(report, "ai.post.no-date"), ["/guides/hard-water-map.html", "/guides/kettle-care.html", "/guides/vinegar-or-citric-acid.html"]);
});

test("a build folder overrides the source for the same route, and each finding says where it came from", async () => {
  const layout = (title) => `export const metadata = { title: "${title}", description: "A page that exists to be audited, with a description long enough to pass the length check." };\nexport default function Layout({ children }) {\n  return (\n    <html lang="en">\n      <body>{children}</body>\n    </html>\n  );\n}\n`;
  const html = (title, body) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head><body>${body}</body></html>`;
  const root = await tempRepo({
    "package.json": '{ "dependencies": { "next": "15.0.0" } }',
    "app/layout.tsx": layout("Title in the source"),
    "app/page.tsx": 'import Link from "next/link";\nexport default function Home() {\n  return (\n    <main>\n      <h1>Home</h1>\n      <Link href="/missing">Missing</Link>\n    </main>\n  );\n}\n',
    "app/only-in-source/page.tsx": "export default function Page() {\n  return <h1>Only in source</h1>;\n}\n",
    "out/index.html": html("Title in the build", '<h1>Home</h1><a href="/missing">Missing</a><a href="/only-in-build">Built</a>'),
    "out/only-in-build.html": html("Only in the build", "<h1>Built</h1>"),
  });
  try {
    const report = await auditRepo(root);
    assert.deepEqual(report.source, { static: true, rendered: true, from: "out" });
    const home = report.routes.find((r) => r.route === "/");
    assert.equal(home.title, "Title in the build");
    assert.equal(home.source, "rendered");
    assert.equal(home.file, "app/page.tsx");
    assert.equal(report.routes.find((r) => r.route === "/only-in-build").source, "rendered");
    // A static export is the whole site: a route the build does not hold is gone, wherever the source says it is.
    const broken = found(report, "links.broken");
    assert.deepEqual(broken.map((c) => [c.target, c.source, c.file, c.line]), [["/missing", "rendered", "app/page.tsx", 6]]);
    // The rendered page has a description missing that the source would have supplied: the build is what ships.
    assert.deepEqual(routesOf(report, "meta.description.missing").includes("/"), true);
    const sourceOnly = await auditRepo(root, { build: false });
    assert.deepEqual(sourceOnly.source, { static: true, rendered: false });
    assert.equal(sourceOnly.routes.find((r) => r.route === "/").title, "Title in the source");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a build older than the source is not read unless asked, and the report says so", async () => {
  const html = (title) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><script src="/legacy.js" nomodule></script></head><body><h1>Home</h1></body></html>`;
  const root = await tempRepo({
    "index.html": html("Title in the source"),
    "dist/index.html": html("Title in the old build"),
  });
  try {
    const hourAgo = new Date(Date.now() - 3_600_000);
    await utimes(join(root, "dist/index.html"), hourAgo, hourAgo);
    const report = await auditRepo(root);
    assert.deepEqual(report.source, { static: true, rendered: false });
    assert.equal(report.routes.find((r) => r.route === "/").title, "Title in the source");
    assert.match(report.notes.join("\n"), /Not read: the build in dist\/ is older than index\.html\. Rebuild it, or pass --url/);
    // A `nomodule` script is never fetched by a current browser, so it blocks nothing.
    assert.deepEqual(found(report, "performance.blocking-script"), []);
    const asked = await auditRepo(root, { staleBuild: true });
    assert.deepEqual(asked.source, { static: true, rendered: true, from: "dist" });
    assert.equal(asked.routes.find((r) => r.route === "/").title, "Title in the old build");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/** A site served from memory, with every request recorded. */
function fakeSite(pages, extra = {}) {
  const requests = [];
  const fetch = async (url) => {
    const u = new URL(url);
    requests.push(u.pathname);
    const body = { ...extra, ...pages }[u.pathname];
    const headers = new Headers({ "content-type": u.pathname.endsWith(".txt") ? "text/plain" : u.pathname.endsWith(".xml") ? "application/xml" : "text/html; charset=utf-8" });
    if (body === undefined) return { ok: true, status: 404, headers, text: "<html><body>Not found</body></html>", finalUrl: url, redirects: 0 };
    if (typeof body === "object") return { ok: true, status: 200, headers, text: pages[body.to], finalUrl: `${u.origin}${body.to}`, redirects: 1 };
    return { ok: true, status: 200, headers, text: body, finalUrl: url, redirects: 0 };
  };
  return { fetch, requests };
}
const doc = (title, body) => `<!doctype html><html lang="en"><head><title>${title}</title></head><body>${body}</body></html>`;

test("the crawl stays on the site, obeys robots.txt and --exclude, never opens /api, and stops at the cap", async () => {
  const site = fakeSite(
    {
      "/": doc("Home", '<a href="/pricing">Pricing</a><a href="/app/settings">App</a><a href="/api/audit">API</a><a href="/private/x">Private</a><a href="https://elsewhere.test/">Away</a><a href="/old">Old</a><a href="/file.pdf">PDF</a><a href="mailto:a@b.test">Mail</a>'),
      "/pricing": doc("Pricing", '<a href="/">Home</a><a href="/gone">Gone</a>'),
      "/old": { to: "/pricing" },
      "/listed": doc("Listed", "<p>In the sitemap only.</p>"),
    },
    {
      "/robots.txt": "User-agent: *\nDisallow: /private/\n",
      "/sitemap.xml": "<urlset><url><loc>https://example.com/listed</loc></url></urlset>",
    },
  );
  const result = await crawl("http://localhost:4321", { fetch: site.fetch, exclude: ["/app"], concurrency: 2 });
  assert.deepEqual(result.pages.map((p) => p.route).sort(), ["/", "/listed", "/pricing"]);
  for (const path of ["/app/settings", "/api/audit", "/private/x", "/file.pdf"]) assert.ok(!site.requests.includes(path), `${path} was requested`);
  assert.deepEqual(result.skipped.map((s) => [s.path, s.why]).sort(), [["/api/audit", "is an API route"], ["/app/settings", "is excluded"], ["/private/x", "is disallowed in robots.txt"]]);
  assert.equal(result.statuses.get("/gone").status, 404);
  assert.deepEqual(result.statuses.get("/old"), { status: 301, to: "/pricing" });
  // The sitemap names the production host; its paths are read from the server being audited.
  assert.equal(result.sitemap.urls[0].path, "/listed");
  assert.equal(result.robots.found, true);
  assert.equal(result.llms.found, false);

  const capped = await crawl("http://localhost:4321", { fetch: fakeSite({ "/": doc("Home", Array.from({ length: 30 }, (_, i) => `<a href="/p${i}">P${i}</a>`).join("")) }).fetch, maxPages: 5 });
  assert.equal(capped.pages.length <= 5, true);
  assert.ok(capped.truncated > 0);
});

test("a server that does not answer is an error, not an empty audit", async () => {
  await assert.rejects(crawl("http://localhost:4321", { fetch: async () => ({ ok: false, error: "connection refused" }) }), /Could not reach http:\/\/localhost:4321: connection refused/);
});

test("the crawl reports progress and gives up when the server stops answering", async () => {
  const links = Array.from({ length: 30 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join("");
  let asked = 0;
  const seen = [];
  const fetch = async (url) => {
    const { pathname } = new URL(url);
    const headers = new Headers({ "content-type": "text/html" });
    if (pathname === "/robots.txt" || pathname === "/sitemap.xml" || pathname === "/llms.txt") return { ok: true, status: 404, headers, text: "", finalUrl: url, redirects: 0 };
    if (pathname === "/") return { ok: true, status: 200, headers, text: doc("Home", `<h1>Home</h1>${links}`), finalUrl: url, redirects: 0 };
    asked++;
    return { ok: false, error: "timed out after 20s" };
  };
  const site = await crawl("http://localhost:4000", { fetch, concurrency: 2, onFetch: (info) => seen.push(info) });
  assert.equal(site.stopped, "timed out after 20s");
  assert.equal(asked, MAX_FAILURES_IN_A_ROW);
  assert.equal(site.truncated, 30 - MAX_FAILURES_IN_A_ROW);
  assert.deepEqual(seen[0], { path: "/", status: 200, done: 1, of: 1 });
  assert.deepEqual(seen[1], { path: "/p0", status: 0, error: "timed out after 20s", done: 2, of: 31 });
});

test("a crawl that reads no page leaves the audit on the source, with the HTML checks not run", async () => {
  const fetch = async (url) => {
    const { pathname } = new URL(url);
    if (pathname === "/robots.txt") return { ok: true, status: 200, headers: new Headers({ "content-type": "text/plain" }), text: "User-agent: *\nAllow: /\n", finalUrl: url, redirects: 0 };
    return { ok: false, error: "timed out after 20s" };
  };
  const report = await auditRepo(fixture("html"), { url: "http://localhost:4000", fetch });
  assert.deepEqual(report.source, { static: true, rendered: false });
  assert.ok(report.skipped.some((s) => s.id === "ai.client-rendered"));
  assert.match(report.notes.join("\n"), /No page of http:\/\/localhost:4000 could be read, so everything below comes from the source only\./);
  assert.match(report.notes.join("\n"), /stopped because the server no longer answered \(timed out after 20s\)/);
});

test("--exclude prefixes match whole path segments", () => {
  assert.equal(isExcluded("/app", ["/app"]), true);
  assert.equal(isExcluded("/app/settings", ["/app/"]), true);
  assert.equal(isExcluded("/apple", ["/app"]), false);
  assert.equal(isExcluded("/pricing", []), false);
});

test("an audit with --url merges the crawl over the source", async () => {
  const site = fakeSite(
    {
      "/": doc("Acme: invoices that get paid on time", '<h1>Invoices</h1><a href="/pricing">Pricing</a><a href="/pricng">Typo</a>'),
      "/pricing": doc("Pricing for Acme invoices", "<h1>Pricing</h1>"),
    },
    { "/robots.txt": "User-agent: *\nAllow: /\n" },
  );
  const report = await auditRepo(fixture("next-app"), { url: "http://localhost:4321", fetch: site.fetch, concurrency: 2 });
  assert.deepEqual(report.source, { static: true, rendered: true, from: "http://localhost:4321" });
  assert.equal(report.routes.find((r) => r.route === "/pricing").source, "rendered");
  assert.equal(report.routes.find((r) => r.route === "/pricing").title, "Pricing for Acme invoices");
  // Pages the crawl answered 404 for are not pages; the typo is broken because the server said so.
  assert.equal(report.routes.some((r) => r.route === "/orphan"), false);
  const typo = found(report, "links.broken").find((c) => c.target === "/pricng");
  assert.equal(typo.source, "rendered");
  assert.match(typo.detail, /404/);
  assert.ok(!site.requests.some((p) => p.startsWith("/api")));
});

test("the human report groups by severity, caps each finding at five places and ends with what to fix first", async () => {
  const report = await auditRepo(fixture("html"));
  const text = renderAudit(report);
  const lines = text.split("\n");
  assert.match(lines[0], /^Technical SEO audit: Plain HTML, 10 pages \(source only\)$/);
  assert.match(lines[1], /^Score \d+\/100: 5 checks failing, \d+ with warnings, \d+ passed/);
  assert.ok(text.indexOf("[FAIL]") < text.indexOf("[WARN]"));
  assert.ok(text.lastIndexOf("[FAIL]") < text.indexOf("[WARN]"));
  assert.match(text, /\[FAIL\] links\.broken \(1\) {2}Every internal link leads to a page\n {7}\/about\.html {2}about\.html:18\n/);
  assert.match(text, /\nFix these first\n\[1\] /);
  const many = { ...report, checks: [...report.checks, ...Array.from({ length: 9 }, (_, i) => ({ id: "links.broken", group: "links", status: "fail", route: `/p${i}`, target: "/x", detail: "Link to /x leads nowhere.", fix: "Fix the href.", source: "static" }))] };
  assert.match(renderAudit(many), /\[FAIL\] links\.broken \(10\)[\s\S]*?\n {7}\+5 more\n/);
});

test("CLI: --json has the stable shape, and the exit code follows --fail-on", async () => {
  const dir = fixture("html");
  const plain = await run(process.execPath, [bin, "audit", dir, "--json"]);
  const json = JSON.parse(plain.stdout);
  assert.deepEqual(Object.keys(json), ["version", "framework", "source", "score", "counts", "checks", "routes", "skipped", "fixFirst", "notes"]);
  assert.equal(json.version, 1);
  assert.deepEqual(json.source, { static: true, rendered: false });
  assert.deepEqual(Object.keys(json.counts), ["fail", "warn", "pass", "pages", "routes"]);

  // Without --fail-on a failing audit still exits 0 (the run above did); with it, the same audit exits 1.
  assert.ok(json.counts.fail > 0);
  await assert.rejects(run(process.execPath, [bin, "audit", dir, "--fail-on", "fail"]), (err) => err.code === 1 && /\[FAIL\]/.test(err.stdout));
  // The robots group only warns here (no llms.txt): that fails at `warn` and passes at `fail`.
  await assert.rejects(run(process.execPath, [bin, "audit", dir, "--only", "robots", "--fail-on", "warn"]), (err) => err.code === 1);
  const clean = await run(process.execPath, [bin, "audit", dir, "--only", "robots", "--fail-on", "fail"]);
  assert.match(clean.stdout, /Score \d+\/100: 0 checks failing/);
  await assert.rejects(run(process.execPath, [bin, "audit", dir, "--only", "nonsense"]), (err) => err.code === 1 && /Unknown group/.test(err.stderr));
  await assert.rejects(run(process.execPath, [bin, "audit", dir, "--fail-on", "maybe"]), (err) => err.code === 1 && /--fail-on takes fail or warn/.test(err.stderr));
  const help = await run(process.execPath, [bin, "audit", "--help"]);
  assert.match(help.stdout, /^Usage: audit \[dir\]/);
});
