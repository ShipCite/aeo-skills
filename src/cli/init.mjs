import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { AGENT_IDS, AGENTS, detectAgents } from "../init/agents.mjs";
import { applyPlan, planInit } from "../init/plan.mjs";
import { fail, parseArgs } from "./args.mjs";

const USAGE = `Usage: init [dir] [--agent ${AGENT_IDS.join("|")}|all] [--cloud] [--auth key] [--dry-run] [--yes] [--force] [--json]

Teaches the coding agents this project uses the shipcite commands, each in its own format:
  claude    .claude/skills/shipcite/           a project skill (/shipcite)
  codex     .agents/skills/shipcite/ and a section of AGENTS.md
  gemini    .agents/skills/shipcite/
  cursor    .cursor/rules/shipcite.mdc
  copilot   a section of .github/copilot-instructions.md
  windsurf  .windsurf/rules/shipcite.md

Without --agent it sets up the agents it finds in the repository, else the ones set up on this
machine. It prints what it will write, then asks. Without a terminal it writes only with --yes.

  --agent <names>  One or more of the names above, comma separated, or all
  --cloud          Also add the hosted ShipCite MCP server (https://shipcite.com/api/mcp) to each
                   agent's project config. You sign in from the agent; no key is written anywhere.
  --auth key       With --cloud: the configs send $SHIPCITE_API_KEY from the environment
                   instead of asking for a sign-in. The file names the variable, never the key.
  --dry-run        Print the plan and write nothing
  --yes            Write without asking
  --force          Replace a file init did not write, or a different shipcite MCP entry
  --json           The plan as { agents, detected, actions: [{ path, status, agents, what, reason? }], skipped, steps, written }

Sections in shared files (AGENTS.md, copilot-instructions.md) sit between shipcite:begin and
shipcite:end markers and are updated in place when you run it again; the rest of the file is yours.
Exit status: 0 done or only planned, 1 something was left alone that needs you (see "Left alone").`;

const WORD = { create: "create", update: "update", append: "add to", replace: "update in", unchanged: "up to date" };

function render(plan, { labels, where }) {
  const out = [`shipcite init: ${labels.join(", ")}${where ? ` (found ${where === "repository" ? "in this repository" : "on this machine"})` : ""}`, ""];
  const changes = plan.actions.filter((a) => a.status !== "refuse");
  // A skill's references are one line: the folder and the names.
  const rows = [];
  for (const a of changes) {
    const m = a.path.match(/^(.*\/references\/)([^/]+)$/);
    const last = rows[rows.length - 1];
    if (m && last?.folder === m[1] && last.status === a.status) last.names.push(m[2]);
    else rows.push(m ? { status: a.status, folder: m[1], names: [m[2]], agents: a.agents, what: "" } : { status: a.status, path: a.path, agents: a.agents, what: a.what, note: a.note });
  }
  const width = Math.max(0, ...rows.map((r) => (r.path ?? r.folder).length));
  for (const r of rows) {
    const name = (r.path ?? r.folder).padEnd(width);
    out.push(`  ${WORD[r.status].padEnd(10)} ${name}  ${r.folder ? `${r.names.length} files: ${r.names.map((n) => n.replace(/\.md$/, "")).join(", ")}` : `${r.agents.join(", ")}: ${r.what}${r.note ? ` (${r.note})` : ""}`}`);
  }
  const refused = plan.actions.filter((a) => a.status === "refuse");
  if (refused.length) {
    out.push("", "Left alone");
    for (const a of refused) out.push(`  ${a.path}: ${a.reason}`);
  }
  if (plan.skipped.length) out.push("", ...plan.skipped);
  return out.join("\n");
}

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv, { repeat: ["agent"] });
  if (flags.help) return void process.stdout.write(`${USAGE}\n`);
  for (const name of ["cloud", "dry-run", "yes", "force", "json"]) {
    if (typeof flags[name] !== "string") continue;
    positionals.unshift(flags[name]);
    flags[name] = true;
  }
  const root = resolve(positionals[0] ?? ".");
  if (!existsSync(root)) return fail(`No such folder: ${root}`);
  const auth = flags.auth === undefined ? "oauth" : flags.auth;
  if (auth !== "oauth" && auth !== "key") return fail("--auth takes key (or oauth, the default).");

  const asked = (Array.isArray(flags.agent) ? flags.agent : []).flatMap((v) => v.split(",")).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const unknown = asked.filter((a) => a !== "all" && !AGENT_IDS.includes(a));
  if (unknown.length || (flags.agent !== undefined && !asked.length)) return fail(`--agent takes ${AGENT_IDS.join(", ")} or all${unknown.length ? `, not ${unknown.join(", ")}` : ""}.`);
  const detected = detectAgents((p) => existsSync(join(root, p)), (p) => existsSync(join(homedir(), p)));
  const ids = asked.includes("all") ? AGENT_IDS : asked.length ? AGENT_IDS.filter((id) => asked.includes(id)) : detected.ids;
  if (!ids.length) {
    if (flags.json) return void process.stdout.write(`${JSON.stringify({ agents: [], detected, actions: [], skipped: [], steps: [], written: false }, null, 2)}\n`);
    return void process.stdout.write(`shipcite init: no coding agent found in this repository or on this machine.\nName one: shipcite init --agent ${AGENT_IDS.join("|")}|all\n`);
  }

  const plan = planInit(root, ids, { cloud: Boolean(flags.cloud), auth, force: Boolean(flags.force) });
  const pending = plan.actions.filter((a) => a.status !== "refuse" && a.status !== "unchanged");
  const refused = plan.actions.some((a) => a.status === "refuse");
  const report = (written) => ({
    agents: ids,
    detected,
    actions: plan.actions.map(({ text, ...a }) => a),
    skipped: plan.skipped,
    steps: plan.steps,
    written,
  });

  const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  let go = Boolean(flags.yes) && !flags["dry-run"];
  if (!flags.json) process.stdout.write(`${render(plan, { labels: ids.map((id) => AGENTS[id].label), where: asked.length ? null : detected.where })}\n\n`);
  if (!go && !flags["dry-run"] && !flags.json && tty && pending.length) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`Write ${pending.length} file${pending.length === 1 ? "" : "s"} in ${root}? [y/N] `);
    rl.close();
    go = /^y(es)?$/i.test(answer.trim());
    if (!go) return void process.stdout.write("Nothing written.\n");
  }

  if (!go || !pending.length) {
    if (flags.json) process.stdout.write(`${JSON.stringify(report(false), null, 2)}\n`);
    else if (!pending.length) process.stdout.write(refused ? "Nothing to write.\n" : "Everything is up to date. Nothing written.\n");
    else process.stdout.write(flags["dry-run"] ? "Dry run: nothing written.\n" : "Nothing written: run it again with --yes to write these files.\n");
    if (go && refused) process.exitCode = 1;
    return;
  }
  const written = applyPlan(root, plan);
  if (flags.json) process.stdout.write(`${JSON.stringify(report(true), null, 2)}\n`);
  else {
    const out = [`Wrote ${written} file${written === 1 ? "" : "s"}.`, "", ...plan.after];
    if (plan.steps.length) out.push("", "One step is yours:", ...plan.steps.map((s) => `  ${s}`));
    else if (!flags.cloud) out.push("", "With a ShipCite account: `shipcite init --cloud` adds the hosted MCP server to the same agents.");
    process.stdout.write(`${out.join("\n")}\n`);
  }
  if (refused) process.exitCode = 1;
}
