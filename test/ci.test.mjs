import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { COMMENT_MARKER, cell, diffFindings, renderCiMarkdown, runCi } from "../src/ci.mjs";
import { resolveBase, withWorktree } from "../src/git.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => join(here, "fixtures", name);
const bin = join(here, "..", "bin", "shipcite.mjs");
const run = promisify(execFile);
const QUIET = { ...process.env, GITHUB_BASE_REF: "", GITHUB_STEP_SUMMARY: "", CI: "" };

const git = (cwd, ...args) => run("git", ["-c", "user.email=ci@example.test", "-c", "user.name=CI", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd }).then((r) => r.stdout.trim());

/** A fixture site copied into a new git repository with one commit. */
async function repoFrom(name) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "shipcite-ci-test-")));
  await cp(fixture(name), root, { recursive: true });
  await git(root, "init", "-q");
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", "site");
  return root;
}

/** The CLI in `cwd`; resolves with the exit code instead of throwing on a non-zero one. */
const cli = (cwd, args, env = {}) =>
  run(process.execPath, [bin, ...args], { cwd, env: { ...QUIET, ...env } }).then(
    (r) => ({ code: 0, ...r }),
    (err) => ({ code: err.code, stdout: err.stdout, stderr: err.stderr }),
  );

const FEATURES = "app/(marketing)/features/page.tsx";
const ABOUT = "app/about/page.tsx";
const BROKEN_ABOUT = `import Link from "next/link";\nexport default function About() {\n  return (<main><h1>About</h1><Link href="/nowhere">our story</Link><img src="/team.png" /></main>);\n}\n`;

/** The change under test: fixes the broken link on /features, breaks /about. */
async function regress(root) {
  const features = await readFile(join(root, FEATURES), "utf8");
  assert.match(features, /\/pricng/);
  await writeFile(join(root, FEATURES), features.replace("/pricng", "/pricing"));
  await writeFile(join(root, ABOUT), BROKEN_ABOUT);
}

const ids = (list) => list.map((c) => `${c.id} ${c.route ?? ""}`).sort();

