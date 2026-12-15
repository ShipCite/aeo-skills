/**
 * How `init` changes a file without owning it: a marked section in a shared Markdown or TOML file,
 * one key in a JSON file, or a whole file that carries a line saying `init` wrote it. All pure:
 * each takes the file's current text (null when there is none) and gives the new text and what
 * that does (`create`, `append`, `replace`, `update`, `unchanged`), or the reason it will not.
 */

export const BEGIN = "<!-- shipcite:begin (written by `shipcite init`; run it again to update, edit outside these markers) -->";
export const END = "<!-- shipcite:end -->";
/** The last line of a whole file `init` wrote. A file without it was written by someone else. */
export const OWNED = "<!-- Installed by `shipcite init`: run it again to update. Changes made in this file are overwritten. -->";
const TOML_BEGIN = "# shipcite:begin (written by `shipcite init`; run it again to update)";
const TOML_END = "# shipcite:end";

const ends = (text) => (text.endsWith("\n") ? text : `${text}\n`);

function marked(existing, block, begin, end, beginPattern) {
  const section = `${begin}\n${block.trim()}\n${end}`;
  if (existing === null || !existing.trim()) return { text: `${section}\n`, status: "create" };
  const starts = [...existing.matchAll(beginPattern)];
  const stops = existing.split(end).length - 1;
  if (!starts.length && !stops) return { text: `${ends(existing).replace(/\n*$/, "\n")}\n${section}\n`, status: "append" };
  // One begin before one end, or the markers were edited by hand and replacing between them could eat the user's text.
  const from = starts[0]?.index ?? -1;
  const to = existing.indexOf(end);
  if (starts.length !== 1 || stops !== 1 || to < from) return { error: "its ShipCite markers are damaged (one begin line and one end line are expected): fix or remove them by hand" };
  const text = `${existing.slice(0, from)}${section}${existing.slice(to + end.length)}`;
  return { text, status: text === existing ? "unchanged" : "replace" };
}

/** A section of a shared Markdown file (AGENTS.md, copilot-instructions.md) between the begin and end markers. */
export const withSection = (existing, block) => marked(existing, block, BEGIN, END, /<!-- shipcite:begin[^\n]*-->/g);

/**
 * A block of a TOML file between comment markers. A table of the same name outside the markers is
 * the user's own: nothing is written then.
 */
export function withTomlBlock(existing, block, table) {
  if (existing !== null) {
    const outside = existing.includes(TOML_BEGIN) && existing.includes(TOML_END) ? existing.slice(0, existing.indexOf(TOML_BEGIN)) + existing.slice(existing.indexOf(TOML_END) + TOML_END.length) : existing;
    if (new RegExp(`^\\s*\\[${table.replace(/[.]/g, "\\.")}(\\.[^\\]]+)?\\]`, "m").test(outside)) return { text: existing, status: "unchanged", note: `already has its own [${table}]` };
  }
  return marked(existing, block, TOML_BEGIN, TOML_END, /# shipcite:begin[^\n]*/g);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * One key of a JSON file (`mcpServers.shipcite`), every other key kept. A value that is already there
 * and differs is only replaced with `force`; a file that is not a JSON object is never written.
 */
export function withJsonKey(existing, path, value, { force = false } = {}) {
  let root = {};
  if (existing !== null && existing.trim()) {
    try {
      root = JSON.parse(existing);
    } catch {
      return { error: "it is not plain JSON (comments or a syntax error), so it was left alone: add the entry by hand" };
    }
    if (!root || typeof root !== "object" || Array.isArray(root)) return { error: "it does not hold a JSON object" };
  }
  let at = root;
  for (const key of path.slice(0, -1)) {
    if (at[key] === undefined) at[key] = {};
    if (!at[key] || typeof at[key] !== "object" || Array.isArray(at[key])) return { error: `"${key}" in it is not an object` };
    at = at[key];
  }
  const last = path[path.length - 1];
  const had = at[last];
  if (had !== undefined && same(had, value)) return { text: existing, status: "unchanged" };
  if (had !== undefined && !force) return { error: `it already has a different "${path.join(".")}": --force replaces it`, conflict: true };
  at[last] = value;
  return { text: `${JSON.stringify(root, null, 2)}\n`, status: existing === null || !existing.trim() ? "create" : "update" };
}

/** A whole file `init` owns. One that exists without the `OWNED` line is someone else's: only `force` replaces it. */
export function ownedFile(existing, content, { force = false } = {}) {
  const text = `${content.replace(/\s+$/, "")}\n\n${OWNED}\n`;
  if (existing === null) return { text, status: "create" };
  if (existing === text) return { text, status: "unchanged" };
  if (!existing.includes(OWNED) && !force) return { error: "it exists and was not written by shipcite init: --force replaces it", conflict: true };
  return { text, status: "update" };
}
