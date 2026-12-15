import assert from "node:assert/strict";
import { test } from "node:test";
import { UNKNOWN, call, createProject, exportedValue, isOpen, plain } from "../src/audit/js.mjs";
import { detectSiteFramework, enumerateRoutes, fillRoute, isDynamic, pathOf, routeIndex } from "../src/audit/routes.mjs";
import { mergeNextMetadata, parseSitemap, readStatic, robotsTextFrom } from "../src/audit/static.mjs";
import { newWalk, walkExport } from "../src/audit/template.mjs";

/** A repository held in memory: path → source. */
const repo = (tree) => ({ files: Object.keys(tree), read: (f) => tree[f] ?? null, size: (f) => (tree[f] ?? "").length });
const project = (tree) => createProject(repo(tree));
const value = (tree, file, name) => plain(exportedValue(project(tree), file, name));

test("constants, imports, template strings and spreads are read without running the code", () => {
  const tree = {
    "lib/site.ts": 'export const SITE = { name: "Acme", url: "https://acme.test" } as const;\nexport const abs = (path: string) => `${SITE.url}${path}`;\nexport default "fallback";',
    "app/meta.ts": `import fallback, { SITE, abs } from "../lib/site";
const base = { title: \`Pricing · \${SITE.name}\`, tags: ["a", "b"] };
export const metadata = { ...base, description: "One plan." + " " + "Cancel any time.", alternates: { canonical: abs("/pricing") }, n: 2 * 3 + 1, fallback, tags: [...base.tags, "c"].map((t) => t.toUpperCase()) };`,
  };
  assert.deepEqual(value(tree, "app/meta.ts", "metadata"), { title: "Pricing · Acme", tags: ["A", "B", "C"], description: "One plan. Cancel any time.", alternates: { canonical: "https://acme.test/pricing" }, n: 7, fallback: "fallback" });
});

test("what only exists at run time is unknown, and never guessed", () => {
  const tree = {
    "a.ts": `import { headers } from "next/headers";
export const env = process.env.SITE_URL;
export const fetched = await fetch("https://api.example.test").then((r) => r.json());
export const mixed = { title: "Known", host: headers().get("host") };
export const path = \`/blog/\${fetched.slug}\`;`,
  };
  const p = project(tree);
  assert.equal(exportedValue(p, "a.ts", "env"), UNKNOWN);
  assert.equal(exportedValue(p, "a.ts", "fetched"), UNKNOWN);
  assert.equal(exportedValue(p, "a.ts", "mixed").title, "Known");
  assert.equal(exportedValue(p, "a.ts", "mixed").host, UNKNOWN);
  // A string with an unknown part keeps the part that is known: a link pattern, not a guess.
  assert.equal(plain(exportedValue(p, "a.ts", "path")), "/blog/*");
});

test("functions: guard returns, the `in` operator and data built in a loop", () => {
  const tree = {
    "c.ts": `export function pick(n: number) {
  if (n > 2) return "big";
  else if (n > 1) { return "mid"; }
  return "small";
}
export const where = (g: { locale?: string; slug: string }) => ("locale" in g ? \`/\${g.locale}/g/\${g.slug}\` : \`/g/\${g.slug}\`);
export function alternates(x: string) {
  const languages: Record<string, string> = {};
  for (const v of ["en", "de"]) languages[v] = x;
  return languages;
}
const names = ["a"];
export const frozen = names.map((n) => n + "!");`,
  };
  const p = project(tree);
  const run = (name, ...args) => plain(call(p, exportedValue(p, "c.ts", name), args));
  assert.deepEqual([run("pick", 3), run("pick", 2), run("pick", 0)], ["big", "mid", "small"]);
  assert.equal(call(p, exportedValue(p, "c.ts", "pick"), [UNKNOWN]), UNKNOWN);
  assert.deepEqual([run("where", { locale: "de", slug: "x" }), run("where", { slug: "x" })], ["/de/g/x", "/g/x"]);
  // An object filled by statements is open: what it holds is not known, so it must not read as empty.
  assert.equal(isOpen(call(p, exportedValue(p, "c.ts", "alternates"), ["/x"])), true);
  assert.deepEqual(plain(exportedValue(p, "c.ts", "frozen")), ["a!"]);
});

test("path aliases from tsconfig resolve imports", async () => {
  const { aliasesFrom } = await import("../src/audit/js.mjs");
  const tree = { "src/config/brand.ts": 'export const brand = { name: "Acme" };', "src/app/x.ts": 'import { brand } from "@/config/brand";\nexport const title = `${brand.name} docs`;' };
  const p = createProject({ ...repo(tree), aliases: aliasesFrom('{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"] } } }') });
  assert.equal(exportedValue(p, "src/app/x.ts", "title"), "Acme docs");
});

