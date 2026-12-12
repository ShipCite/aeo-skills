import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { detectConventions, detectFramework, moduleObject, namingOf, pickGroup, postGroups, routeUrlPattern, slugOf } from "../src/conventions.mjs";
import { findOpportunities, isBrandQuery, readRows } from "../src/gsc.mjs";
import { pageFacts, pathScore, renderLlmsTxt, sectionFor } from "../src/llms.mjs";
import { checkDraftAgainstRules, extractRules } from "../src/rules.mjs";

test("post groups: the blog folder, not the blog's index page or route templates", () => {
  const files = ["src/content/blog/a-post.md", "src/content/blog/b-post.md", "src/pages/blog/[slug].astro", "src/pages/blog/index.md", "README.md", "docs/guide.md"];
  const g = pickGroup(postGroups(files));
  assert.equal(g.dir, "src/content/blog");
  assert.equal(g.format, "md");
  assert.equal(routeUrlPattern(files, "astro", g), "/blog/{slug}");
});

test("post groups: one folder per language picks the default language", () => {
  const files = ["content/blog/en/a.mdx", "content/blog/de/a.mdx", "content/blog/fr/a.mdx", "content/blog/fr/b.mdx"];
  const g = pickGroup(postGroups(files), "en");
  assert.equal(g.dir, "content/blog/en");
  assert.deepEqual(g.langs, ["de", "en", "fr"]);
});

test("Next.js app routes give the URL pattern; route groups and locale prefixes are skipped", () => {
  const files = ["data/blog/x.mdx", "app/(site)/blog/[...slug]/page.tsx", "app/[locale]/blog/[slug]/page.tsx"];
  assert.equal(routeUrlPattern(files, "nextjs", { dir: "data/blog" }), "/blog/{slug}");
});

test("framework from package.json or config files", () => {
  assert.equal(detectFramework([], JSON.stringify({ dependencies: { next: "15" } })), "nextjs");
  assert.equal(detectFramework(["astro.config.mjs"], null), "astro");
  assert.equal(detectFramework(["_config.yml", "_posts/2020-1-1-a.md"], null), "jekyll");
});

test("data module keys, type and where the type comes from", () => {
  const src = `import type { Guide } from "../guides";\nconst guide: Guide = {\n  slug: "a",\n  "title": 'It\\'s, here',\n  body: \`x \${1} { y }\`,\n  faq: [{ q: "a", a: "b" }],\n};\nexport default guide;\n`;
  assert.deepEqual(moduleObject(src), { keys: ["slug", "title", "body", "faq"], typeName: "Guide", typeFrom: "../guides" });
  assert.deepEqual(moduleObject("export default { title: 'x', date: 1 } satisfies Post;")?.keys, ["title", "date"]);
  assert.equal(moduleObject("export function x() {}"), null);
});

test("file naming and slugs", () => {
  assert.equal(namingOf(["_posts/2014-3-3-Hello.md"]), "YYYY-MM-DD-<slug>.<ext>");
  assert.equal(namingOf(["blog/a/index.md", "blog/b/index.md"]), "<slug>/index.<ext>");
  assert.equal(slugOf("_posts/2014-03-03-hello-world.md"), "hello-world");
  assert.equal(slugOf("blog/my-post/index.mdx"), "my-post");
});

test("detectConventions reads a local checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "aeo-"));
  await mkdir(join(root, "src/content/posts"), { recursive: true });
  await writeFile(join(root, "package.json"), JSON.stringify({ dependencies: { astro: "5" } }));
  await writeFile(join(root, "src/content/posts/first-post.md"), "---\ntitle: First post\ndate: 2026-01-01\ntags: [a]\n---\n\nBody\n");
  await mkdir(join(root, "src/pages/posts"), { recursive: true });
  await writeFile(join(root, "src/pages/posts/[slug].astro"), "");
  const r = await detectConventions(root);
  assert.equal(r.framework, "astro");
  assert.equal(r.posts.dir, "src/content/posts");
  assert.deepEqual(r.posts.shape.fields.map((f) => f.key), ["title", "date", "tags"]);
  assert.equal(r.urlPattern, "/posts/{slug}");
  assert.deepEqual(r.existingPosts, [{ path: "src/content/posts/first-post.md", slug: "first-post", title: "First post", url: "/posts/first-post" }]);
});

