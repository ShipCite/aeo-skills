import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { GROUPS } from "../audit/index.mjs";
import { renderCi, renderCiMarkdown, runCi } from "../ci.mjs";
import { footer, parseArgs } from "./args.mjs";
import { renderAudit } from "./audit.mjs";

const USAGE = `Usage: ci [dir] [--base <ref>] [--fail-on fail|warn] [--only meta,links,…] [--max-pages 200] [--markdown] [--json]

What a change did to the site's SEO: the audit runs on the working tree and on the base commit, and
only what the change introduced or fixed is reported. Findings that were already there never fail
the build. Both sides are read from source alone (no build folder, no server), so they compare.

The base commit is checked out in a temporary git worktree that is removed afterwards; your working
tree, index and branch are never touched, and nothing is fetched.

  --base <ref>         The commit to compare with. Default: origin/$GITHUB_BASE_REF when that is set
                       (a pull request in GitHub Actions), else the merge-base with origin/HEAD,
                       else HEAD~1.
  --fail-on fail|warn  Exit 1 when the change introduces a failing check (default), or a warning too
  --only <groups>      Run some groups: ${GROUPS.join(", ")}
  --max-pages <n>      Pages to read on each side (default 200). Pages of files the change touched
                       are always read.
  --markdown           Print a pull-request comment body; also appended to $GITHUB_STEP_SUMMARY when set
  --json               { version, compared, base, framework, score: { before, after }, failOn, failed,
                       counts: { newFail, newWarn, fixed, existing }, new, fixed, changedPages, notes }

Exit status: 0 nothing new at or above --fail-on (or nothing could be compared), 1 the change
introduces such a finding, 2 the check could not run (bad arguments, no site in [dir]).
Without git, or when the base ref does not exist, it prints the plain audit, says so, and exits 0.`;

function stop(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 2;
}

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write(`${USAGE}\n`);
  // A switch takes no value: `--markdown ./site` names the folder, it does not set --markdown to it.
  for (const name of ["json", "markdown"]) {
    if (typeof flags[name] !== "string") continue;
    positionals.unshift(flags[name]);
    flags[name] = true;
  }
  const failOn = flags["fail-on"] ?? "fail";
  if (failOn !== "fail" && failOn !== "warn") return stop("--fail-on takes fail or warn.");
  if (flags.base !== undefined && (typeof flags.base !== "string" || flags.base.startsWith("-"))) return stop("--base takes a git ref, such as origin/main or HEAD~1.");
  const only = typeof flags.only === "string" ? flags.only.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const unknown = only.filter((g) => !GROUPS.includes(g));
  if (unknown.length) return stop(`Unknown group${unknown.length === 1 ? "" : "s"} in --only: ${unknown.join(", ")}. Groups: ${GROUPS.join(", ")}.`);
  let maxPages;
  if (flags["max-pages"] !== undefined) {
    maxPages = Number(flags["max-pages"]);
    if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 5000) return stop("--max-pages takes a whole number from 1 to 5000.");
  }
  let result;
  try {
    result = await runCi(resolve(positionals[0] ?? "."), { base: flags.base, only, failOn, ...(maxPages ? { maxPages } : {}) });
  } catch (err) {
    return stop(err instanceof Error ? err.message : String(err));
  }
  const { audit, ...rest } = result;
  if (flags.markdown) {
    const body = renderCiMarkdown(result);
    if (process.env.GITHUB_STEP_SUMMARY) {
      try {
        await appendFile(process.env.GITHUB_STEP_SUMMARY, `${body}\n`);
      } catch (err) {
        process.stderr.write(`Could not write the job summary: ${err instanceof Error ? err.message : err}\n`);
      }
    }
    if (!flags.json) process.stdout.write(body);
  }
  if (flags.json) process.stdout.write(`${JSON.stringify({ version: 1, ...rest }, null, 2)}\n`);
  else if (!flags.markdown) {
    if (result.compared) process.stdout.write(`${renderCi(result)}\n${footer("ci")}${footer("ci") ? "\n" : ""}`);
    else process.stdout.write(`SEO check: not compared.\n${result.notes.filter((n) => n.startsWith("Not compared")).join("\n")}\nThis is the plain audit of the working tree. Nothing was compared, so this run cannot fail the build.\n\n${renderAudit(audit)}\n`);
  }
  if (result.failed) process.exitCode = 1;
}
