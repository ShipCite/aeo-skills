/**
 * `shipcite init`: what would be written for a set of agents, and writing it. The plan is worked out
 * from the files as they are now, so it is the same list whether it is only shown or carried out,
 * and running it twice changes nothing the second time.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENTS, KEY_ENV } from "./agents.mjs";
import { ownedFile, withJsonKey, withSection, withTomlBlock } from "./files.mjs";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const SKILL_DIR = join(PACKAGE, "plugin", "skills", "shipcite");

/** The skill as the package ships it: SKILL.md, its references, and the short instructions cut from it. */
export function loadSource() {
  const skill = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
  const references = readdirSync(join(SKILL_DIR, "references")).filter((f) => f.endsWith(".md")).sort();
  return {
    skill,
    description: (skill.match(/^description: (.+)$/m)?.[1] ?? "").trim(),
    references: references.map((name) => ({ name, text: readFileSync(join(SKILL_DIR, "references", name), "utf8") })),
    instructions: readFileSync(join(PACKAGE, "src", "init", "instructions.md"), "utf8"),
  };
}

/** A path inside the project that is not reached through a link leading out of it. */
function safe(root, path) {
  let at = join(root, path);
  if (existsSync(at) && lstatSync(at).isSymbolicLink()) return false;
  while (!existsSync(at)) at = dirname(at);
  const real = realpathSync(at);
  const top = realpathSync(root);
  return real === top || real.startsWith(top + sep);
}

/**
 * Every file `init` would touch for these agents, with what happens to each.
 * @param {string} root
 * @param {string[]} ids Agent ids, in the order to report them.
 * @param {{ cloud?: boolean, auth?: "oauth" | "key", force?: boolean, source?: ReturnType<typeof loadSource> }} [options]
 */
export function planInit(root, ids, options = {}) {
  const { cloud = false, auth = "oauth", force = false, source = loadSource() } = options;
  const context = { devin: existsSync(join(root, ".devin")) && !existsSync(join(root, ".windsurf")) };
  /** @type {Map<string, { path: string, agents: string[], what: string, compute: (existing: string | null) => { text?: string, status?: string, error?: string, note?: string } }>} */
  const wanted = new Map();
  const add = (id, path, what, compute) => {
    const have = wanted.get(path);
    if (have) have.agents.push(AGENTS[id].label);
    else wanted.set(path, { path, agents: [AGENTS[id].label], what, compute });
  };
  const skipped = [];
  for (const id of ids) {
    const agent = AGENTS[id];
    for (const t of agent.targets(context)) {
      if (t.kind === "skill") {
        add(id, `${t.path}/SKILL.md`, t.what, (existing) => ownedFile(existing, source.skill, { force }));
        for (const ref of source.references) add(id, `${t.path}/references/${ref.name}`, "reference", (existing) => ownedFile(existing, ref.text, { force }));
      } else if (t.kind === "file") add(id, t.path, t.what, (existing) => ownedFile(existing, `${t.front(source.description)}\n\n${source.instructions}`, { force }));
      else add(id, t.path, t.what, (existing) => withSection(existing, source.instructions));
    }
    if (!cloud) continue;
    for (const t of agent.cloud(auth)) {
      if (t.kind === "json") add(id, t.path, "hosted MCP server", (existing) => withJsonKey(existing, t.key, t.value, { force }));
      else add(id, t.path, "hosted MCP server", (existing) => withTomlBlock(existing, t.block, t.table));
    }
    if (agent.cloudSkipped) skipped.push(agent.cloudSkipped);
  }
  const actions = [...wanted.values()].map((w) => {
    const base = { path: w.path, agents: w.agents, what: w.what };
    if (!safe(root, w.path)) return { ...base, status: "refuse", reason: "it is, or sits behind, a link that leads out of this folder" };
    const file = join(root, w.path);
    let existing = null;
    try {
      existing = existsSync(file) ? readFileSync(file, "utf8") : null;
    } catch {
      return { ...base, status: "refuse", reason: "it is not a file that can be read" };
    }
    const r = w.compute(existing);
    if (r.error) return { ...base, status: "refuse", reason: r.error };
    return { ...base, status: r.status, text: r.text, ...(r.note ? { note: r.note } : {}) };
  });
  const steps = cloud ? ids.map((id) => AGENTS[id].signIn).filter(Boolean) : [];
  if (cloud && auth === "key" && steps.length) steps.splice(0, steps.length, `Set ${KEY_ENV} in your shell to a key from ShipCite (Settings, MCP server). The config files name the variable; the key itself is written nowhere.`);
  return { actions, skipped, steps, after: ids.map((id) => AGENTS[id].after) };
}

/** Carries a plan out: every action that changes something, written whole (a temporary file, then a rename). */
export function applyPlan(root, plan) {
  let written = 0;
  for (const a of plan.actions) {
    if (a.status === "refuse" || a.status === "unchanged" || a.text === undefined) continue;
    const file = join(root, a.path);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.shipcite-tmp`;
    writeFileSync(tmp, a.text);
    renameSync(tmp, file);
    written++;
  }
  return written;
}
