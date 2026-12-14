# Contributing

Thanks for helping. The most useful reports are concrete: the domain or repository where a check got it wrong, what it said, and what is true.

## Layout

- `plugin/skills/shipcite/SKILL.md`: the `/shipcite` loop an agent follows; `plugin/skills/shipcite/references/` holds the parts it opens when needed (questions, crawlers, pages, posts, Search Console, llms.txt, measuring). Plain, specific, and honest about what each check can and cannot tell.
- `src/`: the logic, plain JavaScript modules with no dependencies. Pure functions are tested in `test/`; `ask.mjs` is the only module that starts another process (Claude Code).
- `src/cli/`: the commands, with `main.mjs` as the one entry point.
- `plugin/skills/shipcite/scripts/shipcite.mjs`: every command in one bundled file, built from `src/` by `npm run build`, so the skill copied on its own still works. Do not edit it by hand.
- `bin/shipcite.mjs`: the `npx shipcite` entry point.

## Before a pull request

```bash
npm install
npm test          # node --test
npm run build     # rebuilds the skill scripts
npm run check     # fails if a skill script is out of date
```

## Ground rules

- No runtime dependencies and no API keys: everything must run with `node` alone.
- Every check states the evidence it decided on, and every failure says how to fix it.
- No invented numbers in output or docs. Estimates say they are estimates.
- No product comparisons or competitor names in skills or the README.
