import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { compareRuns, summarize } from "../answers.mjs";
import { askAll } from "../ask.mjs";
import { VERDICT, measureLift, readPageRows } from "../lift.mjs";
import { renderComparison, renderPastePack, renderReport } from "../report.mjs";
import { DIR, brandsOf, listRuns, loadRun, readChanges, readConfig, saveAnswer, stamp, writeRunFile } from "../store.mjs";
import { fail, footer, parseArgs } from "./args.mjs";

const ASK_USAGE = `Usage: ask [--samples 2] [--only 1,3,5] [--model sonnet] [--concurrency 3] [--run <name>]

Asks Claude every buyer question in .shipcite/config.json the way a person would: an empty folder,
no project files or plugins, a plain assistant prompt and web search. Saves each answer with the
searches it ran and the pages it read, then scores who gets named and cited. Uses your Claude Code
sign-in (no API key); each question takes about half a minute.

--samples 2 asks every question twice. AI answers vary between askings; two samples show which
results hold and which were luck (the report counts every sample as an answer).`;

const SCORE_USAGE = `Usage: score [<run>] [--json]

Scores a run again: after you add competitors to .shipcite/config.json, or paste answers from other
engines into .shipcite/runs/<run>/manual/. Defaults to the latest run.`;

const LIFT_USAGE = `Usage: lift --before <Pages.csv> --after <Pages.csv> [--page <url>]... [--json]

Clicks on the pages you changed, against the pages you did not change. Export the Search Console
Performance report's Pages tab twice, for two windows of the same length: one before the change and
one after it. Pages come from --page, or from .shipcite/changes.json when --page is not given.`;

async function scoreRun(root, run, config) {
  const answers = await loadRun(root, run, config.questions);
  if (!answers.length) throw new Error(`No answers in ${join(DIR, "runs", run)}.`);
  const s = summarize(answers, brandsOf(config));
  const { scored, ...rest } = s;
  await writeRunFile(root, run, "summary.json", `${JSON.stringify({ run, brand: config.brand, questions: config.questions, ...rest, answersScored: scored }, null, 2)}\n`);
  const report = renderReport(s, { brand: config.brand, run, questions: config.questions });
  await writeRunFile(root, run, "report.md", `${report}\n`);
  return { s, report };
}

export async function ask(argv) {
  const { flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write(`${ASK_USAGE}\n`);
  let config;
  try {
    config = await readConfig(".");
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const only = typeof flags.only === "string" ? new Set(flags.only.split(",").map((x) => Number(x.trim())).filter((x) => x > 0)) : null;
  const samples = Math.min(5, Math.max(1, Number(flags.samples) || 1));
  const picked = config.questions
    .map((q, i) => ({ q, n: i + 1 }))
    .filter((x) => !only || only.has(x.n))
    .flatMap((x) => Array.from({ length: samples }, (_, k) => ({ ...x, sample: k + 1 })));
  if (!picked.length) return fail("No question matches --only.");
  const run = typeof flags.run === "string" ? flags.run : stamp();
  const model = typeof flags.model === "string" ? flags.model : undefined;
  process.stderr.write(`Asking Claude ${picked.length / samples} question${picked.length / samples === 1 ? "" : "s"}${samples > 1 ? ` ${samples} times each` : ""} (about ${Math.ceil((picked.length * 30) / Math.max(1, Number(flags.concurrency) || 3) / 60)} min)…\n`);
  let failed = 0;
  let cost = 0;
  const answers = await askAll(
    picked.map((x) => x.q),
    {
      concurrency: Math.min(5, Math.max(1, Number(flags.concurrency) || 3)),
      model,
      onAnswer: (a, done, total) => {
        if (a.error) failed++;
        cost += a.costUsd ?? 0;
        process.stderr.write(`  [${done}/${total}] ${a.error ? `failed: ${a.error}` : `answered (${a.searches.length} search${a.searches.length === 1 ? "" : "es"}, ${a.read.length} pages read)`}: ${a.question.slice(0, 70)}\n`);
      },
    },
  );
  for (let i = 0; i < answers.length; i++) await saveAnswer(".", run, { ...answers[i], n: picked[i].n, ...(samples > 1 ? { sample: picked[i].sample } : {}) });
  if (failed === answers.length) return fail(`Every question failed. First error: ${answers[0]?.error ?? "unknown"}`);
  const { s, report } = await scoreRun(".", run, config);
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ run, ...s, scored: undefined }, null, 2)}\n`);
  process.stdout.write(`${report}\nSaved to ${join(DIR, "runs", run)}/ (answers, summary.json, report.md).${cost ? ` Model usage: about $${cost.toFixed(2)} at API prices.` : ""}\n`);
  process.stdout.write(`Other engines: \`shipcite paste-pack\` lists the questions to paste into ChatGPT, Perplexity or Gemini.${footer("ask")}\n`);
}

