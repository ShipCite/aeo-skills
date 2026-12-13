/**
 * Google searches one change away from more clicks, from Search Console rows (28 days is the
 * window the thresholds assume). Reads the Performance export CSV, a JSON array of rows, or a raw
 * Search Analytics API response. Ported from ShipCite's Google search screen.
 */

/** Approximate organic click-through rate by position (industry averages). */
export function expectedCtr(position) {
  if (position <= 0) return 0;
  const curve = [0.28, 0.157, 0.11, 0.08, 0.072, 0.051, 0.04, 0.032, 0.028, 0.025];
  if (position <= 10) return curve[Math.max(0, Math.round(position) - 1)];
  if (position <= 20) return 0.012;
  return 0.004;
}

/** Thresholds, per 28 days of data. */
export const RULES = {
  /** Ranks between these positions with enough impressions: moving to #3 (from page 1) or #8 (from page 2) is the estimate. */
  pageOne: { from: 3.5, to: 20.5, minImpressions: 50 },
  /** Ranks in the top 5 but gets under half the usual click-through rate for its position. */
  title: { maxPosition: 5.5, minImpressions: 100, ctrShare: 0.5 },
  /** Shows up, but the best page ranks below 20: a page written for the search would compete. */
  newPage: { minPosition: 20.5, minImpressions: 30, targetPosition: 8 },
  /** Two or more pages each take this share of the search's impressions. */
  split: { minShare: 0.2, minImpressions: 100, maxPosition: 30 },
};

export const KIND_LABEL = {
  split: "Two pages compete",
  title: "Ranks well, few clicks",
  page_one: "Close to the top",
  new_page: "Needs its own page",
};

export const KIND_ACTION = {
  split: "Pick one page for this search: merge the other into it or point it there with a canonical, and link to the winner with the search words.",
  title: "Rewrite the title and meta description so they answer the search directly (people see the result and skip it).",
  page_one: "Strengthen the page for this search: answer it in the first paragraph, add the missing subtopics, and link to it from related pages.",
  new_page: "Write a page aimed at this search; nothing on the site answers it well yet.",
};

/** True when the search names the brand or its domain (people who already know you). */
export function isBrandQuery(query, brandName, domain) {
  const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const q = squash(query);
  const brand = squash(brandName ?? "");
  const root = squash((domain ?? "").replace(/^www\./, "").split(".")[0] ?? "");
  return (brand.length >= 3 && q.includes(brand)) || (root.length >= 3 && q.includes(root));
}

const gain = (impressions, position, clicks) => Math.max(0, Math.round(impressions * expectedCtr(position) - clicks));

/**
 * One opportunity per search, the strongest that applies (split, then title, then page one, then
 * new page), sorted by extra clicks. Brand searches only count for `split`.
 * @param {Array<{ query: string, page?: string | null, clicks: number, impressions: number, position: number }>} rows
 */
export function findOpportunities(rows, brand = {}) {
  const byQuery = new Map();
  for (const r of rows) {
    const key = r.query.trim().toLowerCase();
    if (!key) continue;
    const agg = byQuery.get(key) ?? { query: r.query.trim(), impressions: 0, clicks: 0, pages: [] };
    agg.impressions += r.impressions;
    agg.clicks += r.clicks;
    agg.pages.push(r);
    byQuery.set(key, agg);
  }
  const out = [];
  for (const q of byQuery.values()) {
    q.pages.sort((a, b) => b.impressions - a.impressions || a.position - b.position);
    const best = q.pages[0];
    const isBrand = isBrandQuery(q.query, brand.brandName, brand.domain);
    const ctr = q.impressions > 0 ? q.clicks / q.impressions : 0;
    const base = { query: q.query, page: best.page ?? null, pages: q.pages.map((p) => p.page).filter(Boolean), impressions: q.impressions, clicks: q.clicks, ctr };

    const sharers = q.pages.filter((p) => p.page && p.impressions / q.impressions >= RULES.split.minShare && p.position <= RULES.split.maxPosition);
    if (sharers.length >= 2 && q.impressions >= RULES.split.minImpressions) {
      const top = Math.min(...sharers.map((p) => p.position));
      const extra = gain(q.impressions, top, q.clicks);
      if (extra > 0) {
        out.push({ ...base, kind: "split", position: top, extraClicks: extra, targetPosition: Math.round(top) });
        continue;
      }
    }
    if (isBrand) continue;
    const position = best.position;
    if (position <= RULES.title.maxPosition && q.impressions >= RULES.title.minImpressions && ctr < expectedCtr(position) * RULES.title.ctrShare) {
      out.push({ ...base, kind: "title", position, extraClicks: gain(q.impressions, position, q.clicks), targetPosition: Math.round(position) });
      continue;
    }
    if (position > RULES.pageOne.from && position <= RULES.pageOne.to && q.impressions >= RULES.pageOne.minImpressions) {
      const target = position <= 10.5 ? 3 : 8;
      const extra = gain(q.impressions, target, q.clicks);
      if (extra > 0) out.push({ ...base, kind: "page_one", position, extraClicks: extra, targetPosition: target });
      continue;
    }
    if (position > RULES.newPage.minPosition && q.impressions >= RULES.newPage.minImpressions) {
      const extra = gain(q.impressions, RULES.newPage.targetPosition, q.clicks);
      if (extra > 0) out.push({ ...base, kind: "new_page", position, extraClicks: extra, targetPosition: RULES.newPage.targetPosition });
    }
  }
  return out.sort((a, b) => b.extraClicks - a.extraClicks || b.impressions - a.impressions);
}

