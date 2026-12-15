import { resolve } from "node:path";
import { CHECKS, GROUPS, auditRepo } from "../audit/index.mjs";
import { fail, footer, parseArgs } from "./args.mjs";

const USAGE = `Usage: audit [dir] [--url http://localhost:3000] [--only meta,links,…] [--fail-on fail|warn] [--max-pages 200] [--json]

A technical SEO audit of the repository in [dir] (default: the current folder). It reads the source
(routes, metadata, sitemap, robots, JSON-LD, images, links) and, when there is an up-to-date build
folder (out/, dist/, build/, _site/, public/, .next/server/app) or a --url, the real HTML as well.
Nothing is built or executed, and no request leaves the machine unless --url names a server.

  --url <origin>       Also crawl this server (your dev or preview server). GET only, same host only,
                       robots.txt respected, /api never opened.
  --only <groups>      Run some groups: ${GROUPS.join(", ")}
  --fail-on fail|warn  Exit with status 1 when a check fails (or warns). Default: always exit 0.
  --max-pages <n>      Pages to read from source and from the crawl or build (default 200)
  --exclude </a,/b>    Path prefixes the crawl must not open (with --url)
  --concurrency <n>    Requests at a time with --url (default 6)
  --timeout <seconds>  Per request with --url (default 20)
  --no-build           Ignore a build folder and read the source only
  --stale-build        Read a build folder even when source files changed after it was built
  --json               { version, framework, source, score, counts, checks, routes, skipped, fixFirst, notes }`;

const LABEL = { fail: "FAIL", warn: "WARN" };
const where = (c) => `${c.route ?? (c.routes ? `${c.routes} routes` : "site")}${c.file ? `  ${c.file}${c.line ? `:${c.line}` : ""}` : ""}`;
const number = (v, name, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`--${name} takes a whole number from ${min} to ${max}.`);
  return n;
};

/** The audit as text: failures first, then warnings, each check with at most five places and how to fix it. */
export function renderAudit(report, { maxRows = 5 } = {}) {
  const titles = Object.assign({}, ...Object.values(CHECKS));
  const out = [];
  const from = report.source.rendered ? `source + HTML from ${report.source.from}` : "source only";
  out.push(`Technical SEO audit: ${report.framework}, ${report.counts.pages} pages (${from})`);
  const ids = (status) => new Set(report.checks.filter((c) => c.status === status).map((c) => c.id)).size;
  out.push(`Score ${report.score}/100: ${ids("fail")} ${ids("fail") === 1 ? "check" : "checks"} failing, ${ids("warn")} with warnings, ${report.counts.pass} passed${report.skipped.length ? `, ${report.skipped.length} not run` : ""}`, "");
  for (const status of ["fail", "warn"]) {
    const list = report.checks.filter((c) => c.status === status);
    if (!list.length) continue;
    for (const group of GROUPS) {
      const inGroup = list.filter((c) => c.group === group);
      const byId = new Map();
      for (const c of inGroup) byId.set(c.id, [...(byId.get(c.id) ?? []), c]);
      for (const [id, found] of byId) {
        out.push(`[${LABEL[status]}] ${id} (${found.length})  ${titles[id] ?? ""}`.trimEnd());
        for (const c of found.slice(0, maxRows)) {
          out.push(`       ${where(c)}`, `         ${c.detail}${c.routes ? ` On ${c.routes} routes, such as ${c.examples.slice(0, 3).join(", ")}.` : ""}`);
        }
        if (found.length > maxRows) out.push(`       +${found.length - maxRows} more`);
        out.push(`       Fix: ${found[0].fix}`, "");
      }
    }
  }
  if (!report.checks.some((c) => c.status !== "pass")) out.push("Nothing to fix: every check that ran passed.", "");
  const passed = GROUPS.map((g) => [g, report.checks.filter((c) => c.status === "pass" && c.group === g).length]).filter(([, n]) => n);
  if (passed.length) out.push(`[PASS] ${passed.map(([g, n]) => `${g} ${n}`).join(", ")}`);
  if (report.skipped.length) {
    out.push("", "Not run:");
    const byReason = new Map();
    for (const s of report.skipped) byReason.set(s.reason, [...(byReason.get(s.reason) ?? []), s.id]);
    for (const [reason, list] of byReason) out.push(`  ${list.join(", ")}: ${reason}`);
  }
  for (const note of report.notes) out.push("", note);
  if (report.fixFirst.length) {
    out.push("", "Fix these first");
    report.fixFirst.forEach((f, i) => {
      const first = report.checks.find((c) => c.id === f.id && c.status !== "pass");
      out.push(`[${i + 1}] ${f.id} (${f.count} ${f.count === 1 ? "finding" : "findings"}, ${f.cost} off the score): ${first?.fix ?? ""}`);
    });
  }
  return out.join("\n");
}

/** Progress of a crawl on stderr: every failure, and every tenth page. */
export function crawlProgress({ path, status, error, done, of }) {
  if (status === 0) process.stderr.write(`  [${done}/${of}] ${path} failed: ${error}\n`);
  else if (done === 1 || done % 10 === 0) process.stderr.write(`  [${done}/${of}] ${path} ${status}\n`);
}

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write(`${USAGE}\n`);
  // A switch takes no value: `--json ./site` names the folder, it does not set --json to it.
  for (const name of ["json", "no-build", "stale-build"]) {
    if (typeof flags[name] !== "string") continue;
    positionals.unshift(flags[name]);
    flags[name] = true;
  }
  const root = resolve(positionals[0] ?? ".");
  const failOn = flags["fail-on"];
  if (failOn !== undefined && failOn !== "fail" && failOn !== "warn") return fail("--fail-on takes fail or warn.");
  const only = typeof flags.only === "string" ? flags.only.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const unknown = only.filter((g) => !GROUPS.includes(g));
  if (unknown.length) return fail(`Unknown group${unknown.length === 1 ? "" : "s"} in --only: ${unknown.join(", ")}. Groups: ${GROUPS.join(", ")}.`);
  let url;
  if (flags.url !== undefined) {
    try {
      url = new URL(typeof flags.url === "string" && /^https?:\/\//i.test(flags.url) ? flags.url : `http://${flags.url}`).toString();
    } catch {
      return fail(`--url takes an address like http://localhost:3000, not "${flags.url}".`);
    }
  }
  let report;
  try {
    report = await auditRepo(root, {
      url,
      only,
      build: !flags["no-build"],
      staleBuild: Boolean(flags["stale-build"]),
      ...(url ? { onFetch: crawlProgress } : {}),
      exclude: typeof flags.exclude === "string" ? flags.exclude.split(",").map((s) => s.trim()).filter((s) => s.startsWith("/")) : [],
      ...(flags["max-pages"] !== undefined ? { maxPages: number(flags["max-pages"], "max-pages", 1, 5000) } : {}),
      ...(flags.concurrency !== undefined ? { concurrency: number(flags.concurrency, "concurrency", 1, 16) } : {}),
      ...(flags.timeout !== undefined ? { timeoutMs: number(flags.timeout, "timeout", 1, 300) * 1000 } : {}),
    });
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  if (flags.json) process.stdout.write(`${JSON.stringify({ version: 1, ...report }, null, 2)}\n`);
  else process.stdout.write(`${renderAudit(report)}\n${footer("audit")}\n`);
  if (failOn && report.checks.some((c) => c.status === "fail" || (failOn === "warn" && c.status === "warn"))) process.exitCode = 1;
}
