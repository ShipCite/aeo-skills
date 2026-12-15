import { hint } from "../cloud/hints.mjs";

/** Tiny argument parser: positionals, `--flag`, `--key value` and repeated `--key`. */
export function parseArgs(argv, { repeat = [] } = {}) {
  const positionals = [];
  /** @type {Record<string, string | boolean | string[]>} */
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      positionals.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const key = a.slice(2, eq > 0 ? eq : undefined);
    let value = eq > 0 ? a.slice(eq + 1) : true;
    if (value === true && argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) value = argv[++i];
    if (repeat.includes(key)) flags[key] = [...(Array.isArray(flags[key]) ? flags[key] : []), String(value)];
    else flags[key] = value;
  }
  return { positionals, flags };
}

/** The one line a free command may end with about the hosted product; "" in CI, with SHIPCITE_QUIET=1 (see cloud/hints.mjs). */
export const footer = (campaign) => hint(campaign);

export function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
