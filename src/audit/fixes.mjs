/**
 * The one-sentence fix each finding carries, written for the framework the repository uses: which
 * API sets the tag and which file to open.
 */

/** How each head tag is written per kind of page file. */
const TAGS = {
  title: { next: "title", tag: "a `<title>`", nuxt: "title", remix: '{ title: "…" }', fm: "title" },
  description: { next: "description", tag: '`<meta name="description" content="…">`', nuxt: "description", remix: '{ name: "description", content: "…" }', fm: "description" },
  canonical: { next: "alternates.canonical", tag: '`<link rel="canonical" href="…">`', nuxt: "", remix: '{ tagName: "link", rel: "canonical", href: "…" }', fm: "canonical" },
  robots: { next: "robots", tag: '`<meta name="robots" content="…">`', nuxt: "robots", remix: '{ name: "robots", content: "…" }', fm: "robots" },
  "og:image": { next: "openGraph.images", tag: '`<meta property="og:image" content="https://…">`', nuxt: "ogImage", remix: '{ property: "og:image", content: "https://…" }', fm: "image" },
  "og:title": { next: "openGraph.title and openGraph.description", tag: '`<meta property="og:title">` and `<meta property="og:description">`', nuxt: "ogTitle, ogDescription", remix: '{ property: "og:title", content: "…" } and og:description', fm: "title and description" },
  "twitter:card": { next: "twitter.card", tag: '`<meta name="twitter:card" content="summary_large_image">`', nuxt: "twitterCard", remix: '{ name: "twitter:card", content: "summary_large_image" }', fm: "" },
  hreflang: { next: "alternates.languages", tag: '`<link rel="alternate" hreflang="…" href="…">`', nuxt: "", remix: '{ tagName: "link", rel: "alternate", hrefLang: "…", href: "…" }', fm: "" },
};

const BY_FRAMEWORK = { nextjs: "next-app", astro: "astro", sveltekit: "svelte", nuxt: "vue", remix: "remix", gatsby: "gatsby", hugo: "template", jekyll: "template", eleventy: "template", html: "html" };

/** The kind of file a page is written in: its own builder, else the framework's usual one. */
const kindOf = (page, site) => page?.builder ?? BY_FRAMEWORK[site.framework] ?? "html";
// A title, description, canonical or robots rule belongs to the page itself; social tags can sit in
// the file the page's metadata already comes from (a layout that covers every page under it).
const OWN = new Set(["title", "description", "canonical", "robots", "hreflang"]);
const fileOf = (page, topic = "") => (OWN.has(topic) ? page?.file ?? page?.metadataFile : page?.metadataFile ?? page?.file) ?? "the page's source file";

/** "Set X in the Y of file": how to set one head tag on one page. */
export function headFix(topic, page, site, value = "") {
  const t = TAGS[topic];
  const file = fileOf(page, topic);
  const what = value ? ` ${value}` : "";
  switch (kindOf(page, site)) {
    case "next-app":
      return `Set \`${t.next}\`${what} in the \`metadata\` export (or \`generateMetadata\`) of ${file}.`;
    case "next-pages":
      return `Add ${t.tag}${what} inside \`<Head>\` from next/head in ${file}.`;
    case "astro":
      return `Add ${t.tag}${what} to the \`<head>\` that ${file} renders (its layout, if it uses one).`;
    case "svelte":
      return `Add ${t.tag}${what} inside \`<svelte:head>\` in ${file}.`;
    case "vue":
      return t.nuxt ? `Set \`${t.nuxt}\`${what} with \`useSeoMeta()\` in ${file}.` : `Add ${t.tag}${what} with \`useHead({ link: […] })\` in ${file}.`;
    case "remix":
      return `Return ${t.remix}${what} from the \`meta\` export of ${file}.`;
    case "gatsby":
      return `Add ${t.tag}${what} to the \`Head\` export of ${file}.`;
    case "markdown":
      return t.fm ? `Add \`${t.fm}:\`${what} to the frontmatter of ${file}.` : `Add ${t.tag}${what} to the layout that renders ${file}.`;
    case "template":
      return t.fm ? `Add \`${t.fm}:\`${what} to the frontmatter of ${file}, or ${t.tag} to its layout's \`<head>\`.` : `Add ${t.tag}${what} to the \`<head>\` of the layout that renders ${file}.`;
    default:
      return `Add ${t.tag}${what} to the \`<head>\` of ${file}.`;
  }
}

