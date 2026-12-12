import { resolve } from "node:path";
import { detectConventions, extOf, listFiles, readText, sampleShape } from "../conventions.mjs";
import { buildRepoRules, checkDraftAgainstRules, rulesFilesIn, rulesForWriter } from "../rules.mjs";
import { fail, footer, parseArgs } from "./args.mjs";

const USAGE = `Usage:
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
  if (flags.json) return void process.stdout.write(`${JSON.stringify({ ...report, rules }, null, 2)}\n`);
  const p = report.posts;
  const out = [report.summary, ""];
  if (p) {
    out.push(
      "## Where and how new posts go",
      `Folder:        ${p.dir}${p.lang ? ` (one folder per language: ${p.langs.join(", ")})` : ""}`,
      `Format:        ${p.formatLabel}${p.shape?.frontmatter && p.shape.frontmatter !== "none" ? ` with ${p.shape.frontmatter.toUpperCase()} frontmatter` : ""}, body in ${p.shape?.body === "html" ? "HTML" : "Markdown"}`,
      `File name:     ${p.fileNaming.replace("<ext>", p.ext)}${p.otherExts.length ? ` (the folder also has ${p.otherExts.map((o) => `${o.count} .${o.ext}`).join(", ")}: use .${p.otherExts[0].ext} only if the post needs its components)` : ""}`,
      `Copy this:     ${p.template}${p.otherSample ? ` (also look at ${p.otherSample})` : ""}`,
    );
    if (p.shape?.typeName) out.push(`Post type:     ${p.shape.typeName}${p.typeFile ? ` in ${p.typeFile} (read it: limits in its comments apply)` : ""}`);
    if (p.shape?.fields.length) out.push(`Fields:        ${p.shape.fields.map((f) => (f.kind === "see template" ? f.key : `${f.key} (${f.kind})`)).join(", ")}`);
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
    for (const e of report.existingPosts) out.push(`- ${e.title}${e.url ? ` → ${e.url}` : ` (${e.path})`}`);
  }
  out.push(footer("repo-post"));
  process.stdout.write(`${out.join("\n")}\n`);
}

async function check(file, flags) {
  const root = resolve(typeof flags.dir === "string" ? flags.dir : ".");
  const abs = resolve(file);
  const content = await readText("/", abs);
  if (content === null) return fail(`Could not read ${file}.`);
  const files = await listFiles(root);
  const rules = await loadRules(root, files);
  const report = await detectConventions(root, { files });
  const title = typeof flags.title === "string" ? flags.title : (/^title\s*[:=]\s*["']?(.+?)["']?\s*$/m.exec(content)?.[1] ?? /^#\s+(.+)$/m.exec(content)?.[1] ?? "");
  const violations = checkDraftAgainstRules(content, rules, { title });
  const problems = violations.map((v) => (v.kind === "fixed_price" ? `Fixed price "${v.found}" (${v.source}: ${v.rule}) in: "${v.context}"` : `"${v.found}" is not allowed (${v.source}: ${v.rule}) in: "${v.context}"`));

  const rel = abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : abs;
  const p = report.posts;
  if (p) {
    if (!rel.startsWith(`${p.dir}/`)) problems.push(`The post is not in ${p.dir}, where the site's other posts are, so the site may not render it.`);
    if (extOf(rel) !== p.ext) problems.push(`The post is .${extOf(rel)}, but existing posts are .${p.ext}.`);
    const templateSrc = await readText(root, p.template);
    const want = templateSrc ? (sampleShape(p.template, templateSrc)?.fields.map((f) => f.key) ?? []) : [];
    const have = sampleShape(rel, content)?.fields.map((f) => f.key) ?? [];
    const missing = want.filter((k) => !have.includes(k));
    if (want.length && missing.length) problems.push(`Fields the template has and this post does not: ${missing.join(", ")}. Fill them, or confirm they are optional in the post type.`);
    const extra = have.filter((k) => !want.includes(k));
    if (want.length && extra.length) problems.push(`Fields this post adds that the template does not have: ${extra.join(", ")}.`);
  }
  if (/\[verify:/i.test(content)) problems.push("The post still has [verify: …] markers: check those facts and remove the markers.");

  if (flags.json) return void process.stdout.write(`${JSON.stringify({ ok: problems.length === 0, problems, rulesFiles: rules.files }, null, 2)}\n`);
  if (!problems.length) process.stdout.write(`OK: ${rel} matches the template's fields and breaks none of the rules in ${rules.files.join(", ") || "the repository (no rules files found)"}.\n`);
  else {
    process.stdout.write(`${problems.length} thing${problems.length === 1 ? "" : "s"} to fix in ${rel}:\n${problems.map((x, i) => `[${i + 1}] ${x}`).join("\n")}\n`);
    process.exitCode = 1;
  }
}

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  const [cmd, arg] = positionals;
  if (flags.help || !cmd) return void process.stdout.write(`${USAGE}\n`);
  if (cmd === "detect") return detect(resolve(arg ?? "."), flags);
  if (cmd === "check") return arg ? check(arg, flags) : fail("Pass the post file to check.");
  return fail(`Unknown command "${cmd}".\n${USAGE}`);
}
