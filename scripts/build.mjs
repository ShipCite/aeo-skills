/**
 * Bundles each skill's command into one file with no dependencies, inside the skill's own folder,
 * so a skill copied on its own (`npx skills add ShipCite/aeo-skills --skill llms-txt`) still works.
 * `node scripts/build.mjs --check` fails when a bundle is out of date (CI runs it).
 */
import { build } from "esbuild";
import { readFile } from "node:fs/promises";

const SKILLS = {
  "ai-crawler-check": "crawler-check",
  "llms-txt": "llms-txt",
  "write-post": "repo-post",
  "gsc-opportunities": "gsc-opportunities",
};

const check = process.argv.includes("--check");
let stale = 0;
for (const [skill, cli] of Object.entries(SKILLS)) {
  const outfile = `skills/${skill}/scripts/${cli}.mjs`;
  const result = await build({
    stdin: { contents: `import { main } from "./src/cli/${cli}.mjs";\nawait main(process.argv.slice(2));\n`, resolveDir: ".", sourcefile: `${cli}-entry.mjs` },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    write: false,
    legalComments: "none",
    banner: { js: `#!/usr/bin/env node\n// Built from src/cli/${cli}.mjs by scripts/build.mjs. Edit the source, not this file.\n// MIT License. https://github.com/ShipCite/aeo-skills` },
  });
  const code = result.outputFiles[0].text;
  if (check) {
    const current = await readFile(outfile, "utf8").catch(() => "");
    if (current !== code) {
      console.error(`${outfile} is out of date: run npm run build.`);
      stale++;
    }
  } else {
    const { writeFile, chmod } = await import("node:fs/promises");
    await writeFile(outfile, code);
    await chmod(outfile, 0o755);
    console.log(`${outfile} (${(code.length / 1024).toFixed(1)} KB)`);
  }
}
if (stale) process.exitCode = 1;
