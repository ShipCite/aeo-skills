/**
 * Reads JavaScript and TypeScript source without running it: a module's imports and top-level
 * declarations, and the value of an expression as far as the source spells it out (literals,
 * constants, imports, object spreads, template strings, `.map()` over a known array, calls to
 * functions that return an expression). Anything it cannot follow is UNKNOWN, never a guess, so a
 * caller can tell "not set" from "set, but only known at run time".
 */

/** A value the source does not spell out (an environment variable, a fetch, a parameter). */
export const UNKNOWN = Symbol("unknown");
/** Set on objects and arrays that may hold more than the keys or items read (a spread of an unknown value). */
export const OPEN = Symbol("open");
const PARTIAL = Symbol("partial");
const FN = Symbol("function");

const ID_START = /[A-Za-z_$]/;
const ID_CHAR = /[\w$]/;
const MAX_OPS = 400_000;

class Abort extends Error {}
/** A name read by the expression parser, before it is looked up. */
class Ref {
  constructor(name) {
    this.name = name;
  }
}

// ─── Scanning ─────────────────────────────────────────────────

function regexAllowed(src, i) {
  const next = src[i + 1];
  if (next === ">" || next === " " || next === "\n" || next === undefined) return false;
  let j = i - 1;
  while (j >= 0 && (src[j] === " " || src[j] === "\t" || src[j] === "\n" || src[j] === "\r")) j--;
  if (j < 0) return true;
  if ("(,=:[!&|?;{".includes(src[j])) return true;
  return /(?:^|[^\w$])(?:return|typeof|case)$/.test(src.slice(Math.max(0, j - 7), j + 1));
}

/** Index just after the comment, string, template or regex literal that starts at `i`, or `i` when none does. */
export function skipToken(src, i) {
  const c = src[i];
  if (c === "/") {
    const n = src[i + 1];
    if (n === "/" && src[i - 1] !== ":") {
      const nl = src.indexOf("\n", i);
      return nl === -1 ? src.length : nl;
    }
    if (n === "*") {
      const close = src.indexOf("*/", i + 2);
      return close === -1 ? src.length : close + 2;
    }
    if (!regexAllowed(src, i)) return i;
    let inClass = false;
    for (let j = i + 1; j < src.length; j++) {
      const ch = src[j];
      if (ch === "\n") return i;
      if (ch === "\\") j++;
      else if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      else if (ch === "/" && !inClass) {
        j++;
        while (/[a-z]/.test(src[j] ?? "")) j++;
        return j;
      }
    }
    return i;
  }
  if (c === '"' || c === "'") {
    // A quote with no partner on its line is an apostrophe in JSX text, not a string.
    for (let j = i + 1; j < src.length; j++) {
      if (src[j] === "\n") return i;
      if (src[j] === "\\") j++;
      else if (src[j] === c) return j + 1;
    }
    return i;
  }
  if (c === "`") {
    let j = i + 1;
    while (j < src.length && src[j] !== "`") {
      if (src[j] === "\\") j += 2;
      else if (src[j] === "$" && src[j + 1] === "{") j = matchClose(src, j + 1) + 1;
      else j++;
    }
    return Math.min(src.length, j + 1);
  }
  return i;
}

/** Index of the bracket that closes the one at `open`; the end of the source when it never closes. */
export function matchClose(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const t = skipToken(src, i);
    if (t !== i) {
      i = t - 1;
      continue;
    }
    const c = src[i];
    if (c === "{" || c === "[" || c === "(") depth++;
    else if ((c === "}" || c === "]" || c === ")") && --depth === 0) return i;
  }
  return src.length;
}

const isSpace = (c) => c === " " || c === "\t" || c === "\n" || c === "\r";

function skipSpace(src, i, end = src.length) {
  for (;;) {
    while (i < end && isSpace(src[i])) i++;
    if (src[i] === "/" && (src[i + 1] === "/" || src[i + 1] === "*")) {
      const t = skipToken(src, i);
      if (t === i) return i;
      i = t;
    } else return i;
  }
}

function readIdent(src, i) {
  let j = i;
  while (j < src.length && ID_CHAR.test(src[j])) j++;
  return src.slice(i, j);
}

/**
 * Spans of `src[start, end)` split at top-level `sep` characters. With `types`, `<…>` also nests, so
 * a comma inside `Record<string, number>` does not split a parameter list.
 */
export function splitTop(src, start, end, sep = ",", types = false) {
  const out = [];
  let from = start;
  let angles = 0;
  for (let i = start; i < end; i++) {
    const t = skipToken(src, i);
    if (t !== i) {
      i = t - 1;
      continue;
    }
    const c = src[i];
    if (c === "{" || c === "[" || c === "(") i = matchClose(src, i);
    else if (types && c === "<") angles++;
    else if (types && c === ">" && src[i - 1] !== "=" && angles > 0) angles--;
    else if (c === sep && angles === 0) {
      out.push([from, i]);
      from = i + 1;
    }
  }
  if (src.slice(from, end).trim()) out.push([from, end]);
  return out;
}

const CONTINUES_BEFORE = "=([{,.+-*/%&|?:<!~^";
const CONTINUES_AFTER = ".?:+-*/%&|=<>)]}([`,";

/** Where the expression starting at `i` ends: a top-level `;` or `,`, a closing bracket, or a line break the next line does not continue. */
function exprEnd(src, i, limit = src.length) {
  let last = "";
  for (; i < limit; i++) {
    const t = skipToken(src, i);
    if (t !== i) {
      if (!(src[i] === "/" && (src[i + 1] === "/" || src[i + 1] === "*"))) last = "x";
      i = t - 1;
      continue;
    }
    const c = src[i];
    if (c === "{" || c === "[" || c === "(") {
      i = matchClose(src, i);
      last = ")";
      continue;
    }
    if (c === ";" || c === "," || c === "}" || c === ")" || c === "]") return i;
    if (c === "\n") {
      const n = skipSpace(src, i, limit);
      if (n >= limit) return limit;
      const continues = last === "" || CONTINUES_BEFORE.includes(last) || (last === ">" && /=>\s*$/.test(src.slice(Math.max(0, i - 40), i))) || CONTINUES_AFTER.includes(src[n]) || /^(as|satisfies|instanceof|in|of)\b/.test(src.slice(n, n + 11));
      if (!continues) return i;
      i = n - 1;
      continue;
    }
    if (!isSpace(c)) last = c;
  }
  return limit;
}

/** Index of the `=` that ends a type annotation starting at `i` (`: Record<string, X> = …`), or -1 when the declaration has no initializer. */
function typeAssign(src, i, limit) {
  let angles = 0;
  for (; i < limit; i++) {
    const t = skipToken(src, i);
    if (t !== i) {
      i = t - 1;
      continue;
    }
    const c = src[i];
    if (c === "{" || c === "[" || c === "(") i = matchClose(src, i);
    else if (c === "<") angles++;
    else if (c === ">" && src[i - 1] !== "=") angles = Math.max(0, angles - 1);
    else if (c === "=" && src[i + 1] === ">") i++;
    else if (c === "=" && angles === 0) return i;
    else if (c === ";" && angles === 0) return -1;
  }
  return -1;
}

// ─── Modules ──────────────────────────────────────────────────

/**
 * @typedef {{ name: string, kind: "const" | "function" | "other", start: number, end: number, init?: [number, number], path?: (string | number)[], fallback?: [number, number], params?: [number, number], body?: [number, number], exprBody?: boolean, trusted?: boolean }} Decl
 * @typedef {{ file: string, src: string, code: string, imports: Map<string, { spec: string, name: string }>, decls: Map<string, Decl>, exports: Map<string, { local?: string, spec?: string, name?: string }>, stars: string[], template: [number, number] | null, sfc: boolean, values: Map<string, unknown>, lines: number[] | null, locals: Map<number, Map<string, Decl>> }} Module
 */

const blank = (s) => s.replace(/[^\n]/g, " ");

