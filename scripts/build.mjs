/**
 * Bundles every command into one file with no dependencies, inside the skill's own folder, so the
 * skill copied on its own (`npx skills add ShipCite/aeo-skills`) still works.
 * `node scripts/build.mjs --check` fails when the bundle is out of date (CI runs it).
 */
import { build } from "esbuild";
import { chmod, readFile, writeFile } from "node:fs/promises";

const outfile = "plugin/skills/shipcite/scripts/shipcite.mjs";
const result = await build({
  stdin: { contents: `import { main } from "./src/cli/main.mjs";\nawait main(process.argv.slice(2));\n`, resolveDir: ".", sourcefile: "shipcite-entry.mjs" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  write: false,
  legalComments: "none",
  banner: { js: `#!/usr/bin/env node\n// Built from src/ by scripts/build.mjs. Edit the source, not this file.\n// MIT License. https://github.com/ShipCite/aeo-skills` },
});
const code = result.outputFiles[0].text;
if (process.argv.includes("--check")) {
  const current = await readFile(outfile, "utf8").catch(() => "");
  if (current !== code) {
    console.error(`${outfile} is out of date: run npm run build.`);
    process.exitCode = 1;
  }
} else {
  await writeFile(outfile, code);
  await chmod(outfile, 0o755);
  console.log(`${outfile} (${(code.length / 1024).toFixed(1)} KB)`);
}