test("rules: banned names, quoted phrases, fixed prices and topic-only names; code blocks are ignored", () => {
  const md = '## Content rules\n\n- Never mention Hubspot, Zendesk or Intercom.\n- Do not write "100% free".\n- Never write fixed prices into blog posts; prices are regional.\n- Freshdesk only on a page that compares directly against them.\n\n```tsx\n<Button size="xs" />\n```\n';
  const r = extractRules("CLAUDE.md", md);
  assert.deepEqual(r.banned.map((b) => `${b.term}:${b.when}`), ["Hubspot:always", "Zendesk:always", "Intercom:always", "100% free:always", "Freshdesk:unless_topic"]);
  assert.ok(r.noFixedPrices);
  const v = checkDraftAgainstRules("Unlike Zendesk, it is 100% free, then $29. Freshdesk too.", r, { title: "Pick a help desk" });
  assert.deepEqual(v.map((x) => x.found), ["Zendesk", "100% free", "Freshdesk", "$29"]);
  assert.equal(checkDraftAgainstRules("Freshdesk vs Acme", r, { title: "Freshdesk vs Acme" }).length, 0);
  assert.equal(checkDraftAgainstRules("[Zendesk](https://x.com) see /zendesk-alternative", r).some((x) => x.found === "Zendesk"), true);
});

test("Search Console: one opportunity per search, strongest kind first, brand searches skipped", () => {
  const rows = [
    { query: "help desk software", page: "/a", clicks: 5, impressions: 900, position: 7 },
    { query: "help desk software", page: "/b", clicks: 3, impressions: 700, position: 9 },
    { query: "best help desk", page: "/a", clicks: 2, impressions: 1000, position: 2.4 },
    { query: "acme pricing", page: "/pricing", clicks: 1, impressions: 1000, position: 6 },
    { query: "help desk vs inbox", page: "/a", clicks: 0, impressions: 400, position: 25 },
  ];
  const out = findOpportunities(rows, { brandName: "Acme", domain: "acme.com" });
  assert.deepEqual(out.map((o) => `${o.query}:${o.kind}`), ["best help desk:title", "help desk software:split", "help desk vs inbox:new_page"]);
  assert.equal(isBrandQuery("acme login", "Acme", "acme.com"), true);
});

test("Search Console input: the export CSV with thousands separators and API JSON", () => {
  const csv = readRows('"Top queries","Clicks","Impressions","CTR","Position"\n"a b","1,200","24,000","5%","3.5"\n');
  assert.deepEqual(csv, [{ query: "a b", page: null, clicks: 1200, impressions: 24000, position: 3.5 }]);
  const api = readRows(JSON.stringify({ rows: [{ keys: ["q", "https://x.com/p"], clicks: 1, impressions: 10, position: 2 }] }));
  assert.deepEqual(api, [{ query: "q", page: "https://x.com/p", clicks: 1, impressions: 10, position: 2 }]);
  assert.throws(() => readRows("a,b\n1,2\n"), /Queries.csv/);
});

test("llms.txt: sections, ranking and the page's own title without the site suffix", () => {
  assert.equal(sectionFor("/docs/start"), "Documentation");
  assert.equal(sectionFor("/vs/other"), "Comparisons");
  assert.ok(pathScore("/pricing") > pathScore("/blog/2020/01/some-post"));
  assert.deepEqual(pageFacts(`<title>Pricing | Acme</title><meta name="description" content="Plans.">`, "Acme"), { title: "Pricing", description: "Plans." });
  const txt = renderLlmsTxt({ siteName: "Acme", domain: "acme.com", summary: "Help desk.", pages: [{ url: "https://acme.com/pricing", title: "Pricing", description: "Plans.", section: "Main pages" }] });
  assert.equal(txt, "# Acme\n\n> Help desk.\n\n## Main pages\n\n- [Pricing](https://acme.com/pricing): Plans.\n");
});

test("llms.txt prefers the page's own title over a site-wide og:title", () => {
  assert.equal(pageFacts('<title>Pricing · Acme</title><meta property="og:title" content="Acme — the home page">', "Acme").title, "Pricing");
});
