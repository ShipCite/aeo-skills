/**
 * `shipcite ci`: what a change did to the site's SEO. The audit runs on the working tree and on the
 * base commit (in a temporary worktree), both from source alone so the two are read the same way,
 * and the findings are compared by identity: check, route and target, never the wording. Only what
 * the change introduced can fail a build; what was already there is counted and left alone.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { auditRepo, findingKey } from "./audit/index.mjs";
import { changedFiles, repoOf, resolveBase, withWorktree } from "./git.mjs";

/** The first line of the pull-request comment: the Action finds its earlier comment by it. */
export const COMMENT_MARKER = "<!-- shipcite-ci -->";

const problems = (report) => report.checks.filter((c) => c.status !== "pass");
const aboutKey = (c) => `${c.id}|${c.target ?? ""}`;

function indexOf(list) {
  const about = new Map();
  for (const c of list) about.set(aboutKey(c), [...(about.get(aboutKey(c)) ?? []), c]);
  return { exact: new Map(list.map((c) => [findingKey(c), c])), about };
}

/**
 * The same finding on the other side. One element shared by many routes (a footer link) is reported
 * once with a route count, so such a finding is matched by check and target whatever the routes.
 */
function twin(c, other) {
  const exact = other.exact.get(findingKey(c));
  if (exact) return exact;
  if (c.target === undefined) return undefined;
  const peers = other.about.get(aboutKey(c)) ?? [];
  return c.routes ? peers[0] : peers.find((p) => p.routes);
}

/**
 * Compares two audits. `base` null means there was nothing to compare with: nothing is new or fixed.
 * @param {{ checks: import("./audit/check.mjs").Check[], skipped?: { id: string }[] } | null} base
 * @param {{ checks: import("./audit/check.mjs").Check[], skipped?: { id: string }[] }} head
 */
export function diffFindings(base, head) {
  const after = problems(head);
  if (!base) return { introduced: [], fixed: [], unchecked: [], existing: after.length };
  const before = problems(base);
  const was = indexOf(before);
  const now = indexOf(after);
  const ran = new Set(head.checks.map((c) => c.id));
  const introduced = [];
  for (const c of after) {
    const old = twin(c, was);
    if (!old) introduced.push(c);
    // A warning that became a failure is a new failure.
    else if (c.status === "fail" && old.status === "warn") introduced.push({ ...c, was: "warn" });
  }
  const gone = before.filter((c) => !twin(c, now));
  return {
    introduced,
    // A check that no longer runs (its group left out, or its input only known at run time now) fixed nothing.
    fixed: gone.filter((c) => ran.has(c.id)),
    unchecked: gone.filter((c) => !ran.has(c.id)),
    existing: after.length - introduced.length,
  };
}

const EMPTY = { checks: [], skipped: [], score: null };

/**
 * Audits the working tree in `root` and the base commit, and says what the change introduced and fixed.
 * @param {string} root
 * @param {{ base?: string, only?: string[], maxPages?: number, failOn?: "fail" | "warn", env?: Record<string, string | undefined> }} [options]
 */
