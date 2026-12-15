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

**Cursor, Codex, OpenCode, Windsurf and other agents** (anything that reads `SKILL.md`):

```bash
npx skills add ShipCite/aeo-skills
```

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
| `llms-txt <domain>` | An llms.txt from the site's own pages, no AI-written summaries |
| `repo-post detect` / `check <file>` | How your repository publishes posts (framework, folder, format, fields, URL, your content rules) and whether a new post matches |
| `compare [run run]` | How the answers moved between two runs |
| `lift --before a.csv --after b.csv` | Clicks on the pages you changed against the pages you did not change |

Everything is saved in `.shipcite/` in your project: the config, every answer with its searches and sources, `report.md` per run, the plan and the log of shipped changes. Plain JSON and Markdown you can read, diff and commit.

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

**Do I need an API key or an account?** No. The checks fetch public pages, the answers use your Claude Code sign-in, and Search Console data is a file you export.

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
