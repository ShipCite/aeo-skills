/** Markdown reports of answer runs. Pure. */
import { byEngine } from "./answers.mjs";

const ENGINE = { claude: "Claude (web search)", chatgpt: "ChatGPT", perplexity: "Perplexity", gemini: "Gemini", "google-ai": "Google AI Mode", copilot: "Copilot", grok: "Grok" };
export const engineName = (e) => ENGINE[e] ?? e;

/**
 * @param {ReturnType<typeof import("./answers.mjs").summarize>} s
 * @param {{ brand: string, run: string, questions: string[] }} meta
 */
export function renderReport(s, meta) {
  const me = s.brands.find((b) => b.you);
  const out = [];
  const engines = Object.entries(s.engines).map(([e, n]) => `${engineName(e)} ${n}`).join(", ");
  const asked = new Set(s.scored.map((x) => x.n ?? x.question)).size || meta.questions.length;
  out.push(`# Who AI recommends: ${meta.brand}`, "", `Run ${meta.run}: ${s.answers} answer${s.answers === 1 ? "" : "s"} to ${asked} buyer question${asked === 1 ? "" : "s"} (${engines || "none"}).${s.failed ? ` ${s.failed} failed.` : ""}`, "");
  if (me) {
    const leader = s.brands.find((b) => !b.you && b.named > 0);
    let line = `**${me.name} is named in ${me.named} of ${s.answers} answers (${me.namedPct}%)**, first in ${me.first}`;
    line += me.avgPosition !== null ? `, at position ${me.avgPosition} on average` : "";
    line += `, and its site is cited in ${me.cited}.`;
    if (leader && leader.named > me.named) line += ` ${leader.name} is named in ${leader.named} (${leader.namedPct}%).`;
    out.push(line, "");
  }
  out.push("| Product | Named | First | Avg position | Site cited | Site read |", "|---|---|---|---|---|---|");
  for (const b of s.brands) out.push(`| ${b.you ? `**${b.name}** (you)` : b.name} | ${b.named} (${b.namedPct}%) | ${b.first} | ${b.avgPosition ?? "–"} | ${b.cited} | ${b.read} |`);
  out.push("", "Named: the answer names the product. First: named before every other tracked product. Site cited: the answer links to the product's site. Site read: the product's site came back in the engine's own web search for that question.", "");

  if (s.steadiness?.length) {
    out.push("## How steady the answers are", "", `${s.steadiness[0].questions === 1 ? "1 question was" : `${s.steadiness[0].questions} questions were`} asked more than once. "Sometimes" means the product was named in some askings and not others: treat those as open, not won.`, "");
    out.push("| Product | Every time | Sometimes | Never |", "|---|---|---|---|");
    for (const t of s.steadiness.filter((x) => x.always + x.sometimes > 0 || x.you)) out.push(`| ${t.you ? `**${t.name}** (you)` : t.name} | ${t.always} | ${t.sometimes} | ${t.never} |`);
    out.push("");
  }
  if (me && Object.keys(s.engines).length > 1) {
    out.push("## By engine", "");
    for (const [e, v] of Object.entries(byEngine(s, me.name))) out.push(`- ${engineName(e)}: ${me.name} named in ${v.named} of ${v.answers}`);
    out.push("");
  }
  if (s.loses.length) {
    out.push(`## Questions where a competitor is named and ${meta.brand} is not`, "");
    for (const l of s.loses) {
      out.push(`[${l.n}] ${l.question} (${engineName(l.engine)})`, `    Named: ${l.named.join(", ")}`);
      if (l.citedDomains.length) out.push(`    Sources the answer used: ${l.citedDomains.join(", ")}`);
    }
    out.push("");
  }
  if (s.behind.length) {
    out.push(`## Questions where ${meta.brand} is named after a competitor`, "");
    for (const l of s.behind) out.push(`[${l.n}] ${l.question} (${engineName(l.engine)}): after ${l.ahead.join(", ")}`);
    out.push("");
  }
  if (s.open.length) {
    out.push("## Questions where no tracked product is named", "");
    for (const o of s.open) out.push(`[${o.n}] ${o.question}${o.others.length ? ` (names instead: ${o.others.join(", ")})` : ""}`);
    out.push("");
  }
  if (s.citedDomains.length) {
    out.push("## Sites the answers cite most", "", "Getting your product onto these pages (lists, reviews, comparisons, threads) is how you get into the answers that cite them.", "");
    for (const d of s.citedDomains.slice(0, 12)) out.push(`- ${d.domain}: ${d.answers} answer${d.answers === 1 ? "" : "s"}`);
    out.push("");
  }
  if (me?.citedPages.length) out.push(`## ${me.name} pages the answers cite`, "", ...me.citedPages.map((u) => `- ${u}`), "");
  if (s.others.length) {
    out.push("## Other names in the answers", "", "These look like products and appear in two or more answers. If any is a competitor, add it to `competitors` in .shipcite/config.json and run `score` again.", "");
    out.push(s.others.map((o) => `${o.name} (${o.answers})`).join(", "), "");
  }
  return out.join("\n");
}

/** Questions to paste into other engines, with where to save each answer. Pure. */
export function renderPastePack(questions, run) {
  const out = [
    "# Paste pack",
    "",
    "Ask each question in a fresh chat (signed out or in a private window keeps your history out of it), then save the full answer, links included, as a file:",
    "",
    `    .shipcite/runs/${run}/manual/<engine>-<number>.md`,
    "",
    "Engines: chatgpt, perplexity, gemini, google-ai, copilot, grok. Example: `manual/chatgpt-03.md` is ChatGPT's answer to question 3. Then run `score` to fold them into the report.",
    "",
  ];
  questions.forEach((q, i) => out.push(`${String(i + 1).padStart(2, "0")}. ${q}`));
  return `${out.join("\n")}\n`;
}

/**
 * @param {ReturnType<typeof import("./answers.mjs").compareRuns>} rows
 */
export function renderComparison(rows, before, after) {
  const sign = (n, unit = "") => (n === null ? "new" : n > 0 ? `+${n}${unit}` : `${n}${unit}`);
  const out = [`# ${before} → ${after}`, "", "| Product | Named | Change | First | Change | Site cited | Change |", "|---|---|---|---|---|---|---|"];
  for (const r of rows) out.push(`| ${r.you ? `**${r.name}** (you)` : r.name} | ${r.namedPct}% | ${sign(r.namedDelta, " pt")} | ${r.first} | ${sign(r.firstDelta)} | ${r.cited} | ${sign(r.citedDelta)} |`);
  out.push("", "AI answers vary from one asking to the next. A change of a point or two on ten questions is noise; ask the same questions again before reading much into it.");
  return out.join("\n");
}
