# Technical SEO audit

`shipcite audit` reads the repository the way a search engine reads the site it builds: every route, its title, description, canonical, robots rule, social tags, JSON-LD, hreflang, images and links, plus the sitemap and robots.txt. It runs nothing, builds nothing and needs no network. Each finding names the route, the file and line, and the fix for the framework in use.

```bash
shipcite audit                                  # the repository in the current folder
shipcite audit --url http://localhost:3000      # also read the HTML a running dev or preview server returns
shipcite audit --only meta,links --fail-on fail # some groups; exit 1 when a check fails (for CI)
```

Run it when the user asks about technical SEO, meta tags, the sitemap, schema, hreflang, broken links, or "is my site OK for Google", and before shipping a batch of new pages. `--json` gives `{ version, framework, source, score, counts, checks, routes, skipped, fixFirst, notes }`; each check is `{ id, group, status, route, file, line, detail, fix, source }`, and `id` plus `route` (plus `target` for a link or an image) identify a finding from one run to the next.

## Two sources, and which one you are looking at

- **Source** (always): routes from the framework's own files (Next.js app and pages router, Astro, SvelteKit, Nuxt, Remix, Gatsby, Eleventy, Hugo, Jekyll, plain HTML, Markdown and MDX content folders), and each page's head read from the code: `metadata` and `generateMetadata` merged down the layouts, `<Head>`, `<svelte:head>`, `useSeoMeta`, `meta` exports, frontmatter.
- **HTML** (when there is some): a build folder (`out/`, `dist/`, `build/`, `_site/`, `public/` for Hugo and Gatsby, `.next/server/app`) or the server given with `--url`, crawled from the sitemap and internal links on the same host, at most `--max-pages` (200), GET only, robots.txt respected, `/api` never opened. `--exclude /app,/admin` keeps it out of more. A dev server compiles each page on first request: on a large site use `--concurrency 2` and a longer `--timeout`, and the crawl stops by itself when the server stops answering.

A build folder older than the source files is not read (a note says so, and `--stale-build` reads it anyway): its HTML describes a site the code no longer builds. HTML wins over source for the same route. The first line says which were read, and every finding carries `source: "static"` or `"rendered"`. Never build the site yourself to get HTML: use what is there, or ask the user to start their dev server.

**What the source cannot show is left out, not guessed.** A title that comes from a database, hreflang built in a loop, a page whose text is fetched: those checks are listed under "Not run" with the reason. A finding from source alone means the value is missing everywhere the code could set it. If "Not run" covers what the user asked about, say so and offer the `--url` run.

## Reading it

Lead with the score and the failures, in plain words, with the file to open. Then the warnings worth the user's time. Skip the passes.

- **meta**: missing or repeated titles and descriptions are the ones that cost clicks. A repeated title usually means a page has no metadata of its own and inherits the layout's. Lengths are warnings: Google cuts titles near 580 pixels and descriptions near 160 characters.
- **sitemap**: a sitemap URL with no route (`url-no-route`) sends crawlers to a 404; an indexable page missing from the sitemap is found later or not at all. A `noindex` page in the sitemap tells crawlers two opposite things.
- **robots**: `disallow-all` is the one that takes a site out of search. Blocking AI *search* crawlers fails; blocking training crawlers is the owner's choice and is never flagged. A missing llms.txt is a low-weight warning: Google ignores the file.
- **schema**: JSON-LD that does not parse is read by nobody. Required properties follow what the type needs to be used at all; recommended ones are warnings. Ratings and reviews are never asked for: a site has real ones or must not mark any up.
- **hreflang**: pairs must point back at each other, each page lists itself, and codes are language then region (`en-GB`, never `en_GB` or `en-UK`).
- **images**: `alt` missing is a failure (`alt=""` is correct for decoration); missing width and height cause layout shift; files over 300 KB are listed once each.
- **links**: a broken internal link is a failure with its file and line. Redirected links, empty hrefs, links with no text and "click here" anchors are warnings.
- **performance**: hints only, read from the code: a script that blocks rendering, a lazy-loaded first image, `"use client"` on a whole Next.js page, many font files. They are labelled "Hint:" and never fail.
- **ai**: a page whose server HTML is an empty app shell fails, because most AI crawlers do not run JavaScript. Posts are checked for a visible date, a question among the subheadings, a direct answer under the H1, links to outside sources, and FAQPage markup where there is an FAQ.

## Fixing it

Fix every `fail` in the repository, one finding at a time, in the file the finding names. Then run the audit again and show that the finding is gone. Warnings: fix the ones the user picks. Never edit build output (`out/`, `dist/`, `.next/`, `_site/`, `public/` in Hugo or Gatsby): a finding read from HTML still names the source file to change. Ask before writing, as for every change.

