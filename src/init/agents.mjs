/**
 * Where each coding agent reads project instructions and MCP servers from, as its own documentation
 * says (checked 2026-12-15; the page is named next to each format). `init` writes nothing for a
 * format that is not documented: it says so instead.
 *
 * Every target is one of four kinds (see files.mjs): `skill` (a folder with SKILL.md and its
 * references, copied whole), `file` (one file `init` owns), `section` (a marked part of a shared
 * file) and, for the hosted MCP server, `json` (one key) or `toml` (one marked block).
 */

/** The hosted MCP server. It takes an OAuth sign-in or an API key (https://shipcite.com/claude-code). */
export const MCP_URL = "https://shipcite.com/api/mcp";
/** The environment variable a config names when it authenticates with a key. A key itself is never written to a file. */
export const KEY_ENV = "SHIPCITE_API_KEY";

const json = (path, value, auth, headers) => ({ kind: "json", path, key: ["mcpServers", "shipcite"], value: auth === "key" ? { ...value, headers } : value });

export const AGENTS = {
  claude: {
    label: "Claude Code",
    repo: [".claude", "CLAUDE.md", ".mcp.json"],
    home: [".claude"],
    // Project skills live in .claude/skills/<name>/SKILL.md: https://code.claude.com/docs/en/skills
    targets: () => [{ kind: "skill", path: ".claude/skills/shipcite", what: "project skill, used as /shipcite" }],
    // Project MCP servers in .mcp.json, { "mcpServers": { name: { "type": "http", "url", "headers" } } },
    // with ${VAR} expanded in url and headers: https://code.claude.com/docs/en/mcp
    cloud: (auth) => [json(".mcp.json", { type: "http", url: MCP_URL }, auth, { Authorization: `Bearer \${${KEY_ENV}}` })],
    signIn: "Claude Code: approve the project's shipcite server when asked, then run /mcp and sign in.",
    after: "Claude Code: type /shipcite. For every project on this machine instead: /plugin marketplace add ShipCite/aeo-skills",
  },
  codex: {
    label: "Codex",
    repo: ["AGENTS.md", ".codex", ".agents"],
    home: [".codex"],
    // AGENTS.md at the project root: https://developers.openai.com/codex/guides/agents-md
    // Skills in .agents/skills/<name>/SKILL.md: https://developers.openai.com/codex/skills
    targets: () => [
      { kind: "skill", path: ".agents/skills/shipcite", what: "skill" },
      { kind: "section", path: "AGENTS.md", what: "ShipCite section" },
    ],
    // [mcp_servers.<name>] with url and bearer_token_env_var, in ~/.codex/config.toml or a trusted
    // project's .codex/config.toml: https://developers.openai.com/codex/mcp
    cloud: (auth) => [{ kind: "toml", path: ".codex/config.toml", table: "mcp_servers.shipcite", block: `[mcp_servers.shipcite]\nurl = "${MCP_URL}"${auth === "key" ? `\nbearer_token_env_var = "${KEY_ENV}"` : ""}` }],
    signIn: "Codex: trust this project when asked, then run `codex mcp login shipcite`.",
    after: "Codex: ask in plain words, or pick the skill with /skills.",
  },
  cursor: {
    label: "Cursor",
    repo: [".cursor", ".cursorrules"],
    home: [".cursor"],
    // Project rules are .mdc files in .cursor/rules with description, globs and alwaysApply; a rule with
    // a description and no globs is applied when it is relevant: https://cursor.com/docs/context/rules
    targets: () => [{ kind: "file", path: ".cursor/rules/shipcite.mdc", what: "project rule, applied when relevant", front: (description) => `---\ndescription: ${JSON.stringify(description)}\nalwaysApply: false\n---` }],
    // .cursor/mcp.json, mcpServers.<name>.url with optional headers and ${env:NAME}: https://cursor.com/docs/context/mcp
    cloud: (auth) => [json(".cursor/mcp.json", { url: MCP_URL }, auth, { Authorization: `Bearer \${env:${KEY_ENV}}` })],
    signIn: "Cursor: open Settings, MCP, and sign in on the shipcite server.",
    after: "Cursor: ask in plain words; the rule is picked up when the request is about AI search or SEO.",
  },
  gemini: {
    label: "Gemini CLI",
    repo: [".gemini", "GEMINI.md"],
    home: [".gemini"],
    // Workspace skills in .gemini/skills or its alias .agents/skills: https://geminicli.com/docs/cli/skills/
    targets: () => [{ kind: "skill", path: ".agents/skills/shipcite", what: "skill" }],
    // .gemini/settings.json, mcpServers.<name>.httpUrl with optional headers: https://geminicli.com/docs/tools/mcp-server/
    // ($VAR and ${VAR} in string values: https://geminicli.com/docs/reference/configuration/)
    cloud: (auth) => [json(".gemini/settings.json", { httpUrl: MCP_URL }, auth, { Authorization: `Bearer \${${KEY_ENV}}` })],
    signIn: "Gemini CLI: run /mcp auth shipcite.",
    after: "Gemini CLI: ask in plain words; it asks before it uses the skill.",
  },
  copilot: {
    label: "GitHub Copilot",
    repo: [".github/copilot-instructions.md", ".github/instructions", ".github/skills", ".vscode/mcp.json"],
    home: [".copilot"],
    // Repository instructions in .github/copilot-instructions.md:
    // https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions
    targets: () => [{ kind: "section", path: ".github/copilot-instructions.md", what: "ShipCite section" }],
    // A workspace .mcp.json with mcpServers.<name> { "type": "http", "url", "headers" } and ${NAME} in
    // header values: https://code.visualstudio.com/docs/agents/reference/mcp-configuration
    cloud: (auth) => [json(".mcp.json", { type: "http", url: MCP_URL }, auth, { Authorization: `Bearer \${${KEY_ENV}}` })],
    signIn: "GitHub Copilot in VS Code: start the shipcite server from the MCP servers list and sign in when asked. If your version does not ask, run this again with --auth key.",
    after: "GitHub Copilot: ask in plain words; the instructions are part of every chat in this repository.",
  },
  windsurf: {
    label: "Windsurf",
    repo: [".windsurf", ".windsurfrules", ".devin"],
    home: [".codeium/windsurf"],
    // Rules are Markdown files with `trigger` and `description` in .devin/rules, and in .windsurf/rules,
    // which is still read: https://docs.windsurf.com/windsurf/cascade/memories
    targets: ({ devin }) => [{ kind: "file", path: `${devin ? ".devin" : ".windsurf"}/rules/shipcite.md`, what: "rule, applied when relevant", front: (description) => `---\ntrigger: model_decision\ndescription: ${JSON.stringify(description)}\n---` }],
    // https://docs.windsurf.com/windsurf/cascade/mcp names the config files but not the entry of a remote server.
    cloud: () => [],
    cloudSkipped: "Windsurf: no MCP config written. Its documentation does not give the format of a remote server's entry; add https://shipcite.com/api/mcp from its MCP settings.",
    after: "Windsurf: ask in plain words; the rule is picked up when the request is about AI search or SEO.",
  },
};

export const AGENT_IDS = Object.keys(AGENTS);

/**
 * The agents this project uses: by what is in the repository, else by what is set up on the machine.
 * @param {(path: string) => boolean} inRepo @param {(path: string) => boolean} inHome
 */
export function detectAgents(inRepo, inHome) {
  const repo = AGENT_IDS.filter((id) => AGENTS[id].repo.some(inRepo));
  if (repo.length) return { ids: repo, where: "repository" };
  const home = AGENT_IDS.filter((id) => AGENTS[id].home.some(inHome));
  return { ids: home, where: home.length ? "machine" : "nowhere" };
}