// ─── Input ────────────────────────────────────────────────────

/** RFC 4180 CSV, with a tab or semicolon delimiter when the header uses one. */
export function parseCsv(text) {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = [",", "\t", ";"].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/** "1,234" / "1.234" / "12.5%" / "3,4" → number. */
export function num(raw) {
  const s = String(raw ?? "").trim().replace(/%$/, "");
  if (!s) return 0;
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ""));
  return Number(s.replace(",", ".")) || 0;
}

export const HEADERS = {
  query: /^(top )?(queries|query|search query|suchanfragen|requêtes|consultas|keyword)$/i,
  page: /^(top )?(pages?|url|landing page|seiten)$/i,
  clicks: /^(clicks|klicks|clics|cliques)$/i,
  impressions: /^(impressions|impressionen|impresiones|impressões)$/i,
  position: /^(position|avg\.? position|average position|posición|posição)$/i,
};

/**
 * Rows from a Search Console export. Accepts:
 * - the Performance report's Queries.csv (query only) or any CSV with query, page, clicks, impressions, position columns;
 * - a JSON array of `{ query, page?, clicks, impressions, position }`;
 * - a Search Analytics API response `{ rows: [{ keys: [query, page?], clicks, impressions, position }] }`.
 */
export function readRows(text, filename = "") {
  const trimmed = text.trim();
  if (/\.json$/i.test(filename) || trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const data = JSON.parse(trimmed);
    const list = Array.isArray(data) ? data : Array.isArray(data.rows) ? data.rows : null;
    if (!list) throw new Error("JSON input must be an array of rows or an object with a rows array.");
    return list
      .map((r) => {
        const keys = Array.isArray(r.keys) ? r.keys : null;
        return { query: String(r.query ?? keys?.[0] ?? ""), page: r.page ?? keys?.[1] ?? null, clicks: num(r.clicks), impressions: num(r.impressions), position: num(r.position) };
      })
      .filter((r) => r.query);
  }
  const rows = parseCsv(text);
  const header = (rows[0] ?? []).map((h) => h.trim());
  const col = (name) => header.findIndex((h) => HEADERS[name].test(h));
  const idx = { query: col("query"), page: col("page"), clicks: col("clicks"), impressions: col("impressions"), position: col("position") };
  if (idx.query < 0 || idx.impressions < 0 || idx.position < 0) {
    throw new Error(`Could not find query, impressions and position columns in the header: ${header.join(", ")}. Use the Queries.csv file from the Search Console export.`);
  }
  return rows
    .slice(1)
    .map((r) => ({ query: (r[idx.query] ?? "").trim(), page: idx.page >= 0 ? (r[idx.page] ?? "").trim() || null : null, clicks: idx.clicks >= 0 ? num(r[idx.clicks]) : 0, impressions: num(r[idx.impressions]), position: num(r[idx.position]) }))
    .filter((r) => r.query);
}