| Framework | Title, description, canonical, robots, social tags | Sitemap and robots.txt | JSON-LD |
|---|---|---|---|
| Next.js (app router) | `metadata` or `generateMetadata` in the route's `page.tsx`; site-wide defaults, `metadataBase` and the title template in `app/layout.tsx`; `alternates.canonical` and `alternates.languages` for canonical and hreflang | `app/sitemap.ts`, `app/robots.ts` | A `<script type="application/ld+json">` rendered by the page, from `JSON.stringify(data)` |
| Next.js (pages router) | `<Head>` from `next/head` in the page; `<Html lang>` in `pages/_document.tsx` | `public/sitemap.xml` or `next-sitemap.config.js`, `public/robots.txt` | The same script inside `<Head>` |
| Astro | The `<head>` of the layout the page uses, fed by props or frontmatter | `@astrojs/sitemap` with `site` set in `astro.config.*`, `public/robots.txt` | `<script type="application/ld+json" set:html={JSON.stringify(data)} />` |
| SvelteKit | `<svelte:head>` in `+page.svelte`; `lang` in `src/app.html` | `src/routes/sitemap.xml/+server.ts`, `static/robots.txt` | `{@html}` of the script tag inside `<svelte:head>` |
| Nuxt | `useSeoMeta()` and `useHead()` in the page; defaults in `nuxt.config.ts` (`app.head`) | `@nuxtjs/sitemap`, `public/robots.txt` | `useHead({ script: [{ type: "application/ld+json", innerHTML }] })` |
| Remix | The route's `meta` export; `<html lang>` in `app/root.tsx` | A `sitemap[.]xml.tsx` resource route, `public/robots.txt` | A `"script:ld+json"` entry returned from `meta` |
| Gatsby | The page's `Head` export | `gatsby-plugin-sitemap`, `static/robots.txt` | A script tag in `Head` |
| Eleventy, Hugo, Jekyll | Frontmatter (`title`, `description`) and the base layout's `<head>` | The generator's sitemap template or plugin; `robots.txt` in the input or `static/` folder | The base layout, filled from frontmatter |
| Plain HTML | The `<head>` of the file | `sitemap.xml` and `robots.txt` next to `index.html` | A script tag in the `<head>` |

Images: add `alt`, `width` and `height` where the finding points; in Next.js prefer `next/image` (and `priority` on the first image of a page), in Astro `<Image>` from `astro:assets`. Broken links: fix the href at the line given, or restore the page; when a route was renamed, add a redirect as well.

## The score

100 minus what the findings cost. Each check has a weight (`WEIGHTS` in `src/audit/score.mjs`). A failing check loses its weight and a warning half of it, multiplied by the share of indexable pages it touches, never less than half: one broken link on a 200-page site still costs half the weight of the check. A site-wide finding (no sitemap) costs the full amount. Checks that did not run are left out of the total, so a source-only run is scored on what it could see. "Fix these first" lists the three checks that cost the most.

| Group | Checks and their weights |
|---|---|
| meta | `title.missing` 12, `title.duplicate` 6, `title.length` 3, `description.missing` 8, `description.duplicate` 4, `description.length` 2, `canonical.missing` 4, `canonical.offsite` 6, `canonical.broken` 6, `lang.missing` 2, `viewport.missing` 6, `noindex.in-sitemap` 4, `og-image.missing` 2, `og-image.relative` 2, `og.missing` 2, `twitter-card.missing` 1 |
| sitemap | `missing` 10, `route-missing` 4, `url-no-route` 6, `lastmod.missing` 2, `not-in-robots` 2 |
| robots | `missing` 2, `parse` 2, `disallow-all` 16, `ai-crawler-blocked` 8, `llms-txt.missing` 1 |
| schema | `parse-error` 6, `required` 6, `recommended` 2, `home.missing-org` 4, `post.missing-article` 2 |
| hreflang | `invalid-code` 4, `no-self` 2, `no-x-default` 1, `not-reciprocal` 4, `noindex` 2 |
| images | `alt.missing` 6, `dimensions.missing` 4, `large-file` 2, `format` 2 |
| links | `broken` 12, `redirect` 2, `empty-href` 2, `no-text` 3, `generic-anchor` 1 |
| performance | `blocking-script` 2, `font-files` 1, `font-display` 1, `use-client-page` 2, `hero-image` 2, `lazy-loading` 1 |
| ai | `client-rendered` 10, `post.no-date` 2, `post.no-question-heading` 2, `no-direct-answer` 3, `no-citations` 2, `faq-no-schema` 2 |

The score ranks this site's own problems. It is not a ranking factor and not comparable between sites: report the findings, and use the score to show the change between two runs.

## What the audit cannot know

- **Core Web Vitals.** The performance group reads code and gives hints. Real LCP, INP and CLS come from field data: PageSpeed Insights (the "Discover what your real users are experiencing" section) or Search Console → Core Web Vitals.
- **Whether Google indexed a page.** The audit says a page can be indexed, not that it is. Search Console → Pages and URL Inspection say what happened.
- **Rankings, clicks and backlinks.** Use `references/search-console.md` for the first two.
- **Values set at run time** when only the source was read (see "Not run"), redirects configured at the host or CDN, and pages a crawl was capped before reaching (`--max-pages`).
- **Routes created at build time** in Hugo, Jekyll, Eleventy and Gatsby's `createPages`: from source alone, links are not called broken there. A build folder or `--url` settles it.
