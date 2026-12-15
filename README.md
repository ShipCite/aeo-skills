<h1 align="center">/shipcite</h1>

<p align="center">
  <strong>Find out who AI recommends instead of you. Fix it in your code. Measure it.</strong><br/>
  One command for Claude Code. Free, no API keys, no account.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#we-ran-it-on-ourselves-first">Our own result</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#seo-checks-on-every-pull-request">CI</a> ·
  <a href="#how-the-answers-are-collected">How answers are collected</a> ·
  <a href="#faq">FAQ</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/API_keys-none-FFC629?style=flat-square" alt="No API keys" />
  <img src="https://img.shields.io/badge/dependencies-none-111111?style=flat-square" alt="No dependencies" />
  <a href="https://agentskills.io"><img src="https://img.shields.io/badge/spec-SKILL.md-111111?style=flat-square" alt="Agent Skills" /></a>
</p>

<p align="center">
  <img src="assets/demo.svg" width="860" alt="/shipcite on shipcite.com: Claude named ShipCite in 0 of 5 buyer answers and three competitors in 4 of 5 each; the answers cited 55 sites, none of them shipcite.com; competitors publish integration, customer story, feature and use case pages that ShipCite does not." />
  <br/><sub>Our own run on 13 December 2026, competitor names removed.</sub>
</p>

```bash
claude plugin install shipcite --marketplace ShipCite/aeo-skills
```

Then, inside your site's repository:

```text
/shipcite
```

## What it does

Buyers ask ChatGPT, Claude and Perplexity which product to use. `/shipcite` asks the same questions, shows you who gets named and why, then changes your site so you can win them.

**1. Find out.** It reads your site, drafts the questions your buyers ask and the competitors you lose to (you correct both), then:

- asks Claude every question the way a person would, with web search, and records which products each answer names, in what order, and which pages it cites;
- checks whether the crawlers behind ChatGPT, Perplexity, Claude and Google AI can read your site;
- reads your competitors' sitemaps and lists the pages they publish that you do not: comparison and alternatives pages, integration and use-case pages, and their pages that compare themselves with you.

**2. Fix it.** It reads the pages the answers cited when they picked a competitor, works out what those pages say that yours do not, and writes a ranked plan with the evidence for each move. Then, one move at a time and only after you say yes, it makes the change in your repository: comparison and alternatives pages, posts in your blog's exact format (checked against your own CLAUDE.md or style guide), robots.txt, structured data, llms.txt. It opens a pull request when you ask, never on your default branch.

**3. Measure it.** Run it again after the change is live and it compares the answers. For Google, it compares clicks on the pages you changed with the pages you did not change, so a seasonal dip or a Google update is not counted as your result.

## We ran it on ourselves first

ShipCite sells AI visibility, so we asked Claude five questions our buyers ask, on 13 December 2026:

| Product | Named in | First in | Site cited |
|---|---|---|---|
| Three best-known AI visibility trackers | 4 of 5 each | 1–2 each | 0–1 |
| **ShipCite** | **0 of 5** | 0 | 0 |

Zero. And not because AI could not read us: the crawler check scored shipcite.com 100/100. The five answers cited 55 different sites; not one was shipcite.com. `gaps` showed the trackers publish integration, customer-story, feature and use-case pages; we had none of those. That is the plan we are working through with `/shipcite`, and we will publish the next run here, whatever it says.

## Install

**Claude Code** (one line, every project):

```bash
claude plugin install shipcite --marketplace ShipCite/aeo-skills
```

Or from inside Claude Code: `/plugin marketplace add ShipCite/aeo-skills`, then `/plugin install shipcite@shipcite-aeo`. Start a new session (or `/reload-plugins`) and type `/shipcite` (`/shipcite:shipcite` if another skill already has that name), or just ask: *"Why does ChatGPT recommend our competitors?"*

