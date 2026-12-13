/**
 * The `.shipcite/` folder in the project: one config (the site, its competitors, the buyer
 * questions), one folder per run of answers, and the log of shipped changes that measuring reads.
 * Plain JSON and Markdown, so it can be committed, diffed and read by people.
 *
 * .shipcite/config.json                     site, brand, competitors, questions
 * .shipcite/runs/<stamp>/answers/claude-01.json
 * .shipcite/runs/<stamp>/manual/chatgpt-01.md   answers pasted from other engines
 * .shipcite/runs/<stamp>/summary.json           scores
 * .shipcite/changes.json                    what shipped, where and when
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { urlsIn } from "./answers.mjs";

export const DIR = ".shipcite";

/**
 * @typedef {{ domain: string, brand: string, aliases?: string[], competitors: { name: string, domain?: string, aliases?: string[] }[], questions: string[] }} Config
 * @typedef {{ url: string, kind: string, shippedAt: string, summary?: string, pr?: string }} Change
 */

/** Checks a config and says exactly what is wrong. Pure. */
export function validateConfig(c) {
  const errors = [];
  if (!c || typeof c !== "object") return ["config.json must be a JSON object."];
  if (typeof c.domain !== "string" || !c.domain) errors.push('"domain" is missing (yoursite.com).');
  if (typeof c.brand !== "string" || !c.brand) errors.push('"brand" is missing (the product name as people write it).');
  if (!Array.isArray(c.competitors)) errors.push('"competitors" must be a list of { "name", "domain" }.');
  else c.competitors.forEach((x, i) => typeof x?.name !== "string" && errors.push(`competitors[${i}] has no "name".`));
  if (!Array.isArray(c.questions) || !c.questions.length) errors.push('"questions" must list the buyer questions to ask.');
  else if (c.questions.some((q) => typeof q !== "string" || !q.trim())) errors.push('"questions" must be strings.');
  return errors;
}

/** The tracked products: you first, then the competitors. Pure. */
export function brandsOf(c) {
  return [{ name: c.brand, domain: c.domain, aliases: c.aliases ?? [], you: true }, ...c.competitors.map((x) => ({ name: x.name, domain: x.domain, aliases: x.aliases ?? [] }))];
}

export async function readConfig(root = ".") {
  const path = join(root, DIR, "config.json");
  let raw;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    throw new Error(`No ${path}. Run /shipcite in Claude Code to set it up, or write it by hand: { "domain", "brand", "competitors": [{ "name", "domain" }], "questions": [] }.`);
  }
  let c;
  try {
    c = JSON.parse(raw);
  } catch (err) {
    throw new Error(`${path} is not valid JSON: ${err instanceof Error ? err.message : err}`);
  }
  const errors = validateConfig(c);
  if (errors.length) throw new Error(`${path}: ${errors.join(" ")}`);
  return /** @type {Config} */ (c);
}

/** "2026-12-13T1530" for the current minute (UTC). */
export const stamp = (d = new Date()) => d.toISOString().slice(0, 16).replace(/:/g, "");

export async function listRuns(root = ".") {
  try {
    return (await readdir(join(root, DIR, "runs"), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
}

export async function saveAnswer(root, run, a) {
  const dir = join(root, DIR, "runs", run, "answers");
  await mkdir(dir, { recursive: true });
  const sample = a.sample && a.sample > 1 ? `-s${a.sample}` : "";
  await writeFile(join(dir, `${a.engine}-${String(a.n).padStart(2, "0")}${sample}.json`), `${JSON.stringify(a, null, 2)}\n`);
}

/**
 * Every answer in a run: the JSON answers from `ask`, plus answers pasted by hand into
 * `manual/<engine>-<n>.md` (the question comes from the config by number).
 * @returns {Promise<import("./answers.mjs").Answer[]>}
 */
export async function loadRun(root, run, questions) {
  const base = join(root, DIR, "runs", run);
  const out = [];
  for (const f of (await readdir(join(base, "answers")).catch(() => [])).filter((x) => x.endsWith(".json")).sort()) {
    out.push(JSON.parse(await readFile(join(base, "answers", f), "utf8")));
  }
  for (const f of (await readdir(join(base, "manual")).catch(() => [])).sort()) {
    const m = /^([a-z0-9]+(?:-[a-z]+)*)-(\d+)\.(md|txt)$/i.exec(f);
    if (!m) continue;
    const n = Number(m[2]);
    const text = (await readFile(join(base, "manual", f), "utf8")).trim();
    if (!text) continue;
    out.push({ question: questions[n - 1] ?? `Question ${n}`, engine: m[1].toLowerCase(), answer: text, searches: [], read: [], cited: urlsIn(text), n });
  }
  return out;
}

export async function writeRunFile(root, run, name, content) {
  const dir = join(root, DIR, "runs", run);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), content);
}

/** @returns {Promise<Change[]>} */
export async function readChanges(root = ".") {
  try {
    const c = JSON.parse(await readFile(join(root, DIR, "changes.json"), "utf8"));
    return Array.isArray(c) ? c : Array.isArray(c.changes) ? c.changes : [];
  } catch {
    return [];
  }
}
