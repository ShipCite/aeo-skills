/**
 * Works out how a repository publishes blog posts: the framework, the folder existing posts live in,
 * their format (Markdown or MDX with frontmatter, or TypeScript / JavaScript / JSON data modules), the
 * fields they carry, the post to copy, and the public URL route. Reads a local checkout.
 *
 * Ported from ShipCite's shipping engine, which uses it to open pull requests that match the repo.
 */
import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const SKIP_DIR = /(^|\/)(node_modules|dist|build|out|\.next|\.astro|\.vercel|\.git|\.github|vendor|coverage|public|static|assets|__tests__|tests?|fixtures|e2e|scripts|\.changeset)(\/|$)/;
const BLOGGY = /^(blog|blogs|posts?|articles?|guides?|news|journal|stories|insights|updates|_posts)$|blog|posts?$/i;
const LOCALE = /^[a-z]{2}(?:[-_][A-Za-z]{2,4})?$/;
const EXTS = ["md", "mdx", "markdown", "ts", "js", "json"];

const FRAMEWORK_LABEL = { nextjs: "Next.js", astro: "Astro", hugo: "Hugo", jekyll: "Jekyll", gatsby: "Gatsby", eleventy: "Eleventy", other: "Another framework" };
const FORMAT_NAME = { md: "Markdown", mdx: "MDX", module: "data module" };

export function extOf(path) {
  const base = path.split("/").pop() ?? "";
  return base.includes(".") ? base.slice(base.lastIndexOf(".") + 1).toLowerCase() : "";
}

export function formatOfExt(ext) {
  if (ext === "mdx") return "mdx";
  if (ext === "md" || ext === "markdown") return "md";
  if (ext === "ts" || ext === "js" || ext === "json") return "module";
  return null;
}

export function formatLabel(ext) {
  if (ext === "ts") return "TypeScript data module";
  if (ext === "js") return "JavaScript data module";
  if (ext === "json") return "JSON data file";
  return FORMAT_NAME[formatOfExt(ext) ?? "md"];
}

const dirname = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const basename = (p) => p.split("/").pop() ?? "";

