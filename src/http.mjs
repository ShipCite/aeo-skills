/**
 * Plain HTTP GET with a timeout, a size cap and redirects followed by hand, so callers know the
 * final URL and how many hops it took. Uses the fetch built into Node 18+; no dependencies.
 */

export const USER_AGENT = "Mozilla/5.0 (compatible; ShipCiteAEO/0.1; +https://github.com/ShipCite/aeo-skills)";

/**
 * @param {string} url
 * @param {{ maxBytes?: number, timeoutMs?: number, maxRedirects?: number, accept?: string }} [opts]
 * @returns {Promise<{ ok: true, status: number, headers: Headers, text: string, finalUrl: string, redirects: number } | { ok: false, error: string }>}
 */
export async function get(url, opts = {}) {
  const { maxBytes = 2_500_000, timeoutMs = 15_000, maxRedirects = 5, accept = "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5" } = opts;
  let current = url;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const res = await fetch(current, {
        redirect: "manual",
        signal,
        headers: { "User-Agent": USER_AGENT, Accept: accept, "Accept-Language": "en-US,en;q=0.9" },
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        current = new URL(location, current).toString();
        continue;
      }
      const text = await readCapped(res, maxBytes);
      return { ok: true, status: res.status, headers: res.headers, text, finalUrl: current, redirects: hop };
    }
    return { ok: false, error: "too many redirects" };
  } catch (err) {
    const msg = err instanceof Error ? (err.name === "TimeoutError" ? `timed out after ${timeoutMs / 1000}s` : causeOf(err)) : "request failed";
    return { ok: false, error: msg };
  }
}

function causeOf(err) {
  const cause = /** @type {{ cause?: { code?: string, message?: string } }} */ (err).cause;
  return cause?.code ?? cause?.message ?? err.message;
}

async function readCapped(res, maxBytes) {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      chunks.push(value.subarray(0, value.byteLength - (size - maxBytes)));
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** "https://www.Acme.com/pricing" or "acme.com" → "acme.com"; null when it is not a domain. */
export function normalizeDomain(input) {
  const raw = String(input ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "");
  return /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(raw) ? raw : null;
}

/** "acme-labs.com" → "Acme Labs": a brand guess for checks that look for the brand on the page. */
export function brandFromDomain(domain) {
  const label = domain.replace(/^www\./, "").split(".")[0] ?? domain;
  return label
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