**Codex, Cursor, Gemini CLI, GitHub Copilot, Windsurf** (one command, in your site's repository):

```bash
npx shipcite init
```

It finds the agents the project uses, prints every file it would write, and writes them after you say yes (see [Set up any coding agent](#set-up-any-coding-agent)). Any other agent that reads `SKILL.md`: `npx skills add ShipCite/aeo-skills`.

The automatic answers need Claude Code installed and signed in. Without it, `paste-pack` gives you the questions to ask any engine by hand.

**Any terminal** (the same commands, no agent):

```bash
npx shipcite check yoursite.com
npx shipcite gaps yoursite.com competitor.com other-competitor.com
```

## Commands

`/shipcite` runs these for you. They also work on their own with `npx shipcite <command>`; add `--help` for options and `--json` for machine-readable output.

| Command | What it does |
|---|---|
| `site <domain>` | What the site says about itself (title, opening text, prices as text, structured data) and its sitemap pages by type |
| `gaps <you> <competitor>…` | The page types competitors have and you do not, their pages about you, the products they compare with, their integration and use-case pages |
| `ask` | Asks Claude the buyer questions in `.shipcite/config.json` and scores who is named, first and cited. `--samples 2` asks each question twice and shows which results hold |
| `paste-pack` | The same questions to paste into ChatGPT, Perplexity, Gemini, Google AI Mode, Copilot or Grok; their answers fold into the same report |
| `score [run]` | Scores a run again after you add a competitor or paste answers |
| `check <domain>` | Whether 15 AI crawlers can read the site: robots.txt (RFC 9309), sitemap, noindex, text in the server HTML, structured data. Scores 0–100 and writes the robots.txt fix |
| `gsc <Queries.csv>` | Google searches one change away from more clicks, from a Search Console export |
| `audit [dir]` | A technical SEO audit of the repository, read from the source without building it: titles, descriptions, canonicals, sitemap, robots.txt, JSON-LD, hreflang, images, links. Scores 0–100 and names the file, line and fix for each finding. `--url http://localhost:3000` also reads the HTML your dev server returns; `--fail-on fail` exits 1 for CI |
| `links [dir]` | The internal link graph: orphan pages, pages more than 3 clicks deep, pages with fewer than 2 inbound links (pricing and comparison pages first), broken links with file and line. `--suggest` finds sentences that name another page without linking to it |
| `llms-txt <domain>` | An llms.txt from the site's own pages, no AI-written summaries |
| `repo-post detect` / `check <file>` | How your repository publishes posts (framework, folder, format, fields, URL, your content rules) and whether a new post matches |
| `compare [run run]` | How the answers moved between two runs |
| `lift --before a.csv --after b.csv` | Clicks on the pages you changed against the pages you did not change |
| `ci [dir]` | What a change did to the site's SEO: the audit on the working tree and on the base commit, and only what the change introduced or fixed. Exits 1 on a new failure, never on an old one. `--markdown` prints a pull-request comment |
| `init` | Teaches Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot and Windsurf these commands, each in its own format. Prints the plan first; `--cloud` adds the hosted MCP server |
| `guide [name]` | Prints one of the playbooks the skill follows, for agents set up with `init` |

`audit` and `links` read the repository itself, so they work before anything is deployed. On the small Next.js site in `test/fixtures/next-app` (trimmed):

```text
$ npx shipcite audit
Technical SEO audit: Next.js (app router), 9 pages (source only)
Score 89/100: 4 checks failing, 9 with warnings, 35 passed, 9 not run

[FAIL] sitemap.url-no-route (1)  Every sitemap URL is a page of the site
       /old-page  app/sitemap.ts
         The sitemap lists /old-page, which is not a route of this site.
       Fix: Remove /old-page from app/sitemap.ts, or restore the page.

[FAIL] links.broken (1)  Every internal link leads to a page
       /features  app/(marketing)/features/page.tsx:13
         Link to /pricng ("See what it costs") leads to no route of this site.
       Fix: Fix the href at app/(marketing)/features/page.tsx:13, or restore the page.

[WARN] meta.title.duplicate (2)  No two indexable pages share a title
       /  app/page.tsx
         Same title as /about: "Acme: invoices for freelancers".
       …

Not run:
  ai.client-rendered: needs real HTML: pass --url, or build the site first

Fix these first
[1] links.broken (1 finding, 3.2 off the score): Fix the href at app/(marketing)/features/page.tsx:13, or restore the page.
```

And on the Astro site in `test/fixtures/astro` (trimmed):

```text
$ npx shipcite links --suggest
Internal links: Astro, 5 pages, 20 internal links (source only)

Fewer than 2 inbound links (commercial pages first): 1
    /blog/cold-water-shock  linked only from /blog  src/pages/blog/cold-water-shock.md

Broken internal links: 1
    / → /contact  "Contact"  src/pages/index.astro:8

Suggested links: 1
  to /blog/cold-water-shock
    from /blog/reading-a-tide-table  src/pages/blog/reading-a-tide-table.md:16
      "If the sea is under twelve degrees, read about cold water shock before you get in."
      anchor: "cold water shock"
```

A value the source only sets at run time is listed as not checked, never reported as missing; the audit cannot see real Core Web Vitals or whether Google indexed a page.

Everything is saved in `.shipcite/` in your project: the config, every answer with its searches and sources, `report.md` per run, the plan and the log of shipped changes. Plain JSON and Markdown you can read, diff and commit.

## SEO checks on every pull request

`shipcite ci` runs the audit twice, on your change and on the commit it branches from, and reports the difference. A site with forty old findings does not fail: only a problem the change introduces does.

```yaml
# .github/workflows/seo.yml
name: SEO check
on: pull_request

permissions:
  contents: read
  pull-requests: write   # to post the comment; drop it and set comment: "false" for the job summary only

jobs:
  seo:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: ShipCite/aeo-skills@v0
        with:
          fail-on: fail              # or "warn" to fail on new warnings too
          # only: links,meta,schema  # some check groups; default is all
          # working-directory: apps/web
          # comment: "false"
          # version: "1.2.3"         # pin the shipcite npm version; default is latest
```

The action sets up Node, fetches the base branch's tip, runs `npx shipcite ci --markdown`, and keeps one comment on the pull request up to date (it also writes the job summary). No API key, no account, no build of your site. A pull request from a fork gets a read-only token from GitHub, so there the result is in the job summary and the comment is skipped.

On the Next.js fixture, after a change that fixes one broken link and adds a page with another (trimmed):

```text
$ npx shipcite ci --base HEAD
SEO check against HEAD (809c126): 2 new failures, 1 new warning, 2 fixed
Score 89 → 89. 16 findings were already there and do not count.

New
[FAIL] images.alt.missing  /about  app/about/page.tsx:3
       Image /team.png has no `alt` attribute.
       Fix: Add `alt` text that says what the image shows at app/about/page.tsx:3 (`alt=""` if it is decoration).
[FAIL] links.broken  /about  app/about/page.tsx:3
       Link to /nowhere ("our story") leads to no route of this site.
       Fix: Fix the href at app/about/page.tsx:3, or restore the page.

Fixed
       links.broken  /features  app/(marketing)/features/page.tsx:13

Changed pages checked: /about (3 new findings), /features (nothing new)

Failed: the change adds 2 findings at or above "fail".
```

How it works, so you can trust it in a pipeline:

- **The base commit** is `--base <ref>` when given; else `origin/$GITHUB_BASE_REF` (a pull request in GitHub Actions), else the merge-base with `origin/HEAD`, else `HEAD~1`. It is checked out in a temporary `git worktree` that is removed afterwards, also when the run fails. Your working tree, index and branch are never touched; nothing is stashed, checked out or fetched.
- **Findings are compared by identity** (check, route and target), not by wording, and both sides are read from source alone, so a build folder on one side cannot skew it. A warning that becomes a failure counts as new.
- **A new or changed post or page is always read**, even on a site larger than `--max-pages`.
- **Exit status**: 0 nothing new at or above `--fail-on`, 1 the change introduces such a finding, 2 it could not run (bad arguments, no site in the folder). Without git, or when the base commit is not there, it says "not compared", prints the plain audit and exits 0.
- `--json` gives `{ version, compared, base, score: { before, after }, failed, counts, new, fixed, changedPages, notes }`. In any other CI system: fetch the target branch, then `npx -y shipcite ci --base origin/main`.

## Set up any coding agent

`shipcite init` writes the instructions each agent reads, in that agent's own documented format, from one source (the skill in `plugin/skills/shipcite/`):

| Agent | What `init` writes | Format documented at |
|---|---|---|
| Claude Code | `.claude/skills/shipcite/` (the skill, used as `/shipcite`) | [code.claude.com/docs/en/skills](https://code.claude.com/docs/en/skills) |
| Codex | `.agents/skills/shipcite/` and a section of `AGENTS.md` | [developers.openai.com/codex/skills](https://developers.openai.com/codex/skills), [agents-md](https://developers.openai.com/codex/guides/agents-md) |
| Gemini CLI | `.agents/skills/shipcite/` (shared with Codex) | [geminicli.com/docs/cli/skills](https://geminicli.com/docs/cli/skills/) |
| Cursor | `.cursor/rules/shipcite.mdc`, applied when relevant | [cursor.com/docs/context/rules](https://cursor.com/docs/context/rules) |
| GitHub Copilot | a section of `.github/copilot-instructions.md` | [docs.github.com: repository instructions](https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions) |
| Windsurf | `.windsurf/rules/shipcite.md`, applied when relevant | [docs.windsurf.com: rules](https://docs.windsurf.com/windsurf/cascade/memories) |

```bash
npx shipcite init                    # the agents found in this repository, else on this machine
npx shipcite init --agent cursor,codex
npx shipcite init --agent all --dry-run
```

It prints exactly what it will create or change, then asks. Without a terminal (an agent or a script runs it) it writes nothing unless you pass `--yes`. Sections in files you share with other tools (`AGENTS.md`, `copilot-instructions.md`) sit between `shipcite:begin` and `shipcite:end` markers and are replaced in place when you run it again; everything outside them is yours. A file `init` did not write is never overwritten without `--force`.

`--cloud` also adds the hosted ShipCite MCP server (`https://shipcite.com/api/mcp`) to each agent's project config: `.mcp.json` for Claude Code ([docs](https://code.claude.com/docs/en/mcp)) and VS Code Copilot ([docs](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)), `.cursor/mcp.json` ([docs](https://cursor.com/docs/context/mcp)), `.codex/config.toml` ([docs](https://developers.openai.com/codex/mcp)) and `.gemini/settings.json` ([docs](https://geminicli.com/docs/tools/mcp-server/)). You sign in from the agent, and it prints that one step for each. No key is written to any file; with `--auth key` the config names the `SHIPCITE_API_KEY` environment variable instead. Windsurf's documentation does not give the format for a remote server, so `init` leaves that one to its MCP settings and says so.

## With a ShipCite account

Everything above is free and needs no account. If you have a [ShipCite](https://shipcite.com/?utm_source=github&utm_medium=readme&utm_campaign=cloud) workspace, the same CLI works from its data: what to do next from six engines checked weekly, a brief with your verified facts and the pages AI cites, and a measured result for each pull request.

```bash
npx shipcite connect                 # sign in with the browser; or: pbpaste | npx shipcite connect --key -
npx shipcite next                    # what to do now, best first
npx shipcite brief <post id>         # everything needed to write one post in this repository
npx shipcite draft-check post.md --post <post id>
npx shipcite register https://github.com/you/site/pull/42 --post <post id>
npx shipcite status                  # checks, merged, live, measuring
npx shipcite lift --cloud            # the verdict with its interval, and a chart
```

| Command | What it does |
|---|---|
| `connect` | Browser sign-in (OAuth with PKCE, returning to `127.0.0.1`), or an API key from stdin. `--status` shows the workspace, plan and sites. `disconnect` deletes it |
| `next` | The moves ShipCite ranks highest for the site, each with its reason and the command that does it |
| `brief [post id]` | The questions a post must answer, the pages AI cites for them, your verified facts, the repository's folder, format, template post and rules |
| `draft-check <file>` | The draft against the facts, unresolved `[verify: …]` markers and the repository's own content rules. Exits 1 when it has errors |
| `register <pull request URL>` | Hands the pull request to ShipCite, which follows its checks, sees the merge, loads the page once it is live and starts the measurement. Asks first |
| `status` | Where each shipped change is |
| `lift --cloud [id]` | Search clicks against a control group, with the 95% interval, the AI answer rates and a chart link. Plain `lift` stays the local measurement |
| `cloud --list`, `cloud <tool>` | Every other tool of the workspace, read from the API when you run it. A tool that changes something asks first (`--yes` in scripts) |

- **Where the sign-in is kept:** `~/.config/shipcite/config.json` (`$XDG_CONFIG_HOME`, or `%APPDATA%` on Windows), readable by you alone, never in the repository, and shown only as its last four characters. `SHIPCITE_API_KEY` in the environment is used first, which is how CI does it.
- **Nothing merges or publishes on its own.** `register` tells ShipCite about a pull request; a person merges it.
- **Exit status:** 0 done, 1 the tool refused (it says why), 2 a wrong call or a confirmation is needed, 3 not connected, 4 the workspace has no active plan (it prints ShipCite's own link to start one), 5 try again later.
- The free commands end with at most one line about ShipCite. `SHIPCITE_QUIET=1` turns it off; it is never printed with `--json` or in CI.

## How the answers are collected

- `ask` runs Claude Code in print mode from an empty temporary folder, with all customizations off (no CLAUDE.md, skills, plugins or MCP servers), a plain chat-assistant system prompt and web search as its only tool. It is close to asking Claude in a chat app with search on, not identical.
- It uses your own Claude Code sign-in, so it counts toward your usage. The command prints the API-price equivalent: about $0.10 a question.
- Each answer keeps the searches Claude ran, every page those searches returned ("read") and every page the answer cites. That is how the report can say which sources an answer relied on when it picked a competitor.
- Products are matched by name as you write them (case-sensitive, so a product called "Plain" is not found in "plain text") and by domain in any case.
- AI answers vary from one asking to the next. On ten questions, one answer flipping is noise. `ask --samples 2` asks every question twice and the report shows, per product, the questions it was named in every time, only sometimes, or never.

## What it does not do

- It does not ask ChatGPT, Perplexity or Gemini automatically. That needs their APIs and keys; paste their answers in with `paste-pack`.
- It does not post, publish, deploy or email anyone. Outreach to the sites AI cites is listed for you to do.
- It never invents facts for your pages. A claim it cannot source gets a `[verify: …]` marker and the post check fails until you resolve it.

## FAQ

**Do I need an API key or an account?** No. The checks fetch public pages, the answers use your Claude Code sign-in, and Search Console data is a file you export. Only the commands under [With a ShipCite account](#with-a-shipcite-account) talk to ShipCite.

**Does blocking GPTBot keep me out of ChatGPT?** No. GPTBot collects training data. ChatGPT search reads pages through OAI-SearchBot and ChatGPT-User. The check scores the search and live-answer crawlers and only reports the training ones, because blocking training is a legitimate choice.

**Is llms.txt worth it?** It is optional, Google ignores it, and no major AI search engine has said it requires one. It is cheap to publish, so the plan puts it last.

**How is the Google lift worked out?** Clicks on the changed pages after the change, against their clicks before scaled by how much the pages you did not change moved. Pages with too few clicks are shown but not called.

**Will it push to my repository?** Only when you say so, on a new branch, through a pull request you review.

## Built by ShipCite

[ShipCite](https://shipcite.com/?utm_source=github&utm_medium=readme&utm_campaign=aeo-skills) runs this loop every week across ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and Grok, opens the pull requests in your repository or CMS with approval and undo, and proves each change against a control group of pages you did not change.

Free tools on the web: [AI crawler checker](https://shipcite.com/tools/ai-crawler-checker?utm_source=github&utm_medium=readme&utm_campaign=aeo-skills) · [llms.txt generator](https://shipcite.com/tools/llms-txt-generator?utm_source=github&utm_medium=readme&utm_campaign=aeo-skills) · [Free AI visibility audit](https://shipcite.com/audit?utm_source=github&utm_medium=readme&utm_campaign=aeo-skills)

## Contributing

Issues and pull requests are welcome: a question set that gives odd results, a site whose pages `gaps` misreads, a framework `repo-post` gets wrong. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
