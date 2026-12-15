# SEO checks on pull requests

`shipcite ci` answers one question about a change: what did it do to the site's SEO? It runs the audit of `references/technical.md` twice, on the working tree and on the base commit, and reports only the difference. Findings that were already there are counted and never fail the build, so it can be switched on for a site with a long backlog.

```bash
shipcite ci                        # against the base branch (see below)
shipcite ci --base origin/main     # against a commit you name
shipcite ci --fail-on warn         # new warnings fail too
shipcite ci --only links,meta      # some groups
shipcite ci --markdown             # a pull-request comment body
shipcite ci --json                 # { compared, base, score, new, fixed, counts, changedPages, … }
```

Both sides are read from source alone (no build folder, no server), so they compare. The base commit is checked out in a temporary git worktree that is removed afterwards: the working tree, the index and the branch are never touched, nothing is fetched, and you never need to stash or check out anything for it.

The base, when `--base` is not given: `origin/$GITHUB_BASE_REF` in a GitHub Actions pull request, else the merge-base with `origin/HEAD`, else `HEAD~1`. Without git, or when that commit is not there (a shallow clone), it says "not compared", prints the plain audit and exits 0: it never fails a build on a comparison it could not make.

Exit status: 0 nothing new at or above `--fail-on`, 1 the change introduces such a finding, 2 it could not run.

## Before opening a pull request

Run `shipcite ci` after the change and before the commit. Then:

1. **Fix every line under "New"** in the file and line it names, the way `references/technical.md` says for that check. A new post or page is always read, however large the site is.
2. **Run it again.** The finding must be gone from "New", not moved to another page.
3. **Leave "already there" alone** unless the user asked for an audit. Fixing unrelated findings in the same pull request makes it harder to review; offer them as a separate change.
4. A finding that is wrong for this site (a page that is `noindex` on purpose) is the user's call: say what the check saw and ask, never silence it by editing the check's input.

"Fixed" lists what the change resolved. Put that in the pull request's description; it is evidence the reviewer can check.

## On every pull request

The repository ships a GitHub Action that runs this and keeps one comment on the pull request up to date:

```yaml
name: SEO check
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  seo:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: ShipCite/aeo-skills@v0
```

Inputs: `fail-on` (`fail` or `warn`), `only` (groups), `working-directory` (the site's folder in a monorepo), `comment` (`false` for the job summary only), `version` (the `shipcite` version to run). Add the workflow file only after the user says yes: it changes what blocks their merges. A pull request from a fork gets a read-only token, so the result is in the job summary there and the comment is skipped.

In any other CI system, run `npx -y shipcite ci --base <the target branch's commit>` after fetching that commit, and use the exit status.
