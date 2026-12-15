import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { AGENT_IDS, MCP_URL, detectAgents } from "../src/init/agents.mjs";
import { BEGIN, END, OWNED, ownedFile, withJsonKey, withSection, withTomlBlock } from "../src/init/files.mjs";
import { compactInstructions } from "../src/init/instructions.mjs";
import { loadSource, planInit } from "../src/init/plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const bin = join(here, "..", "bin", "shipcite.mjs");
const run = promisify(execFile);

/** A project folder with some files, and an empty home so nothing on this machine is detected. */
async function project(tree = {}) {
  const root = await mkdtemp(join(tmpdir(), "shipcite-init-"));
  const home = await mkdtemp(join(tmpdir(), "shipcite-home-"));
  for (const [path, content] of Object.entries(tree)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  const cli = (...args) =>
    run(process.execPath, [bin, "init", ...args], { cwd: root, env: { ...process.env, HOME: home, USERPROFILE: home } }).then(
      (r) => ({ code: 0, ...r }),
      (err) => ({ code: err.code, stdout: err.stdout, stderr: err.stderr }),
    );
  const read = (path) => readFile(join(root, path), "utf8").catch(() => null);
  const done = () => Promise.all([rm(root, { recursive: true, force: true }), rm(home, { recursive: true, force: true })]);
  return { root, cli, read, done };
}

/** Every file under a folder, as sorted relative paths. */
async function files(root, dir = "") {
  const out = [];
  for (const e of await readdir(join(root, dir), { withFileTypes: true })) {
    const path = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await files(root, path)));
    else out.push(path);
  }
  return out.sort();
}

test("init: without --yes and without a terminal it prints the plan and writes nothing; --dry-run the same", async () => {
  const p = await project({ "AGENTS.md": "# Agents\n\nUse pnpm.\n", "package.json": "{}" });
  try {
    const before = await files(p.root);
    const plan = await p.cli("--agent", "all", "--cloud");
    assert.equal(plan.code, 0);
    assert.match(plan.stdout, /^shipcite init: Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot, Windsurf\n/);
    assert.match(plan.stdout, /create {5}\.claude\/skills\/shipcite\/SKILL\.md/);
    assert.match(plan.stdout, /create {5}\.claude\/skills\/shipcite\/references\/ +\d+ files: ci, cloud, crawlers,/);
    assert.match(plan.stdout, /add to {5}AGENTS\.md +Codex: ShipCite section/);
    assert.match(plan.stdout, /create {5}\.mcp\.json +Claude Code, GitHub Copilot: hosted MCP server/);
    assert.match(plan.stdout, /Windsurf: no MCP config written/);
    assert.match(plan.stdout, /Nothing written: run it again with --yes/);
    assert.deepEqual(await files(p.root), before);

    const dry = await p.cli("--agent", "all", "--cloud", "--dry-run", "--yes");
    assert.equal(dry.code, 0);
    assert.match(dry.stdout, /Dry run: nothing written\./);
    assert.deepEqual(await files(p.root), before);
    assert.equal(await p.read("AGENTS.md"), "# Agents\n\nUse pnpm.\n");

    // --json is the same plan, with nothing written.
    const json = JSON.parse((await p.cli("--agent", "cursor,claude", "--json")).stdout);
    assert.deepEqual(json.agents, ["claude", "cursor"]);
    assert.equal(json.written, false);
    assert.ok(json.actions.every((a) => a.status === "create" && a.text === undefined));
    assert.deepEqual(await files(p.root), before);
  } finally {
    await p.done();
  }
});

