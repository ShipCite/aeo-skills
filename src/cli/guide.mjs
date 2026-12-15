import { loadSource } from "../init/plan.mjs";
import { fail, parseArgs } from "./args.mjs";

const USAGE = `Usage: guide [name]

Prints one of the playbooks the skill follows, for agents that were given the short instructions
(\`shipcite init\`). Without a name it lists them. \`guide loop\` is the whole loop.`;

const title = (text) => text.match(/^# (.+)$/m)?.[1] ?? "";

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help) return void process.stdout.write(`${USAGE}\n`);
  const source = loadSource();
  const guides = new Map([["loop", source.skill.replace(/^---\n[\s\S]*?\n---\n\s*/, "")], ...source.references.map((r) => [r.name.replace(/\.md$/, ""), r.text])]);
  const name = positionals[0];
  if (!name) {
    const width = Math.max(...[...guides.keys()].map((k) => k.length));
    return void process.stdout.write(`${[...guides].map(([k, text]) => `${k.padEnd(width)}  ${k === "loop" ? "The whole loop: find out, work out why, plan, ship, measure" : title(text)}`).join("\n")}\n\nshipcite guide <name> prints one.\n`);
  }
  const text = guides.get(name.replace(/\.md$/, ""));
  if (!text) return fail(`No guide named "${name}". Guides: ${[...guides.keys()].join(", ")}.`);
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
}