/** The script of a single-file component, with everything else blanked so offsets match the file. */
function sfcParts(src, file) {
  if (file.endsWith(".astro")) {
    const m = /^(\s*---\r?\n)([\s\S]*?)(\r?\n---)/.exec(src);
    if (!m) return { code: blank(src), template: [0, src.length] };
    const end = m[0].length;
    return { code: blank(m[1]) + m[2] + blank(src.slice(m[1].length + m[2].length)), template: [end, src.length] };
  }
  let code = "";
  let last = 0;
  for (const m of src.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const bodyStart = m.index + m[0].indexOf(">") + 1;
    code += blank(src.slice(last, bodyStart)) + m[1];
    last = bodyStart + m[1].length;
  }
  code += blank(src.slice(last));
  if (file.endsWith(".vue")) {
    const open = /<template\b[^>]*>/i.exec(src);
    const close = src.lastIndexOf("</template>");
    return { code, template: open && close > open.index ? [open.index + open[0].length, close] : [0, 0] };
  }
  return { code, template: [0, src.length] };
}

/** Parameters of a function: `(a, { b, c = 1, d: e }, ...rest)`. */
function parseParams(src, start, end) {
  return splitTop(src, start, end, ",", true).map(([s, e]) => {
    s = skipSpace(src, s, e);
    if (src[s] === "{") {
      const close = matchClose(src, s);
      return { kind: "object", props: parsePattern(src, s + 1, close) };
    }
    if (src.startsWith("...", s)) return { kind: "rest", name: readIdent(src, skipSpace(src, s + 3, e)) };
    const name = readIdent(src, s);
    if (!name) return { kind: "unknown" };
    const eq = topIndex(src, s + name.length, e, "=");
    return { kind: "id", name, fallback: eq >= 0 ? [eq + 1, e] : undefined };
  });
}

/** `{ a, b: c, d = 1, ...rest }` → the names bound and where each comes from. */
function parsePattern(src, start, end) {
  const out = [];
  for (const [s0, e] of splitTop(src, start, end)) {
    const s = skipSpace(src, s0, e);
    if (src.startsWith("...", s)) {
      out.push({ rest: true, name: readIdent(src, skipSpace(src, s + 3, e)) });
      continue;
    }
    const quoted = src[s] === '"' || src[s] === "'";
    const key = quoted ? src.slice(s + 1, skipToken(src, s) - 1) : readIdent(src, s);
    if (!key) continue;
    let i = skipSpace(src, quoted ? skipToken(src, s) : s + key.length, e);
    let name = key;
    if (src[i] === ":") {
      i = skipSpace(src, i + 1, e);
      if (!ID_START.test(src[i] ?? "")) continue;
      name = readIdent(src, i);
      i = skipSpace(src, i + name.length, e);
    }
    out.push({ key, name, fallback: src[i] === "=" ? [i + 1, e] : undefined });
  }
  return out;
}

/** Index of the first top-level `ch` in `src[start, end)` that is not part of `=>`, `==`, `<=`, `>=` or `!=`; -1 when none. */
function topIndex(src, start, end, ch) {
  for (let i = start; i < end; i++) {
    const t = skipToken(src, i);
    if (t !== i) {
      i = t - 1;
      continue;
    }
    const c = src[i];
    if (c === "{" || c === "[" || c === "(") i = matchClose(src, i);
    else if (c === ch) {
      if (ch === "=" && (src[i + 1] === ">" || src[i + 1] === "=" || "=!<>".includes(src[i - 1]))) {
        if (src[i + 1] === "=" || src[i + 1] === ">") i++;
        continue;
      }
      return i;
    }
  }
  return -1;
}

/** A function's parameter and body spans, reading from its `(`. Null when no body follows. */
function functionShape(src, open) {
  const close = matchClose(src, open);
  let i = skipSpace(src, close + 1);
  if (src[i] === ":") {
    // A return type: skip to the arrow, or to the `{` that is the body and not an object type.
    let angles = 0;
    for (i++; i < src.length; i++) {
      const c = src[i];
      if (c === "<") angles++;
      else if (c === ">" && src[i - 1] !== "=") angles = Math.max(0, angles - 1);
      else if (c === "(" || c === "[") i = matchClose(src, i);
      else if (c === "=" && src[i + 1] === ">" && angles === 0) break;
      else if (c === ";" && angles === 0) return null;
      else if (c === "{") {
        const typeEnd = matchClose(src, i);
        const after = src[skipSpace(src, typeEnd + 1)];
        if (angles === 0 && after !== "{" && after !== "|" && after !== "&" && after !== "[" && !(after === "=" && src[skipSpace(src, typeEnd + 1) + 1] === ">")) break;
        i = typeEnd;
      }
    }
  }
  if (src[i] === "=" && src[i + 1] === ">") {
    i = skipSpace(src, i + 2);
    if (src[i] === "{") {
      const end = matchClose(src, i);
      return { params: [open + 1, close], body: [i + 1, end], exprBody: false, end: end + 1 };
    }
    const end = exprEnd(src, i);
    return { params: [open + 1, close], body: [i, end], exprBody: true, end };
  }
  if (src[i] !== "{") return null;
  const end = matchClose(src, i);
  return { params: [open + 1, close], body: [i + 1, end], exprBody: false, end: end + 1 };
}

/** The declarations of one `const` / `let` / `var` statement starting just after the keyword. Returns them and the statement's end. */
function parseDeclarators(src, i, trusted, limit = src.length) {
  const out = [];
  for (;;) {
    i = skipSpace(src, i, limit);
    let pattern = null;
    let name = "";
    const start = i;
    if (src[i] === "{" || src[i] === "[") {
      const close = matchClose(src, i);
      pattern = src[i] === "{" ? parsePattern(src, i + 1, close) : splitTop(src, i + 1, close).map(([s, e], index) => ({ key: index, name: src.slice(s, e).trim() })).filter((p) => /^[A-Za-z_$][\w$]*$/.test(p.name));
      i = close + 1;
    } else {
      name = readIdent(src, i);
      if (!name) return { decls: out, end: i };
      i += name.length;
    }
    i = skipSpace(src, i, limit);
    if (src[i] === "!") i = skipSpace(src, i + 1, limit);
    const eq = src[i] === ":" ? typeAssign(src, i + 1, limit) : src[i] === "=" && src[i + 1] !== "=" && src[i + 1] !== ">" ? i : -1;
    const stop = exprEnd(src, eq < 0 ? i : eq + 1, limit);
    if (eq < 0) {
      if (name) out.push({ name, kind: "other", start, end: stop });
    } else {
      const init = [skipSpace(src, eq + 1, stop), stop];
      if (name) out.push({ name, kind: "const", start, end: stop, init, trusted });
      else for (const p of pattern) if (p.name && !p.rest) out.push({ name: p.name, kind: "const", start, end: stop, init, path: [p.key], fallback: p.fallback, trusted });
    }
    i = stop;
    if (src[i] !== ",") return { decls: out, end: i };
    i++;
  }
}

