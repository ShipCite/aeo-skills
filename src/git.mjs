/**
 * The few git questions `ci` asks, and a base tree to audit without touching the working tree.
 * Read-only towards the user's checkout: no checkout, stash, reset, fetch or commit. The one thing
 * it creates is a detached worktree in a temporary folder, removed again whatever happens.
 */
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Runs git in `cwd`: its trimmed output, or null when git is missing or the command fails. */
export function git(cwd, args, { timeoutMs = 120_000 } = {}) {
  return new Promise((done) => {
    execFile("git", args, { cwd, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } }, (err, stdout) => done(err ? null : stdout.replace(/\r?\n$/, "")));
  });
}

/** Where `dir` sits in its repository: the top folder and `dir`'s path inside it. Null outside a repository. */
export async function repoOf(dir) {
  const top = await git(dir, ["rev-parse", "--show-toplevel"]);
  if (top === null || !top) return null;
  const prefix = (await git(dir, ["rev-parse", "--show-prefix"])) ?? "";
  return { top, prefix: prefix.replace(/\/+$/, "") };
}

/** The commit a ref names, or null when there is no such ref. A ref that starts with "-" is never passed to git. */
export async function commitOf(top, ref) {
  if (typeof ref !== "string" || !ref || ref.startsWith("-")) return null;
  const sha = await git(top, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  return sha && /^[0-9a-f]{7,64}$/.test(sha) ? sha : null;
}

/**
 * The commit to compare with. A ref given with `--base` is used or nothing is; without one:
 * `GITHUB_BASE_REF` as `origin/<ref>`, else the merge-base with `origin/HEAD`, else `HEAD~1`.
 * @returns {Promise<{ sha: string, ref: string, how: string } | { sha: null, reason: string }>}
 */
export async function resolveBase(top, { base, env = process.env } = {}) {
  if (base !== undefined) {
    const sha = await commitOf(top, base);
    return sha ? { sha, ref: base, how: "--base" } : { sha: null, reason: `the base ref "${base}" does not exist in this repository` };
  }
  const head = await commitOf(top, "HEAD");
  if (!head) return { sha: null, reason: "this repository has no commit yet" };
  const tried = [];
  if (env.GITHUB_BASE_REF) {
    const ref = `origin/${env.GITHUB_BASE_REF}`;
    const sha = await commitOf(top, ref);
    if (sha) return { sha, ref, how: "GITHUB_BASE_REF" };
    tried.push(`${ref} (GITHUB_BASE_REF) is not fetched`);
  }
  const fork = (await commitOf(top, "origin/HEAD")) ? await git(top, ["merge-base", "HEAD", "origin/HEAD"]) : null;
  // On the default branch with nothing new, the merge-base is HEAD itself: the last commit is the change then.
  const clean = fork === head ? (await git(top, ["status", "--porcelain"])) === "" : false;
  if (fork && !clean) return { sha: fork, ref: "origin/HEAD", how: "merge-base with origin/HEAD" };
  if (!fork) tried.push("origin/HEAD is not set");
  const parent = await commitOf(top, "HEAD~1");
  if (parent) return { sha: parent, ref: "HEAD~1", how: "the commit before HEAD" };
  tried.push("HEAD has no parent commit here (a shallow clone, or the first commit)");
  return { sha: null, reason: tried.join("; ") };
}

/** Files that differ from `sha` in the working tree (added, changed, renamed) plus untracked ones, as paths from the top. */
export async function changedFiles(top, sha) {
  const tracked = await git(top, ["diff", "--name-only", "--diff-filter=ACMR", "-z", sha, "--"]);
  const untracked = await git(top, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (tracked === null) return null;
  return [...new Set([...tracked.split("\0"), ...(untracked ?? "").split("\0")].filter(Boolean))].sort();
}

/**
 * Checks `sha` out as a detached worktree in a new temporary folder, gives its path to `fn`, and
 * removes the worktree and the folder afterwards: on success, on a throw, and on Ctrl-C.
 * @template T
 * @param {string} top
 * @param {string} sha
 * @param {(dir: string) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withWorktree(top, sha, fn) {
  const holder = mkdtempSync(join(tmpdir(), "shipcite-ci-"));
  const dir = join(holder, "base");
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    try {
      execFileSync("git", ["worktree", "remove", "--force", dir], { cwd: top, stdio: "ignore", windowsHide: true });
    } catch {
      // Not registered (the add failed) or git refused: the folder goes below and prune drops the record.
    }
    rmSync(holder, { recursive: true, force: true });
    try {
      execFileSync("git", ["worktree", "prune"], { cwd: top, stdio: "ignore", windowsHide: true });
    } catch {
      // Nothing left to prune without git.
    }
  };
  const onSignal = (signal) => {
    remove();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    // The user's post-checkout hooks are for their own checkouts, not for this throwaway one.
    if ((await git(top, ["-c", `core.hooksPath=${join(holder, "no-hooks")}`, "worktree", "add", "--detach", dir, sha])) === null) throw new Error(`git could not check out ${sha.slice(0, 12)} in a temporary worktree.`);
    return await fn(dir);
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    remove();
  }
}
