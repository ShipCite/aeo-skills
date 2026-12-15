# Changelog

## 0.3.0 (2026-12-15)

Technical SEO from your source code, checks on every pull request, setup for other coding agents, and the commands for a ShipCite account.

- The Claude Code marketplace is now called `shipcite-aeo`, so this free plugin and the hosted ShipCite plugin (`ShipCite/claude-code`) can both be installed. If you installed it from the marketplace before, run `/plugin marketplace remove shipcite`, then add and install it again.
- The plugin lives in `plugin/`, holding only the skill's Markdown and the manifest, so it can be listed in the Claude plugin directory. The install command is unchanged.
- The skill runs the published npm package at a pinned version (`npx -y shipcite@<version>`) instead of a bundled copy of the same code. `npm run check` fails when the pin and `package.json` differ.
- Repository scans skip every hidden folder instead of a fixed list.
- `audit [dir]`: a technical SEO audit of a repository, read from its source without building or running it. Finds the routes of Next.js (app and pages router), Astro, SvelteKit, Nuxt, Remix, Gatsby, Eleventy, Hugo, Jekyll, plain HTML and Markdown or MDX content folders, reads each page's title, description, canonical, robots rule, social tags, JSON-LD, hreflang, images and links (Next.js `metadata` and `generateMetadata` are evaluated statically and merged down the layouts), and checks them in nine groups: meta, sitemap, robots, schema, hreflang, images, links, performance (hints) and ai. Every finding has a stable id, the route, the file and line, and a one-sentence fix for the framework in use. A value only known at run time is reported as not checked, never as missing.
- What a theme or layout decides (a title taken from the first heading, a description from the site config) is listed as not checked for Markdown sites, not failed or passed.
- `audit --url http://localhost:3000` also crawls a running server (GET only, same host, robots.txt respected, `/api` never opened, `--exclude` for more), and a build folder (`out/`, `dist/`, `build/`, `_site/`, `.next/server/app`, `public/` for Hugo and Gatsby) is read when there is one. HTML overrides source for the same route and each finding says which it came from. A build older than the source files it was made from is not read unless `--stale-build` is given, and a crawl stops after eight requests in a row get no answer.
- `audit` scores 0–100 from the weights in `src/audit/score.mjs` (`WEIGHTS`), prints findings by severity then group with a "Fix these first" list, and exits 1 with `--fail-on fail|warn`. `--json` gives `{ version, framework, source, score, counts, checks, routes, skipped, fixFirst, notes }`; `auditRepo(root, options)` in `src/audit/index.mjs` returns the same for other commands.
- In a monorepo, `audit`, `links` and `ci` name the folder the site is in instead of auditing the root.
- `shipcite --version` prints the version, and an unknown command says so.
- `links [dir]`: the internal link graph on the same pages: orphans, pages more than 3 clicks from the home page, pages with fewer than 2 inbound links (commercial pages first), broken internal links with file and line, and the anchor text each page receives. `--suggest` lists sentences that name another page (its title, H1 or slug words) without linking to it, with file, line and anchor, by rules alone. `--page /pricing` narrows to one target. `linkGraph(pages)` and `suggestLinks(pages, target)` are exported from `src/links.mjs`.
- The skill routes technical SEO and internal-linking requests to the two commands (`references/technical.md`, `references/links.md`).
- `ci [dir]`: SEO checks for a pull request. Runs the audit on the working tree and on the base commit and reports only what the change introduced or fixed, by finding identity (check, route, target); findings that were already there never fail. The base is `--base <ref>`, else `origin/$GITHUB_BASE_REF`, else the merge-base with `origin/HEAD`, else `HEAD~1`, checked out in a temporary git worktree that is always removed; the working tree is never touched. `--fail-on fail|warn`, `--only`, `--max-pages` (pages of changed files are always read), `--json`, and `--markdown` for a pull-request comment that is also appended to `$GITHUB_STEP_SUMMARY`. Exit 0, 1 (the change introduces a finding at or above `--fail-on`) or 2 (could not run); without git or the base commit it prints the plain audit and exits 0.
- `action.yml`: a composite GitHub Action (`uses: ShipCite/aeo-skills@v0`) that runs `ci` and keeps one comment on the pull request up to date. Inputs `fail-on`, `only`, `working-directory`, `comment`, `version`.
- `init`: sets up Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot and Windsurf in the project, each in its documented format, from the one skill. Detects the agents in use, prints the plan, writes after `--yes` or a yes at a terminal; sections in shared files are replaced between markers, files it did not write need `--force`. `--cloud` adds the hosted MCP server to each client's project config with no key in any file (`--auth key` names `SHIPCITE_API_KEY` instead).
- `guide [name]`: prints a playbook of the skill, for agents that were given the short instructions. `npm run build` now also cuts those instructions (`src/init/instructions.md`) from SKILL.md, and `npm run check` fails when they are stale.
- For ShipCite workspaces: `connect` (browser sign-in with PKCE over a loopback redirect, or an API key from stdin; `--status`), `disconnect`, `next`, `brief`, `draft-check`, `register`, `status`, `lift --cloud` and the generic `cloud --list` / `cloud <tool> --arg name=value`. Tools are read from the API at run time; a tool that changes something asks first. The sign-in is stored in the user's config folder with mode 0600, never in the repository, and `SHIPCITE_API_KEY` takes precedence. `SHIPCITE_API_URL` points the commands at another server. Plain `lift` and `check` are unchanged.
- The closing line about ShipCite in the free commands now says what the hosted product adds to that command, is not printed in CI, and `SHIPCITE_QUIET=1` turns it off.
- The skill routes CI, agent setup and account requests (`references/ci.md`, `references/cloud.md`).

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
