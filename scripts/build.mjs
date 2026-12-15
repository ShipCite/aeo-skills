/**
 * The /shipcite skill runs the published npm package at a pinned version (`npx -y shipcite@X`), so the
 * plugin folder holds only Markdown and manifests, as the Claude plugin directory requires.
 * `npm run build` writes package.json's version into the skill and the plugin manifest;
 * `npm run check` fails when they differ (CI runs it), so a release never ships a stale pin.
 *
 * It also writes src/init/instructions.md, the short instructions `shipcite init` gives agents
 * that read one file (AGENTS.md, Copilot, Cursor, Windsurf), cut from the same SKILL.md so the
 * formats never drift; `npm run check` fails when that file is stale.
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { compactInstructions } from "../src/init/instructions.mjs";

const { version } = JSON.parse(await readFile("package.json", "utf8"));
const files = {
  "plugin/skills/shipcite/SKILL.md": [/npx -y shipcite@[0-9][^\s`]*/g, `npx -y shipcite@${version}`],
  "plugin/.claude-plugin/plugin.json": [/"version": "[^"]*"/, `"version": "${version}"`],
};
const check = process.argv.includes("--check");
for (const [file, [pattern, wanted]] of Object.entries(files)) {
  const text = await readFile(file, "utf8");
  const next = text.replace(pattern, wanted);
  if (!pattern.test(text)) throw new Error(`${file}: no version to pin`);
  if (next === text) continue;
  if (check) {
    console.error(`${file} does not match package.json ${version}: run npm run build.`);
    process.exitCode = 1;
  } else {
    await writeFile(file, next);
    console.log(`${file} → ${version}`);
  }
}

const skill = await readFile("plugin/skills/shipcite/SKILL.md", "utf8");
const references = (await readdir("plugin/skills/shipcite/references")).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3));
const instructions = compactInstructions(skill, references);
const target = "src/init/instructions.md";
const current = await readFile(target, "utf8").catch(() => null);
if (current !== instructions) {
  if (check) {
    console.error(`${target} does not match plugin/skills/shipcite/SKILL.md: run npm run build.`);
    process.exitCode = 1;
  } else {
    await writeFile(target, instructions);
    console.log(`${target} ← SKILL.md`);
  }
}
