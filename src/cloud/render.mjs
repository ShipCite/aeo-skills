/**
 * A tool's JSON as a few lines of text. The API's answers are written for agents and say what to do
 * next in plain sentences, so these only lay them out. The server's shapes change as tools are
 * added: every reader here takes a missing field as "say nothing", and an answer it does not
 * recognise is printed as JSON rather than guessed at. `--json` always passes the answer through whole.
 */

const text = (v) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u009b]/g, "").trim() : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
const list = (v) => (Array.isArray(v) ? v : []);
const day = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : "");
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const raw = (result) => JSON.stringify(result, null, 2);

/** One `shipcite cloud` command for a tool and its arguments, as the next thing to run. */
export function commandFor(tool, args = {}) {
  const parts = Object.entries(args ?? {}).map(([k, v]) => {
    const value = typeof v === "string" ? v : JSON.stringify(v);
    return `--arg ${k}=${/^[A-Za-z0-9_.:\/@<>-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`}`;
  });
  return `shipcite cloud ${tool}${parts.length ? ` ${parts.join(" ")}` : ""}`;
}

const labels = (x) => [x?.simulated ? "simulated data" : "", x?.sandbox ? "sandbox" : ""].filter(Boolean).join(", ");

/** `get_next_actions`. */
export function renderNext(r) {
  if (!r || !Array.isArray(r.actions)) return raw(r);
  const out = [];
  const sites = list(r.sites).map((s) => text(s?.domain ?? s)).filter(Boolean);
  out.push(`Next for ${sites.join(", ") || "your workspace"}${r.planActive === false ? " (no active plan)" : ""}`);
  if (!r.actions.length) out.push("", text(r.note) || "Nothing is waiting.");
  for (const a of r.actions) {
    const who = a?.who === "person" ? "you" : "agent";
    out.push("", `[${text(a?.rank) || out.length}] ${text(a?.title)}${a?.site && sites.length > 1 ? `  (${text(a.site)})` : ""}${labels(a) ? `  [${labels(a)}]` : ""}`);
    if (text(a?.why)) out.push(`    ${text(a.why)}`);
    const tool = text(a?.next?.tool);
    if (tool) out.push(`    ${who === "you" ? "Yours" : "Run"}: ${commandFor(tool, a.next.arguments)}`);
    else if (text(a?.next?.url)) out.push(`    Yours: ${text(a.next.url)}`);
    if (text(a?.then)) out.push(`    Then: ${text(a.then)}`);
  }
  if (text(r.note) && r.actions.length) out.push("", text(r.note));
  if (text(r.dismissedNote)) out.push(text(r.dismissedNote));
  return out.join("\n");
}

/** `get_setup_status`: the workspace, the plan, each site and what is left to set up. */
export function renderSetup(r) {
  if (!r || typeof r !== "object" || !r.workspace) return raw(r);
  const out = [`Workspace: ${text(r.workspace.name) || "unnamed"}${text(r.workspace.yourRole) ? ` (you are ${text(r.workspace.yourRole)})` : ""}${r.workspace.demo ? "  [demo]" : ""}`];
  out.push(`Plan: ${text(r.plan?.summary) || text(r.plan?.state) || "unknown"}`);
  if (text(r.plan?.warning)) out.push(`      ${text(r.plan.warning)}`);
  const sites = list(r.sites);
  out.push("", sites.length ? "Sites" : "Sites: none yet");
  for (const s of sites) {
    const ready = list(s?.shipping?.ready).map((t) => text(t?.provider ?? t?.label ?? t)).filter(Boolean);
    const facts = [
      text(s?.setup) ? `setup: ${text(s.setup)}` : "",
      `ships to: ${ready.join(", ") || "nothing yet"}`,
      s?.google?.searchConsole ? `Search Console: ${text(s.google.searchConsole?.state ?? s.google.searchConsole) || "connected"}` : "Search Console: not connected",
      s?.autopilot !== undefined ? `Autopilot: ${s.autopilot === true || s.autopilot?.enabled === true ? "on" : "off"}` : "",
    ].filter(Boolean);
    out.push(`  ${text(s?.domain)}${text(s?.market) ? ` (${text(s.market)})` : ""}  ${facts.join("; ")}`);
  }
  const todo = list(r.todo);
  if (todo.length) out.push("", "Left to set up");
  for (const t of todo) {
    out.push(`  ${t?.who === "person" ? "[you]  " : "[agent]"} ${text(t?.title)}${t?.optional ? " (optional)" : ""}${t?.needsPlan ? " (needs the plan)" : ""}`);
    if (text(t?.why)) out.push(`          ${text(t.why)}`);
    if (text(t?.url)) out.push(`          ${text(t.url)}`);
    else if (text(t?.tool)) out.push(`          ${commandFor(text(t.tool), t.args)}`);
  }
  if (text(r.note)) out.push("", text(r.note));
  return out.join("\n");
}

/** The link the server gives for starting the plan, from `get_setup_status`. Null when it gave none: a link is never made up here. */
export function planLink(setup) {
  const todo = list(setup?.todo).find((t) => t?.id === "start_plan" && text(t?.url));
  return todo ? { title: text(todo.title), why: text(todo.why), url: text(todo.url) } : null;
}

/** `get_writing_brief`: one post's brief, or the posts to choose from. */
export function renderBrief(r) {
  if (Array.isArray(r?.posts)) {
    const out = [`Posts to write for ${text(r.site)}`, ""];
    for (const p of r.posts) out.push(`  ${text(p?.id)}  ${text(p?.title)}${text(p?.status) ? `  (${text(p.status)})` : ""}`);
    if (!r.posts.length) out.push("  none");
    if (text(r.note)) out.push("", text(r.note));
    out.push("", "shipcite brief <post id> prints one.");
    return out.join("\n");
  }
  const p = r?.post;
  if (!p) return raw(r);
  const out = [`Brief: ${text(p.title)}`, `Post ${text(p.id)} for ${text(r.site)}: ${text(p.type) || "post"}, ${text(p.status) || "idea"}, slug ${text(p.slug)}`];
  if (text(p.simulatedNote)) out.push(text(p.simulatedNote));
  if (text(p.whyWriteIt)) out.push("", `Why: ${clip(text(p.whyWriteIt), 400)}`);
  const questions = list(p.targetQuestions).map(text).filter(Boolean);
  if (questions.length) out.push("", "Questions it must answer", ...questions.map((q) => `  - ${q}`));
  const pages = list(r.evidence?.pages);
  if (pages.length) out.push("", "Pages AI cites for them today (the only source about other products)", ...pages.map((e) => `  - ${text(e?.url)}${text(e?.title) ? `  ${clip(text(e.title), 70)}` : ""}`));
  const f = r.facts ?? {};
  const facts = list(f.facts);
  out.push("", `Verified facts about ${text(f.brand) || "the product"}: ${facts.length}${list(f.pricing).length ? `, ${list(f.pricing).length} prices` : ""}${list(f.features).length ? `, ${list(f.features).length} features` : ""}`);
  for (const x of facts.slice(0, 12)) out.push(`  - ${text(x?.label)}: ${clip(text(x?.value), 120)}`);
  if (facts.length > 12) out.push(`  +${facts.length - 12} more in --json`);
  if (text(f.note)) out.push(`  ${text(f.note)}`);
  const may = list(r.competitors?.mayName).map((c) => text(c?.name)).filter(Boolean);
  const never = list(r.competitors?.neverName).map(text).filter(Boolean);
  if (may.length) out.push("", `May name: ${may.join(", ")}`);
  if (never.length) out.push(`Never name (the repository's rules): ${never.join(", ")}`);
  const repo = r.repository;
  if (repo) {
    out.push("", `Repository ${text(repo.repo)}: write in ${text(repo.folder) || "the posts folder"}${text(repo.format) ? ` as ${text(repo.format)}` : ""}${text(repo.templatePath) ? `, copying ${text(repo.templatePath)}` : ""}`);
    if (text(repo.postUrl)) out.push(`It will be at ${text(repo.postUrl)}${text(repo.postUrlNote) ? ` (${text(repo.postUrlNote)})` : ""}`);
    if (text(repo.similarWarning)) out.push(text(repo.similarWarning));
    if (text(repo.readNote)) out.push(text(repo.readNote));
  }
  if (r.existingDraft) out.push("", `A draft exists, written by ${text(r.existingDraft.writtenBy)}, with ${text(r.existingDraft.unresolvedMarkers) || 0} unresolved markers. ${text(r.existingDraft.note)}`);
  const next = list(r.next).map(text).filter(Boolean);
  if (next.length) out.push("", "Steps", ...next.map((s, i) => `  ${i + 1}. ${s}`));
  out.push("", "This is the short view. Write from `--json`: it has the cited pages' text, every fact, the house style and the repository's rules.");
  return out.join("\n");
}

/** `check_draft`. */
export function renderDraftCheck(r, file) {
  if (!r || typeof r.pass !== "boolean") return raw(r);
  const issues = list(r.issues);
  const errors = Number(r.errors) || issues.filter((i) => i?.severity === "error").length;
  const warnings = Number(r.warnings) || issues.filter((i) => i?.severity === "warning").length;
  const out = [`Draft check: ${r.pass ? "passed" : "failed"} (${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"})`];
  for (const i of issues) {
    out.push("", `[${i?.severity === "error" ? "FAIL" : "WARN"}] ${file ?? "line"}${file ? ":" : " "}${text(i?.line)}  ${text(i?.kind)}${text(i?.found) ? `  "${clip(text(i.found), 80)}"` : ""}`, `       ${text(i?.message)}`);
  }
  const checks = list(r.checks ?? r.checked).map(text).filter(Boolean);
  if (checks.length) out.push("", "Checked", ...checks.map((c) => `  - ${c}`));
  const next = typeof r.next === "string" ? [r.next] : list(r.next).map(text);
  if (next.filter(Boolean).length) out.push("", ...next.filter(Boolean).map((n) => `Next: ${n}`));
  return out.join("\n");
}

const changeLine = (c) => {
  const checks = c?.checks?.state ? `, checks ${text(c.checks.state)}${list(c.checks.failing).length ? ` (${list(c.checks.failing).map(text).join(", ")})` : ""}` : "";
  return `${text(c?.stateLabel) || text(c?.state)}${checks}${c?.sandbox ? "  [sandbox]" : ""}`;
};

/** `get_shipping_status`: the list, or one change in full. */
export function renderStatus(r) {
  if (Array.isArray(r?.changes)) {
    const out = [`Shipped changes for ${text(r.site)}: ${text(r.total) || r.changes.length}`];
    const by = r.byState && typeof r.byState === "object" ? Object.entries(r.byState).map(([k, v]) => `${text(v)} ${k.replace(/_/g, " ")}`) : [];
    if (by.length) out.push(by.join(", "));
    for (const c of r.changes) {
      out.push("", `${text(c?.title)}`, `  ${changeLine(c)}  ${text(c?.url)}`);
      if (text(c?.targetUrl)) out.push(`  Page: ${text(c.targetUrl)}${day(c?.liveAt) ? `, live since ${day(c.liveAt)}` : ""}`);
      if (text(c?.experiment?.meaning)) out.push(`  Lift: ${text(c.experiment.meaning)}`);
      if (text(c?.next)) out.push(`  Next: ${text(c.next)}`);
      out.push(`  Id: ${text(c?.changeId)}`);
    }
    if (!r.changes.length) out.push("", text(r.note) || "Nothing has shipped yet.");
    else if (text(r.note)) out.push("", text(r.note));
    if (text(r.more)) out.push(text(r.more));
    return out.join("\n");
  }
  const c = r?.change ?? r;
  if (!c || !c.changeId) return raw(r);
  const out = [`${text(c.title)}`, `${changeLine(c)}  ${text(c.url)}`];
  if (text(c.targetUrl)) out.push(`Page: ${text(c.targetUrl)}${day(c.liveAt) ? `, live since ${day(c.liveAt)}` : ""}`);
  for (const f of list(c.checks?.failing)) out.push(`Failing check: ${text(f?.name ?? f)}${text(f?.url) ? `  ${text(f.url)}` : ""}`);
  if (text(c.goLive?.message)) out.push(text(c.goLive.message));
  if (text(c.experiment?.meaning)) out.push(`Lift: ${text(c.experiment.meaning)}${text(c.experiment?.id) ? `  (shipcite lift --cloud ${text(c.experiment.id)})` : ""}`);
  for (const n of list(c.notes).map(text).filter(Boolean)) out.push(n);
  if (text(c.next)) out.push(`Next: ${text(c.next)}`);
  return out.join("\n");
}

const pct = (v) => (typeof v === "number" && Number.isFinite(v) ? `${v > 0 ? "+" : ""}${Math.round(v * 10) / 10}%` : "");

/** `get_experiment`: the verdict, its interval and the chart. */
export function renderExperiment(r) {
  if (r && r.experiment === null) return `${text(r.note) || "No experiment yet."}`;
  if (!r || !r.id) return raw(r);
  const out = [`${text(r.name) || text(r.targetUrl)}`, `${text(r.headline) || text(r.statusMeaning) || text(r.status)}${labels(r) ? `  [${labels(r)}]` : ""}`];
  if (text(r.targetUrl)) out.push(`Page: ${text(r.targetUrl)}${r.newPage ? " (a new page)" : ""}`);
  for (const w of list(r.windows)) {
    const m = w?.clicks;
    const interval = Array.isArray(m?.relativeInterval95Pct) && m.relativeInterval95Pct.length === 2 ? `, 95% interval ${pct(m.relativeInterval95Pct[0])} to ${pct(m.relativeInterval95Pct[1])}` : "";
    out.push("", `Day ${text(w?.days)}${w?.provisional ? " (provisional)" : ""}${day(w?.dataThrough) ? `, data through ${day(w.dataThrough)}` : ""}`);
    if (m) out.push(`  Search clicks: ${text(m.verdictLabel) || text(m.verdict)}${pct(m.relativeLiftPct) ? ` ${pct(m.relativeLiftPct)}` : ""}${interval}`);
    if (text(m?.summary)) out.push(`  ${text(m.summary)}`);
    for (const [key, label] of [["brandRecommendationRate", "AI answers that recommend you"], ["urlCitationRate", "AI answers that cite this page"], ["aiReferralSessions", "Visits from AI assistants"]]) {
      const x = w?.[key];
      if (x) out.push(`  ${label}: ${text(x.verdictLabel) || text(x.verdict)}${x.simulatedAnswers ? "  [simulated answers]" : ""}${text(x.summary) ? `. ${text(x.summary)}` : ""}`);
    }
  }
  if (text(r.waitingOn)) out.push("", `Waiting on: ${text(r.waitingOn)}`);
  if (text(r.dataNote)) out.push(text(r.dataNote));
  if (text(r.chart_url)) out.push("", `Chart: ${text(r.chart_url)}${day(r.chartExpiresAt) ? `  (link valid until ${day(r.chartExpiresAt)})` : ""}`);
  return out.join("\n");
}

/** `register_pull_request`. */
export function renderRegistered(r) {
  if (!r || typeof r !== "object") return raw(r);
  const out = [text(r.message) || `Registered${text(r.changeId) ? ` as change ${text(r.changeId)}` : ""}.`];
  if (text(r.targetUrl)) out.push(`Page: ${text(r.targetUrl)}${text(r.targetUrlNote) ? ` (${text(r.targetUrlNote)})` : ""}`);
  for (const w of list(r.warnings).map((x) => text(x?.message ?? x)).filter(Boolean)) out.push(`Warning: ${w}`);
  const next = typeof r.next === "string" ? [r.next] : list(r.next).map(text);
  for (const n of next.filter(Boolean)) out.push(`Next: ${n}`);
  if (out.length === 1 && !text(r.message) && !text(r.changeId)) return raw(r);
  return out.join("\n");
}

/** The tool list as a table. */
export function renderTools(tools) {
  const width = Math.max(...tools.map((t) => t.name.length), 4);
  const out = [`${"Tool".padEnd(width)}  Plan  Mode    What it does`];
  for (const t of tools) out.push(`${t.name.padEnd(width)}  ${t.access === "free" ? "free" : "plan"}  ${t.readOnly ? "reads " : "CHANGES"} ${clip(text(t.title) || text(t.description), 70)}`);
  out.push("", `${tools.length} tools. "free" works without a plan; "CHANGES" asks before it runs (--yes).`, "shipcite cloud <tool> --help prints a tool's arguments.");
  return out.join("\n");
}

/** One tool's description and arguments, from its input schema. */
export function renderToolHelp(t) {
  const props = t.inputSchema?.properties && typeof t.inputSchema.properties === "object" ? Object.entries(t.inputSchema.properties) : [];
  const required = new Set(list(t.inputSchema?.required));
  const out = [`${t.name}: ${text(t.title)}  (${t.access === "free" ? "free" : "needs a plan"}, ${t.readOnly ? "only reads" : "changes something: asks first"})`, "", text(t.description), "", props.length ? "Arguments (--arg name=value)" : "No arguments."];
  for (const [name, p] of props) out.push(`  ${name}${required.has(name) ? " (required)" : ""}: ${text(p?.type) || "value"}${list(p?.enum).length ? `, one of ${list(p.enum).map(text).join(", ")}` : ""}${text(p?.description) ? `. ${text(p.description)}` : ""}`);
  return out.join("\n");
}
