# Contributing

Thanks for helping. The most useful reports are concrete: the domain or repository where a check got it wrong, what it said, and what is true.

## Layout

- `skills/<name>/SKILL.md`: the instructions an agent follows. Plain, specific, and honest about what each check can and cannot tell.
- `src/`: the logic, plain JavaScript modules with no dependencies. `src/cli/` holds one command per skill.
- `skills/<name>/scripts/*.mjs`: one bundled file per skill, built from `src/` by `npm run build`, so a skill copied on its own still works. Do not edit these by hand.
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
