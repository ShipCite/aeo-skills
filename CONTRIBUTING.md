# Contributing

Thanks for helping. The most useful reports are concrete: the domain or repository where a check got it wrong, what it said, and what is true.

## Layout

- `plugin/skills/shipcite/SKILL.md`: the `/shipcite` loop an agent follows; `plugin/skills/shipcite/references/` holds the parts it opens when needed (questions, crawlers, pages, posts, Search Console, llms.txt, measuring, the technical audit, internal links, CI, and the commands for a ShipCite account). Plain, specific, and honest about what each check can and cannot tell.
- `src/`: the logic, plain JavaScript modules with no dependencies. Pure functions are tested in `test/`; `ask.mjs` (Claude Code) and `git.mjs` (git) are the only modules that start another process.
- `src/audit/`: the technical SEO audit. `index.mjs` is the entry (`auditRepo`, `loadSite`), `static.mjs` reads routes and pages from source, `render.mjs` reads built or served HTML, `check.mjs` holds the checks and `score.mjs` the weights.
- `src/links.mjs`: the internal link graph and link suggestions, on the pages the audit reads.
- `src/ci.mjs`, `src/git.mjs`: `shipcite ci`. The diff of two audits by finding identity and its text and Markdown output; the base commit in a temporary worktree. `action.yml` at the root is the GitHub Action around it.
- `src/init/`: `shipcite init`. `agents.mjs` is the one table of where each coding agent reads instructions and MCP servers, with the documentation page next to each format: change a format only together with its page. `files.mjs` holds the four ways a file is changed (owned file, marked section, JSON key, TOML block); `instructions.md` is generated.
- `src/cloud/`: the commands for a ShipCite workspace. `api.mjs` (the REST mirror of the hosted tools; tools are read from the API, not listed here), `auth.mjs` and `oauth.mjs` (which credential is sent, browser sign-in), `config.mjs` (the stored sign-in), `render.mjs` (answers as text) and `hints.mjs`, the only place a free command's line about the hosted product may be written.
- `src/cli/`: the commands, with `main.mjs` as the one entry point.
- `scripts/build.mjs`: the skill runs the published npm package at a pinned version (`npx -y shipcite@X`), so the plugin folder holds only Markdown and manifests, as the Claude plugin directory requires. `npm run build` writes `package.json`'s version into `plugin/skills/shipcite/SKILL.md` and `plugin/.claude-plugin/plugin.json`, and cuts `src/init/instructions.md` (what `init` gives agents that read one file) from the same SKILL.md; `npm run check` fails when any of them is stale. Publish the npm version before you merge a pin to it.
- `bin/shipcite.mjs`: the `npx shipcite` entry point.

## Before a pull request

```bash
npm install
npm test          # node --test
npm run build     # rebuilds the skill scripts
npm run check     # fails if a skill script is out of date
```

## Ground rules

- No runtime dependencies and no API keys: everything must run with `node` alone. The commands in `src/cloud/` are the one exception to "no account", and nothing outside them may need one.
- Tests never touch the network. The cloud tests run against `test/fake-api.mjs`, a local server on a free port; the `ci` tests build their own git repository in a temporary folder.
- A credential is stored only in the user's config folder, sent only to the API host, and never printed beyond its last four characters.
- Every check states the evidence it decided on, and every failure says how to fix it.
- No invented numbers in output or docs. Estimates say they are estimates.
- No product comparisons or competitor names in skills or the README.