export async function score(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write(`${SCORE_USAGE}\n`);
  try {
    const config = await readConfig(".");
    const runs = await listRuns(".");
    const run = positionals[0] ?? runs[runs.length - 1];
    if (!run) return fail("No runs yet. Run `ask` first, or create .shipcite/runs/<name>/manual/ with pasted answers.");
    const { s, report } = await scoreRun(".", run, config);
    if (flags.json) return void process.stdout.write(`${JSON.stringify({ run, ...s, scored: undefined }, null, 2)}\n`);
    process.stdout.write(`${report}\n`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function compare(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write("Usage: compare [<earlier run> <later run>] [--json]\n\nHow each product's numbers moved between two runs (default: the last two).\n");
  try {
    const config = await readConfig(".");
    const runs = await listRuns(".");
    const [a, b] = positionals.length >= 2 ? positionals : runs.slice(-2);
    if (!a || !b) return fail("Compare needs two runs. Run `ask` again after shipping changes.");
    const sa = summarize(await loadRun(".", a, config.questions), brandsOf(config));
    const sb = summarize(await loadRun(".", b, config.questions), brandsOf(config));
    const rows = compareRuns(sa, sb);
    if (flags.json) return void process.stdout.write(`${JSON.stringify({ before: a, after: b, rows }, null, 2)}\n`);
    process.stdout.write(`${renderComparison(rows, a, b)}\n`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function pastePack(argv) {
  const { flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write("Usage: paste-pack [--run <name>]\n\nThe buyer questions to ask ChatGPT, Perplexity, Gemini and others by hand, and where to save each answer.\n");
  try {
    const config = await readConfig(".");
    const runs = await listRuns(".");
    const run = typeof flags.run === "string" ? flags.run : (runs[runs.length - 1] ?? stamp());
    const text = renderPastePack(config.questions, run);
    await writeRunFile(".", run, "paste-pack.md", text);
    process.stdout.write(`${text}\nSaved as ${join(DIR, "runs", run, "paste-pack.md")}.\n`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function lift(argv) {
  const { flags } = parseArgs(argv, { repeat: ["page"] });
  if (flags.help || typeof flags.before !== "string" || typeof flags.after !== "string") return void process.stdout.write(`${LIFT_USAGE}\n`);
  let before;
  let after;
  try {
    before = readPageRows(await readFile(flags.before, "utf8"), basename(flags.before));
    after = readPageRows(await readFile(flags.after, "utf8"), basename(flags.after));
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
  const pages = Array.isArray(flags.page) ? flags.page : (await readChanges(".")).map((c) => c.url);
  if (!pages.length) return fail("Which pages changed? Pass --page <url> (repeatable), or record them in .shipcite/changes.json.");
  const r = measureLift(before, after, pages);
  if (flags.json) return void process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  const out = [`# Did the change work?`, "", VERDICT[r.verdict], ""];
  if (r.controlChangePct !== null) out.push(`The ${fmt(r.controlPages)} pages you did not change went from ${fmt(r.controlBefore)} to ${fmt(r.controlAfter)} clicks (${r.controlChangePct > 0 ? "+" : ""}${r.controlChangePct}%). That is what the changed pages were expected to do.`, "");
  out.push(`Changed pages: ${fmt(r.total.before)} clicks before, ${fmt(r.total.after)} after, ${fmt(r.total.expected)} expected: ${r.total.lift >= 0 ? "+" : ""}${fmt(r.total.lift)} clicks${r.total.liftPct !== null ? ` (${r.total.liftPct > 0 ? "+" : ""}${r.total.liftPct}%)` : ""} against the control group.`, "");
  out.push("| Page | Before | After | Expected | Lift |", "|---|---|---|---|---|");
  for (const p of r.pages) out.push(`| ${p.page}${p.isNew ? " (new)" : ""}${p.readable ? "" : " (too few clicks)"} | ${fmt(p.before)} | ${fmt(p.after)} | ${fmt(p.expected)} | ${p.lift >= 0 ? "+" : ""}${fmt(p.lift)}${p.liftPct !== null ? ` (${p.liftPct > 0 ? "+" : ""}${p.liftPct}%)` : ""} |`);
  if (r.notes.length) out.push("", ...r.notes);
  out.push(footer("lift"));
  process.stdout.write(`${out.join("\n")}\n`);
}