/** Where the `<html lang>` attribute and the viewport tag live. */
export function shellFix(what, page, site) {
  const tag = what === "lang" ? '`lang="en"` (the page\'s language) on the `<html>` tag' : '`<meta name="viewport" content="width=device-width, initial-scale=1">`';
  switch (kindOf(page, site)) {
    case "next-app":
      return what === "lang" ? "Set `<html lang=\"en\">` (the site's language) in the root layout, app/layout.tsx." : "Remove the `viewport` export that drops `width=device-width` from the root layout; Next.js adds the tag by default.";
    case "next-pages":
      return what === "lang" ? "Set `i18n.defaultLocale` in next.config.js, or `<Html lang=\"en\">` in pages/_document.tsx." : `Add ${tag} inside \`<Head>\` in pages/_app.tsx.`;
    case "svelte":
      return `Put ${tag} in src/app.html.`;
    case "vue":
      return what === "lang" ? "Set `app.head.htmlAttrs.lang` in nuxt.config.ts." : "Set `app.head.viewport` in nuxt.config.ts.";
    case "remix":
      return `Put ${tag} in app/root.tsx.`;
    case "gatsby":
      return what === "lang" ? "Set `htmlAttributes.lang` with `setHtmlAttributes` in gatsby-ssr.js." : `Add ${tag} to the \`Head\` export of the page.`;
    case "astro":
    case "markdown":
    case "template":
      return `Put ${tag} in the layout that renders ${fileOf(page)}.`;
    default:
      return `Put ${tag} in ${fileOf(page)}.`;
  }
}

/** How this framework publishes a sitemap. */
export function sitemapFix(site) {
  switch (site.framework) {
    case "nextjs":
      return "Add app/sitemap.ts that returns every public URL with `lastModified` (pages router: the next-sitemap package, or a `pages/sitemap.xml.ts` route).";
    case "astro":
      return "Add the `@astrojs/sitemap` integration and set `site` in astro.config.mjs.";
    case "sveltekit":
      return "Add src/routes/sitemap.xml/+server.ts that lists every public URL.";
    case "nuxt":
      return "Add the `@nuxtjs/sitemap` module to nuxt.config.ts.";
    case "remix":
      return "Add a resource route, app/routes/sitemap[.]xml.tsx, that lists every public URL.";
    case "gatsby":
      return "Add `gatsby-plugin-sitemap` and set `siteMetadata.siteUrl` in gatsby-config.js.";
    case "hugo":
      return "Remove `sitemap` from `disableKinds` in the Hugo config; Hugo then writes sitemap.xml itself.";
    case "jekyll":
      return "Add the `jekyll-sitemap` plugin to _config.yml.";
    case "eleventy":
      return "Add a sitemap.njk template with `permalink: /sitemap.xml` that loops over `collections.all`.";
    default:
      return "Add a sitemap.xml next to index.html that lists every public URL with a `<lastmod>`.";
  }
}

/** Where robots.txt lives in this framework. */
export function robotsFile(site) {
  if (site.robots?.file) return site.robots.file;
  switch (site.framework) {
    case "nextjs":
      return "app/robots.ts";
    case "sveltekit":
    case "hugo":
    case "gatsby":
      return "static/robots.txt";
    case "astro":
    case "nuxt":
    case "remix":
      return "public/robots.txt";
    default:
      return "robots.txt in the site's root folder";
  }
}

/** Where a new public file (llms.txt) goes. */
export function publicFile(name, site) {
  const dir = { nextjs: "public/", astro: "public/", nuxt: "public/", remix: "public/", sveltekit: "static/", hugo: "static/", gatsby: "static/" }[site.framework] ?? "";
  return `${dir}${name}`;
}

/** How to add JSON-LD to a page in this framework. */
export function schemaFix(type, page, site) {
  const file = page?.file ?? "the page's source file";
  const tag = `a \`<script type="application/ld+json">\` with \`"@type": "${type}"\``;
  switch (kindOf(page, site)) {
    case "next-app":
    case "next-pages":
      return `Render ${tag} from ${file} (\`dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}\`).`;
    case "astro":
      return `Add ${tag} to ${file} (\`set:html={JSON.stringify(data)}\`).`;
    case "svelte":
      return `Add ${tag} inside \`<svelte:head>\` in ${file}.`;
    case "vue":
      return `Add it with \`useHead({ script: [{ type: "application/ld+json", innerHTML: JSON.stringify(data) }] })\` in ${file}, with \`"@type": "${type}"\`.`;
    case "remix":
      return `Return \`{ "script:ld+json": { "@type": "${type}", … } }\` from the \`meta\` export of ${file}.`;
    case "markdown":
    case "template":
      return `Add ${tag} to the layout that renders ${file}, filled from its frontmatter.`;
    default:
      return `Add ${tag} to ${file}.`;
  }
}

/** The image component this framework ships, as a phrase, or "". */
export function imageFix(site) {
  switch (site.imageComponent) {
    case "next/image":
      return "Use `<Image>` from next/image, which serves AVIF or WebP at the size the layout needs";
    case "astro:assets <Image>":
      return "Use `<Image>` from astro:assets, which converts and resizes at build time";
    case "gatsby-plugin-image":
      return "Use `<StaticImage>` or `<GatsbyImage>` from gatsby-plugin-image";
    case "<NuxtImg>":
      return "Use `<NuxtImg format=\"webp\">` from @nuxt/image";
    case "<enhanced:img>":
      return "Use `<enhanced:img>` from @sveltejs/enhanced-img";
    default:
      return "Export it as AVIF or WebP at the size it is shown (`<picture>` with a JPEG or PNG fallback if old browsers matter)";
  }
}

/** The link component and the place a broken link is fixed. */
export const linkWhere = (item, page) => (item.file ? `${item.file}${item.line ? `:${item.line}` : ""}` : page.file ? `the source of ${page.route} (${page.file})` : `the source of ${page.route}`);
