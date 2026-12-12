#!/usr/bin/env node
// Built from src/cli/repo-post.mjs by scripts/build.mjs. Edit the source, not this file.
// MIT License. https://github.com/ShipCite/aeo-skills

// src/cli/repo-post.mjs
import { resolve } from "node:path";

// src/conventions.mjs
import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
var SKIP_DIR = /(^|\/)(node_modules|dist|build|out|\.next|\.astro|\.vercel|\.git|\.github|vendor|coverage|public|static|assets|__tests__|tests?|fixtures|e2e|scripts|\.changeset)(\/|$)/;
var BLOGGY = /^(blog|blogs|posts?|articles?|guides?|news|journal|stories|insights|updates|_posts)$|blog|posts?$/i;
var LOCALE = /^[a-z]{2}(?:[-_][A-Za-z]{2,4})?$/;
var EXTS = ["md", "mdx", "markdown", "ts", "js", "json"];
var FRAMEWORK_LABEL = { nextjs: "Next.js", astro: "Astro", hugo: "Hugo", jekyll: "Jekyll", gatsby: "Gatsby", eleventy: "Eleventy", other: "Another framework" };
var FORMAT_NAME = { md: "Markdown", mdx: "MDX", module: "data module" };
function extOf(path) {
  const base = path.split("/").pop() ?? "";
  return base.includes(".") ? base.slice(base.lastIndexOf(".") + 1).toLowerCase() : "";
}
function formatOfExt(ext) {
  if (ext === "mdx") return "mdx";
  if (ext === "md" || ext === "markdown") return "md";
  if (ext === "ts" || ext === "js" || ext === "json") return "module";
  return null;
}
function formatLabel(ext) {
  if (ext === "ts") return "TypeScript data module";
  if (ext === "js") return "JavaScript data module";
  if (ext === "json") return "JSON data file";
  return FORMAT_NAME[formatOfExt(ext) ?? "md"];
}
var dirname = (p) => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
var basename = (p) => p.split("/").pop() ?? "";
function detectFramework(files, packageJson) {
  let deps = {};
  try {
    const pkg = packageJson ? JSON.parse(packageJson) : {};
    deps = { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    deps = {};
  }
  const has = (re) => files.some((f) => re.test(f));
  if ("astro" in deps || has(/^astro\.config\.(m?js|ts|cjs)$/)) return "astro";
  if ("next" in deps || has(/^next\.config\.(m?js|ts|cjs)$/)) return "nextjs";
  if ("gatsby" in deps || has(/^gatsby-config\.(js|ts)$/)) return "gatsby";
  if ("@11ty/eleventy" in deps || has(/^(\.eleventy\.(c?js)|eleventy\.config\.(c?js|mjs))$/)) return "eleventy";
  if (has(/^(hugo\.(toml|ya?ml|json)|config\.toml)$/) && has(/^(content|archetypes)\//)) return "hugo";
  if (has(/^_config\.ya?ml$/) || has(/^_posts\//)) return "jekyll";
  return "other";
}
function isPostLike(path) {
  const ext = extOf(path);
  if (!EXTS.includes(ext)) return false;
  if (SKIP_DIR.test(path)) return false;
  const base = basename(path);
  if (/^(readme|changelog|license|contributing|claude|agents|code_of_conduct|security)\./i.test(base)) return false;
  if (/\[|\]|\.d\.ts$|\.(test|spec|config|stories)\.[jt]s$/i.test(path)) return false;
  if (/^(package|tsconfig|jsconfig|composer|manifest|vercel|netlify|renovate)(-lock)?\.json$/i.test(base)) return false;
  const isModule = ext === "ts" || ext === "js" || ext === "json";
  if (isModule && (!/(^|\/)(data|content|posts?|blog[^/]*)\//i.test(path) || /(^|\/)(pages|app|components|lib|utils|hooks|routes|api)\//.test(path))) return false;
  if (isModule && /^(index|types?|schema|config|utils?)\.[jt]s(on)?$/i.test(base)) return false;
  return path.split("/").some((seg) => BLOGGY.test(seg));
}
function postGroups(files) {
  const groups = /* @__PURE__ */ new Map();
  for (const f of files) {
    if (!isPostLike(f)) continue;
    const ext = extOf(f);
    const base = basename(f);
    let dir = dirname(f);
    if (/^(index|page)\.(mdx?|markdown)$/i.test(base)) {
      const parent = dirname(dir);
      if (!parent || !dir.split("/").slice(-2).some((s) => BLOGGY.test(s))) continue;
      if (BLOGGY.test(basename(dir)) && !BLOGGY.test(basename(parent))) continue;
      dir = parent;
    } else if (/^index\./i.test(base)) continue;
    const key = `${dir}|${ext}`;
    const g = groups.get(key) ?? { dir, ext, files: [] };
    g.files.push(f);
    groups.set(key, g);
  }
  const list = [...groups.values()].filter((g) => formatOfExt(g.ext) && (g.ext === "md" || g.ext === "mdx" || g.ext === "markdown" || g.files.length >= 2));
  return list.map((g) => {
    const last = basename(g.dir);
    const parent = dirname(g.dir);
    const siblings = LOCALE.test(last) ? list.filter((o) => o.ext === g.ext && dirname(o.dir) === parent && LOCALE.test(basename(o.dir))) : [];
    const localized = siblings.length >= 2;
    return { dir: g.dir, ext: g.ext, format: formatOfExt(g.ext), files: [...g.files].sort(), lang: localized ? last : null, langs: localized ? siblings.map((s) => basename(s.dir)).sort() : [] };
  });
}
function pickGroup(groups, preferLang = "en") {
  if (!groups.length) return null;
  const score = (g) => {
    let s = g.files.length;
    if (g.dir.split("/").some((x) => /^(blog|blogs|posts|articles|_posts)$|blog-?posts/i.test(x))) s += 5;
    if (g.lang) s += g.lang === preferLang ? 1e3 : -500;
    return s;
  };
  return [...groups].sort((a, b) => score(b) - score(a) || a.dir.localeCompare(b.dir))[0];
}
function routeUrlPattern(files, framework, group) {
  const candidates = [];
  for (const f of files) {
    const m = /^(?:src\/)?(pages|app)\/(.+)$/.exec(f);
    if (!m) continue;
    let segs = m[2].split("/");
    const last = segs[segs.length - 1];
    if (m[1] === "app") {
      if (!/^page\.(tsx|jsx|ts|js|mdx)$/.test(last)) continue;
      segs = segs.slice(0, -1);
    } else {
      if (!/\.(astro|tsx|jsx|ts|js|mdx|md)$/.test(last) || /^_/.test(last)) continue;
      segs[segs.length - 1] = last.replace(/\.[^.]+$/, "");
      if (segs[segs.length - 1] === "index") segs = segs.slice(0, -1);
    }
    segs = segs.filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@"));
    const dyn = segs[segs.length - 1];
    if (!dyn || !/^\[(?:\.\.\.)?[A-Za-z_]+\]$/.test(dyn)) continue;
    const head = segs.slice(0, -1);
    if (head.some((s) => /^\[/.test(s))) continue;
    const dirSegs = (group?.dir ?? "").toLowerCase().split(/[/_-]/);
    if (!head.length || !head.some((s) => BLOGGY.test(s) || dirSegs.includes(s.toLowerCase()))) continue;
    const score = head.filter((s) => dirSegs.includes(s.toLowerCase()) || /^blog$/i.test(s)).length * 10 - head.length;
    candidates.push({ pattern: `/${[...head, "{slug}"].join("/")}`, score });
  }
  if (candidates.length) return candidates.sort((a, b) => b.score - a.score || a.pattern.localeCompare(b.pattern))[0].pattern;
  if (framework === "hugo" && group) {
    const rest = group.dir.replace(/^content\/?/, "");
    if (rest && rest !== group.dir) return `/${rest}/{slug}`;
  }
  if (framework === "jekyll" && group?.dir === "_posts") return "/:year/:month/:day/{slug} (Jekyll default; check permalink in _config.yml)";
  return null;
}
function frontmatterFields(src) {
  const yaml = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src);
  const toml = /^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n?/.exec(src);
  const block = yaml ?? toml;
  if (!block) return { style: "none", fields: [], end: 0 };
  const fields = [];
  const re = yaml ? /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/gm : /^([A-Za-z_][\w-]*)[ \t]*=[ \t]*(.*)$/gm;
  for (const m of block[1].matchAll(re)) {
    const v = m[2].trim();
    const kind = v === "" || v.startsWith("[") ? "list" : /^["']?\d{4}-\d{2}-\d{2}/.test(v) ? "date" : v === "true" || v === "false" ? "boolean" : /^-?\d+(\.\d+)?$/.test(v) ? "number" : "string";
    fields.push({ key: m[1], kind, example: v.replace(/^["']|["']$/g, "").slice(0, 80) });
  }
  return { style: yaml ? "yaml" : "toml", fields, end: block[0].length };
}
function skipNonCode(src, i) {
  const c = src[i];
  if (c === "/" && src[i + 1] === "/") {
    const nl = src.indexOf("\n", i);
    return nl === -1 ? src.length : nl;
  }
  if (c === "/" && src[i + 1] === "*") {
    const close = src.indexOf("*/", i + 2);
    return close === -1 ? src.length : close + 2;
  }
  if (c === "'" || c === '"' || c === "`") {
    let j = i + 1;
    while (j < src.length && src[j] !== c) {
      if (src[j] === "\\") j += 2;
      else if (c === "`" && src[j] === "$" && src[j + 1] === "{") j = closeOf(src, j + 1) + 1;
      else j++;
    }
    return j + 1;
  }
  return i;
}
function closeOf(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const skipped = skipNonCode(src, i);
    if (skipped !== i) {
      i = skipped - 1;
      continue;
    }
    if ("{[(".includes(src[i])) depth++;
    else if ("}])".includes(src[i]) && --depth === 0) return i;
  }
  return src.length;
}
function moduleObject(src) {
  const direct = /export\s+default\s+\{/.exec(src);
  let start = direct ? direct.index + direct[0].length - 1 : -1;
  let typeName;
  if (start < 0) {
    const name = /export\s+default\s+([A-Za-z_$][\w$]*)\s*(?:satisfies\s+[\w$]+)?\s*;?/.exec(src)?.[1];
    const decl = name ? new RegExp(`(?:export\\s+)?(?:const|let|var)\\s+${name}\\s*(?::\\s*([A-Z][\\w$]*)\\s*)?=\\s*\\{`).exec(src) : /export\s+const\s+[A-Za-z_$][\w$]*\s*(?::\s*([A-Z][\w$]*)\s*)?=\s*\{/.exec(src);
    if (!decl) return null;
    start = decl.index + decl[0].length - 1;
    typeName = decl[1];
  }
  const end = closeOf(src, start);
  typeName ??= /^\s*satisfies\s+([A-Z][\w$]*)/.exec(src.slice(end + 1))?.[1];
  const keys = [];
  let depth = 0;
  let expectKey = true;
  for (let i = start; i <= end; i++) {
    const skipped = skipNonCode(src, i);
    if (skipped !== i) {
      if (depth === 1 && expectKey && (src[i] === '"' || src[i] === "'")) {
        const after = src.slice(skipped).match(/^\s*:/);
        if (after) {
          keys.push(src.slice(i + 1, skipped - 1));
          expectKey = false;
        }
      }
      i = skipped - 1;
      continue;
    }
    const c = src[i];
    if ("{[(".includes(c)) depth++;
    else if ("}])".includes(c)) depth--;
    else if (depth === 1 && c === ",") expectKey = true;
    else if (depth === 1 && expectKey && /[A-Za-z_$]/.test(c)) {
      const m = /^([A-Za-z_$][\w$]*)\s*(:|,|\})/.exec(src.slice(i));
      if (m) {
        keys.push(m[1]);
        expectKey = false;
        i += m[1].length - 1;
      }
    }
  }
  const typeFrom = typeName ? new RegExp(`import\\s+(?:type\\s+)?\\{[^}]*\\b${typeName}\\b[^}]*\\}\\s+from\\s+["']([^"']+)["']`).exec(src)?.[1] : void 0;
  return { keys, typeName, typeFrom };
}
function sampleShape(path, src) {
  const format = formatOfExt(extOf(path));
  if (format === "md" || format === "mdx") {
    const fm = frontmatterFields(src);
    return { fields: fm.fields, frontmatter: fm.style, body: /<(p|h2|ul)\b/.test(src.slice(fm.end, fm.end + 2e3)) ? "html" : "markdown" };
  }
  if (extOf(path) === "json") {
    try {
      const data = JSON.parse(src);
      if (!data || typeof data !== "object" || Array.isArray(data)) return null;
      const fields = Object.entries(data).map(([key, v]) => ({ key, kind: typeof v === "string" ? "string" : typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : Array.isArray(v) ? "array" : "object", example: typeof v === "string" ? v.slice(0, 80) : "" }));
      const longest = Object.values(data).filter((v) => typeof v === "string").sort((a, b) => b.length - a.length)[0] ?? "";
      return { fields, body: /<(p|h2|ul)\b/.test(longest) ? "html" : "markdown" };
    } catch {
      return null;
    }
  }
  const obj = moduleObject(src);
  if (!obj || !obj.keys.length) return null;
  return { fields: obj.keys.map((key) => ({ key, kind: "see template", example: "" })), typeName: obj.typeName, typeFrom: obj.typeFrom, body: /<(p|h2|ul)\b/.test(src) ? "html" : "markdown" };
}
function resolveImport(fromFile, spec, files) {
  let base;
  if (spec.startsWith("@/") || spec.startsWith("~/")) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith(".")) {
    const parts = dirname(fromFile).split("/").filter(Boolean);
    for (const seg of spec.split("/")) {
      if (seg === "..") parts.pop();
      else if (seg !== ".") parts.push(seg);
    }
    base = parts.join("/");
  } else return null;
  return [base, `${base}.ts`, `${base}.tsx`, `${base}.d.ts`, `${base}.js`, `${base}/index.ts`, `${base}/index.js`].find((t) => files.includes(t)) ?? null;
}
function slugOf(path) {
  const base = basename(path);
  const name = /^(index|page)\./i.test(base) ? basename(dirname(path)) : base.replace(/\.[^.]+$/, "");
  return name.replace(/^\d{4}-\d{1,2}-\d{1,2}-/, "");
}
function slugFor(path, src) {
  const fm = /^(?:---|\+\+\+)\r?\n([\s\S]*?)\r?\n(?:---|\+\+\+)/.exec(src)?.[1];
  const fromFm = fm ? /^slug\s*[:=]\s*["']?([^"'\s]+)["']?\s*$/m.exec(fm)?.[1] : void 0;
  const fromModule = !fm && /\.(ts|js|json)$/.test(path) ? /["']?\bslug["']?\s*:\s*(["'`])([^"'`]+)\1/.exec(src)?.[2] : void 0;
  return (fromFm ?? fromModule ?? slugOf(path)).replace(/^\/+|\/+$/g, "");
}
function titleOf(path, src) {
  const fm = /^(?:---|\+\+\+)\r?\n([\s\S]*?)\r?\n(?:---|\+\+\+)/.exec(src)?.[1] ?? "";
  const fromFm = /^title\s*[:=]\s*(.+)$/m.exec(fm)?.[1];
  const fromModule = /\btitle\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(src)?.[2];
  const fromH1 = /^#\s+(.+)$/m.exec(src)?.[1];
  return (fromFm ?? fromModule ?? fromH1 ?? slugOf(path)).trim().replace(/^["']|["']$/g, "");
}
function samplePaths(g) {
  return [...g.files].sort((a, b) => basename(b).length - basename(a).length).slice(0, 2);
}
async function listFiles(root, max = 4e4) {
  const fromGit = await new Promise(
    (done) => execFile("git", ["-C", root, "ls-files", "-co", "--exclude-standard", "-z"], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => done(err ? null : stdout.split("\0").filter(Boolean)))
  );
  if (fromGit && fromGit.length) return fromGit.filter((f) => !/(^|\/)\.claude\/worktrees\//.test(f)).slice(0, max).sort();
  const out = [];
  const walk = async (dir) => {
    if (out.length >= max) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = join(dir, e.name);
      const rel = relative(root, abs).split(sep).join("/");
      if (e.isDirectory()) {
        if (/^(node_modules|\.git|\.next|\.next-.*|dist|build|out|\.astro|\.vercel|\.turbo|coverage|vendor|\.cache|\.claude)$/.test(e.name)) continue;
        await walk(abs);
      } else if (e.isFile()) out.push(rel);
      if (out.length >= max) return;
    }
  };
  await walk(root);
  return out.sort();
}
async function readText(root, path) {
  try {
    const abs = join(root, path);
    if ((await stat(abs)).size > 1e6) return null;
    return await readFile(abs, "utf8");
  } catch {
    return null;
  }
}
async function detectConventions(root, { preferLang = "en", files: given } = {}) {
  const files = given ?? await listFiles(root);
  const packageJson = files.includes("package.json") ? await readText(root, "package.json") : null;
  const framework = detectFramework(files, packageJson);
  const remaining = postGroups(files);
  let group = null;
  let samples = [];
  while (remaining.length) {
    const g = pickGroup(remaining, preferLang);
    remaining.splice(remaining.indexOf(g), 1);
    const read = [];
    for (const p of samplePaths(g)) {
      const content = await readText(root, p);
      if (content !== null) read.push({ path: p, content });
    }
    if (g.format === "module" && !read.some((s) => sampleShape(s.path, s.content))) continue;
    group = g;
    samples = read.filter((s) => sampleShape(s.path, s.content));
    break;
  }
  const shape = samples[0] ? sampleShape(samples[0].path, samples[0].content) : null;
  const typeFile = shape?.typeFrom && samples[0] ? resolveImport(samples[0].path, shape.typeFrom, files) : null;
  const urlPattern = routeUrlPattern(files, framework, group);
  const sameDir = group ? postGroups(files).filter((g) => g.dir === group.dir) : [];
  const otherExts = sameDir.filter((g) => g.ext !== group?.ext).map((g) => ({ ext: g.ext, count: g.files.length }));
  const posts = [];
  for (const f of sameDir.flatMap((g) => g.files).sort().slice(-80)) {
    const src = await readText(root, f);
    if (src === null) continue;
    const slug = slugFor(f, src);
    posts.push({ path: f, slug, title: titleOf(f, src), url: urlPattern && !urlPattern.includes(":") ? urlPattern.replace("{slug}", slug) : null });
  }
  const fields = shape?.fields.map((f) => f.key) ?? [];
  const summary = group ? `${FRAMEWORK_LABEL[framework]} site. Posts are ${formatLabel(group.ext)}s in ${group.dir}${group.lang ? ` (${group.langs.length} languages; new posts go in ${group.lang})` : ""}${fields.length ? `, with ${fields.slice(0, 10).join(", ")}${fields.length > 10 ? "\u2026" : ""}` : ""}.` : `${FRAMEWORK_LABEL[framework]} site. No existing blog posts were found.`;
  return {
    framework,
    frameworkLabel: FRAMEWORK_LABEL[framework],
    summary,
    posts: group ? { dir: group.dir, ext: group.ext, format: group.format, formatLabel: formatLabel(group.ext), count: group.files.length, lang: group.lang, langs: group.langs, template: samples[0]?.path ?? group.files[0], otherExts, otherSample: samples[1]?.path ?? null, shape, typeFile, fileNaming: namingOf(group.files) } : null,
    urlPattern,
    existingPosts: posts
  };
}
function namingOf(files) {
  const count = (re) => files.filter((f) => re.test(f)).length;
  const dated = count(/(^|\/)\d{4}-\d{1,2}-\d{1,2}-[^/]+$/);
  const folder = count(/\/[^/]+\/(index|page)\.[a-z]+$/i);
  if (dated > files.length / 2) return "YYYY-MM-DD-<slug>.<ext>";
  if (folder > files.length / 2) return "<slug>/index.<ext>";
  return "<slug>.<ext>";
}

// src/rules.mjs
var RULES_FILES = ["CLAUDE.md", "AGENTS.md", "CONTRIBUTING.md", ".github/CONTRIBUTING.md", "docs/CONTRIBUTING.md", "STYLE.md", "STYLEGUIDE.md", ".cursorrules", ".github/copilot-instructions.md"];
var STYLE_GUIDE = /(^|\/)([\w-]*[-_])?(style[-_ ]?guide|content[-_ ]?(guide|rules|style)|writing[-_ ]?(guide|rules|style)|editorial[-_ ]?(guide|rules)?|brand[-_ ]?voice|voice[-_ ]and[-_ ]tone)\.(md|mdx|txt)$/i;
function rulesFilesIn(files, limit = 5) {
  const set = new Set(files);
  const named = RULES_FILES.filter((f) => set.has(f));
  const guides = files.filter((f) => STYLE_GUIDE.test(f) && !/(^|\/)node_modules\//.test(f)).sort((a, b) => a.split("/").length - b.split("/").length);
  return [.../* @__PURE__ */ new Set([...named, ...guides])].slice(0, limit);
}
function sections(md) {
  const out = [];
  let current = { heading: "", text: "" };
  for (const line of md.split("\n")) {
    const h = /^#{1,4}\s+(.+)$/.exec(line);
    if (h) {
      if (current.text.trim() || current.heading)
        out.push(current);
      current = { heading: h[1].trim(), text: "" };
    } else
      current.text += `${line}
`;
  }
  out.push(current);
  return out;
}
var TECHNICAL = /\b(design|stack|build|deploy|setup|set up|install|develop|testing|tests|ci|infrastructure|architecture|commands?|scripts?|environment|git|database|api|code style|coding|lint|typescript)\b/i;
var CONTENT = /\b(rules?|copy|content|writing|write|style|tone|voice|brand|blog|posts?|seo|wording|words|claims?|naming|competitors?|pricing|prices?|never|hard rules|editorial|guidelines?)\b/i;
var strip = (s) => s.replace(/\*\*|__/g, "").replace(/`([^`]*)`/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
function sentencesOf(text) {
  const out = [];
  for (const block of text.split(/\n\s*\n|\n(?=\s*[-*]\s|\s*\d+\.\s)/)) {
    const flat = block.replace(/^\s*[-*]\s+|^\s*\d+\.\s+/gm, "").replace(/\s*\n\s*/g, " ").trim();
    if (!flat)
      continue;
    let buf = "";
    let inQuote = false;
    for (let i = 0; i < flat.length; i++) {
      const c = flat[i];
      buf += c;
      if (c === '"')
        inQuote = !inQuote;
      const close = /^[*_]*(?=\s|$)/.exec(flat.slice(i + 1));
      if (!inQuote && /[.!?;]/.test(c) && close && !/\b(e\.g|i\.e|etc|vs|incl)\.$/i.test(buf)) {
        buf += close[0];
        i += close[0].length;
        out.push(buf.trim());
        buf = "";
      }
    }
    if (buf.trim())
      out.push(buf.trim());
  }
  return out;
}
var NEG = /\b(never|don't|do not|no|not|avoid|banned|forbidden|must not|mustn't|shouldn't|should not)\b/i;
var ALLOW = /\b(is fine|are fine|is ok|are ok|is okay|allowed|welcome|exception)\b/i;
var VERBS = /^(mention|name|say|use|write|include|cite|recommend|list|promise)\b/i;
function listItems(s) {
  return s.replace(/\([^)]*\)/g, " ").split(/,|\bor\b|\band\b|\bnor\b|\//).map((x) => x.trim().replace(/^["']|["']$/g, "").replace(/[.:;]+$/, "").trim()).filter(Boolean);
}
var isName = (s) => /^[A-Z0-9][\w.'-]*(?:\s+[A-Z0-9][\w.'-]*){0,3}$/.test(s) || /^[a-z0-9-]+\.[a-z]{2,}$/i.test(s);
function pushTerm(out, term, when, source, rule) {
  const t = term.trim().replace(/\s+/g, " ");
  if (t.length < 2 || t.length > 60)
    return;
  if (/^(the|a|an|any|this|that|it|them|they|one|ones|anything|everything)$/i.test(t))
    return;
  const existing = out.find((b) => b.term.toLowerCase() === t.toLowerCase() || fullMatch(termPattern(b.term), t) || fullMatch(termPattern(t), b.term));
  if (existing) {
    if (when === "always")
      existing.when = "always";
    return;
  }
  out.push({ term: t, when, source, rule: rule.slice(0, 300) });
}
function extractRules(path, content) {
  const banned = [];
  const requiredPhrases = [];
  let noFixedPrices = null;
  for (const line of content.split("\n")) {
    if (!/\bgrep\b/.test(line) || !/\b(banned|forbidden|must print nothing|should print nothing|must be empty|never)\b/i.test(line))
      continue;
    for (const m of line.matchAll(/["']([^"']*\|[^"']*)["']/g)) {
      for (const part of m[1].split("|")) {
        const term = part.replace(/\\b|\\s\+?|\\/g, (x) => x.startsWith("\\s") ? " " : "").trim();
        if (term && !/[()[\]{}^$*+?]/.test(term))
          pushTerm(banned, term, "always", path, strip(line.trim()));
      }
    }
  }
  for (const m of content.matchAll(/(?:claim|line|wording|phrase|tagline|sentence|say|use(?: exactly)?)\s*:?\s*\*\*\s*["“]([^"”]{12,240})["”]\s*\*\*/gi)) {
    if (!requiredPhrases.some((r) => r.phrase === m[1]))
      requiredPhrases.push({ phrase: m[1].trim(), source: path });
  }
  const prose = content.replace(/```[\s\S]*?```/g, "\n");
  for (const sec of sections(prose)) {
    if (TECHNICAL.test(sec.heading) && !CONTENT.test(sec.heading.replace(TECHNICAL, "")))
      continue;
    for (const raw of sentencesOf(sec.text)) {
      const s = strip(raw);
      if (s.length > 1200)
        continue;
      const plain = strip(raw.replace(/`[^`]*`/g, " "));
      const bare = /^(?:and\s+)?never\s+(.+?)[.;]?$/i.exec(s);
      if (bare && !VERBS.test(bare[1])) {
        const items = listItems(bare[1]);
        if (items.length && items.every(isName))
          for (const it of items)
            pushTerm(banned, it, "always", path, s);
      }
      for (const m of s.matchAll(/\b(?:never|don't|do not|must not|avoid)\s+(?:mention(?:ing)?|nam(?:e|ing)|say(?:ing)?|us(?:e|ing)|writ(?:e|ing)|includ(?:e|ing)|promis(?:e|ing))\s+((?:[^.;:]|[.:](?=\S))+)/gi)) {
        for (const d of m[1].matchAll(/\(([^)]*)\)/g))
          for (const dom of d[1].matchAll(/\b[a-z0-9-]+\.[a-z]{2,}\b/gi))
            pushTerm(banned, dom[0], "always", path, s);
        if (/^["“]/.test(m[1].trimStart()))
          continue;
        const object = m[1].split(/\s[—–-]\s|\b(?:not about|except|unless|instead|other than|apart from)\b/i)[0] ?? "";
        const body = object.replace(/\([^)]*\)/g, " ").replace(/"[^"]*"|“[^”]*”/g, " ");
        const items = listItems(body).filter((it) => !/^(the|a|an|any|it|them|either|too|also|copy|text|words?|this|that)$/i.test(it));
        const clean = items.every((it) => /^[a-z][\w-]*$/i.test(it) || isName(it) && it.split(" ").length <= 3);
        if (clean)
          for (const it of items)
            pushTerm(banned, it, "always", path, s);
      }
      if (plain.length <= 400 && !ALLOW.test(plain.split('"')[0])) {
        let pos = 0;
        for (const m of plain.matchAll(/"([^"]{2,80})"/g)) {
          const before = plain.slice(pos, m.index);
          const negated = NEG.test(plain.slice(Math.max(0, (m.index ?? 0) - 60), m.index));
          if (negated && !ALLOW.test(before) && !/^[A-Z][^"]{30,}[.!?]$/.test(m[1]))
            pushTerm(banned, m[1], "always", path, s);
          pos = (m.index ?? 0) + m[0].length;
        }
      }
      const only = /^(.+?)\s+only\s+(?:on|in)\s+(?:a\s+|the\s+)?(?:pages?|posts?|articles?)\s+(?:that|which|about)\b/i.exec(s);
      if (only) {
        const names = listItems(only[1].replace(/^.*?:\s*/, "")).map((x) => x.replace(/\s*\([^)]*\)/, "")).filter(isName);
        const domains = [...only[1].matchAll(/\(([a-z0-9-]+\.[a-z]{2,})\)/gi)].map((d) => d[1]);
        for (const n of [...names, ...domains])
          pushTerm(banned, n, "unless_topic", path, s);
      }
      if (!noFixedPrices && (/\b(never|don't|do not|no|avoid)\b[^.]{0,60}\b(fixed|specific|hard-?coded|exact|static)\s+prices?\b/i.test(s) || /\bprices?\s+(?:are|is)\s+regional\b/i.test(s) || /\b(never|don't|do not)\s+(?:write|put|include|state|quote|mention)\s+[^.]{0,40}\bprices?\s+(?:in|into|on)\s+(?:blog\s+)?(?:posts?|articles?|copy|content|pages?)\b/i.test(s))) {
        noFixedPrices = { source: path, rule: s.slice(0, 300) };
      }
    }
  }
  return { banned, noFixedPrices, requiredPhrases };
}
function rulesExcerpt(content, max = 5e3) {
  if (content.length <= max)
    return content.trim();
  const picked = [];
  let size = 0;
  for (const sec of sections(content)) {
    const technical = TECHNICAL.test(sec.heading) && !CONTENT.test(sec.heading.replace(TECHNICAL, ""));
    if (technical || !CONTENT.test(`${sec.heading} ${sec.text}`))
      continue;
    const block = `${sec.heading ? `## ${sec.heading}
` : ""}${sec.text.trim()}
`;
    if (size + block.length > max) {
      if (!picked.length)
        picked.push(block.slice(0, max));
      break;
    }
    picked.push(block);
    size += block.length;
  }
  return picked.join("\n").trim();
}
function buildRepoRules(repo, files, now = /* @__PURE__ */ new Date()) {
  const banned = [];
  const requiredPhrases = [];
  let noFixedPrices = null;
  const excerpts = [];
  const per = Math.max(1500, Math.floor(6e3 / Math.max(1, files.length)));
  for (const f of files) {
    const r = extractRules(f.path, f.content);
    for (const b of r.banned)
      pushTerm(banned, b.term, b.when, b.source, b.rule);
    for (const p of r.requiredPhrases)
      if (!requiredPhrases.some((x) => x.phrase === p.phrase))
        requiredPhrases.push(p);
    noFixedPrices ??= r.noFixedPrices;
    const ex = rulesExcerpt(f.content, per);
    if (ex)
      excerpts.push(`From ${f.path}:
${ex}`);
  }
  return { files: files.map((f) => f.path), banned, noFixedPrices, requiredPhrases, excerpt: excerpts.join("\n\n").slice(0, 6500), repo, fetchedAt: now.toISOString() };
}
function fullMatch(re, s) {
  re.lastIndex = 0;
  const m = re.exec(s);
  return Boolean(m && m.index === 0 && m[0].length === s.length);
}
var escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function termPattern(term) {
  const words = term.trim().split(/\s+/).map(escapeRe);
  if (words.length === 1 && /^[A-Za-z]{4,}$/.test(term)) {
    const stem = term.replace(/(es|s)$/i, "");
    return new RegExp(`(?<![\\w-])${escapeRe(stem)}(?:s|es|ed|ing|er|ers)?(?![\\w-])`, "gi");
  }
  return new RegExp(`(?<![\\w-])${words.join("[\\s-]+")}(?![\\w-])`, "gi");
}
var PRICE = /(?:[$€£¥₹]\s?\d(?:[\d.,]*\d)?|\b\d(?:[\d.,]*\d)?\s?(?:USD|EUR|GBP|dollars|euros)\b|\b(?:USD|EUR|GBP)\s?\d(?:[\d.,]*\d)?)/g;
function contextOf(text, index) {
  const start = Math.max(text.lastIndexOf("\n", index), text.lastIndexOf(". ", index) + 1, index - 140, 0);
  let end = text.indexOf("\n", index);
  if (end === -1 || end - index > 160)
    end = Math.min(text.length, index + 160);
  return text.slice(start, end).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}
function checkDraftAgainstRules(text, rules, opts = {}) {
  const out = [];
  const title = opts.title ?? "";
  const copy = text.replace(/\]\([^)]*\)/g, "]").replace(/\b(href|src)="[^"]*"/g, "");
  const hits = [];
  for (const b of rules.banned) {
    const re = termPattern(b.term);
    if (b.when === "unless_topic" && termPattern(b.term).test(title))
      continue;
    const m = re.exec(copy);
    if (m && !hits.some((h) => h.at === m.index))
      hits.push({ kind: "banned_term", found: m[0], context: contextOf(copy, m.index), source: b.source, rule: b.rule, at: m.index });
  }
  for (const { at: _at, ...h } of hits.sort((a, b) => a.at - b.at)) {
    void _at;
    out.push(h);
  }
  if (rules.noFixedPrices) {
    const seen = /* @__PURE__ */ new Set();
    for (const m of copy.matchAll(PRICE)) {
      if (seen.has(m[0]) || seen.size >= 5)
        continue;
      seen.add(m[0]);
      out.push({ kind: "fixed_price", found: m[0].trim(), context: contextOf(copy, m.index ?? 0), source: rules.noFixedPrices.source, rule: rules.noFixedPrices.rule });
    }
  }
  return out;
}
function rulesForWriter(rules, title) {
  const always = rules.banned.filter((b) => b.when === "always" || !termPattern(b.term).test(title)).map((b) => b.term);
  const lines = [`The site's repository (${rules.repo}) has its own content rules. Follow them; they override anything else here.`];
  if (always.length)
    lines.push(`Never write these words or names anywhere in the page: ${always.map((t) => `"${t}"`).join(", ")}.`);
  if (rules.noFixedPrices)
    lines.push("Never write a fixed price or currency amount. Point readers to the pricing page instead.");
  for (const p of rules.requiredPhrases)
    lines.push(`When the page talks about this topic, use exactly: "${p.phrase}"`);
  if (rules.excerpt)
    lines.push(`Rules as written in the repository:
${rules.excerpt}`);
  return lines.join("\n");
}

// src/cli/args.mjs
function parseArgs(argv, { repeat = [] } = {}) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      positionals.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const key = a.slice(2, eq > 0 ? eq : void 0);
    let value = eq > 0 ? a.slice(eq + 1) : true;
    if (value === true && argv[i + 1] !== void 0 && !argv[i + 1].startsWith("--")) value = argv[++i];
    if (repeat.includes(key)) flags[key] = [...Array.isArray(flags[key]) ? flags[key] : [], String(value)];
    else flags[key] = value;
  }
  return { positionals, flags };
}
var footer = (campaign) => `
ShipCite runs this every week across ChatGPT, Perplexity, Gemini, Claude, Google AI Mode and Grok, ships the fixes as pull requests and measures the lift: https://shipcite.com/?utm_source=github&utm_medium=cli&utm_campaign=${campaign}`;
function fail(message) {
  process.stderr.write(`${message}
`);
  process.exitCode = 1;
}

// src/cli/repo-post.mjs
var USAGE = `Usage:
  repo-post detect [repo-dir] [--lang en] [--json]
      How this repository publishes posts: folder, format, file naming, the post to copy, its fields,
      the public URL, the repository's own content rules, and existing posts to link to.
  repo-post check <post-file> [--dir repo-dir] [--title "Post title"] [--json]
      Checks a written post against the template's fields and the repository's content rules.
      Exits with status 1 when something must change before it ships.`;
async function loadRules(root, files) {
  const paths = rulesFilesIn(files);
  const read = [];
  for (const p of paths) {
    const content = await readText(root, p);
    if (content) read.push({ path: p, content });
  }
  return buildRepoRules(root.split("/").pop() ?? "repository", read);
}
async function detect(root, flags) {
  const files = await listFiles(root);
  const report = await detectConventions(root, { files, preferLang: typeof flags.lang === "string" ? flags.lang : "en" });
  const rules = await loadRules(root, files);
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ ...report, rules }, null, 2)}
`);
  const p = report.posts;
  const out = [report.summary, ""];
  if (p) {
    out.push(
      "## Where and how new posts go",
      `Folder:        ${p.dir}${p.lang ? ` (one folder per language: ${p.langs.join(", ")})` : ""}`,
      `Format:        ${p.formatLabel}${p.shape?.frontmatter && p.shape.frontmatter !== "none" ? ` with ${p.shape.frontmatter.toUpperCase()} frontmatter` : ""}, body in ${p.shape?.body === "html" ? "HTML" : "Markdown"}`,
      `File name:     ${p.fileNaming.replace("<ext>", p.ext)}${p.otherExts.length ? ` (the folder also has ${p.otherExts.map((o) => `${o.count} .${o.ext}`).join(", ")}: use .${p.otherExts[0].ext} only if the post needs its components)` : ""}`,
      `Copy this:     ${p.template}${p.otherSample ? ` (also look at ${p.otherSample})` : ""}`
    );
    if (p.shape?.typeName) out.push(`Post type:     ${p.shape.typeName}${p.typeFile ? ` in ${p.typeFile} (read it: limits in its comments apply)` : ""}`);
    if (p.shape?.fields.length) out.push(`Fields:        ${p.shape.fields.map((f) => f.kind === "see template" ? f.key : `${f.key} (${f.kind})`).join(", ")}`);
    out.push(`Public URL:    ${report.urlPattern ?? "not found from the route files; check how the site routes posts before linking"}`, "");
  } else {
    out.push("No existing posts were found. Ask where posts should live and how the site renders them before writing one.", "");
  }
  out.push("## The repository's own content rules");
  if (!rules.files.length) out.push("No rules files (CLAUDE.md, AGENTS.md, CONTRIBUTING.md, a style guide) were found.");
  else {
    out.push(`Read: ${rules.files.join(", ")}`);
    out.push(rulesForWriter(rules, ""));
  }
  out.push("");
  if (report.existingPosts.length) {
    out.push(`## Existing posts (${report.existingPosts.length}${p && p.count > report.existingPosts.length ? ` of ${p.count}` : ""}), to link two to four related ones`);
    for (const e of report.existingPosts) out.push(`- ${e.title}${e.url ? ` \u2192 ${e.url}` : ` (${e.path})`}`);
  }
  out.push(footer("repo-post"));
  process.stdout.write(`${out.join("\n")}
`);
}
async function check(file, flags) {
  const root = resolve(typeof flags.dir === "string" ? flags.dir : ".");
  const abs = resolve(file);
  const content = await readText("/", abs);
  if (content === null) return fail(`Could not read ${file}.`);
  const files = await listFiles(root);
  const rules = await loadRules(root, files);
  const report = await detectConventions(root, { files });
  const title = typeof flags.title === "string" ? flags.title : /^title\s*[:=]\s*["']?(.+?)["']?\s*$/m.exec(content)?.[1] ?? /^#\s+(.+)$/m.exec(content)?.[1] ?? "";
  const violations = checkDraftAgainstRules(content, rules, { title });
  const problems = violations.map((v) => v.kind === "fixed_price" ? `Fixed price "${v.found}" (${v.source}: ${v.rule}) in: "${v.context}"` : `"${v.found}" is not allowed (${v.source}: ${v.rule}) in: "${v.context}"`);
  const rel = abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : abs;
  const p = report.posts;
  if (p) {
    if (!rel.startsWith(`${p.dir}/`)) problems.push(`The post is not in ${p.dir}, where the site's other posts are, so the site may not render it.`);
    if (extOf(rel) !== p.ext) problems.push(`The post is .${extOf(rel)}, but existing posts are .${p.ext}.`);
    const templateSrc = await readText(root, p.template);
    const want = templateSrc ? sampleShape(p.template, templateSrc)?.fields.map((f) => f.key) ?? [] : [];
    const have = sampleShape(rel, content)?.fields.map((f) => f.key) ?? [];
    const missing = want.filter((k) => !have.includes(k));
    if (want.length && missing.length) problems.push(`Fields the template has and this post does not: ${missing.join(", ")}. Fill them, or confirm they are optional in the post type.`);
    const extra = have.filter((k) => !want.includes(k));
    if (want.length && extra.length) problems.push(`Fields this post adds that the template does not have: ${extra.join(", ")}.`);
  }
  if (/\[verify:/i.test(content)) problems.push("The post still has [verify: \u2026] markers: check those facts and remove the markers.");
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ ok: problems.length === 0, problems, rulesFiles: rules.files }, null, 2)}
`);
  if (!problems.length) process.stdout.write(`OK: ${rel} matches the template's fields and breaks none of the rules in ${rules.files.join(", ") || "the repository (no rules files found)"}.
`);
  else {
    process.stdout.write(`${problems.length} thing${problems.length === 1 ? "" : "s"} to fix in ${rel}:
${problems.map((x, i) => `[${i + 1}] ${x}`).join("\n")}
`);
    process.exitCode = 1;
  }
}
async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  const [cmd, arg] = positionals;
  if (flags.help || !cmd) return void process.stdout.write(`${USAGE}
`);
  if (cmd === "detect") return detect(resolve(arg ?? "."), flags);
  if (cmd === "check") return arg ? check(arg, flags) : fail("Pass the post file to check.");
  return fail(`Unknown command "${cmd}".
${USAGE}`);
}

// repo-post-entry.mjs
await main(process.argv.slice(2));