export async function runCi(root, options = {}) {
  const { failOn = "fail", env = process.env } = options;
  const audit = (dir, include) => auditRepo(dir, { only: options.only, build: false, include, ...(options.maxPages ? { maxPages: options.maxPages } : {}) });
  const notes = [];
  const repo = await repoOf(root);
  /** @type {{ sha: string, ref: string, how: string } | null} */
  let base = null;
  if (!repo) notes.push(`Not compared: ${root} is not in a git repository, or git is not installed.`);
  else {
    const found = await resolveBase(repo.top, { base: options.base, env });
    if (found.sha) base = found;
    else notes.push(`Not compared: ${found.reason}.`);
  }
  // The files the change touched, as the audit names them: their pages are read even past --max-pages.
  const inRoot = (f) => (!repo?.prefix ? f : f.startsWith(`${repo.prefix}/`) ? f.slice(repo.prefix.length + 1) : null);
  const changed = base && repo ? ((await changedFiles(repo.top, base.sha)) ?? []).map(inRoot).filter((f) => f !== null) : [];

  const head = await audit(root, changed);
  let before = null;
  if (base && repo) {
    try {
      before = await withWorktree(repo.top, base.sha, async (dir) => {
        const at = join(dir, repo.prefix);
        if (!existsSync(at)) return EMPTY;
        try {
          return await audit(at, changed);
        } catch (err) {
          if (err instanceof Error && err.message.startsWith("No pages found")) return EMPTY;
          throw err;
        }
      });
      if (before === EMPTY) notes.push(`${base.ref} has no site in this folder, so every finding is new.`);
    } catch (err) {
      notes.push(`Not compared: ${err instanceof Error ? err.message : String(err)}`);
      base = null;
    }
  }

  const diff = diffFindings(before, head);
  const touched = new Set(changed);
  const changedPages = head.routes.filter((r) => r.file && touched.has(r.file)).map((r) => ({ route: r.route, file: r.file, new: diff.introduced.filter((c) => c.route === r.route).length }));
  if (diff.unchecked.length) notes.push(`${diff.unchecked.length} earlier ${diff.unchecked.length === 1 ? "finding is" : "findings are"} not counted as fixed: ${[...new Set(diff.unchecked.map((c) => c.id))].join(", ")} did not run on the working tree.`);
  const count = (status) => diff.introduced.filter((c) => c.status === status).length;
  return {
    compared: Boolean(before),
    base: before && base ? { ref: base.ref, sha: base.sha, how: base.how } : null,
    framework: head.framework,
    score: { before: before?.score ?? null, after: head.score },
    failOn,
    failed: diff.introduced.some((c) => c.status === "fail" || (failOn === "warn" && c.status === "warn")),
    counts: { newFail: count("fail"), newWarn: count("warn"), fixed: diff.fixed.length, existing: diff.existing },
    new: diff.introduced,
    fixed: diff.fixed,
    changedPages,
    notes: [...notes, ...head.notes],
    audit: head,
  };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const whereOf = (c) => (c.file ? `${c.file}${c.line ? `:${c.line}` : ""}` : "");
const pageOf = (c) => c.route ?? (c.routes ? `${c.routes} routes` : "site");
const baseOf = (r) => (r.base ? `${r.base.ref} (${r.base.sha.slice(0, 7)})` : "");

/** "1 new failure, 2 new warnings, 1 fixed", or "no new problems". */
export function summaryOf(result) {
  const { newFail, newWarn, fixed } = result.counts;
  const parts = [newFail ? plural(newFail, "new failure") : "", newWarn ? plural(newWarn, "new warning") : "", fixed ? `${fixed} fixed` : ""].filter(Boolean);
  return newFail || newWarn ? parts.join(", ") : `no new problems${fixed ? `, ${fixed} fixed` : ""}`;
}

const scoreOf = (r) => `Score ${r.score.before === null ? "" : `${r.score.before} → `}${r.score.after}`;
const existingOf = (r) => (r.counts.existing ? `${plural(r.counts.existing, "finding")} ${r.counts.existing === 1 ? "was" : "were"} already there and ${r.counts.existing === 1 ? "does" : "do"} not count.` : "Nothing else is open.");
const verdictLine = (r) => (r.failed ? `Failed: the change adds ${plural(r.new.filter((c) => c.status === "fail" || r.failOn === "warn").length, "finding")} at or above "${r.failOn}".` : `Passed: the change adds nothing at or above "${r.failOn}".`);

/** The comparison as text. Not for a run that compared nothing: the command prints the plain audit then. */
export function renderCi(result, { maxRows = 40 } = {}) {
  const out = [`SEO check against ${baseOf(result)}: ${summaryOf(result)}`, `${scoreOf(result)}. ${existingOf(result)}`, ""];
  if (result.new.length) {
    out.push("New");
    for (const c of result.new.slice(0, maxRows)) {
      out.push(`[${c.status === "fail" ? "FAIL" : "WARN"}] ${c.id}  ${pageOf(c)}${whereOf(c) ? `  ${whereOf(c)}` : ""}${c.was ? "  (was a warning)" : ""}`, `       ${c.detail}`, `       Fix: ${c.fix}`);
    }
    if (result.new.length > maxRows) out.push(`       +${result.new.length - maxRows} more: --json lists them all`);
    out.push("");
  }
  if (result.fixed.length) {
    out.push("Fixed");
    for (const c of result.fixed.slice(0, maxRows)) out.push(`       ${c.id}  ${pageOf(c)}${whereOf(c) ? `  ${whereOf(c)}` : ""}`);
    if (result.fixed.length > maxRows) out.push(`       +${result.fixed.length - maxRows} more`);
    out.push("");
  }
  if (result.changedPages.length) {
    const shown = result.changedPages.slice(0, 12).map((p) => `${p.route} (${p.new ? plural(p.new, "new finding") : "nothing new"})`);
    out.push(`Changed pages checked: ${shown.join(", ")}${result.changedPages.length > 12 ? `, +${result.changedPages.length - 12} more` : ""}`, "");
  }
  for (const note of result.notes) out.push(note);
  if (result.notes.length) out.push("");
  out.push(verdictLine(result));
  return out.join("\n");
}

/** Text from the site (a title, a link's words) as inert Markdown inside a table cell: no table break, no HTML, no @mention. */
export const cell = (text) => String(text ?? "").replace(/\s*\r?\n\s*/g, " ").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/@/g, "@\u200b").replace(/`/g, "'");
const code = (text) => (text ? `\`${String(text).replace(/[`|\r\n]/g, " ")}\`` : "");

