/**
 * Did the change work? Clicks from Google Search Console on the pages you changed, against what
 * those pages would have got if they had moved like the pages you did not change (the control
 * group). Seasonality, a Google update or a traffic spike moves both groups; the gap between them
 * is the part your change can claim. Pure functions; input is two Search Console "Pages" exports
 * of equal length, one before the change and one after.
 */
import { HEADERS, num, parseCsv } from "./gsc.mjs";

/** "https://www.Acme.com/blog/x/" → "acme.com/blog/x". Pure. */
export function pageKey(url) {
  try {
    const u = new URL(url);
    return `${u.host.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return String(url).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  }
}

/**
 * Page rows from a Search Console export: the Performance report's Pages.csv, any CSV with page and
 * clicks columns, or JSON rows `{ page, clicks, impressions? }` / an API response with `keys: [page]`.
 * @returns {{ page: string, clicks: number, impressions: number }[]}
 */
export function readPageRows(text, filename = "") {
  const trimmed = text.trim();
  if (/\.json$/i.test(filename) || trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const data = JSON.parse(trimmed);
    const list = Array.isArray(data) ? data : Array.isArray(data.rows) ? data.rows : null;
    if (!list) throw new Error("JSON input must be an array of rows or an object with a rows array.");
    return list.map((r) => ({ page: String(r.page ?? (Array.isArray(r.keys) ? r.keys[0] : "") ?? ""), clicks: num(r.clicks), impressions: num(r.impressions) })).filter((r) => r.page);
  }
  const rows = parseCsv(text);
  const header = (rows[0] ?? []).map((h) => h.trim());
  const col = (name) => header.findIndex((h) => HEADERS[name].test(h));
  const page = col("page");
  const clicks = col("clicks");
  const impressions = col("impressions");
  if (page < 0 || clicks < 0) throw new Error(`Could not find page and clicks columns in: ${header.join(", ")}. Use the Pages.csv file from the Search Console Performance export.`);
  return rows.slice(1).map((r) => ({ page: (r[page] ?? "").trim(), clicks: num(r[clicks]), impressions: impressions >= 0 ? num(r[impressions]) : 0 })).filter((r) => r.page);
}

const sumBy = (rows) => {
  const m = new Map();
  for (const r of rows) {
    const k = pageKey(r.page);
    const was = m.get(k) ?? { clicks: 0, impressions: 0 };
    m.set(k, { clicks: was.clicks + r.clicks, impressions: was.impressions + r.impressions });
  }
  return m;
};

/** Fewer clicks than this on a page across both periods is too few to read a change from. */
export const MIN_CLICKS = 30;
/** Fewer control clicks than this before the change leaves no reliable baseline. */
export const MIN_CONTROL = 100;

/**
 * Lift on the changed pages against the control group. Pure.
 * @param {{ page: string, clicks: number, impressions?: number }[]} before
 * @param {{ page: string, clicks: number, impressions?: number }[]} after
 * @param {string[]} changed URLs of the pages you changed or published
 */
export function measureLift(before, after, changed) {
  const b = sumBy(before);
  const a = sumBy(after);
  const changedKeys = new Set(changed.map(pageKey));
  let controlBefore = 0;
  let controlAfter = 0;
  let controlPages = 0;
  for (const k of new Set([...b.keys(), ...a.keys()])) {
    if (changedKeys.has(k)) continue;
    controlPages++;
    controlBefore += b.get(k)?.clicks ?? 0;
    controlAfter += a.get(k)?.clicks ?? 0;
  }
  const notes = [];
  const ratio = controlBefore >= MIN_CONTROL ? controlAfter / controlBefore : null;
  if (ratio === null) notes.push(`The pages you did not change had ${controlBefore} clicks before (under ${MIN_CONTROL}), too few to say what "normal" was. The numbers below compare before and after only.`);

  const pages = [...changedKeys].map((k) => {
    const bc = b.get(k)?.clicks ?? 0;
    const ac = a.get(k)?.clicks ?? 0;
    const expected = ratio === null ? bc : bc * ratio;
    const lift = ac - expected;
    return {
      page: k,
      before: bc,
      after: ac,
      expected: Math.round(expected * 10) / 10,
      lift: Math.round(lift * 10) / 10,
      liftPct: bc > 0 && expected > 0 ? Math.round((lift / expected) * 1000) / 10 : null,
      isNew: bc === 0,
      readable: bc + ac >= MIN_CLICKS,
      inData: b.has(k) || a.has(k),
    };
  });
  const missing = pages.filter((p) => !p.inData).map((p) => p.page);
  if (missing.length) notes.push(`Not in either export (check the URL, or the page has no clicks yet): ${missing.join(", ")}.`);
  if (pages.some((p) => p.inData && !p.readable)) notes.push(`Pages with fewer than ${MIN_CLICKS} clicks across both periods are shown but too small to call.`);

  const tb = pages.reduce((s, p) => s + p.before, 0);
  const ta = pages.reduce((s, p) => s + p.after, 0);
  const te = pages.reduce((s, p) => s + p.expected, 0);
  const total = { before: tb, after: ta, expected: Math.round(te * 10) / 10, lift: Math.round((ta - te) * 10) / 10, liftPct: te > 0 ? Math.round(((ta - te) / te) * 1000) / 10 : null };
  const controlChangePct = ratio === null ? null : Math.round((ratio - 1) * 1000) / 10;
  let verdict = "too_small";
  if (tb + ta >= MIN_CLICKS && ratio !== null) verdict = total.liftPct === null ? (ta > 0 ? "new_clicks" : "too_small") : total.liftPct >= 10 ? "lift" : total.liftPct <= -10 ? "decline" : "no_change";
  return { controlPages, controlBefore, controlAfter, controlChangePct, pages: pages.sort((x, y) => y.lift - x.lift), total, verdict, notes };
}

export const VERDICT = {
  lift: "The changed pages beat the pages you did not change.",
  decline: "The changed pages did worse than the pages you did not change.",
  no_change: "The changed pages moved like the rest of the site (within ±10%).",
  new_clicks: "The changed pages are new: every click they get is new.",
  too_small: "Too few clicks to tell yet. Wait for more data, or measure a longer window.",
};
