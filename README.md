<h1 align="center">AEO skills for Claude Code</h1>

<p align="center">
  <strong>Four free skills that get your site read, cited and clicked by ChatGPT, Perplexity, Claude, Google AI and Copilot.<br/>Each one ends in a change in your repository, not a PDF.</strong>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#the-skills">Skills</a> ·
  <a href="#run-it-without-claude-code">CLI</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="https://shipcite.com/?utm_source=github&utm_medium=readme&utm_campaign=aeo-skills">ShipCite</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/API_keys-none-FFC629?style=flat-square" alt="No API keys" />
  <img src="https://img.shields.io/badge/dependencies-none-111111?style=flat-square" alt="No dependencies" />
  <a href="https://agentskills.io"><img src="https://img.shields.io/badge/spec-SKILL.md-111111?style=flat-square" alt="Agent Skills" /></a>
</p>

```bash
npx shipcite check yoursite.com
```

No account, no API key, nothing to install. Inside Claude Code, the same checks come with an agent that fixes what they find.

## Install

**Claude Code** (plugin, all four skills):

```text
/plugin marketplace add ShipCite/aeo-skills
/plugin install shipcite@shipcite
```

Then ask in plain words, or call a skill by name:

```text
> Can ChatGPT and Perplexity read our site? Fix what blocks them.
> Write a post for "help desk for small teams" in our blog's format.
> Here is our Search Console export. What should we change first?

/shipcite:ai-crawler-check   /shipcite:llms-txt   /shipcite:write-post   /shipcite:gsc-opportunities
```

**Cursor, Codex, OpenCode, Windsurf and other agents** (any tool that reads `SKILL.md`):

```bash
npx skills add ShipCite/aeo-skills
npx skills add ShipCite/aeo-skills --skill write-post   # one skill
```

Every skill carries its own script (one file, plain Node 18+, no dependencies), so a single skill copied on its own still works.

## The skills

| Skill | What it does | Ends in |
|---|---|---|
| [`ai-crawler-check`](skills/ai-crawler-check/SKILL.md) | Checks robots.txt for 15 AI crawlers (search, live answer and training), the sitemap, noindex, text in the server HTML and structured data. Scores 0–100 with the evidence for each check. | A robots.txt group that lets blocked AI search crawlers in without dropping your other rules, and JSON-LD fixes in your code |
| [`llms-txt`](skills/llms-txt/SKILL.md) | Builds an [llms.txt](https://llmstxt.org) from your homepage and sitemap, with each page's own title and description. No AI-written summaries. | `public/llms.txt` |
| [`write-post`](skills/write-post/SKILL.md) | Reads how your repository publishes posts (framework, folder, Markdown, MDX or TypeScript data modules, fields, file naming, URL) and your own content rules in CLAUDE.md, AGENTS.md or a style guide, then writes a post AI answers can cite, in that exact shape. | A post file that passes a check against your template and your rules, and a pull request when you say so |
| [`gsc-opportunities`](skills/gsc-opportunities/SKILL.md) | Finds the Google searches one change away from more clicks: pages ranking 4 to 20, results people skip, searches that need their own page, two pages competing for one search. | Title rewrites, stronger sections, new posts and canonical fixes, ranked by extra clicks |

### What the crawler check looks at

| Group | Checks |
|---|---|
| AI crawler access | robots.txt reachable (a 5xx blocks everything); OAI-SearchBot, ChatGPT-User, PerplexityBot, Perplexity-User, Claude-SearchBot, Claude-User, Googlebot and Bingbot allowed; training crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, meta-externalagent, Bytespider, CCBot) reported but not scored |
| Discovery | XML sitemap, homepage status and redirect chain, noindex in meta robots or X-Robots-Tag, self-referencing canonical, llms.txt (optional, weighted low) |
| Content in the server HTML | visible words without JavaScript (catches client-rendered pages), title and meta description, one H1, brand named in the opening text, a last-modified signal |
| Structured data | JSON-LD present and valid, Organization with `sameAs`, SoftwareApplication or Product with a price, FAQPage where questions are visible |