/** Framework from the file list and package.json. */
export function detectFramework(files, packageJson) {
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

/** True for a file that could be a post and is not a route template, index page or helper. */
function isPostLike(path) {
  const ext = extOf(path);
  if (!EXTS.includes(ext)) return false;
  if (SKIP_DIR.test(path)) return false;
  const base = basename(path);
  if (/^(readme|changelog|license|contributing|claude|agents|code_of_conduct|security)\./i.test(base)) return false;
  if (/\[|\]|\.d\.ts$|\.(test|spec|config|stories)\.[jt]s$/i.test(path)) return false;
  if (/^(package|tsconfig|jsconfig|composer|manifest|vercel|netlify|renovate)(-lock)?\.json$/i.test(base)) return false;
  const isModule = ext === "ts" || ext === "js" || ext === "json";
  // Data modules only count inside a data/content folder; route files and components never do.
  if (isModule && (!/(^|\/)(data|content|posts?|blog[^/]*)\//i.test(path) || /(^|\/)(pages|app|components|lib|utils|hooks|routes|api)\//.test(path))) return false;
  if (isModule && /^(index|types?|schema|config|utils?)\.[jt]s(on)?$/i.test(base)) return false;
  return path.split("/").some((seg) => BLOGGY.test(seg));
}

/** Groups candidate post files by folder and extension; a post kept as `<slug>/index.md` counts for its parent folder. */
export function postGroups(files) {
  const groups = new Map();
  for (const f of files) {
    if (!isPostLike(f)) continue;
    const ext = extOf(f);
    const base = basename(f);
    let dir = dirname(f);
    if (/^(index|page)\.(mdx?|markdown)$/i.test(base)) {
      // A blog's own index page (src/pages/blog/index.md) is not a post; a post folder's index is.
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

/** The folder new posts belong in: the biggest group, preferring the default language of a localized blog. */
export function pickGroup(groups, preferLang = "en") {
  if (!groups.length) return null;
  const score = (g) => {
    let s = g.files.length;
    if (g.dir.split("/").some((x) => /^(blog|blogs|posts|articles|_posts)$|blog-?posts/i.test(x))) s += 5;
    if (g.lang) s += g.lang === preferLang ? 1000 : -500;
    return s;
  };
  return [...groups].sort((a, b) => score(b) - score(a) || a.dir.localeCompare(b.dir))[0];
}

/** Public URL pattern from the framework's route files (`src/pages/blog/[slug].astro` → `/blog/{slug}`). */
export function routeUrlPattern(files, framework, group) {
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
    // Locale prefixes ([lang], [locale]) mean the default language is served at the unprefixed route.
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

/** Top-level frontmatter keys with a short example value. */
export function frontmatterFields(src) {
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

/** Index just after the string, template or comment that starts at `i`, or `i` when none does. */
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

/**
 * The top-level keys of a data module's exported object (`export default { … }` or
 * `const post: Post = { … }; export default post;`), without evaluating it. Null when there is none.
 */
export function moduleObject(src) {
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
  const typeFrom = typeName ? new RegExp(`import\\s+(?:type\\s+)?\\{[^}]*\\b${typeName}\\b[^}]*\\}\\s+from\\s+["']([^"']+)["']`).exec(src)?.[1] : undefined;
  return { keys, typeName, typeFrom };
}

/** The shape of one existing post. Null when a data module does not export an object literal. */
export function sampleShape(path, src) {
  const format = formatOfExt(extOf(path));
  if (format === "md" || format === "mdx") {
    const fm = frontmatterFields(src);
    return { fields: fm.fields, frontmatter: fm.style, body: /<(p|h2|ul)\b/.test(src.slice(fm.end, fm.end + 2000)) ? "html" : "markdown" };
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

/** Resolves a relative or `@/` import to a file in the repo. */
export function resolveImport(fromFile, spec, files) {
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

/** The slug a post file publishes at: `my-post.md`, `my-post/index.md`, `2024-01-02-my-post.md` → `my-post`. */
export function slugOf(path) {
  const base = basename(path);
  const name = /^(index|page)\./i.test(base) ? basename(dirname(path)) : base.replace(/\.[^.]+$/, "");
  return name.replace(/^\d{4}-\d{1,2}-\d{1,2}-/, "");
}

/** The slug a post is served at: its frontmatter or data-module `slug` when it sets one, else the file name. */
export function slugFor(path, src) {
  const fm = /^(?:---|\+\+\+)\r?\n([\s\S]*?)\r?\n(?:---|\+\+\+)/.exec(src)?.[1];
  const fromFm = fm ? /^slug\s*[:=]\s*["']?([^"'\s]+)["']?\s*$/m.exec(fm)?.[1] : undefined;
  const fromModule = !fm && /\.(ts|js|json)$/.test(path) ? /["']?\bslug["']?\s*:\s*(["'`])([^"'`]+)\1/.exec(src)?.[2] : undefined;
  return (fromFm ?? fromModule ?? slugOf(path)).replace(/^\/+|\/+$/g, "");
}

/** Title of an existing post, for internal links. */
export function titleOf(path, src) {
  const fm = /^(?:---|\+\+\+)\r?\n([\s\S]*?)\r?\n(?:---|\+\+\+)/.exec(src)?.[1] ?? "";
  const fromFm = /^title\s*[:=]\s*(.+)$/m.exec(fm)?.[1];
  const fromModule = /\btitle\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(src)?.[2];
  const fromH1 = /^#\s+(.+)$/m.exec(src)?.[1];
  return (fromFm ?? fromModule ?? fromH1 ?? slugOf(path)).trim().replace(/^["']|["']$/g, "");
}

/** Picks up to two existing posts to copy: the longest file names first are usually real posts, not stubs. */
function samplePaths(g) {
  return [...g.files].sort((a, b) => basename(b).length - basename(a).length).slice(0, 2);
}

/** Every file in a local checkout (relative, forward slashes), skipping dependency and build folders. */
export async function listFiles(root, max = 40_000) {
  // In a git checkout, the files git knows about (tracked and new, not ignored) are the repository.
  const fromGit = await new Promise((done) =>
    execFile("git", ["-C", root, "ls-files", "-co", "--exclude-standard", "-z"], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => done(err ? null : stdout.split("\0").filter(Boolean))),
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

export async function readText(root, path) {
  try {
    const abs = join(root, path);
    if ((await stat(abs)).size > 1_000_000) return null;
    return await readFile(abs, "utf8");
  } catch {
    return null;
  }
}

/** Detects the repository's blog convention from a local checkout. */
export async function detectConventions(root, { preferLang = "en", files: given } = {}) {
  const files = given ?? (await listFiles(root));
  const packageJson = files.includes("package.json") ? await readText(root, "package.json") : null;
  const framework = detectFramework(files, packageJson);
  const remaining = postGroups(files);
  let group = null;
  let samples = [];
  // A data-module group whose files do not export an object is not a blog; try the next best one.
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

  // Every post in the chosen folder, whatever its extension (a blog often mixes .md and .mdx).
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
  const summary = group
    ? `${FRAMEWORK_LABEL[framework]} site. Posts are ${formatLabel(group.ext)}s in ${group.dir}${group.lang ? ` (${group.langs.length} languages; new posts go in ${group.lang})` : ""}${fields.length ? `, with ${fields.slice(0, 10).join(", ")}${fields.length > 10 ? "…" : ""}` : ""}.`
    : `${FRAMEWORK_LABEL[framework]} site. No existing blog posts were found.`;
  return {
    framework,
    frameworkLabel: FRAMEWORK_LABEL[framework],
    summary,
    posts: group
      ? { dir: group.dir, ext: group.ext, format: group.format, formatLabel: formatLabel(group.ext), count: group.files.length, lang: group.lang, langs: group.langs, template: samples[0]?.path ?? group.files[0], otherExts, otherSample: samples[1]?.path ?? null, shape, typeFile, fileNaming: namingOf(group.files) }
      : null,
    urlPattern,
    existingPosts: posts,
  };
}

/** How post files are named: `<slug>.md`, `<slug>/index.md` or Jekyll's dated `YYYY-MM-DD-<slug>.md`. */
export function namingOf(files) {
  const count = (re) => files.filter((f) => re.test(f)).length;
  const dated = count(/(^|\/)\d{4}-\d{1,2}-\d{1,2}-[^/]+$/);
  const folder = count(/\/[^/]+\/(index|page)\.[a-z]+$/i);
  if (dated > files.length / 2) return "YYYY-MM-DD-<slug>.<ext>";
  if (folder > files.length / 2) return "<slug>/index.<ext>";
  return "<slug>.<ext>";
}