test("the template walker follows components with their props and unrolls .map()", () => {
  const tree = {
    "components/card.tsx": `import Link from "next/link";
export function Card({ href, title }: { href: string; title: string }) {
  return (
    <li>
      <Link href={href}>{title}</Link>
    </li>
  );
}`,
    "app/page.tsx": `import { Card } from "../components/card";
const POSTS = [{ slug: "a", title: "First post" }, { slug: "b", title: "Second post" }];
export default function Page({ items }: { items: { url: string }[] }) {
  return (
    <main>
      <h1>All posts</h1>
      {POSTS.map((p) => (
        <Card key={p.slug} href={\`/blog/\${p.slug}\`} title={p.title} />
      ))}
      {items.map((item) => (
        <a href={item.url}>More</a>
      ))}
      <img src="/hero.png" />
      <a href="/pricing">
        Pricing
      </a>
      <div dangerouslySetInnerHTML={{ __html: body }} />
    </main>
  );
}`,
  };
  const w = newWalk(project(tree));
  assert.equal(walkExport(w, "app/page.tsx"), true);
  const of = (type) => w.items.filter((i) => i.type === type);
  assert.deepEqual(of("link").map((l) => [l.href, l.text, l.file, l.line]), [
    ["/blog/a", "First post", "app/page.tsx", 8],
    ["/blog/b", "Second post", "app/page.tsx", 8],
    ["/pricing", "Pricing", "app/page.tsx", 14],
  ]);
  assert.deepEqual(of("heading").map((h) => [h.level, h.text]), [[1, "All posts"]]);
  assert.deepEqual(of("image").map((i) => [i.src, i.alt, i.line]), [["/hero.png", null, 13]]);
  // A link whose target comes from a prop of unknown data, and injected HTML, are counted as unknown: never dropped silently.
  assert.equal(of("unknownlink").length, 2);
});

test("usePathname() reads as the page being audited, and a component that used it is not reused for another page", async () => {
  const tree = {
    "package.json": '{ "dependencies": { "next": "15.0.0" } }',
    "components/switch.tsx": `"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
export function Switch() {
  const pathname = usePathname();
  const other = pathname.startsWith("/de") ? pathname.slice(3) || "/" : \`/de\${pathname === "/" ? "" : pathname}\`;
  return <Link href={other}>Other language</Link>;
}`,
    "app/layout.tsx": 'import { Switch } from "../components/switch";\nexport default function Layout({ children }) {\n  return (\n    <html lang="en">\n      <body>\n        <Switch />\n        {children}\n      </body>\n    </html>\n  );\n}',
    "app/page.tsx": "export default function Home() {\n  return <h1>Home</h1>;\n}",
    "app/pricing/page.tsx": "export default function Pricing() {\n  return <h1>Pricing</h1>;\n}",
    "app/de/page.tsx": "export default function De() {\n  return <h1>Start</h1>;\n}",
    "app/de/pricing/page.tsx": "export default function DePricing() {\n  return <h1>Preise</h1>;\n}",
  };
  const stat = await readStatic(repo(tree));
  const links = Object.fromEntries(stat.pages.map((p) => [p.route, p.links.map((l) => l.href)]));
  assert.deepEqual(links, { "/": ["/de"], "/de": ["/"], "/de/pricing": ["/pricing"], "/pricing": ["/de/pricing"] });
});

test("frameworks are told apart by their files and dependencies", () => {
  const dep = (name) => JSON.stringify({ dependencies: { [name]: "1.0.0" } });
  assert.equal(detectSiteFramework(["app/page.tsx", "package.json"], dep("next")), "nextjs");
  assert.equal(detectSiteFramework(["src/pages/index.astro", "package.json"], dep("astro")), "astro");
  assert.equal(detectSiteFramework(["src/routes/+page.svelte", "package.json"], dep("@sveltejs/kit")), "sveltekit");
  assert.equal(detectSiteFramework(["pages/index.vue", "package.json"], dep("nuxt")), "nuxt");
  assert.equal(detectSiteFramework(["app/routes/_index.tsx", "package.json"], dep("@remix-run/react")), "remix");
  assert.equal(detectSiteFramework(["src/pages/index.js", "gatsby-config.js", "package.json"], dep("gatsby")), "gatsby");
  assert.equal(detectSiteFramework(["index.njk", ".eleventy.js", "package.json"], dep("@11ty/eleventy")), "eleventy");
  assert.equal(detectSiteFramework(["hugo.toml", "content/_index.md", "layouts/_default/baseof.html"], null), "hugo");
  assert.equal(detectSiteFramework(["_config.yml", "_posts/2026-01-01-hello.md", "index.md"], null), "jekyll");
  assert.equal(detectSiteFramework(["index.html", "about.html"], null), "html");
});

