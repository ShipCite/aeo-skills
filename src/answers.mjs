/**
 * Reads AI answers to buyer questions and scores them: which products each answer names, in what
 * order, which sites it cites and which pages it read on the way. Pure functions; the asking
 * lives in ask.mjs and the files in store.mjs.
 *
 * Words used in reports:
 * - named: the answer names the product (outside its source list);
 * - first: the first tracked product the answer names, the closest thing to its top pick;
 * - position: the order in which tracked products are first named (1 = first);
 * - cited: the answer links to a page on the product's domain;
 * - read: a page on the domain came back in the engine's web search for that question.
 */

/**
 * @typedef {{ name: string, domain?: string, aliases?: string[], you?: boolean }} Brand
 * @typedef {{ question: string, engine: string, answer: string, searches: string[], read: { title: string, url: string }[], cited: string[], model?: string, costUsd?: number, error?: string, askedAt?: string, n?: number }} Answer
 */

const URL_RE = /https?:\/\/[^\s<>()[\]"'`]+[^\s<>()[\]"'`.,;:!?*]/g;

/** Splits an answer into its body and its trailing source list ("Sources:", "References:"). */
export function splitSources(text) {
  const m = /^[ \t>#*_-]*(sources|references|citations|links)\b[*_ ]*:?[*_ ]*$/im.exec(text);
  if (!m || m.index < text.length * 0.3) return { body: text, sources: "" };
  return { body: text.slice(0, m.index), sources: text.slice(m.index) };
}

/** Every URL in a text, without tracking parameters, de-duplicated, in order. */
export function urlsIn(text) {
  const out = [];
  const seen = new Set();
  for (const m of text.matchAll(URL_RE)) {
    let u;
    try {
      u = new URL(m[0]);
    } catch {
      continue;
    }
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|ref$|fbclid$|gclid$|srsltid$)/i.test(k)) u.searchParams.delete(k);
    u.hash = "";
    const s = u.toString();
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

export const hostOf = (url) => {
  try {
    return new URL(url).host.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** True when `url` is on `domain` or one of its subdomains. */
export const onDomain = (url, domain) => {
  if (!domain) return false;
  const h = hostOf(url);
  const d = domain.toLowerCase().replace(/^www\./, "");
  return h === d || h.endsWith(`.${d}`);
};

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Where a brand is first named in a text, or -1. The name is matched as written, case-sensitive,
 * so a product called "Plain" is not found in "in plain words"; the domain and the aliases match
 * in any case.
 */
export function firstIndex(text, brand) {
  const hits = [];
  const exact = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(brand.name)}(?![\\p{L}\\p{N}])`, "u");
  const m = exact.exec(text);
  if (m) hits.push(m.index);
  for (const term of [brand.domain, ...(brand.aliases ?? [])].filter(Boolean)) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(String(term))}(?![\\p{L}\\p{N}])`, "iu");
    const t = re.exec(text);
    if (t) hits.push(t.index);
  }
  return hits.length ? Math.min(...hits) : -1;
}

const NOT_PRODUCTS = new Set(
  "quick picks|why|pick|best for|bottom line|summary|verdict|pros|cons|price|pricing|cost|features|note|tip|recommendation|recommendations|my recommendation|short answer|tl;dr|tldr|overview|conclusion|key features|best overall|best value|free|paid|yes|no|caveat|caveats|example|if your team|if you|option|options|alternatives|considerations|budget|setup|support|ai|email|chat|slack|teams|b2b|b2c|saas|crm|api|sla|slas|faq|step|steps|today|important|warning|tool|tools|platform|software|app|best pick|top pick|winner|runner-up|honorable mention"
    .split("|"),
);

/**
 * Names that look like products in an answer: bold phrases and the first cell of table rows,
 * one to four words, starting with a capital or a digit. Candidates only: the reader decides.
 */
export function productCandidates(body) {
  const found = new Set();
  const add = (raw) => {
    const s = raw
      .replace(/[*_`]/g, "")
      .replace(/^\s*(?:[A-Za-z]|\d{1,2})[.)]\s+/, "")
      .replace(/\s*\(.*\)\s*$/, "")
      .replace(/[:.,;]+$/, "")
      .trim();
    if (!s || s.length > 40 || !/^[A-Z0-9]/.test(s)) return;
    if ((s.match(/\(/g) ?? []).length !== (s.match(/\)/g) ?? []).length) return;
    const words = s.split(/\s+/);
    if (words.length > 4) return;
    // Product names capitalise every word ("Peec AI", "Semrush AI Visibility Toolkit"); sentence
    // fragments do not ("What it does", "Save a baseline", "Paid plans").
    if (words.slice(1).some((w) => /^[a-z]/.test(w) && !/[.\d]/.test(w))) return;
    if (/^(what|how|why|where|which|who|yes|no)\b/i.test(s)) return;
    if (NOT_PRODUCTS.has(s.toLowerCase())) return;
    if (/^(the|a|an|if|for|when|best|most|use|choose|go|start|avoid|skip|consider|try|pick)\b/i.test(s)) return;
    if (/^\d+([.,]\d+)?\s*(%|\$|€|£|users?|seats?|months?|days?)?$/i.test(s) || /^[$€£]/.test(s)) return;
    found.add(s);
  };
  for (const m of body.matchAll(/\*\*([^*\n]{1,60})\*\*/g)) for (const part of m[1].split(/\s+(?:or|and|\/)\s+|\s*\/\s*/)) add(part);
  for (const line of body.split("\n")) {
    const cells = /^\s*\|([^|]+)\|/.exec(line);
    if (cells && !/^[\s:-]+$/.test(cells[1])) add(cells[1]);
  }
  return [...found];
}

/**
 * Scores one answer against the tracked products. Pure.
 * @param {Answer} a
 * @param {Brand[]} brands
 */
export function scoreAnswer(a, brands) {
  const { body, sources } = splitSources(a.answer ?? "");
  const cited = [...new Set([...(a.cited ?? []), ...urlsIn(body), ...urlsIn(sources)])];
  const named = brands
    .map((b) => ({ name: b.name, at: firstIndex(body, b) }))
    .filter((x) => x.at >= 0)
    .sort((x, y) => x.at - y.at)
    .map((x, i) => ({ name: x.name, position: i + 1 }));
  const known = new Set(brands.flatMap((b) => [b.name, ...(b.aliases ?? [])].map((s) => s.toLowerCase())));
  return {
    question: a.question,
    engine: a.engine,
    n: a.n,
    named,
    cited: brands.map((b) => ({ name: b.name, urls: cited.filter((u) => onDomain(u, b.domain)) })).filter((x) => x.urls.length),
    read: brands.map((b) => ({ name: b.name, urls: (a.read ?? []).map((r) => r.url).filter((u) => onDomain(u, b.domain)) })).filter((x) => x.urls.length),
    citedUrls: cited,
    readUrls: (a.read ?? []).map((r) => r.url),
    // Leave out tracked products and their plans or editions ("Peec AI Starter", "Otterly.AI Lite").
    others: productCandidates(body).filter((n) => {
      const l = n.toLowerCase();
      return ![...known].some((k) => l === k || l.startsWith(`${k} `) || l.startsWith(`${k}.`));
    }),
    error: a.error,
  };
}

const pct = (x, n) => (n ? Math.round((x / n) * 100) : 0);

/**
 * Totals across answers. Pure.
 * @param {Answer[]} answers
 * @param {Brand[]} brands
 */
export function summarize(answers, brands) {
  const ok = answers.filter((a) => !a.error && (a.answer ?? "").trim());
  const scored = ok.map((a) => scoreAnswer(a, brands));
  const you = brands.find((b) => b.you);
  const perBrand = brands.map((b) => {
    const named = scored.filter((s) => s.named.some((x) => x.name === b.name));
    const positions = named.map((s) => s.named.find((x) => x.name === b.name)?.position ?? 0);
    const citedIn = scored.filter((s) => s.cited.some((c) => c.name === b.name));
    const readIn = scored.filter((s) => s.read.some((c) => c.name === b.name));
    return {
      name: b.name,
      you: Boolean(b.you),
      named: named.length,
      namedPct: pct(named.length, scored.length),
      first: scored.filter((s) => s.named[0]?.name === b.name).length,
      avgPosition: positions.length ? Math.round((positions.reduce((x, y) => x + y, 0) / positions.length) * 10) / 10 : null,
      cited: citedIn.length,
      read: readIn.length,
      citedPages: [...new Set(citedIn.flatMap((s) => s.cited.find((c) => c.name === b.name)?.urls ?? []))].slice(0, 10),
    };
  });
  perBrand.sort((x, y) => y.named - x.named || y.first - x.first || Number(y.you) - Number(x.you));

  const loses = you
    ? scored
        .filter((s) => !s.named.some((x) => x.name === you.name) && s.named.length > 0)
        .map((s) => ({ n: s.n, question: s.question, engine: s.engine, named: s.named.map((x) => x.name), citedDomains: [...new Set(s.citedUrls.map(hostOf))].slice(0, 8), citedUrls: s.citedUrls.slice(0, 12) }))
    : [];
  const behind = you
    ? scored
        .filter((s) => {
          const mine = s.named.find((x) => x.name === you.name);
          return mine && mine.position > 1;
        })
        .map((s) => ({ n: s.n, question: s.question, engine: s.engine, ahead: s.named.filter((x) => x.position < (s.named.find((y) => y.name === you.name)?.position ?? 0)).map((x) => x.name) }))
    : [];
  const open = scored.filter((s) => s.named.length === 0).map((s) => ({ n: s.n, question: s.question, engine: s.engine, others: s.others.slice(0, 6) }));

  const domainCount = new Map();
  for (const s of scored) for (const h of new Set(s.citedUrls.map(hostOf).filter(Boolean))) domainCount.set(h, (domainCount.get(h) ?? 0) + 1);
  const citedDomains = [...domainCount.entries()].map(([domain, answersCiting]) => ({ domain, answers: answersCiting })).sort((a, b) => b.answers - a.answers).slice(0, 20);

  const otherCount = new Map();
  for (const s of scored) for (const n of new Set(s.others)) otherCount.set(n, (otherCount.get(n) ?? 0) + 1);
  const others = [...otherCount.entries()].filter(([, c]) => c >= 2).map(([name, count]) => ({ name, answers: count })).sort((a, b) => b.answers - a.answers).slice(0, 15);

  const engines = {};
  for (const s of scored) engines[s.engine] = (engines[s.engine] ?? 0) + 1;
  return { answers: scored.length, failed: answers.length - ok.length, engines, brands: perBrand, loses, behind, open, citedDomains, others, steadiness: steadiness(scored, brands), scored };
}

/**
 * When a question was asked more than once by the same engine: per product, the questions where it
 * was named every time, only some of the times, or never. Empty when every question was asked once.
 * Pure.
 */
export function steadiness(scored, brands) {
  const groups = new Map();
  for (const s of scored) {
    const k = `${s.engine}|${s.n ?? s.question}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  const repeated = [...groups.values()].filter((g) => g.length > 1);
  if (!repeated.length) return [];
  return brands.map((b) => {
    let always = 0;
    let sometimes = 0;
    let never = 0;
    for (const g of repeated) {
      const hits = g.filter((s) => s.named.some((x) => x.name === b.name)).length;
      if (hits === g.length) always++;
      else if (hits > 0) sometimes++;
      else never++;
    }
    return { name: b.name, you: Boolean(b.you), always, sometimes, never, questions: repeated.length };
  });
}

/**
 * Reads Claude Code's `--output-format stream-json` output: the final answer, the searches it
 * ran, the pages those searches returned, and the cost. Pure.
 */
export function parseStream(text) {
  /** @type {{ answer: string, searches: string[], read: { title: string, url: string }[], cited: string[], model?: string, costUsd?: number, error?: string }} */
  const out = { answer: "", searches: [], read: [], cited: [] };
  const seen = new Set();
  let lastText = "";
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type === "system" && o.subtype === "init") out.model = o.model;
    if (o.type === "assistant") {
      for (const c of o.message?.content ?? []) {
        if (c.type === "tool_use" && /websearch/i.test(c.name ?? "") && c.input?.query) out.searches.push(String(c.input.query));
        if (c.type === "text" && c.text?.trim()) lastText = c.text;
      }
    }
    if (o.type === "user") {
      for (const c of o.message?.content ?? []) {
        if (c?.type !== "tool_result") continue;
        const body = typeof c.content === "string" ? c.content : JSON.stringify(c.content ?? "");
        for (const m of body.matchAll(/\\?"title\\?"\s*:\s*\\?"((?:[^"\\]|\\.)*?)\\?"\s*,\s*\\?"url\\?"\s*:\s*\\?"(https?:[^"\\]+)/g)) {
          if (seen.has(m[2])) continue;
          seen.add(m[2]);
          out.read.push({ title: m[1].replace(/\\+"/g, '"').slice(0, 200), url: m[2] });
        }
      }
    }
    if (o.type === "result") {
      if (typeof o.result === "string" && o.result.trim()) lastText = o.result;
      if (typeof o.total_cost_usd === "number") out.costUsd = o.total_cost_usd;
      if (o.is_error) out.error = typeof o.result === "string" && o.result ? o.result.slice(0, 300) : "the engine returned an error";
    }
  }
  out.answer = lastText.trim();
  out.cited = urlsIn(out.answer);
  if (!out.answer && !out.error) out.error = "no answer came back";
  return out;
}

/** The share of answers in which `name` is named, per engine. Pure. */
export function byEngine(summary, name) {
  /** @type {Record<string, { named: number, answers: number }>} */
  const out = {};
  for (const s of summary.scored) {
    out[s.engine] ??= { named: 0, answers: 0 };
    out[s.engine].answers++;
    if (s.named.some((x) => x.name === name)) out[s.engine].named++;
  }
  return out;
}

/**
 * Change between two runs for each product: named and first, in percentage points. Pure.
 * @param {ReturnType<typeof summarize>} before
 * @param {ReturnType<typeof summarize>} after
 */
export function compareRuns(before, after) {
  return after.brands.map((b) => {
    const was = before.brands.find((x) => x.name === b.name);
    return {
      name: b.name,
      you: b.you,
      namedPct: b.namedPct,
      namedDelta: was ? b.namedPct - was.namedPct : null,
      first: b.first,
      firstDelta: was ? b.first - was.first : null,
      cited: b.cited,
      citedDelta: was ? b.cited - was.cited : null,
    };
  });
}