test("init --yes: each agent gets its own format, from one source, and running it again changes nothing", async () => {
  const p = await project({ "AGENTS.md": "# Agents\n\nUse pnpm.\n" });
  try {
    const first = await p.cli("--agent", "all", "--yes");
    assert.equal(first.code, 0, first.stdout + first.stderr);
    assert.match(first.stdout, /Wrote \d+ files\./);
    const source = loadSource();

    // Claude Code, and Codex and Gemini through the shared .agents folder: the skill itself, whole.
    for (const dir of [".claude/skills/shipcite", ".agents/skills/shipcite"]) {
      const skill = await p.read(`${dir}/SKILL.md`);
      assert.ok(skill.startsWith("---\nname: shipcite\n"), "frontmatter stays the first line");
      assert.ok(skill.startsWith(source.skill.trimEnd()) && skill.endsWith(`${OWNED}\n`));
      assert.deepEqual((await readdir(join(p.root, dir, "references"))).sort(), source.references.map((r) => r.name));
    }
    // Codex and Copilot: a marked section; what was in the file stays.
    const agents = await p.read("AGENTS.md");
    assert.ok(agents.startsWith("# Agents\n\nUse pnpm.\n\n" + BEGIN + "\n## ShipCite"));
    assert.ok(agents.endsWith(`${END}\n`));
    const copilot = await p.read(".github/copilot-instructions.md");
    assert.ok(copilot.startsWith(`${BEGIN}\n## ShipCite`) && copilot.includes("`shipcite guide write-post`"));
    // Cursor and Windsurf: a rule file with the frontmatter each documents.
    const cursor = await p.read(".cursor/rules/shipcite.mdc");
    assert.match(cursor, /^---\ndescription: "Finds out who AI recommends.*"\nalwaysApply: false\n---\n\n## ShipCite/);
    const windsurf = await p.read(".windsurf/rules/shipcite.md");
    assert.match(windsurf, /^---\ntrigger: model_decision\ndescription: ".*"\n---\n\n## ShipCite/);
    // The short instructions are the same text everywhere.
    for (const text of [agents, copilot, cursor, windsurf]) assert.ok(text.includes(source.instructions.trim()));
    // Without --cloud no MCP config is written.
    for (const f of [".mcp.json", ".cursor/mcp.json", ".codex/config.toml", ".gemini/settings.json"]) assert.equal(await p.read(f), null);

    const snapshot = Object.fromEntries(await Promise.all((await files(p.root)).map(async (f) => [f, await p.read(f)])));
    const second = await p.cli("--agent", "all", "--yes");
    assert.equal(second.code, 0);
    assert.match(second.stdout, /Everything is up to date\. Nothing written\./);
    assert.doesNotMatch(second.stdout, /\b(create|add to|update)\b {2}/);
    assert.deepEqual(Object.fromEntries(await Promise.all((await files(p.root)).map(async (f) => [f, await p.read(f)]))), snapshot);
  } finally {
    await p.done();
  }
});

test("init: a section is replaced between its markers, and a file init did not write is never overwritten without --force", async () => {
  const p = await project({
    "AGENTS.md": `# Agents\n\nBefore.\n\n${BEGIN}\nold shipcite text\n${END}\n\nAfter.\n`,
    ".cursor/rules/shipcite.mdc": "---\nalwaysApply: true\n---\nMy own rule.\n",
    ".github/copilot-instructions.md": `Rules.\n${BEGIN}\nhalf a section\n`,
  });
  try {
    const r = await p.cli("--agent", "codex,cursor,copilot", "--yes");
    assert.equal(r.code, 1, "something was left alone");
    assert.match(r.stdout, /update in {2}AGENTS\.md/);
    assert.match(r.stdout, /Left alone\n {2}\.cursor\/rules\/shipcite\.mdc: it exists and was not written by shipcite init: --force replaces it\n {2}\.github\/copilot-instructions\.md: its ShipCite markers are damaged/);
    const agents = await p.read("AGENTS.md");
    assert.ok(agents.startsWith("# Agents\n\nBefore.\n\n") && agents.endsWith("\n\nAfter.\n"));
    assert.ok(!agents.includes("old shipcite text") && agents.includes("## ShipCite"));
    assert.equal(agents.split(BEGIN).length, 2, "one section, not two");
    assert.equal(await p.read(".cursor/rules/shipcite.mdc"), "---\nalwaysApply: true\n---\nMy own rule.\n");
    assert.equal(await p.read(".github/copilot-instructions.md"), `Rules.\n${BEGIN}\nhalf a section\n`);

    const forced = await p.cli("--agent", "cursor", "--yes", "--force");
    assert.equal(forced.code, 0);
    assert.match(await p.read(".cursor/rules/shipcite.mdc"), /alwaysApply: false[\s\S]*Installed by `shipcite init`/);
    // Its own file, edited by hand since, is its own to update.
    await writeFile(join(p.root, ".cursor/rules/shipcite.mdc"), `stale\n\n${OWNED}\n`);
    assert.equal((await p.cli("--agent", "cursor", "--yes")).code, 0);
    assert.match(await p.read(".cursor/rules/shipcite.mdc"), /^---\ndescription: /);
  } finally {
    await p.done();
  }
});

test("init --cloud: the hosted MCP server in each client's format, merged into what is there, and never a key", async () => {
  const p = await project({
    ".mcp.json": JSON.stringify({ mcpServers: { other: { command: "x" } } }),
    ".gemini/settings.json": "{ // comments make this not plain JSON\n}",
    ".codex/config.toml": 'model = "gpt"\n',
  });
  try {
    const r = await p.cli("--agent", "all", "--cloud", "--yes");
    assert.equal(r.code, 1);
    assert.match(r.stdout, /\.gemini\/settings\.json: it is not plain JSON/);
    assert.match(r.stdout, /One step is yours:\n {2}Claude Code: .*\/mcp/);
    assert.deepEqual(JSON.parse(await p.read(".mcp.json")), { mcpServers: { other: { command: "x" }, shipcite: { type: "http", url: MCP_URL } } });
    assert.deepEqual(JSON.parse(await p.read(".cursor/mcp.json")), { mcpServers: { shipcite: { url: MCP_URL } } });
    assert.equal(await p.read(".codex/config.toml"), `model = "gpt"\n\n# shipcite:begin (written by \`shipcite init\`; run it again to update)\n[mcp_servers.shipcite]\nurl = "${MCP_URL}"\n# shipcite:end\n`);
    assert.equal(await p.read(".gemini/settings.json"), "{ // comments make this not plain JSON\n}");
    assert.equal(await p.read(".windsurf/mcp_config.json"), null);
    assert.equal(await p.read(".devin/mcp_config.json"), null);

    // --auth key names the environment variable in each client's own syntax; a different entry needs --force.
    const key = await p.cli("--agent", "claude,cursor,codex", "--cloud", "--auth", "key", "--yes");
    assert.equal(key.code, 1);
    assert.match(key.stdout, /\.mcp\.json: it already has a different "mcpServers\.shipcite": --force replaces it/);
    const forced = await p.cli("--agent", "claude,cursor,codex", "--cloud", "--auth", "key", "--yes", "--force");
    assert.equal(forced.code, 0, forced.stdout);
    assert.match(forced.stdout, /Set SHIPCITE_API_KEY in your shell/);
    assert.equal(JSON.parse(await p.read(".mcp.json")).mcpServers.shipcite.headers.Authorization, "Bearer ${SHIPCITE_API_KEY}");
    assert.equal(JSON.parse(await p.read(".cursor/mcp.json")).mcpServers.shipcite.headers.Authorization, "Bearer ${env:SHIPCITE_API_KEY}");
    assert.match(await p.read(".codex/config.toml"), /^model = "gpt"\n[\s\S]*bearer_token_env_var = "SHIPCITE_API_KEY"\n# shipcite:end\n$/);
    for (const f of await files(p.root)) assert.doesNotMatch(await p.read(f), /sc_(live|oat)_/, `${f} holds no key`);
  } finally {
    await p.done();
  }
});

test("init: agents are found in the repository, else on the machine, else it asks for --agent", async () => {
  const none = await project({ "package.json": "{}" });
  const some = await project({ ".cursor/rules/x.mdc": "x", "CLAUDE.md": "# c" });
  try {
    const r = await none.cli();
    assert.equal(r.code, 0);
    assert.match(r.stdout, /no coding agent found in this repository or on this machine\.\nName one: shipcite init --agent /);
    assert.deepEqual(await files(none.root), ["package.json"]);
    assert.match((await some.cli()).stdout, /^shipcite init: Claude Code, Cursor \(found in this repository\)/);
    assert.equal((await some.cli("--agent", "emacs")).code, 1);

    const has = (list) => (path) => list.includes(path);
    assert.deepEqual(detectAgents(has(["AGENTS.md", ".windsurfrules"]), has([".claude"])), { ids: ["codex", "windsurf"], where: "repository" });
    assert.deepEqual(detectAgents(has([]), has([".claude", ".gemini"])), { ids: ["claude", "gemini"], where: "machine" });
    assert.deepEqual(detectAgents(has([]), has([])), { ids: [], where: "nowhere" });
    assert.deepEqual(AGENT_IDS, ["claude", "codex", "cursor", "gemini", "copilot", "windsurf"]);
  } finally {
    await none.done();
    await some.done();
  }
});

test("init: nothing is written through a link that leads out of the project", async () => {
  const p = await project({});
  const outside = await mkdtemp(join(tmpdir(), "shipcite-outside-"));
  try {
    await symlink(outside, join(p.root, ".cursor"));
    const plan = planInit(p.root, ["cursor"], { cloud: true });
    assert.deepEqual(plan.actions.map((a) => a.status), ["refuse", "refuse"]);
    assert.equal((await p.cli("--agent", "cursor", "--cloud", "--yes")).code, 1);
    assert.deepEqual(await readdir(outside), []);
  } finally {
    await p.done();
    await rm(outside, { recursive: true, force: true });
  }
});

test("init file helpers: sections, JSON keys, TOML blocks and owned files", () => {
  assert.deepEqual(withSection(null, "x"), { text: `${BEGIN}\nx\n${END}\n`, status: "create" });
  assert.equal(withSection("a\n", "x").status, "append");
  assert.equal(withSection(`a\n\n${BEGIN}\nx\n${END}\n`, "x").status, "unchanged");
  assert.equal(withSection(`${BEGIN}\nold\n${END}\ntail\n`, "new").text, `${BEGIN}\nnew\n${END}\ntail\n`);
  // An older marker wording is still the section's begin.
  assert.equal(withSection(`<!-- shipcite:begin -->\nold\n${END}\n`, "new").text, `${BEGIN}\nnew\n${END}\n`);
  assert.match(withSection(`${END}\n${BEGIN}\n`, "x").error, /markers are damaged/);
  assert.match(withSection(`${BEGIN}\n${BEGIN}\n${END}\n`, "x").error, /markers are damaged/);

  assert.equal(withJsonKey(null, ["a", "b"], 1).text, '{\n  "a": {\n    "b": 1\n  }\n}\n');
  assert.equal(withJsonKey('{"a":{"b":1}}', ["a", "b"], 1).status, "unchanged");
  assert.equal(withJsonKey('{"a":{"b":2}}', ["a", "b"], 1).conflict, true);
  assert.equal(withJsonKey('{"a":{"b":2},"z":0}', ["a", "b"], 1, { force: true }).text, '{\n  "a": {\n    "b": 1\n  },\n  "z": 0\n}\n');
  assert.match(withJsonKey("[]", ["a"], 1).error, /JSON object/);
  assert.match(withJsonKey('{"a":"text"}', ["a", "b"], 1).error, /"a" in it is not an object/);

  // A table the user wrote themselves is theirs.
  const own = '[mcp_servers.shipcite]\nurl = "https://example.test"\n';
  assert.deepEqual(withTomlBlock(own, "[mcp_servers.shipcite]\nurl = 1", "mcp_servers.shipcite"), { text: own, status: "unchanged", note: "already has its own [mcp_servers.shipcite]" });
  assert.equal(withTomlBlock("[mcp_servers.other]\n", "[mcp_servers.shipcite]", "mcp_servers.shipcite").status, "append");

  assert.equal(ownedFile(null, "x").status, "create");
  assert.equal(ownedFile(ownedFile(null, "x").text, "x").status, "unchanged");
  assert.equal(ownedFile(ownedFile(null, "x").text, "y").status, "update");
  assert.equal(ownedFile("mine", "x").conflict, true);
  assert.equal(ownedFile("mine", "x", { force: true }).status, "update");
});

test("the short instructions are cut from SKILL.md, and the file in the package is current", async () => {
  const source = loadSource();
  const names = source.references.map((r) => r.name.replace(/\.md$/, ""));
  assert.equal(compactInstructions(source.skill, names), source.instructions, "run npm run build");
  // Every playbook a row points to can be printed.
  const guides = [...source.instructions.matchAll(/`shipcite guide ([a-z-]+)`/g)].map((m) => m[1]);
  assert.ok(guides.length >= 10);
  for (const g of guides) assert.ok(g === "loop" || names.includes(g), `guide ${g} exists`);
  assert.doesNotMatch(source.instructions, /references\//);
  assert.ok(Buffer.byteLength(source.instructions) < 12_000, "fits a rule file and leaves AGENTS.md most of its 32 KiB");
  assert.throws(() => compactInstructions(source.skill.replace("references/pages.md", "references/nope.md"), names), /do not exist: nope/);
  assert.throws(() => compactInstructions("# ShipCite\n\nno sections", names), /expected "# ShipCite"/);

  const guide = await run(process.execPath, [bin, "guide", "ci"]);
  assert.ok(guide.stdout.startsWith("# SEO checks on pull requests"));
  const list = await run(process.execPath, [bin, "guide"]);
  for (const g of ["loop", ...names]) assert.match(list.stdout, new RegExp(`^${g} `, "m"));
});
