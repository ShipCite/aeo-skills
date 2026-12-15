/**
 * The short instructions `init` gives agents that read one always-on file (AGENTS.md, Copilot,
 * Cursor and Windsurf rules), cut from the skill so there is one source: the introduction, the
 * rules and the routing table of plugin/skills/shipcite/SKILL.md. The playbooks the table points
 * to stay in the package and are read with `shipcite guide <name>`.
 * `npm run build` writes the result to src/init/instructions.md; `npm run check` fails when it is stale.
 */

/** A part of the skill from one heading up to the next heading of the same level, without the heading. */
function part(body, heading, until) {
  const from = body.indexOf(`\n${heading}\n`);
  const to = body.indexOf(`\n${until}\n`, from + 1);
  if (from < 0 || to < 0) throw new Error(`SKILL.md: expected "${heading}" followed by "${until}".`);
  return body.slice(from + heading.length + 2, to).trim();
}

/** @param {string} skill The text of SKILL.md. @param {string[]} references The names of the reference files (without .md). */
export function compactInstructions(skill, references) {
  const body = `\n${skill.replace(/^---\n[\s\S]*?\n---\n/, "")}`;
  const linked = [...new Set([...body.matchAll(/`references\/([a-z0-9-]+)\.md`/g)].map((m) => m[1]))];
  const missing = linked.filter((name) => !references.includes(name));
  if (missing.length) throw new Error(`SKILL.md points to references that do not exist: ${missing.join(", ")}.`);
  const guides = (text) => text.replace(/`references\/([a-z0-9-]+)\.md`/g, "`shipcite guide $1`");
  const intro = part(body, "# ShipCite", "## Rules")
    .replace("This skill finds out", "This playbook finds out")
    .replace("the version this skill was written for", "the version these instructions were written for");
  const rules = guides(part(body, "## Rules", "## What the user asked for"));
  const table = guides(part(body, "## What the user asked for", "## The whole loop"))
    .replace(", or just `/shipcite`", "")
    .replace("The whole loop below", "The whole loop: `shipcite guide loop`");
  if (/references\/|\/shipcite`| below\b/.test(`${rules}\n${table}`)) throw new Error("SKILL.md: the rules or the routing table say something the short instructions cannot carry over (a references/ path, /shipcite, or \"below\").");
  return [
    "## ShipCite: AI search and SEO for this site",
    "",
    intro,
    "",
    "### Rules",
    "",
    rules,
    "",
    "### What the user asked for",
    "",
    table,
    "",
    "Each `shipcite guide <name>` prints the full procedure for its row: read it before you start. `shipcite guide` lists them all.",
    "",
  ].join("\n");
}
