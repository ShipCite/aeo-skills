# Changelog

## Unreleased

- The Claude Code marketplace is now called `shipcite-aeo`, so this free plugin and the hosted ShipCite plugin (`ShipCite/claude-code`) can both be installed. If you installed it from the marketplace before, run `/plugin marketplace remove shipcite`, then add and install it again.
- The plugin lives in `plugin/`, holding only the skill's Markdown and the manifest, so it can be listed in the Claude plugin directory. The install command is unchanged.
- The skill runs the published npm package at a pinned version (`npx -y shipcite@0.2.0`) instead of a bundled copy of the same code. `npm run check` fails when the pin and `package.json` differ.
- Repository scans skip every hidden folder instead of a fixed list.

## 0.2.0 (2026-12-13)

One command, `/shipcite`, replaces the four separate skills and runs the whole loop: find out who AI recommends, fix it in the repository, measure it.

- `ask`: asks Claude the buyer questions the way a person would (empty folder, customizations off, web search only) on the user's own Claude Code sign-in, and keeps each answer's searches, the pages they returned and the pages it cites.
- `ask --samples 2` asks every question more than once; the report shows per product the questions it was named in every time, only sometimes, or never.
- `score` and `report.md`: which products each answer names, first, and at what position; which sites are cited; the questions where a competitor is named and you are not, with the sources those answers used; names that look like untracked competitors.
- `paste-pack`: the same questions for ChatGPT, Perplexity, Gemini, Google AI Mode, Copilot and Grok, with their pasted answers folded into the same report.
- `site` and `gaps`: a site's own words and its sitemap pages by type; the page types competitors publish and you do not, their pages about you, the products they compare with, their integration and use-case pages.
- `compare` and `lift`: how answers moved between runs, and Search Console clicks on changed pages against the pages you did not change.
- The crawler check, llms.txt generator, repository post writer and Search Console opportunities are unchanged and now run as `check`, `llms-txt`, `repo-post` and `gsc`.
- Language folders are recognised by real language codes only, so `/vs/` pages are no longer skipped as a translation.

## 0.1.0 (2026-12-12)

First release.

- `ai-crawler-check`: robots.txt access for 15 AI crawlers (RFC 9309 matching), sitemap, homepage status and redirects, noindex, canonical, text in the server HTML, title and description, H1, brand in the opening text, last-modified signal, and JSON-LD (Organization, SoftwareApplication or Product with price, FAQPage). Scores 0–100 and prints a robots.txt group that lets blocked AI search crawlers in while keeping the site's other rules.
- `llms-txt`: an llms.txt from the homepage and sitemap, with each page's own title and description.
- `write-post`: detects how a repository publishes posts and its content rules, and checks a new post against both.
- `gsc-opportunities`: Search Console searches one change away from more clicks, from the Performance export or API rows.
- `npx shipcite`: the same tools from any terminal.