test("routes: Next.js groups, private folders, dynamic segments and handlers", () => {
  const files = ["app/page.tsx", "app/(marketing)/pricing/page.tsx", "app/blog/[slug]/page.tsx", "app/docs/[[...path]]/page.tsx", "app/_components/nav.tsx", "app/@modal/login/page.tsx", "app/api/health/route.ts", "app/sitemap.ts", "app/blog/layout.tsx", "pages/legacy.tsx", "pages/_app.tsx", "pages/api/old.ts"];
  const { routes } = enumerateRoutes(files, "nextjs");
  const pages = routes.filter((r) => r.kind === "page").map((r) => r.route).sort();
  assert.deepEqual(pages, ["/", "/blog/[slug]", "/docs/[[...path]]", "/legacy", "/login", "/pricing"]);
  assert.ok(routes.some((r) => r.kind === "handler" && r.route === "/api/health"));
  assert.equal(isDynamic("/blog/[slug]"), true);
  assert.equal(fillRoute("/blog/[slug]", { slug: "hello" }), "/blog/hello");
  const index = routeIndex(routes);
  assert.equal(index.match("/pricing").how, "exact");
  assert.equal(index.match("/blog/anything").how, "pattern");
  assert.equal(index.match("/docs").route.route, "/docs/[[...path]]");
  assert.equal(index.match("/Pricing").how, "case");
  assert.equal(index.match("/nope"), null);
});

test("routes: Astro, SvelteKit, Nuxt, Remix and plain HTML", () => {
  const list = (files, framework) => enumerateRoutes(files, framework).routes.filter((r) => r.kind === "page").map((r) => r.route).sort();
  assert.deepEqual(list(["src/pages/index.astro", "src/pages/about.astro", "src/pages/blog/[slug].astro", "src/pages/blog/first.md", "src/pages/rss.xml.js"], "astro"), ["/", "/about", "/blog/[slug]", "/blog/first"]);
  assert.deepEqual(list(["src/routes/+page.svelte", "src/routes/(app)/pricing/+page.svelte", "src/routes/blog/[slug]/+page.svelte", "src/routes/+layout.svelte"], "sveltekit"), ["/", "/blog/[slug]", "/pricing"]);
  assert.deepEqual(list(["pages/index.vue", "pages/pricing.vue", "pages/blog/[slug].vue"], "nuxt"), ["/", "/blog/[slug]", "/pricing"]);
  assert.deepEqual(list(["app/routes/_index.tsx", "app/routes/pricing.tsx", "app/routes/blog.$slug.tsx", "app/routes/_auth.login.tsx", "app/root.tsx"], "remix"), ["/", "/blog/[slug]", "/login", "/pricing"]);
  assert.deepEqual(list(["index.html", "about.html", "pricing/index.html", "README.md"], "html"), ["/", "/about.html", "/pricing"]);
});

test("paths are compared without query, hash or trailing slash", () => {
  assert.equal(pathOf("/pricing/?a=1#x"), "/pricing");
  assert.equal(pathOf("/"), "/");
  assert.equal(pathOf("/docs/index.html"), "/docs");
  assert.equal(pathOf("/caf%C3%A9/"), "/café");
});

test("Next.js metadata merges down the layouts: title templates apply, objects replace", () => {
  const root = { layout: true, meta: { title: { default: "Acme", template: "%s · Acme" }, description: "Root description.", openGraph: { images: ["/og.png"], siteName: "Acme" } } };
  const merged = mergeNextMetadata([root, { meta: { title: "Pricing", openGraph: { title: "Pricing" } } }]);
  assert.equal(merged.title, "Pricing · Acme");
  assert.equal(merged.merged.description, "Root description.");
  // A child's `openGraph` replaces the parent's as a whole, as Next.js does: the image is gone.
  assert.deepEqual(merged.merged.openGraph, { title: "Pricing" });
  assert.equal(mergeNextMetadata([root, { meta: {} }]).title, "Acme");
  assert.equal(mergeNextMetadata([root, { meta: { title: { absolute: "Exactly this" } } }]).title, "Exactly this");
  // A template set by a page (not a layout) applies to nothing below it.
  assert.equal(mergeNextMetadata([{ meta: { title: { template: "%s · X", default: "X" } } }, { meta: { title: "Y" } }]).title, "Y");
  // A level whose metadata cannot be read makes the result uncertain rather than empty.
  assert.equal(mergeNextMetadata([root, { opaque: true }]).opaque, true);
});

test("sitemap XML and robots rules are read into paths and text", () => {
  const { urls } = parseSitemap('<urlset><url><loc>https://acme.test/</loc><lastmod>2026-01-01</lastmod></url><url><loc>https://acme.test/pricing/</loc></url><url><loc>https://acme.test/a?b=1&amp;c=2</loc></url></urlset>');
  assert.deepEqual(urls.map((u) => [u.path, Boolean(u.lastmod), u.host]), [["/", true, "acme.test"], ["/pricing", false, "acme.test"], ["/a", false, "acme.test"]]);
  const text = robotsTextFrom({ rules: [{ userAgent: "*", allow: "/", disallow: ["/app/", "/api/"] }, { userAgent: ["GPTBot", "CCBot"], disallow: "/" }], sitemap: "https://acme.test/sitemap.xml" });
  assert.equal(text, "User-agent: *\nAllow: /\nDisallow: /app/\nDisallow: /api/\n\nUser-agent: GPTBot\nUser-agent: CCBot\nDisallow: /\n\nSitemap: https://acme.test/sitemap.xml");
});