/** @returns {Module} */
export function parseModule(src, file) {
  const sfc = /\.(astro|svelte|vue)$/.test(file);
  const parts = sfc ? sfcParts(src, file) : { code: src, template: null };
  const code = parts.code;
  /** @type {Module} */
  const mod = { file, src, code, imports: new Map(), decls: new Map(), exports: new Map(), stars: [], template: parts.template, sfc, values: new Map(), lines: null, locals: new Map(), mutated: new Map() };
  const add = (d, exported) => {
    if (!mod.decls.has(d.name)) mod.decls.set(d.name, d);
    if (exported) mod.exports.set(d.name, { local: d.name });
  };
  const fn = (i, exported, isDefault) => {
    // `i` is just after `function`.
    i = skipSpace(code, i);
    if (code[i] === "*") i = skipSpace(code, i + 1);
    const name = readIdent(code, i);
    let open = skipSpace(code, i + name.length);
    if (code[open] === "<") open = code.indexOf("(", open);
    if (code[open] !== "(") return i;
    const shape = functionShape(code, open);
    if (!shape) return matchClose(code, open) + 1;
    const d = { name: name || "default", kind: "function", start: i, end: shape.end, params: shape.params, body: shape.body, exprBody: shape.exprBody };
    add(d, exported && !isDefault);
    if (isDefault) {
      mod.decls.set("default", { ...d, name: "default" });
      mod.exports.set("default", { local: "default" });
    }
    return shape.end;
  };
  let i = 0;
  while (i < code.length) {
    const t = skipToken(code, i);
    if (t !== i) {
      i = t;
      continue;
    }
    const c = code[i];
    if (c === "{" || c === "[" || c === "(") {
      i = matchClose(code, i) + 1;
      continue;
    }
    if (!ID_START.test(c) || ID_CHAR.test(code[i - 1] ?? " ") || code[i - 1] === ".") {
      i++;
      continue;
    }
    let word = readIdent(code, i);
    let at = i + word.length;
    let exported = false;
    let isDefault = false;
    if (word === "import") {
      const m = /^import\s+(type\s+)?([\s\S]*?)\s*from\s*["']([^"']+)["']/.exec(code.slice(i, i + 4000));
      const side = /^import\s*["'][^"']+["']/.exec(code.slice(i, i + 400));
      if (m && !side && !/^import\s*\(/.test(code.slice(i, i + 12))) {
        if (!m[1]) {
          const clause = m[2];
          const named = /\{([\s\S]*)\}/.exec(clause);
          const head = clause.replace(/\{[\s\S]*\}/, "").split(",").map((s) => s.trim()).filter(Boolean);
          for (const h of head) {
            const ns = /^\*\s+as\s+([\w$]+)$/.exec(h);
            if (ns) mod.imports.set(ns[1], { spec: m[3], name: "*" });
            else if (/^[\w$]+$/.test(h)) mod.imports.set(h, { spec: m[3], name: "default" });
          }
          for (const part of named ? named[1].split(",") : []) {
            const p = /^\s*(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
            if (p && !p[1]) mod.imports.set(p[3] ?? p[2], { spec: m[3], name: p[2] });
          }
        }
        i += m[0].length;
        continue;
      }
      i = at;
      continue;
    }
    if (word === "export") {
      exported = true;
      at = skipSpace(code, at);
      if (code[at] === "{") {
        const close = matchClose(code, at);
        const from = /^\s*from\s*["']([^"']+)["']/.exec(code.slice(close + 1, close + 300));
        for (const part of code.slice(at + 1, close).split(",")) {
          const p = /^\s*(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
          if (p && !p[1]) mod.exports.set(p[3] ?? p[2], from ? { spec: from[1], name: p[2] } : { local: p[2] });
        }
        i = close + 1 + (from ? from[0].length : 0);
        continue;
      }
      if (code[at] === "*") {
        const m = /^\*\s*(?:as\s+([\w$]+)\s*)?from\s*["']([^"']+)["']/.exec(code.slice(at, at + 300));
        if (m && !m[1]) mod.stars.push(m[2]);
        i = at + (m ? m[0].length : 1);
        continue;
      }
      word = readIdent(code, at);
      at += word.length;
      if (word === "default") {
        isDefault = true;
        at = skipSpace(code, at);
        const next = readIdent(code, at);
        if (next === "async" || next === "function" || next === "class") {
          word = next;
          at += next.length;
        } else {
          const end = exprEnd(code, at);
          const bare = /^[A-Za-z_$][\w$]*$/.exec(code.slice(at, end).trim());
          if (bare && (mod.decls.has(bare[0]) || mod.imports.has(bare[0]))) mod.exports.set("default", { local: bare[0] });
          else {
            mod.decls.set("default", { name: "default", kind: "const", start: at, end, init: [at, end], trusted: true });
            mod.exports.set("default", { local: "default" });
          }
          i = end;
          continue;
        }
      }
    }
    if (word === "async") {
      at = skipSpace(code, at);
      const next = readIdent(code, at);
      if (next !== "function") {
        i = at;
        continue;
      }
      word = next;
      at += next.length;
    }
    if (word === "function") {
      i = fn(at, exported, isDefault);
      continue;
    }
    if (word === "const" || word === "let" || word === "var") {
      // Svelte's `export let x = …` is a prop with a default, so it is read like a constant.
      const { decls, end } = parseDeclarators(code, at, word === "const" || (sfc && exported));
      for (const d of decls) {
        const init = d.init && !d.path ? arrowAt(code, d.init[0], d.init[1]) : null;
        add(init ? { ...d, kind: "function", params: init.params, body: init.body, exprBody: init.exprBody } : d, exported);
      }
      i = Math.max(end, at);
      continue;
    }
    if (word === "class" || word === "enum" || word === "interface" || word === "namespace") {
      const name = readIdent(code, skipSpace(code, at));
      const open = code.indexOf("{", at);
      const end = open < 0 ? code.length : matchClose(code, open) + 1;
      if (name && word === "class") add({ name, kind: "other", start: i, end }, exported);
      if (isDefault) mod.exports.set("default", { local: name || "default" });
      i = end;
      continue;
    }
    if (word === "type" || word === "declare") {
      const next = skipSpace(code, at);
      if (ID_START.test(code[next] ?? "")) {
        i = exprEnd(code, next);
        continue;
      }
    }
    i = at;
  }
  return mod;
}

/** The parameter and body spans when `src[start, end)` is an arrow function or function expression, possibly wrapped (`memo(…)`, `forwardRef(…)`). */
function arrowAt(src, start, end) {
  let i = skipSpace(src, start, end);
  const wrap = /^(?:React\.)?(?:memo|forwardRef|observer|cache)\s*(?:<[^(]*>)?\(/.exec(src.slice(i, i + 60));
  if (wrap) i = skipSpace(src, i + wrap[0].length, end);
  if (src.startsWith("async", i) && !ID_CHAR.test(src[i + 5] ?? "")) i = skipSpace(src, i + 5, end);
  if (src.startsWith("function", i) && !ID_CHAR.test(src[i + 8] ?? "")) {
    const open = src.indexOf("(", i);
    return open >= 0 && open < end ? functionShape(src, open) : null;
  }
  if (src[i] === "<") {
    // A generic arrow: `<T,>(x: T) => …`.
    const open = src.indexOf("(", i);
    if (open < 0 || open > end) return null;
    i = open;
  }
  if (src[i] === "(") {
    const close = matchClose(src, i);
    let j = skipSpace(src, close + 1, end);
    if (src[j] === ":") {
      const arrow = src.indexOf("=>", j);
      if (arrow < 0 || arrow > end) return null;
      j = arrow;
    }
    if (src[j] !== "=" || src[j + 1] !== ">") return null;
    return functionShape(src, i);
  }
  const name = readIdent(src, i);
  if (!name) return null;
  const j = skipSpace(src, i + name.length, end);
  if (src[j] !== "=" || src[j + 1] !== ">") return null;
  let b = skipSpace(src, j + 2, end);
  if (src[b] === "{") {
    const close = matchClose(src, b);
    return { params: [i, i + name.length], body: [b + 1, close], exprBody: false, end: close + 1 };
  }
  return { params: [i, i + name.length], body: [b, end], exprBody: true, end };
}

/** 1-based line of an offset in a module. */
export function lineOf(mod, index) {
  if (!mod.lines) {
    mod.lines = [0];
    for (let i = 0; i < mod.src.length; i++) if (mod.src[i] === "\n") mod.lines.push(i + 1);
  }
  let lo = 0;
  let hi = mod.lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (mod.lines[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

// ─── Project ──────────────────────────────────────────────────

const RESOLVE_EXTS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".astro", ".svelte", ".vue", ".json", ".mdx", ".md"];
const INDEX = ["/index.ts", "/index.tsx", "/index.js", "/index.jsx", "/index.mjs", "/index.astro", "/index.svelte", "/index.vue"];

function joinPath(dir, spec) {
  const parts = dir ? dir.split("/") : [];
  for (const seg of spec.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** Import aliases from tsconfig.json / jsconfig.json `paths`, as `[prefix, target folder]` pairs. */
export function aliasesFrom(configText, files) {
  const out = [];
  try {
    const cfg = JSON.parse(configText.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));
    const base = String(cfg.compilerOptions?.baseUrl ?? ".").replace(/^\.\/?/, "").replace(/\/$/, "");
    for (const [key, targets] of Object.entries(cfg.compilerOptions?.paths ?? {})) {
      const target = Array.isArray(targets) ? targets[0] : null;
      if (typeof target !== "string" || !key.endsWith("*")) continue;
      out.push([key.slice(0, -1), joinPath(base, target.replace(/\*$/, ""))]);
    }
  } catch {
    /* no usable config */
  }
  if (!out.length) {
    const src = files.some((f) => f.startsWith("src/"));
    out.push(["@/", src ? "src" : ""], ["~/", src ? "src" : ""], ["$lib/", "src/lib"]);
  }
  return out.sort((a, b) => b[0].length - a[0].length);
}

/**
 * A repository's source files, read on demand and parsed once.
 * @param {{ files: string[], read: (file: string) => string | null, aliases?: [string, string][] }} input
 */
export function createProject({ files, read, aliases = [] }) {
  const set = new Set(files);
  /** @type {Map<string, Module | null>} */
  const modules = new Map();
  /** @type {Map<string, string | null>} */
  const resolved = new Map();
  /** The repository file an import points at, or null for a package. */
function resolveSpec(fromFile, spec) {
    let base = null;
    if (spec.startsWith(".")) base = joinPath(fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "", spec);
    else if (spec.startsWith("/")) base = spec.slice(1);
    else {
      const alias = aliases.find(([prefix]) => spec.startsWith(prefix));
      if (alias) base = joinPath(alias[1], spec.slice(alias[0].length));
    }
    if (base === null) return null;
    for (const ext of RESOLVE_EXTS) if (set.has(base + ext)) return base + ext;
    for (const ext of INDEX) if (set.has(base + ext)) return base + ext;
    // `./x.js` written for a TypeScript file.
    const bare = base.replace(/\.(m?js|jsx)$/, "");
    if (bare !== base) for (const ext of [".ts", ".tsx"]) if (set.has(bare + ext)) return bare + ext;
    return null;
  }
  const project = {
    files,
    calls: new Map(),
    pathname: null,
    pathReads: 0,
    has: (f) => set.has(f),
    read,
    ops: 0,
    depth: 0,
    /** @returns {Module | null} */
    module(file) {
      if (!modules.has(file)) {
        const src = set.has(file) ? read(file) : null;
        modules.set(file, src === null || src.length > 1_500_000 ? null : parseModule(src, file));
      }
      return modules.get(file) ?? null;
    },
    resolve(fromFile, spec) {
      const memo = `${spec.startsWith(".") ? fromFile.slice(0, fromFile.lastIndexOf("/") + 1) : ""}|${spec}`;
      if (!resolved.has(memo)) resolved.set(memo, resolveSpec(fromFile, spec));
      return resolved.get(memo) ?? null;
    },
    /** The module and declaration an exported name leads to, following re-exports. */
    exported(file, name, hops = 0) {
      const mod = project.module(file);
      if (!mod || hops > 6) return null;
      const e = mod.exports.get(name);
      if (e?.spec) {
        const target = project.resolve(file, e.spec);
        return target ? project.exported(target, e.name ?? name, hops + 1) : null;
      }
      if (e?.local) {
        if (mod.decls.has(e.local)) return { mod, decl: mod.decls.get(e.local) };
        const imp = mod.imports.get(e.local);
        const target = imp ? project.resolve(file, imp.spec) : null;
        return target && imp.name !== "*" ? project.exported(target, imp.name, hops + 1) : null;
      }
      if (name === "default" && mod.sfc) return { mod, decl: null };
      for (const spec of mod.stars) {
        const target = project.resolve(file, spec);
        const hit = target ? project.exported(target, name, hops + 1) : null;
        if (hit) return hit;
      }
      return null;
    },
  };
  return project;
}

// ─── Values ───────────────────────────────────────────────────

export const isKnown = (v) => v !== UNKNOWN && !isPartial(v);
export const isPartial = (v) => v !== null && typeof v === "object" && PARTIAL in v;
export const isFunction = (v) => v !== null && typeof v === "object" && FN in v;
export const isOpen = (v) => v !== null && typeof v === "object" && v[OPEN] === true;
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !isPartial(v) && !isFunction(v);

/** The known end of a string whose start is not known: `${base}/pricing` → "/pricing". "" when nothing is known. */
export function knownTail(v) {
  if (typeof v === "string") return v;
  if (!isPartial(v)) return "";
  const parts = v[PARTIAL];
  let out = "";
  for (let i = parts.length - 1; i >= 0 && typeof parts[i] === "string"; i--) out = parts[i] + out;
  return out;
}

/** A string with its unknown parts written as `*`: `/guides/${slug}` → "/guides/*". Null for anything else. */
export function asPattern(v) {
  if (typeof v === "string") return v;
  if (!isPartial(v)) return null;
  return v[PARTIAL].map((p) => (typeof p === "string" ? p : "*")).join("").replace(/\*+/g, "*");
}

function concat(a, b) {
  const text = (v) => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null);
  const partsOf = (v) => (isPartial(v) ? v[PARTIAL] : text(v) !== null ? [text(v)] : [UNKNOWN]);
  const parts = [];
  for (const p of [...partsOf(a), ...partsOf(b)]) {
    if (typeof p === "string" && typeof parts[parts.length - 1] === "string") parts[parts.length - 1] += p;
    else if (p === UNKNOWN && parts[parts.length - 1] === UNKNOWN) continue;
    else if (p !== "") parts.push(p);
  }
  if (parts.every((p) => typeof p === "string")) return parts.join("");
  if (parts.length === 1) return UNKNOWN;
  return { [PARTIAL]: parts };
}

function same(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  try {
    return JSON.stringify(a) === JSON.stringify(b) && !isPartial(a) && !isFunction(a);
  } catch {
    return false;
  }
}

/** What both branches of an undecided condition agree on. */
function either(a, b) {
  if (same(a, b)) return a;
  if (isPlain(a) && isPlain(b)) {
    const out = { [OPEN]: true };
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = k in a && k in b ? either(a[k], b[k]) : UNKNOWN;
    return out;
  }
  return UNKNOWN;
}

// ─── Evaluation ───────────────────────────────────────────────

/**
 * @typedef {{ vars: Map<string, unknown>, parent: Scope | null, body?: { mod: Module, span: [number, number] } }} Scope
 */

/** A scope holding `vars`, optionally inside a function body whose local constants it can read. */
export function scopeOf(vars = {}, parent = null, body = undefined) {
  return { vars: new Map(Object.entries(vars)), parent, body };
}

/** Constants declared anywhere inside a function body, by name. */
function localsOf(mod, span) {
  let map = mod.locals.get(span[0]);
  if (map) return map;
  map = new Map();
  mod.locals.set(span[0], map);
  const re = /(?:^|[^\w$.])(const|let|var)\s+(?=[\w$[{])/g;
  re.lastIndex = span[0];
  for (let m; (m = re.exec(mod.code)) && m.index < span[1]; ) {
    const at = m.index + m[0].length;
    if (skipsOver(mod.code, span[0], at)) continue;
    const { decls } = parseDeclarators(mod.code, at, m[1] === "const", span[1]);
    for (const d of decls) {
      const init = d.init && !d.path ? arrowAt(mod.code, d.init[0], d.init[1]) : null;
      if (!map.has(d.name)) map.set(d.name, init ? { ...d, kind: "function", params: init.params, body: init.body, exprBody: init.exprBody } : d);
    }
  }
  return map;
}

/** True when `at` sits inside a string or comment that starts in `src[from, at)`. */
function skipsOver(src, from, at) {
  const lineStart = Math.max(from, src.lastIndexOf("\n", at) + 1);
  for (let i = lineStart; i < at; i++) {
    const t = skipToken(src, i);
    if (t > at) return true;
    if (t !== i) i = t - 1;
  }
  return false;
}

/**
 * The path of the page being read (`project.pathname`, set by the caller per page), for `usePathname()`.
 * Every read is counted so that nothing computed from it is remembered for another page.
 */
function currentPath(project) {
  project.pathReads++;
  return typeof project.pathname === "string" ? project.pathname : UNKNOWN;
}

function lookup(project, mod, scope, name) {
  for (let s = scope; s; s = s.parent) {
    if (s.vars.has(name)) return s.vars.get(name);
    if (s.body && s.body.mod === mod) {
      const d = localsOf(mod, s.body.span).get(name);
      if (d) {
        // A local constant is read once per call.
        s.local ??= new Map();
        if (s.local.has(name)) return s.local.get(name);
        s.local.set(name, UNKNOWN);
        const v = declValue(project, mod, d, s);
        s.local.set(name, v);
        return v;
      }
    }
  }
  const d = mod.decls.get(name);
  if (d) {
    if (mod.sfc) {
      const root = rootOf(scope);
      if (!root) return declValue(project, mod, d, null);
      root.local ??= new Map();
      if (root.local.has(name)) return root.local.get(name);
      root.local.set(name, UNKNOWN);
      const v = declValue(project, mod, d, root);
      root.local.set(name, v);
      return v;
    }
    if (mod.values.has(name)) return mod.values.get(name);
    mod.values.set(name, UNKNOWN);
    const v = declValue(project, mod, d, null);
    mod.values.set(name, v);
    return v;
  }
  const imp = mod.imports.get(name);
  if (imp) {
    const target = project.resolve(mod.file, imp.spec);
    if (!target) return imp.name === "usePathname" && imp.spec === "next/navigation" ? () => currentPath(project) : UNKNOWN;
    if (imp.name === "*") return namespaceOf(project, target);
    if (target.endsWith(".json") && imp.name === "default") {
      try {
        return JSON.parse(project.read(target) ?? "");
      } catch {
        return UNKNOWN;
      }
    }
    const hit = project.exported(target, imp.name);
    if (!hit || !hit.decl) return hit ? componentRef(hit.mod) : UNKNOWN;
    return lookup(project, hit.mod, null, hit.decl.name);
  }
  if (name === "undefined") return undefined;
  if (name === "Infinity") return Infinity;
  return UNKNOWN;
}

const componentRef = (mod) => ({ [FN]: true, mod, decl: null });

function rootOf(scope) {
  let s = scope;
  while (s?.parent) s = s.parent;
  return s ?? null;
}

function namespaceOf(project, file) {
  const mod = project.module(file);
  if (!mod) return UNKNOWN;
  const out = { [OPEN]: true };
  for (const name of mod.exports.keys()) {
    const hit = project.exported(file, name);
    if (hit?.decl) out[name] = lookup(project, hit.mod, null, hit.decl.name);
  }
  return out;
}

/** True when code in `span` adds to or changes the object or array a constant holds (`x.push(…)`, `x[k] = …`, `Object.assign(x, …)`). */
function mutated(mod, name, span) {
  const memo = `${name}@${span[0]}`;
  let hit = mod.mutated.get(memo);
  if (hit === undefined) {
    const n = name.replace(/\$/g, "\\$");
    const re = new RegExp(`(?:^|[^\\w$.])${n}\\s*(?:(?:\\[[^\\]\\n]*\\]|\\.[\\w$]+)+\\s*(?:=(?!=)|\\+=|\\?\\?=|\\|\\|=|&&=|\\+\\+|--)|\\.(?:push|unshift|splice|pop|shift|sort|reverse|fill|set|add|delete|append)\\s*\\()|Object\\.assign\\(\\s*${n}\\s*,|delete\\s+${n}[.[]`);
    hit = re.test(mod.code.slice(span[0], span[1]));
    mod.mutated.set(memo, hit);
  }
  return hit;
}

function declValue(project, mod, d, scope) {
  if (d.kind === "function") return { [FN]: true, mod, decl: d, scope };
  if (d.kind !== "const" || !d.init || !d.trusted) return UNKNOWN;
  let v = evaluate(project, mod, d.init[0], d.init[1], scope);
  if (v !== null && typeof v === "object" && !isPartial(v) && !isFunction(v) && !d.path) {
    // An object or array filled in after it is declared: only what the literal spells out is known.
    const span = scope?.body && scope.body.mod === mod ? scope.body.span : [0, mod.code.length];
    if (mutated(mod, d.name, span)) {
      v = Array.isArray(v) ? [...v] : { ...v };
      v[OPEN] = true;
    }
  }
  for (const key of d.path ?? []) {
    v = member(v, key);
    if (v === undefined && d.fallback) v = evaluate(project, mod, d.fallback[0], d.fallback[1], scope);
  }
  return v;
}

function member(obj, key) {
  if (obj === UNKNOWN || obj === null || obj === undefined) return UNKNOWN;
  if (isPartial(obj) || isFunction(obj)) return UNKNOWN;
  if (typeof obj === "string" || Array.isArray(obj)) {
    if (key === "length") return isOpen(obj) ? UNKNOWN : obj.length;
    if (typeof key === "number") return key in obj ? obj[key] : isOpen(obj) ? UNKNOWN : undefined;
    return UNKNOWN;
  }
  if (typeof obj !== "object") return UNKNOWN;
  if (typeof key !== "string" && typeof key !== "number") return UNKNOWN;
  if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  return isOpen(obj) ? UNKNOWN : undefined;
}

/** Binds a function's parameters to arguments in a new scope. */
export function bindParams(project, fn, args) {
  const { mod, decl } = fn;
  const scope = { vars: new Map(), parent: fn.scope ?? null, body: decl.exprBody ? undefined : { mod, span: decl.body } };
  const params = parseParams(mod.code, decl.params[0], decl.params[1]);
  params.forEach((p, index) => {
    let arg = index < args.length ? args[index] : undefined;
    if (p.kind === "id") {
      if (arg === undefined && p.fallback) arg = evaluate(project, mod, p.fallback[0], p.fallback[1], scope);
      scope.vars.set(p.name, arg);
    } else if (p.kind === "object") {
      for (const prop of p.props) {
        if (prop.rest) {
          const taken = new Set(p.props.map((x) => x.key));
          scope.vars.set(prop.name, isPlain(arg) ? Object.assign({ [OPEN]: isOpen(arg) }, Object.fromEntries(Object.entries(arg).filter(([k]) => !taken.has(k)))) : UNKNOWN);
        } else {
          let v = arg === undefined ? UNKNOWN : member(arg, prop.key);
          if (v === undefined && prop.fallback) v = evaluate(project, mod, prop.fallback[0], prop.fallback[1], scope);
          scope.vars.set(prop.name, v);
        }
      }
    } else if (p.kind === "rest") scope.vars.set(p.name, UNKNOWN);
  });
  return scope;
}

/** `return` expressions of a function body, outside nested callbacks and declarations. */
export function returnSpans(mod, span) {
  const src = mod.code;
  const out = [];
  for (let i = span[0]; i < span[1]; i++) {
    const t = skipToken(src, i);
    if (t !== i) {
      i = t - 1;
      continue;
    }
    const c = src[i];
    if (c === "(" || c === "[") {
      i = matchClose(src, i);
      continue;
    }
    if (!ID_START.test(c) || ID_CHAR.test(src[i - 1] ?? " ") || src[i - 1] === ".") continue;
    const word = readIdent(src, i);
    if (word === "return") {
      const start = skipSpace(src, i + 6, span[1]);
      const end = src[start] === "(" ? matchClose(src, start) + 1 : exprEnd(src, start, span[1]);
      out.push([start, end]);
      i = end - 1;
    } else if (word === "const" || word === "let" || word === "var") {
      i = parseDeclarators(src, i + word.length, false, span[1]).end - 1;
    } else if (word === "function") {
      const open = src.indexOf("(", i);
      const shape = open >= 0 && open < span[1] ? functionShape(src, open) : null;
      i = (shape ? shape.end : i + word.length) - 1;
    } else i += word.length - 1;
  }
  return out;
}

/** Marks the value of a function that ended in `redirect()` or `notFound()` instead of returning. */
export const EXIT = Symbol("exit");
const EXITS = new Set(["redirect", "permanentRedirect", "notFound"]);

/** The span of the statement that starts at `s`: a block, an `if` with its `else`, or one expression statement. */
function stmtSpan(src, s, limit) {
  if (src[s] === "{") return [s, Math.min(limit, matchClose(src, s) + 1)];
  const word = ID_START.test(src[s] ?? "") ? readIdent(src, s) : "";
  if (word === "if") {
    const open = skipSpace(src, s + 2, limit);
    if (src[open] !== "(") return [s, limit];
    const then = stmtSpan(src, skipSpace(src, matchClose(src, open) + 1, limit), limit);
    const k = skipSpace(src, then[1], limit);
    if (src.startsWith("else", k) && !ID_CHAR.test(src[k + 4] ?? " ")) return [s, stmtSpan(src, skipSpace(src, k + 4, limit), limit)[1]];
    return [s, then[1]];
  }
  let e = exprEnd(src, word === "return" || word === "throw" ? skipSpace(src, s + word.length, limit) : s, limit);
  if (src[e] === ";") e++;
  return [s, Math.max(e, s + 1)];
}

/**
 * Runs the statements of a function body as far as its conditions can be read: `{ value }` when a
 * `return` is certain to be reached, null when the body ends without one. Values that may be returned,
 * behind a condition only known at run time, are added to `maybe`.
 */
function runBlock(project, mod, start, end, scope, maybe) {
  const src = mod.code;
  let i = start;
  while (i < end) {
    const t = skipToken(src, i);
    if (t !== i) {
      i = t;
      continue;
    }
    const c = src[i];
    if (c === "(" || c === "[") {
      i = matchClose(src, i) + 1;
      continue;
    }
    if (c === "{") {
      // A loop, `try` or `switch` body: what it returns depends on what happens at run time.
      const close = matchClose(src, i);
      for (const [s, e] of returnSpans(mod, [i + 1, close])) maybe.push(evaluate(project, mod, s, e, scope));
      i = close + 1;
      continue;
    }
    if (!ID_START.test(c) || ID_CHAR.test(src[i - 1] ?? " ") || src[i - 1] === ".") {
      i++;
      continue;
    }
    const word = readIdent(src, i);
    if (word === "return") {
      const s = skipSpace(src, i + 6, end);
      if (s >= end || src[s] === ";" || src[s] === "}") return { value: undefined };
      const e = src[s] === "(" && /^\s*(;|\}|$)/.test(src.slice(matchClose(src, s) + 1, end)) ? matchClose(src, s) + 1 : exprEnd(src, s, end);
      return { value: evaluate(project, mod, s, e, scope) };
    }
    if (word === "throw") return { value: UNKNOWN };
    if (EXITS.has(word) && src[skipSpace(src, i + word.length, end)] === "(" && !mod.decls.has(word)) {
      // Next.js `redirect()` and `notFound()` end the function the way a throw does.
      const open = skipSpace(src, i + word.length, end);
      const close = matchClose(src, open);
      return { value: { [EXIT]: word === "notFound" ? "notFound" : "redirect", to: close > open + 1 ? evaluate(project, mod, open + 1, close, scope) : undefined } };
    }
    if (word === "if") {
      const open = skipSpace(src, i + 2, end);
      if (src[open] !== "(") return { value: UNKNOWN };
      const close = matchClose(src, open);
      const then = stmtSpan(src, skipSpace(src, close + 1, end), end);
      const k = skipSpace(src, then[1], end);
      const other = src.startsWith("else", k) && !ID_CHAR.test(src[k + 4] ?? " ") ? stmtSpan(src, skipSpace(src, k + 4, end), end) : null;
      const run = (span) => (src[span[0]] === "{" ? runBlock(project, mod, span[0] + 1, span[1] - 1, scope, maybe) : runBlock(project, mod, span[0], span[1], scope, maybe));
      const cond = truthy(evaluate(project, mod, open + 1, close, scope));
      if (cond === true) {
        const r = run(then);
        if (r) return r;
      } else if (cond === false) {
        const r = other ? run(other) : null;
        if (r) return r;
      } else {
        const a = run(then);
        if (a) maybe.push(a.value);
        const b = other ? run(other) : null;
        if (a && b) return b;
        if (b) maybe.push(b.value);
      }
      i = (other ?? then)[1];
      continue;
    }
    if (word === "const" || word === "let" || word === "var") {
      i = Math.max(parseDeclarators(src, i + word.length, false, end).end, i + word.length);
      continue;
    }
    if (word === "function") {
      const open = src.indexOf("(", i);
      const shape = open >= 0 && open < end ? functionShape(src, open) : null;
      i = shape ? shape.end : i + word.length;
      continue;
    }
    i += word.length;
  }
  return null;
}

/** What a function returns in `scope` (its parameters already bound): one value when its conditions are known, else what its returns have in common. */
export function bodyValue(project, fn, scope) {
  const { mod, decl } = fn;
  if (decl.exprBody) return evaluate(project, mod, decl.body[0], decl.body[1], scope);
  const maybe = [];
  const done = runBlock(project, mod, decl.body[0], decl.body[1], scope, maybe);
  if (!done && !maybe.length) return undefined;
  if (done) maybe.push(done.value);
  else if (maybe.length) return maybe.length === 1 && !returnsNothing(mod, decl) ? maybe[0] : maybe.reduce((a, b) => either(a, b));
  return maybe.reduce((a, b) => either(a, b));
}

/** A body whose last statement is not a `return` can fall off its end. */
function returnsNothing(mod, decl) {
  const spans = returnSpans(mod, decl.body);
  return !spans.length;
}

function callFunction(project, fn, args) {
  if (typeof fn === "function") return fn(...args);
  if (!isFunction(fn) || !fn.decl || !fn.decl.body) return UNKNOWN;
  if (project.depth > 40) return UNKNOWN;
  // A top-level function called with plain data gives the same value every time.
  const argsKey = fn.scope ? null : dataKey(args);
  const key = argsKey === null ? null : `${fn.mod.file}#${fn.decl.body[0]}|${argsKey}`;
  if (key !== null && project.calls.has(key)) return project.calls.get(key);
  project.depth++;
  try {
    const before = project.ops;
    const reads = project.pathReads;
    const v = bodyValue(project, fn, bindParams(project, fn, args));
    if (key !== null && project.ops <= MAX_OPS && project.ops - before > 8 && project.pathReads === reads) project.calls.set(key, v);
    return v;
  } finally {
    project.depth--;
  }
}

/** A short text key for a value made of plain data; null for anything large, or holding a function. */
export function dataKey(v, depth = 0) {
  if (v === UNKNOWN) return "?";
  if (v === undefined) return "u";
  if (v === null || typeof v === "boolean" || typeof v === "number") return String(v);
  if (typeof v === "string") return v.length < 300 ? JSON.stringify(v) : null;
  if (typeof v !== "object" || isFunction(v) || depth > 3) return null;
  if (isPartial(v)) return depth > 2 ? null : `~${asPattern(v)}`;
  const array = Array.isArray(v);
  const keys = array ? null : Object.keys(v).sort();
  if ((array ? v.length : keys.length) > 24) return null;
  const parts = [];
  for (let i = 0; i < (array ? v.length : keys.length); i++) {
    const x = dataKey(array ? v[i] : v[keys[i]], depth + 1);
    if (x === null) return null;
    parts.push(array ? x : `${keys[i]}:${x}`);
  }
  const out = `${array ? "[" : "{"}${parts.join(",")}${v[OPEN] ? ",…" : ""}${array ? "]" : "}"}`;
  return out.length < 600 ? out : null;
}

const truthy = (v) => (v === UNKNOWN || isPartial(v) ? UNKNOWN : Boolean(v));

function arrayMethod(project, arr, name, args) {
  const open = isOpen(arr);
  const mark = (out) => {
    if (open) out[OPEN] = true;
    return out;
  };
  const fn = args[0];
  const call = (item, index) => callFunction(project, fn, [item, index]);
  switch (name) {
    case "map":
      return isFunction(fn) ? mark(arr.map(call)) : UNKNOWN;
    case "flatMap":
      return isFunction(fn) ? mark(arr.flatMap((x, i) => {
        const v = call(x, i);
        return Array.isArray(v) ? v : [v];
      })) : UNKNOWN;
    case "filter": {
      if (!isFunction(fn)) return fn === UNKNOWN ? UNKNOWN : mark(arr.filter(Boolean));
      const out = [];
      let unsure = open;
      arr.forEach((x, i) => {
        const keep = truthy(call(x, i));
        if (keep === UNKNOWN) unsure = true;
        if (keep) out.push(x);
      });
      if (unsure) out[OPEN] = true;
      return out;
    }
    case "find": {
      if (!isFunction(fn) || open) return UNKNOWN;
      for (let i = 0; i < arr.length; i++) {
        const hit = truthy(call(arr[i], i));
        if (hit === UNKNOWN) return UNKNOWN;
        if (hit) return arr[i];
      }
      return undefined;
    }
    case "join":
      return open || arr.some((x) => typeof x !== "string" && typeof x !== "number") ? UNKNOWN : arr.join(typeof args[0] === "string" ? args[0] : ",");
    case "concat":
      return mark(arr.concat(...args.map((a) => (Array.isArray(a) ? a : [a]))));
    case "slice":
      return args.every((a) => typeof a === "number") && !open ? arr.slice(...args) : UNKNOWN;
    case "includes":
      return open || !isKnown(args[0]) || arr.some((x) => !isKnown(x)) ? UNKNOWN : arr.includes(args[0]);
    case "at":
      return typeof args[0] === "number" && !open ? arr.at(args[0]) : UNKNOWN;
    case "sort":
    case "toSorted":
    case "reverse":
    case "toReversed":
      return mark([...arr]);
    default:
      return UNKNOWN;
  }
}

function stringMethod(s, name, args) {
  const strs = args.every((a) => typeof a === "string" || typeof a === "number");
  switch (name) {
    case "toLowerCase":
    case "toUpperCase":
    case "trim":
    case "trimStart":
    case "trimEnd":
    case "toString":
      return s[name]();
    case "startsWith":
    case "endsWith":
    case "includes":
    case "split":
    case "concat":
    case "padStart":
    case "padEnd":
    case "slice":
    case "substring":
    case "repeat":
    case "indexOf":
    case "charAt":
      return strs && args.length ? s[name](...args) : name === "slice" || name === "concat" ? s[name](...args.filter((a) => typeof a !== "object")) : UNKNOWN;
    case "replace":
    case "replaceAll":
      return typeof args[0] === "string" && typeof args[1] === "string" ? s[name](args[0], args[1]) : UNKNOWN;
    default:
      return UNKNOWN;
  }
}

function globalCall(path, args) {
  const [a] = args;
  switch (path) {
    case "Object.keys":
      return isPlain(a) && !isOpen(a) ? Object.keys(a) : UNKNOWN;
    case "Object.values":
      return isPlain(a) && !isOpen(a) ? Object.values(a) : UNKNOWN;
    case "Object.entries":
      return isPlain(a) && !isOpen(a) ? Object.entries(a) : UNKNOWN;
    case "Object.fromEntries":
      return Array.isArray(a) && !isOpen(a) && a.every((e) => Array.isArray(e) && typeof e[0] === "string") ? Object.fromEntries(a) : UNKNOWN;
    case "Object.freeze":
    case "structuredClone":
      return a;
    case "String":
      return typeof a === "string" || typeof a === "number" ? String(a) : isPartial(a) ? a : UNKNOWN;
    case "Number":
      return typeof a === "string" || typeof a === "number" ? Number(a) : UNKNOWN;
    case "Boolean":
      return truthy(a);
    case "encodeURIComponent":
    case "encodeURI":
      return typeof a === "string" ? a : UNKNOWN;
    case "Array.from":
      return Array.isArray(a) && args.length === 1 ? a : UNKNOWN;
    default:
      return UNKNOWN;
  }
}

/** `new URL(a, b)` as a string, as far as it is known. */
function urlOf(args) {
  const [a, b] = args;
  if (typeof a === "string" && /^[a-z][a-z0-9+.-]*:/i.test(a)) return a;
  if (typeof a === "string" && typeof b === "string") {
    try {
      return new URL(a, b).toString();
    } catch {
      return UNKNOWN;
    }
  }
  if (args.length === 1) return typeof a === "string" || isPartial(a) ? a : UNKNOWN;
  if (typeof a === "string" && a.startsWith("/")) return { [PARTIAL]: [UNKNOWN, a] };
  return UNKNOWN;
}

/**
 * The value of the expression in `mod.code[start, end)`, or UNKNOWN.
 * @param {ReturnType<typeof createProject>} project
 * @param {Module} mod
 * @param {Scope | null} [scope]
 */
export function evaluate(project, mod, start, end, scope = null) {
  if (project.ops > MAX_OPS) return UNKNOWN;
  // The whole file, not only its script: offsets are the same, and a component's template holds expressions too.
  const src = mod.src;
  let i = start;

  const fail = () => {
    throw new Abort();
  };
  const ws = () => {
    i = skipSpace(src, i, end);
  };
  const sub = (s, e) => evaluate(project, mod, s, e, scope);

  function object(close) {
    const out = {};
    for (const [s0, e] of splitTop(src, i + 1, close)) {
      const s = skipSpace(src, s0, e);
      if (s >= e) continue;
      if (src.startsWith("...", s)) {
        const v = sub(s + 3, e);
        if (isPlain(v)) {
          Object.assign(out, v);
          if (isOpen(v)) out[OPEN] = true;
        } else if (v !== null && v !== undefined && v !== false) out[OPEN] = true;
        continue;
      }
      let key;
      let at;
      if (src[s] === '"' || src[s] === "'") {
        at = skipToken(src, s);
        key = src.slice(s + 1, at - 1);
      } else if (src[s] === "[") {
        const kc = matchClose(src, s);
        const k = sub(s + 1, kc);
        at = kc + 1;
        if (typeof k !== "string" && typeof k !== "number") {
          out[OPEN] = true;
          continue;
        }
        key = String(k);
      } else {
        key = /^[\w$]+/.exec(src.slice(s, e))?.[0];
        if (!key) {
          out[OPEN] = true;
          continue;
        }
        at = s + key.length;
        if ((key === "async" || key === "get" || key === "set") && ID_START.test(src[skipSpace(src, at, e)] ?? "")) {
          out[OPEN] = true;
          continue;
        }
      }
      at = skipSpace(src, at, e);
      if (at >= e) out[key] = lookup(project, mod, scope, key);
      else if (src[at] === ":") out[key] = sub(at + 1, e);
      else out[key] = UNKNOWN;
    }
    return out;
  }

  function array(close) {
    const out = [];
    for (const [s0, e] of splitTop(src, i + 1, close)) {
      const s = skipSpace(src, s0, e);
      if (src.startsWith("...", s)) {
        const v = sub(s + 3, e);
        if (Array.isArray(v)) {
          out.push(...v);
          if (isOpen(v)) out[OPEN] = true;
        } else out[OPEN] = true;
      } else out.push(sub(s, e));
    }
    return out;
  }

  function template() {
    let v = "";
    let j = i + 1;
    let text = "";
    while (j < end && src[j] !== "`") {
      if (src[j] === "\\") {
        const n = src[j + 1];
        text += n === "n" ? "\n" : n === "t" ? "\t" : n === "\n" ? "" : n;
        j += 2;
      } else if (src[j] === "$" && src[j + 1] === "{") {
        const close = matchClose(src, j + 1);
        v = concat(concat(v, text), sub(j + 2, close));
        text = "";
        j = close + 1;
      } else text += src[j++];
    }
    i = j + 1;
    return concat(v, text);
  }

  function string() {
    const close = skipToken(src, i);
    if (close === i) fail();
    const raw = src.slice(i + 1, close - 1);
    i = close;
    if (!raw.includes("\\")) return raw;
    return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_, e) => {
      if (e[0] === "u" || e[0] === "x") return String.fromCodePoint(parseInt(e.replace(/[ux{}]/g, ""), 16));
      return e === "n" ? "\n" : e === "t" ? "\t" : e === "r" ? "\r" : e === "\n" ? "" : e;
    });
  }

  function args() {
    // `i` is at "(".
    const close = matchClose(src, i);
    if (close >= end) fail();
    const out = [];
    for (const [s0, e] of splitTop(src, i + 1, close)) {
      const s = skipSpace(src, s0, e);
      if (src.startsWith("...", s)) {
        const v = sub(s + 3, e);
        if (Array.isArray(v) && !isOpen(v)) out.push(...v);
        else out.push(UNKNOWN);
      } else out.push(sub(s, e));
    }
    i = close + 1;
    return out;
  }

  function primary() {
    ws();
    if (i >= end) fail();
    const c = src[i];
    if (c === '"' || c === "'") return string();
    if (c === "`") return template();
    if (c === "{") {
      const close = matchClose(src, i);
      if (close >= end) fail();
      const v = object(close);
      i = close + 1;
      return v;
    }
    if (c === "[") {
      const close = matchClose(src, i);
      if (close >= end) fail();
      const v = array(close);
      i = close + 1;
      return v;
    }
    if (c === "(" || c === "<") {
      const shape = arrowAt(src, i, end);
      if (shape) {
        i = shape.end;
        return { [FN]: true, mod, decl: { name: "", kind: "function", start: i, end: shape.end, ...shape }, scope };
      }
      if (c === "<") fail();
      const close = matchClose(src, i);
      if (close >= end) fail();
      const v = sub(i + 1, close);
      i = close + 1;
      return v;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^(0x[0-9a-f_]+|[0-9][0-9_]*(?:\.[0-9_]+)?(?:e[+-]?\d+)?|\.[0-9_]+)n?/i.exec(src.slice(i, end));
      if (!m) fail();
      i += m[0].length;
      return Number(m[0].replace(/_|n$/g, ""));
    }
    if (c === "/") {
      const t = skipToken(src, i);
      if (t === i) fail();
      i = t;
      return UNKNOWN;
    }
    if (!ID_START.test(c)) fail();
    const word = readIdent(src, i);
    const after = skipSpace(src, i + word.length, end);
    if (word === "true" || word === "false" || word === "null") {
      i += word.length;
      return word === "null" ? null : word === "true";
    }
    if (word === "new") {
      i = skipSpace(src, i + 3, end);
      const m = /^[\w$.]+/.exec(src.slice(i, end));
      if (!m) fail();
      i += m[0].length;
      if (src[i] === "<") fail();
      ws();
      const a = src[i] === "(" ? args() : [];
      return m[0] === "URL" ? urlOf(a) : UNKNOWN;
    }
    if (word === "await" || word === "void" || word === "typeof" || word === "delete") {
      i += word.length;
      const v = unary();
      return word === "await" ? v : UNKNOWN;
    }
    if (word === "function" || word === "async" || (src[after] === "=" && src[after + 1] === ">")) {
      const shape = arrowAt(src, i, end);
      if (shape) {
        i = shape.end;
        return { [FN]: true, mod, decl: { name: "", kind: "function", start: i, end: shape.end, ...shape }, scope };
      }
      if (word === "function" || word === "async") fail();
    }
    if (word === "class") fail();
    i += word.length;
    return new Ref(word);
  }

  function postfix() {
    let v = primary();
    /** Dotted name of a global being read (`Object.keys`), while nothing in scope has claimed it. */
    let path = null;
    if (v instanceof Ref) {
      const name = v.name;
      const found = lookup(project, mod, scope, name);
      const declared = found !== UNKNOWN || mod.decls.has(name) || mod.imports.has(name) || inScope(name);
      path = declared ? null : name;
      v = found;
    }
    let recv = UNKNOWN;
    for (;;) {
      ws();
      if (i >= end) return v;
      const c = src[i];
      if (c === "." || (c === "?" && src[i + 1] === ".")) {
        if (c === "." && src[i + 1] === ".") return v;
        i += c === "." ? 1 : 2;
        ws();
        if (src[i] === "(" || src[i] === "[") continue;
        const name = readIdent(src, i);
        if (!name) fail();
        i += name.length;
        recv = v;
        if (path !== null) path += `.${name}`;
        const next = skipSpace(src, i, end);
        if (src[next] === "(") {
          i = next;
          const a = args();
          if (path !== null && recv === UNKNOWN) {
            v = globalCall(path, a);
            path = null;
          } else if (Array.isArray(recv)) v = arrayMethod(project, recv, name, a);
          else if (typeof recv === "string") v = stringMethod(recv, name, a);
          else if (typeof recv === "number" && (name === "toString" || name === "toFixed" || name === "toLocaleString")) v = name === "toLocaleString" ? UNKNOWN : recv[name](...a.filter((x) => typeof x === "number"));
          else {
            const f = member(recv, name);
            v = isFunction(f) || typeof f === "function" ? callFunction(project, f, a) : UNKNOWN;
          }
          continue;
        }
        v = member(v, name);
        continue;
      }
      if (c === "[") {
        const close = matchClose(src, i);
        if (close >= end) fail();
        const k = sub(i + 1, close);
        i = close + 1;
        path = null;
        v = typeof k === "string" || typeof k === "number" ? member(v, k) : UNKNOWN;
        continue;
      }
      if (c === "(") {
        const a = args();
        v = path !== null ? globalCall(path, a) : callFunction(project, v, a);
        path = null;
        continue;
      }
      if (c === "!" && src[i + 1] !== "=") {
        i++;
        continue;
      }
      if (c === "<" && isFunction(v)) {
        // Type arguments on a call: `fn<T>(x)`.
        const close = src.indexOf(">", i);
        if (close > 0 && close < end && src[skipSpace(src, close + 1, end)] === "(") {
          i = close + 1;
          continue;
        }
      }
      if (/^(as|satisfies)\b/.test(src.slice(i, i + 10))) {
        i = end;
        return v;
      }
      return v;
    }
  }

  function inScope(name) {
    for (let s = scope; s; s = s.parent) {
      if (s.vars.has(name)) return true;
      if (s.body && s.body.mod === mod && localsOf(mod, s.body.span).has(name)) return true;
    }
    return false;
  }

  function unary() {
    ws();
    const c = src[i];
    if (c === "!") {
      i++;
      const v = truthy(unary());
      return v === UNKNOWN ? UNKNOWN : !v;
    }
    if ((c === "-" || c === "+") && src[i + 1] !== c) {
      i++;
      const v = unary();
      return typeof v === "number" ? (c === "-" ? -v : v) : UNKNOWN;
    }
    return postfix();
  }

  const LEVELS = [["??"], ["||"], ["&&"], ["===", "!==", "==", "!="], ["<=", ">=", "<", ">"], ["+", "-"], ["*", "/", "%"]];

  function binary(level) {
    if (level >= LEVELS.length) return unary();
    let left = binary(level + 1);
    for (;;) {
      ws();
      let op = LEVELS[level].find((o) => src.startsWith(o, i));
      // `"key" in object` and `x instanceof Y` sit with the comparisons.
      if (!op && level === 4 && (src.startsWith("in", i) || src.startsWith("instanceof", i))) {
        const word = readIdent(src, i);
        if (word === "in" || word === "instanceof") op = word;
      }
      if (!op || i >= end) return left;
      if ((op === "+" || op === "-" || op === "&&" || op === "||") && src[i + op.length] === "=") return left;
      if (op === "??" && src[i + 2] === "=") return left;
      i += op.length;
      const right = binary(level + 1);
      left = apply(op, left, right);
    }
  }

  function apply(op, a, b) {
    const t = truthy(a);
    if (op === "||") return t === UNKNOWN ? either(a, b) : t ? a : b;
    if (op === "&&") return t === UNKNOWN ? UNKNOWN : t ? b : a;
    if (op === "??") return a === UNKNOWN ? UNKNOWN : a === null || a === undefined ? b : a;
    if (op === "+") {
      if (typeof a === "number" && typeof b === "number") return a + b;
      if (typeof a === "string" || typeof b === "string" || isPartial(a) || isPartial(b)) return concat(a, b);
      return UNKNOWN;
    }
    if (op === "in") {
      if ((typeof a !== "string" && typeof a !== "number") || !isPlain(b)) return UNKNOWN;
      return Object.prototype.hasOwnProperty.call(b, a) ? true : isOpen(b) ? UNKNOWN : false;
    }
    const prim = (v) => v === null || v === undefined || typeof v === "string" || typeof v === "number" || typeof v === "boolean";
    if (!prim(a) || !prim(b)) return UNKNOWN;
    switch (op) {
      case "===":
      case "==":
        return a === b;
      case "!==":
      case "!=":
        return a !== b;
      case "<":
        return a < b;
      case ">":
        return a > b;
      case "<=":
        return a <= b;
      case ">=":
        return a >= b;
      case "-":
        return typeof a === "number" && typeof b === "number" ? a - b : UNKNOWN;
      case "*":
        return typeof a === "number" && typeof b === "number" ? a * b : UNKNOWN;
      case "/":
        return typeof a === "number" && typeof b === "number" ? a / b : UNKNOWN;
      default:
        return UNKNOWN;
    }
  }

  function ternary() {
    const cond = binary(0);
    ws();
    if (src[i] !== "?" || src[i + 1] === "." || src[i + 1] === "?") return cond;
    const colon = topIndex(src, i + 1, end, ":");
    if (colon < 0) fail();
    const yes = sub(i + 1, colon);
    const no = sub(colon + 1, end);
    i = end;
    const t = truthy(cond);
    return t === UNKNOWN ? either(yes, no) : t ? yes : no;
  }

  project.ops++;
  try {
    const v = ternary();
    ws();
    return i < end ? UNKNOWN : v;
  } catch (err) {
    if (err instanceof Abort || err instanceof RangeError || err instanceof TypeError) return UNKNOWN;
    throw err;
  }
}

/** The value an exported name evaluates to (`metadata`), or undefined when the module has no such export. */
export function exportedValue(project, file, name) {
  const hit = project.exported(file, name);
  if (!hit || !hit.decl) return undefined;
  return lookup(project, hit.mod, null, hit.decl.name);
}

/** The value of a name as seen from inside a module (its own declarations, then its imports). */
export function valueOf(project, mod, name, scope = null) {
  return lookup(project, mod, scope, name);
}

/** Calls a function value read from source with arguments. */
export function call(project, fn, args = []) {
  try {
    return callFunction(project, fn, args);
  } catch (err) {
    if (err instanceof Abort || err instanceof RangeError || err instanceof TypeError) return UNKNOWN;
    throw err;
  }
}

/** A plain copy of a value for output: UNKNOWN parts become `null`, partial strings their pattern. */
export function plain(v, depth = 0) {
  if (v === UNKNOWN || v === undefined || isFunction(v) || depth > 12) return null;
  if (isPartial(v)) return asPattern(v);
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x, depth + 1)]));
  return v;
}
