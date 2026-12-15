/** What real starter sites do that a source-only audit can get wrong: each case reported a problem the site did not have. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { auditRepo } from "../src/audit/index.mjs";

async function audit(t, tree) {
  const root = await mkdtemp(join(tmpdir(), "shipcite-starter-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(tree)) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  }
  const report = await auditRepo(root);
  return {
    routes: report.routes.map((r) => r.route),
    found: (id) => report.checks.filter((c) => c.id === id && c.status !== "pass"),
    skipped: (id) => report.skipped.some((s) => s.id === id),
  };
}
const dep = (name) => JSON.stringify({ dependencies: { [name]: "1.0.0" } });
const post = (title, extra = "") => `---\ntitle: ${title}\ndescription: A post about ${title} that is long enough to be shown whole under a search result.\n${extra}---\n\nSome text.\n`;

test("Astro: a paged list does not count the posts twice, and unread JSON-LD is not missing", async (t) => {
  const r = await audit(t, {
    "package.json": dep("astro"),
    "src/pages/index.astro": '<html lang="en"><head><title>A small site about tides</title></head><body><h1>Tides</h1></body></html>',
    "src/pages/posts/[...page].astro": "<html><body><h1>Posts</h1></body></html>",
    "src/pages/posts/[...slug]/index.astro": '---\nconst { post } = Astro.props;\nconst json = JSON.stringify(post.data.schema).replace(/</g, "x");\n---\n<html lang="en"><head><title>{post.data.title}</title><script type="application/ld+json" set:html={json} /></head><body><slot /></body></html>',
    "src/content/posts/first.md": post("first tide", "pubDatetime: 2026-01-02T00:00:00Z\nheroImage: ../../assets/one.jpg\n"),
    "src/content/posts/second.md": post("second tide", "pubDatetime: 2026-01-03T00:00:00Z\n"),
  });
  assert.equal(r.routes.filter((x) => x === "/posts/first").length, 1);
  for (const id of ["meta.description.duplicate", "schema.post.missing-article", "ai.post.no-date", "meta.og-image.relative"]) assert.deepEqual(r.found(id), [], id);
});

test("links: the text given to a wrapper belongs to the anchor inside it", async (t) => {
  const astro = await audit(t, {
    "package.json": dep("astro"),
    "src/components/HeaderLink.astro": "---\nconst { href, ...props } = Astro.props;\n---\n<a href={href} {...props}><slot /></a>",
    "src/pages/index.astro": '---\nimport HeaderLink from "../components/HeaderLink.astro";\n---\n<html lang="en"><body><HeaderLink href="/about">About</HeaderLink><a href="/about"></a></body></html>',
    "src/pages/about.astro": "<html><body><h1>About</h1></body></html>",
  });
  // Only the anchor that really is empty.
  assert.equal(astro.found("links.no-text").length, 1);

  const next = await audit(t, {
    "package.json": dep("next"),
    "next.config.js": "module.exports = { trailingSlash: true };",
    "components/Link.tsx": 'import NextLink from "next/link";\nexport default function Link({ href, ...rest }) {\n  if (href.startsWith("/")) return <NextLink href={href} {...rest} />;\n  return <a href={href} {...rest} />;\n}',
    "app/page.tsx": 'import Link from "../components/Link";\nexport default function Home() {\n  return <main><Link href="/about">About us</Link><a href="/about">Plain</a></main>;\n}',
    "app/about/page.tsx": "export default function About() {\n  return <h1>About</h1>;\n}",
  });
  assert.deepEqual(next.found("links.no-text"), []);
  // `next/link` adds the slash itself; the plain anchor goes through a redirect.
  assert.equal(next.found("links.redirect").length, 1);
});

test("Markdown: examples in inline code are not images or links, and code in a link is its text", async (t) => {
  const r = await audit(t, {
    "package.json": dep("astro"),
    "src/pages/index.md": "---\ntitle: How images work here\n---\n\nWrite `<img>` or `[](/nowhere)`. See [`config`](/about).\n",
    "src/pages/about.md": "---\ntitle: About this small site\n---\n\nText.\n",
  });
  for (const id of ["images.alt.missing", "images.dimensions.missing", "links.no-text", "links.broken"]) assert.deepEqual(r.found(id), [], id);
});

test("Eleventy: pages come from the configured input folder, and the layout may supply the title", async (t) => {
  const r = await audit(t, {
    "package.json": dep("@11ty/eleventy"),
    "eleventy.config.js": 'export default function () {}\nexport const config = {\n  dir: {\n    input: "content",\n    output: "_site",\n  },\n};',
    "content/index.njk": "---\nlayout: base.njk\n---\n<h1>Hi</h1>",
    "content/about.md": "# About\n\nText.",
    "content/404.md": "---\npermalink: 404.html\n---\n# Not found",
    "_includes/base.njk": "<html><head><title>{{ title or metadata.title }}</title></head><body>{{ content }}</body></html>",
  });
  assert.deepEqual(r.routes, ["/", "/about"]);
  assert.deepEqual(r.found("meta.title.missing"), []);
  // Nothing in the source settles it, so it is listed as not checked rather than passed.
  assert.equal(r.skipped("meta.title.missing"), true);
});

test("Jekyll: a file without front matter is not a page", async (t) => {
  const r = await audit(t, { "_config.yml": "title: Site\n", "index.md": "---\nlayout: home\n---\n", "notes.md": "# Notes", "CODE_OF_CONDUCT.md": "---\n---\n# Code" });
  assert.deepEqual(r.routes, ["/"]);
});

test("Nuxt: numbered index files are the folder's own page", async (t) => {
  const r = await audit(t, { "package.json": dep("nuxt"), "pages/index.vue": "<template><h1>Home</h1></template>", "content/1.start/1.index.md": post("start"), "content/1.start/2.install.md": post("install") });
  assert.deepEqual(r.routes, ["/", "/start", "/start/install"]);
});

test("a theme's template files are not pages", async (t) => {
  await assert.rejects(audit(t, { "theme.toml": 'name = "x"', "layouts/index.html": "{{ .Content }}", "layouts/_partials/head.html": "<meta>" }), /No pages found/);
});

test("Next.js: a path that a closed dynamic route does not list is a broken link", async (t) => {
  const page = (closed) => ({
    "package.json": dep("next"),
    "app/page.tsx": 'import Link from "next/link";\nexport default function Home() {\n  return <main><Link href="/de">Deutsch</Link><Link href="/nowhere">Nowhere</Link></main>;\n}',
    "app/[locale]/page.tsx": `${closed ? "export const dynamicParams = false;\n" : ""}export function generateStaticParams() {\n  return [{ locale: "de" }];\n}\nexport default function Home() {\n  return <h1>Hallo</h1>;\n}`,
  });
  assert.deepEqual((await audit(t, page(true))).found("links.broken").map((f) => f.target), ["/nowhere"]);
  assert.deepEqual((await audit(t, page(false))).found("links.broken"), []);
});

test("Next.js: a header rule for every path does not hide broken links, and a rewrite is a route", async (t) => {
  const r = await audit(t, {
    "package.json": dep("next"),
    "next.config.mjs": 'export default {\n  async rewrites() { return [{ source: "/docs/:slug", has: [{ type: "host", value: "x" }], destination: "https://docs.example.test/:slug" }]; },\n  async headers() { return [{ source: "/(.*)", headers: [{ key: "X-Frame-Options", value: "DENY" }] }]; },\n};',
    "app/page.tsx": 'import Link from "next/link";\nexport default function Home() {\n  return <main><Link href="/docs/start">Docs</Link><Link href="/nowhere">Nowhere</Link></main>;\n}',
  });
  assert.deepEqual(r.found("links.broken").map((f) => f.target), ["/nowhere"]);
});

test("a monorepo: the audit names the folder the site is in", async (t) => {
  await assert.rejects(audit(t, { "package.json": "{}", "brand/card.html": "<p>Card</p>", "apps/web/next.config.ts": "export default {};", "apps/web/app/page.tsx": "export default function P() { return null; }" }), /No pages found .*: apps\/web\./);
});

test("an image size only known at run time, and the files a sitemap plugin writes", async (t) => {
  const r = await audit(t, {
    "package.json": dep("astro"),
    "astro.config.mjs": 'import sitemap from "@astrojs/sitemap";\nexport default { site: "https://example.test", integrations: [sitemap()] };',
    "src/pages/index.astro": '---\nimport { Image } from "astro:assets";\nconst size = await getSize();\n---\n<html lang="en"><body><img src="/a.png" alt="A" width={size} height={size} /><Image src="/b.png" alt="B" width={size} height={size} /><a href="/sitemap-index.xml">Sitemap</a><a href="/nowhere">Nowhere</a></body></html>',
  });
  assert.deepEqual(r.found("links.broken").map((f) => f.target), ["/nowhere"]);
  assert.deepEqual(r.found("images.dimensions.missing"), []);
});

test("the version and an unknown command", () => {
  const run = (...args) => spawnSync(process.execPath, ["bin/shipcite.mjs", ...args], { encoding: "utf8" });
  assert.equal(run("--version").stdout.trim(), JSON.parse(readFileSync("package.json", "utf8")).version);
  const unknown = run("nope");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /no "nope" command/);
});