/** The comparison as a pull-request comment body. Starts with `COMMENT_MARKER`, so the Action updates one comment. */
export function renderCiMarkdown(result, { maxRows = 30 } = {}) {
  const out = [COMMENT_MARKER];
  if (!result.compared) {
    out.push("### SEO check: not compared", "", `${result.notes.filter((n) => n.startsWith("Not compared")).map(cell).join(" ") || "There was no base commit to compare with."} The audit of this commit scores ${result.score.after}/100 with ${plural(result.counts.existing, "open finding")}; nothing was compared, so this run cannot fail the check.`);
    return `${out.join("\n")}\n`;
  }
  out.push(`### SEO check: ${summaryOf(result)}`, "", `${scoreOf(result)} against ${code(result.base.ref)} (${code(result.base.sha.slice(0, 7))}). ${existingOf(result)}`, "");
  if (result.new.length) {
    out.push("| Level | Check | Page | Where | What to fix |", "|---|---|---|---|---|");
    for (const c of result.new.slice(0, maxRows)) out.push(`| ${c.status === "fail" ? "**Fail**" : "Warn"} | ${code(c.id)} | ${cell(pageOf(c))} | ${code(whereOf(c))} | ${cell(c.detail)} **Fix:** ${cell(c.fix)} |`);
    if (result.new.length > maxRows) out.push("", `${result.new.length - maxRows} more: run \`npx shipcite ci\` locally for the full list.`);
    out.push("");
  }
  if (result.fixed.length) {
    out.push("<details>", `<summary>${result.fixed.length} fixed</summary>`, "");
    for (const c of result.fixed.slice(0, 100)) out.push(`- ${code(c.id)} on ${cell(pageOf(c))}${whereOf(c) ? ` (${code(whereOf(c))})` : ""}`);
    if (result.fixed.length > 100) out.push(`- and ${result.fixed.length - 100} more`);
    out.push("", "</details>", "");
  }
  if (result.changedPages.length) out.push(`Pages this change touches: ${result.changedPages.slice(0, 12).map((p) => cell(p.route)).join(", ")}${result.changedPages.length > 12 ? `, and ${result.changedPages.length - 12} more` : ""}.`, "");
  out.push(`${verdictLine(result)} <sub>Read from the source of both commits by [shipcite ci](https://github.com/ShipCite/aeo-skills#seo-checks-on-every-pull-request).</sub>`);
  return `${out.join("\n")}\n`;
}