robots.txt is read the way crawlers read it ([RFC 9309](https://www.rfc-editor.org/rfc/rfc9309)): a bot's own group overrides `*`, the longest matching rule wins, Allow wins a tie, and `*` and `$` patterns work.

### What `write-post` understands

Next.js, Astro, Hugo, Jekyll, Gatsby and Eleventy; posts as Markdown or MDX with YAML or TOML frontmatter, or as TypeScript, JavaScript or JSON data modules with a typed default export; `<slug>.md`, `<slug>/index.md` and Jekyll's dated names; one folder per language; the public URL from your route files (`app/blog/[slug]/page.tsx`, `src/pages/posts/[slug].astro`). From your rules files it picks up banned names and phrases ("Never mention A, B or C", quoted phrases, a banned-copy `grep -E` line), names allowed only on a page about them, "no fixed prices" and required wording, and the check refuses a post that breaks them.

## Run it without Claude Code

The scripts are plain Node, so they run anywhere:

```bash
npx shipcite check yoursite.com --page https://yoursite.com/pricing
npx shipcite llms-txt yoursite.com --out public/llms.txt
npx shipcite repo-post detect                     # in your site's repository
npx shipcite repo-post check src/content/blog/new-post.md
npx shipcite gsc Queries.csv --brand "Acme" --domain acme.com
```

Add `--json` to any command for machine-readable output, `--help` for its options.

Example (`example.com` is illustrative):

```text
AI search readiness for example.com: 62/100

## AI crawler access
[PASS] robots.txt reachable: robots.txt returned 200 with 3 user-agent groups, 9 rules and 1 sitemap line.
[FAIL] OAI-SearchBot (OpenAI) can crawl: OAI-SearchBot builds the ChatGPT search index. robots.txt blocks it (Disallow: /), so OpenAI's answers cannot include your pages.
       Fix: Remove or narrow the rule that blocks OAI-SearchBot, or add "User-agent: OAI-SearchBot" with "Allow: /".
...
## robots.txt change that lets the blocked AI crawlers in

User-agent: OAI-SearchBot
User-agent: PerplexityBot
Allow: /
Disallow: /admin
```

## FAQ

**Do I need API keys or an account?** No. The checks fetch your public pages; the Search Console skill reads a file you export. Nothing is sent anywhere else.

**Does blocking GPTBot keep me out of ChatGPT?** No. GPTBot collects training data. ChatGPT search reads pages through OAI-SearchBot and ChatGPT-User. The check scores the search and live-answer crawlers and only reports the training ones, because blocking training is a legitimate choice.

**Is llms.txt worth it?** It is optional, Google ignores it, and no major AI search engine has said it requires one. It is cheap to publish and some AI tools read it, so the crawler check weighs it low.

**Will `write-post` push to my repository?** Only when you say so, and never to the default branch. It writes one file, checks it, and opens a pull request when asked.

**How is the Search Console estimate worked out?** Impressions times the average click-through rate for the target position, minus the clicks you already get. It ranks the work; it is not a forecast.

## Built by ShipCite

These skills are pieces of [ShipCite](https://shipcite.com/?utm_source=github&utm_medium=readme&utm_campaign=aeo-skills), which does the whole loop every week: asks ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and Grok the questions your buyers ask, finds the posts and page fixes that get you recommended, ships them as pull requests or CMS drafts with approval and undo, and proves the lift in clicks against a control group of pages you did not change.

Free tools on the web: [AI crawler checker](https://shipcite.com/tools/ai-crawler-checker?utm_source=github&utm_medium=readme&utm_campaign=aeo-skills) · [llms.txt generator](https://shipcite.com/tools/llms-txt-generator?utm_source=github&utm_medium=readme&utm_campaign=aeo-skills) · [Free AI visibility audit](https://shipcite.com/audit?utm_source=github&utm_medium=readme&utm_campaign=aeo-skills)

## Contributing

Issues and pull requests are welcome: a crawler we should check, a framework `write-post` misreads, a Search Console export it cannot parse. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