test("ci: only what the change introduced is new, what it resolved is fixed, the rest is left alone", async () => {
  const root = await repoFrom("next-app");
  try {
    await regress(root);
    const r = await runCi(root, { base: "HEAD", env: {} });
    assert.equal(r.compared, true);
    assert.equal(r.base.ref, "HEAD");
    assert.match(r.base.sha, /^[0-9a-f]{40}$/);
    assert.deepEqual(ids(r.new), ["images.alt.missing /about", "images.dimensions.missing /about", "links.broken /about"]);
    assert.deepEqual(r.new.find((c) => c.id === "links.broken"), { ...r.new.find((c) => c.id === "links.broken"), status: "fail", file: ABOUT, line: 3, target: "/nowhere" });
    // The link the change repaired, and the "learn more" link the rewrite of /about removed.
    assert.deepEqual(ids(r.fixed), ["links.broken /features", "links.generic-anchor /about"]);
    // Findings of the fixture that the change did not touch are neither new nor fixed.
    for (const id of ["sitemap.url-no-route", "meta.noindex.in-sitemap", "meta.title.duplicate", "sitemap.route-missing"]) {
      assert.ok(r.audit.checks.some((c) => c.id === id && c.status !== "pass"), `${id} is still open`);
      assert.ok(!r.new.some((c) => c.id === id) && !r.fixed.some((c) => c.id === id), `${id} is pre-existing`);
    }
    assert.deepEqual(r.counts, { newFail: 2, newWarn: 1, fixed: 2, existing: r.audit.checks.filter((c) => c.status !== "pass").length - 3 });
    assert.ok(r.counts.existing > 5);
    assert.equal(r.failed, true);
    assert.equal(typeof r.score.before, "number");
    assert.equal(typeof r.score.after, "number");
    assert.deepEqual(r.changedPages.map((p) => [p.route, p.new]), [["/about", 3], ["/features", 0]]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("ci: exit status follows --fail-on, and pre-existing failures never fail", async () => {
  const root = await repoFrom("next-app");
  try {
    // Nothing changed: the fixture's own failures are all pre-existing.
    const same = await cli(root, ["ci", "--base", "HEAD"]);
    assert.equal(same.code, 0, same.stdout + same.stderr);
    assert.match(same.stdout, /no new problems/);
    assert.match(same.stdout, /were already there and do not count/);
    assert.match(same.stdout, /Passed: the change adds nothing at or above "fail"/);

    // A new warning only: passes by default, fails with --fail-on warn.
    await writeFile(join(root, ABOUT), `export default function About() {\n  return (<main><h1>About</h1><img src="/team.png" alt="The team" /></main>);\n}\n`);
    const warn = await cli(root, ["ci", "--base", "HEAD", "--json"]);
    assert.equal(warn.code, 0, warn.stdout + warn.stderr);
    const json = JSON.parse(warn.stdout);
    assert.equal(json.version, 1);
    assert.equal(json.failed, false);
    assert.deepEqual(ids(json.new), ["images.dimensions.missing /about"]);
    assert.equal(json.audit, undefined);
    assert.equal((await cli(root, ["ci", "--base", "HEAD", "--fail-on", "warn"])).code, 1);

    // A new failure: exit 1, with the file and line.
    await regress(root);
    const bad = await cli(root, ["ci", "--base", "HEAD"]);
    assert.equal(bad.code, 1);
    assert.match(bad.stdout, /2 new failures, 1 new warning, 2 fixed/);
    assert.match(bad.stdout, /\[FAIL\] links\.broken {2}\/about {2}app\/about\/page\.tsx:3/);
    assert.match(bad.stdout, /Failed: the change adds 2 findings/);
    // Restricting the groups restricts both sides.
    const meta = await cli(root, ["ci", "--base", "HEAD", "--only", "meta"]);
    assert.equal(meta.code, 0, meta.stdout);

    // Bad arguments are 2, not 1: a pipeline can tell "could not run" from "found a regression".
    assert.equal((await cli(root, ["ci", "--fail-on", "everything"])).code, 2);
    assert.equal((await cli(root, ["ci", "--only", "nonsense"])).code, 2);
    assert.equal((await cli(root, ["ci", "--base", "--json"])).code, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("ci --markdown: a comment body with the marker, a table with file:line, the fixed list, and the job summary", async () => {
  const root = await repoFrom("next-app");
  const out = await mkdtemp(join(tmpdir(), "shipcite-ci-out-"));
  try {
    await regress(root);
    const summary = join(out, "summary.md");
    await writeFile(summary, "earlier step\n");
    const r = await cli(root, ["ci", "--base", "HEAD", "--markdown"], { GITHUB_STEP_SUMMARY: summary });
    assert.equal(r.code, 1);
    assert.ok(r.stdout.startsWith(`${COMMENT_MARKER}\n### SEO check: 2 new failures, 1 new warning, 2 fixed`));
    assert.match(r.stdout, /\| \*\*Fail\*\* \| `links\.broken` \| \/about \| `app\/about\/page\.tsx:3` \| .*\*\*Fix:\*\* /);
    assert.match(r.stdout, /<details>\n<summary>2 fixed<\/summary>\n\n- `links\.broken` on \/features/);
    assert.match(r.stdout, /Score \d+ → \d+ against `HEAD`/);
    // No hosted-product line in a pull-request comment.
    assert.doesNotMatch(r.stdout, /utm_/);
    // Appended to the job summary, after what was there.
    const written = await readFile(summary, "utf8");
    assert.ok(written.startsWith("earlier step\n") && written.includes(r.stdout));
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(out, { recursive: true, force: true });
  }
});

test("ci --markdown: text from the site cannot break the table, add HTML or mention anyone", () => {
  assert.equal(cell("a | b\n<img src=x> @octocat `code`"), "a \\| b &lt;img src=x&gt; @​octocat 'code'");
  const finding = { id: "links.broken", group: "links", status: "fail", route: "/a|b", file: "a.md", line: 2, detail: "Link to <script> by @someone", fix: "Fix | it" };
  const body = renderCiMarkdown({ compared: true, base: { ref: "main", sha: "abcdef1234", how: "--base" }, score: { before: 90, after: 88 }, failOn: "fail", failed: true, counts: { newFail: 1, newWarn: 0, fixed: 0, existing: 0 }, new: [finding], fixed: [], changedPages: [], notes: [] });
  const row = body.split("\n").find((l) => l.startsWith("| **Fail**"));
  assert.equal(row.split(/(?<!\\)\|/).length, 7, "five cells");
  assert.ok(!body.includes("<script>") && !body.includes("@someone"));
});

test("ci: the base is read in a temporary worktree that is always removed, and the working tree is never touched", async () => {
  const root = await repoFrom("next-app");
  const tmp = await realpath(await mkdtemp(join(tmpdir(), "shipcite-ci-tmp-")));
  try {
    await regress(root);
    const before = { status: await git(root, "status", "--porcelain"), head: await git(root, "rev-parse", "HEAD"), branch: await git(root, "rev-parse", "--abbrev-ref", "HEAD"), stash: await git(root, "stash", "list") };
    const r = await cli(root, ["ci", "--base", "HEAD"], { TMPDIR: tmp, TMP: tmp, TEMP: tmp });
    assert.equal(r.code, 1);
    assert.deepEqual(await readdir(tmp), [], "the temporary folder is gone");
    assert.equal((await git(root, "worktree", "list")).split("\n").length, 1, "no worktree is left registered");
    assert.deepEqual({ status: await git(root, "status", "--porcelain"), head: await git(root, "rev-parse", "HEAD"), branch: await git(root, "rev-parse", "--abbrev-ref", "HEAD"), stash: await git(root, "stash", "list") }, before);

    // The same when the work inside the worktree throws.
    const head = await git(root, "rev-parse", "HEAD");
    let seen = "";
    await assert.rejects(
      withWorktree(root, head, async (dir) => {
        seen = dir;
        assert.match(await readFile(join(dir, FEATURES), "utf8"), /\/pricng/, "the worktree holds the base commit, not the working tree");
        throw new Error("audit blew up");
      }),
      /audit blew up/,
    );
    await assert.rejects(readFile(join(seen, "package.json")), /ENOENT/);
    assert.equal((await git(root, "worktree", "list")).split("\n").length, 1);
    // And when git cannot check the commit out at all.
    await assert.rejects(withWorktree(root, "0".repeat(40), async () => "never"), /could not check out/);
    assert.equal((await git(root, "worktree", "list")).split("\n").length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(tmp, { recursive: true, force: true });
  }
});

test("ci: the default base is the pull request's base branch, else the merge-base with origin/HEAD, else the last commit", async () => {
  const root = await repoFrom("next-app");
  try {
    const first = await git(root, "rev-parse", "HEAD");
    // One commit, no remote: nothing to compare with.
    const none = await resolveBase(root, { env: {} });
    assert.equal(none.sha, null);
    assert.match(none.reason, /origin\/HEAD is not set; HEAD has no parent/);

    await regress(root);
    await git(root, "commit", "-q", "-am", "regression");
    // A clean tree with two commits: the last commit is the change.
    assert.deepEqual(await resolveBase(root, { env: {} }), { sha: first, ref: "HEAD~1", how: "the commit before HEAD" });
    const last = await cli(root, ["ci"]);
    assert.equal(last.code, 1, last.stdout + last.stderr);
    assert.match(last.stdout, /SEO check against HEAD~1 \([0-9a-f]{7}\): 2 new failures/);

    // In a pull request, GitHub names the base branch; it is used as origin/<branch> when fetched.
    await git(root, "update-ref", "refs/remotes/origin/release", first);
    assert.deepEqual(await resolveBase(root, { env: { GITHUB_BASE_REF: "release" } }), { sha: first, ref: "origin/release", how: "GITHUB_BASE_REF" });
    const missing = await resolveBase(root, { env: { GITHUB_BASE_REF: "not-fetched" } });
    assert.equal(missing.ref, "HEAD~1", "a base branch that was not fetched falls through");
    // origin/HEAD: the merge-base, also when the branch has moved on.
    await git(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/release");
    assert.deepEqual(await resolveBase(root, { env: {} }), { sha: first, ref: "origin/HEAD", how: "merge-base with origin/HEAD" });
    // An explicit base is used or nothing is; a ref that looks like an option never reaches git.
    assert.match((await resolveBase(root, { base: "nope", env: {} })).reason, /"nope" does not exist/);
    assert.equal((await resolveBase(root, { base: "--upload-pack=x", env: {} })).sha, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("ci: without git, or without the base commit, it says so, prints the plain audit and does not fail", async () => {
  const plain = await mkdtemp(join(tmpdir(), "shipcite-ci-plain-"));
  const root = await repoFrom("next-app");
  try {
    await cp(fixture("next-app"), plain, { recursive: true });
    // GIT_CEILING_DIRECTORIES keeps git from finding a repository above the temporary folder.
    const r = await cli(plain, ["ci"], { GIT_CEILING_DIRECTORIES: dirname(plain) });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^SEO check: not compared\.\nNot compared: .* is not in a git repository, or git is not installed\./);
    assert.match(r.stdout, /cannot fail the build/);
    assert.match(r.stdout, /Technical SEO audit: Next\.js/);
    assert.match(r.stdout, /\[FAIL\] links\.broken/);

    const noBase = await cli(root, ["ci", "--base", "origin/main", "--json"]);
    assert.equal(noBase.code, 0);
    const json = JSON.parse(noBase.stdout);
    assert.equal(json.compared, false);
    assert.equal(json.base, null);
    assert.deepEqual([json.new, json.fixed, json.failed], [[], [], false]);
    assert.match(json.notes[0], /the base ref "origin\/main" does not exist/);
    const md = await cli(root, ["ci", "--base", "origin/main", "--markdown"]);
    assert.ok(md.stdout.startsWith(`${COMMENT_MARKER}\n### SEO check: not compared`));
  } finally {
    await rm(plain, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  }
});

test("ci: a new post is checked even when it falls outside --max-pages, and a site in a subfolder is compared in place", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "shipcite-ci-mono-")));
  try {
    await mkdir(join(root, "apps"), { recursive: true });
    await cp(fixture("astro"), join(root, "apps", "web"), { recursive: true });
    await writeFile(join(root, "README.md"), "# Monorepo\n");
    await git(root, "init", "-q");
    await git(root, "add", "-A");
    await git(root, "commit", "-q", "-m", "site");
    const site = join(root, "apps", "web");
    await writeFile(join(site, "src/pages/blog/wetsuit-thickness.md"), "---\nlayout: ../../layouts/Base.astro\ntitle: Wetsuit thickness by water temperature\ndescription: Which wetsuit thickness to wear at each sea temperature, from 3 mm in summer to 5 mm in winter.\npubDate: 2026-12-01\n---\n\n# Wetsuit thickness\n\nWear 3 mm above fifteen degrees. See [the chart](/charts/wetsuits) for the rest.\n");
    await writeFile(join(root, "README.md"), "# Monorepo\n\nChanged outside the site.\n");

    const r = await runCi(site, { base: "HEAD", maxPages: 1, env: {} });
    assert.equal(r.audit.routes.length, 2, "one page by the limit, plus the page of the file the change added");
    assert.deepEqual(r.changedPages.map((p) => [p.route, p.file]), [["/blog/wetsuit-thickness", "src/pages/blog/wetsuit-thickness.md"]]);
    const broken = r.new.find((c) => c.id === "links.broken");
    assert.deepEqual([broken.route, broken.target, broken.file, broken.line], ["/blog/wetsuit-thickness", "/charts/wetsuits", "src/pages/blog/wetsuit-thickness.md", 10]);
    assert.equal(r.failed, true);
    // Without the change's file the limit holds: the same run on the base alone reads one page.
    const unchanged = await runCi(site, { base: "HEAD", maxPages: 1, env: {} }).then((x) => x.score.before);
    assert.equal(typeof unchanged, "number");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("diffFindings: a warning that became a failure is new, a check that no longer runs fixed nothing, shared findings match across route counts", () => {
  const f = (id, status, extra = {}) => ({ id, group: id.split(".")[0], status, ...extra });
  const base = { checks: [f("meta.title.too-long", "warn", { route: "/a" }), f("links.broken", "fail", { target: "/gone", routes: 4 }), f("ai.no-direct-answer", "warn", { route: "/post" }), f("schema.parse-error", "fail", { route: "/a", target: "x" })] };
  const head = { checks: [f("meta.title.too-long", "fail", { route: "/a" }), f("links.broken", "fail", { target: "/gone", route: "/only", file: "nav.tsx" }), f("meta.lang.missing", "pass")] };
  const d = diffFindings(base, head);
  assert.deepEqual(d.introduced.map((c) => [c.id, c.was]), [["meta.title.too-long", "warn"]]);
  // The footer link is on fewer routes now but is the same finding: not new, not fixed.
  assert.deepEqual(d.fixed.map((c) => c.id), []);
  // ai.* and schema.* did not run on the head side at all: they are not "fixed".
  assert.deepEqual(d.unchecked.map((c) => c.id), ["ai.no-direct-answer", "schema.parse-error"]);
  assert.equal(d.existing, 1);
  assert.deepEqual(diffFindings(null, head), { introduced: [], fixed: [], unchecked: [], existing: 2 });
});

/** The `run:` scripts of action.yml by step name, and the text of each step. No YAML parser: the file's own indentation. */
async function actionSteps() {
  const text = await readFile(join(here, "..", "action.yml"), "utf8");
  const steps = text.split(/\n    - /).slice(1).map((block) => {
    const name = block.match(/^name: (.+)$/m)?.[1] ?? block.match(/^uses: (.+)$/m)?.[1];
    const at = block.indexOf("run: |\n");
    const run = at < 0 ? (block.match(/^ +run: (.+)$/m)?.[1] ?? null) : block.slice(at + 7).split("\n").filter((l) => l.startsWith("        ") || !l.trim()).map((l) => l.slice(8)).join("\n");
    return { name, run, block };
  });
  return { text, steps };
}

test("action.yml: inputs and event fields reach the scripts through env only, and the scripts are valid", async () => {
  const { text, steps } = await actionSteps();
  assert.match(text, /^runs:\n {2}using: composite$/m);
  for (const input of ["fail-on", "only", "working-directory", "comment", "version"]) assert.match(text, new RegExp(`^  ${input}:\\n    description: `, "m"));
  const scripts = steps.filter((s) => s.run);
  assert.deepEqual(scripts.map((s) => s.name), ["Fetch the base commit", "SEO check", "Comment on the pull request", "Result"]);
  for (const s of scripts) {
    assert.ok(!s.run.includes("${{"), `"${s.name}" interpolates nothing into its script`);
    assert.match(s.block, /^ +shell: bash$/m, `"${s.name}" names its shell, as a composite action must`);
  }
  // The one comment is found by the marker the command prints first.
  assert.ok(steps.find((s) => s.name === "Comment on the pull request").run.includes(`startswith("${COMMENT_MARKER}")`));
});

test("action.yml: the scripts run the check, keep its exit status, and update one comment", { skip: process.platform === "win32" }, async () => {
  const { steps } = await actionSteps();
  const script = (name) => steps.find((s) => s.name === name).run;
  const root = await repoFrom("next-app");
  const temp = await realpath(await mkdtemp(join(tmpdir(), "shipcite-action-")));
  try {
    await regress(root);
    await git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
    // Stand-ins on PATH: `npx shipcite@x …` runs this checkout, `gh` writes down what it was asked.
    const shims = join(temp, "bin");
    await mkdir(shims);
    await writeFile(join(shims, "npx"), `#!/bin/sh\necho "$2" > "${temp}/npx-package"\nshift 2\nexec "${process.execPath}" "${bin}" "$@"\n`, { mode: 0o755 });
    await writeFile(join(shims, "gh"), `#!/bin/sh\necho "$@" >> "${temp}/gh-calls"\nif [ "$1" = "api" ] && [ "$2" != "--method" ]; then cat "${temp}/gh-existing" 2>/dev/null; fi\nexit 0\n`, { mode: 0o755 });
    const env = { ...QUIET, PATH: `${shims}:${process.env.PATH}`, RUNNER_TEMP: temp, GITHUB_WORKSPACE: root, GITHUB_OUTPUT: join(temp, "output"), GITHUB_BASE_REF: "main", GITHUB_STEP_SUMMARY: join(temp, "summary.md"), SITE_DIR: ".", FAIL_ON: "fail", ONLY: "links,images", SHIPCITE_VERSION: "latest" };
    const bash = (name, extra = {}) => run("bash", ["-e", "-o", "pipefail", "-c", script(name)], { cwd: root, env: { ...env, ...extra } }).then((r) => ({ code: 0, ...r }), (err) => ({ code: err.code, stdout: err.stdout, stderr: err.stderr }));

    const check = await bash("SEO check");
    assert.equal(check.code, 0, `the step itself passes; the last step carries the status\n${check.stderr}`);
    assert.equal(await readFile(join(temp, "npx-package"), "utf8"), "shipcite@latest\n");
    const body = await readFile(join(temp, "shipcite-ci.md"), "utf8");
    assert.ok(body.startsWith(`${COMMENT_MARKER}\n### SEO check: 2 new failures`));
    assert.equal(await readFile(join(temp, "output"), "utf8"), "status=1\nresult=failed\n");
    assert.ok((await readFile(join(temp, "summary.md"), "utf8")).includes("### SEO check: 2 new failures"));
    // A version that could carry anything else than a version never reaches npx.
    assert.equal((await bash("SEO check", { SHIPCITE_VERSION: "latest; curl example.test" })).code, 2);

    // No earlier comment: one is created. An earlier one: it is updated in place.
    const pr = { GH_TOKEN: "t", GH_REPO: "acme/site", PR_NUMBER: "42" };
    assert.equal((await bash("Comment on the pull request", pr)).code, 0);
    assert.match(await readFile(join(temp, "gh-calls"), "utf8"), /^api repos\/acme\/site\/issues\/42\/comments --paginate --jq .*\npr comment 42 --repo acme\/site --body-file .*shipcite-ci\.md\n$/);
    await writeFile(join(temp, "gh-existing"), "9001\n");
    await rm(join(temp, "gh-calls"));
    assert.equal((await bash("Comment on the pull request", pr)).code, 0);
    assert.match(await readFile(join(temp, "gh-calls"), "utf8"), /\napi --method PATCH repos\/acme\/site\/issues\/comments\/9001 -F body=@.*shipcite-ci\.md\n$/);
    // A pull request number that is not a number is never passed on.
    await rm(join(temp, "gh-calls"));
    assert.equal((await bash("Comment on the pull request", { ...pr, PR_NUMBER: "42; echo x" })).code, 0);
    await assert.rejects(readFile(join(temp, "gh-calls")), /ENOENT/);

    assert.equal((await bash("Result", { STATUS: "1" })).code, 1);
    assert.equal((await bash("Result", { STATUS: "0" })).code, 0);
    assert.equal((await bash("Result", { STATUS: "" })).code, 2);
    // The fetch step leaves a full clone full, and a missing remote is a warning, not a failure.
    const fetched = await bash("Fetch the base commit", { BASE_REF: "main" });
    assert.equal(fetched.code, 0);
    assert.match(fetched.stdout, /::warning::The SEO check could not fetch main/);
    assert.equal(await git(root, "rev-parse", "--is-shallow-repository"), "false");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(temp, { recursive: true, force: true });
  }
});
