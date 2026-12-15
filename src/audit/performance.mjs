/**
 * Performance hints read from markup and source. These are not measurements: real Core Web Vitals
 * come from field data (PageSpeed Insights, Search Console). Every finding here is a warning.
 */
import { finding, isIndexable, plural } from "./check.mjs";
import { linkWhere } from "./fixes.mjs";

export const CHECKS = {
  "performance.blocking-script": "No script in `<head>` blocks rendering",
  "performance.font-files": "At most four font files",
  "performance.font-display": "Every `@font-face` sets `font-display`",
  "performance.use-client-page": "No page is a client component without needing to be",
  "performance.hero-image": "The first image of a page is not lazy-loaded",
  "performance.lazy-loading": "Images further down the page load lazily",
};

export const MAX_FONT_FILES = 4;
const ICON = /logo|icon|avatar|favicon|badge|flag|sprite|emoji|\.svg(\?|$)|^data:/i;

/**
 * @param {import("./page.mjs").Page[]} pages
 * @param {any} site
 * @returns {import("./check.mjs").Check[]}
 */
export function performanceChecks(pages, site) {
  const out = [];
  let preloads = 0;
  let inlineNoDisplay = 0;
  for (const page of pages) {
    if (!isIndexable(page, site)) continue;
    preloads = Math.max(preloads, page.fonts.preloads);
    inlineNoDisplay = Math.max(inlineNoDisplay, page.fonts.noDisplay);
    for (const s of page.scripts) {
      if (!s.blocking || !s.inHead) continue;
      out.push(finding("performance.blocking-script", "warn", `Hint: ${s.src} loads in \`<head>\` without \`async\` or \`defer\`, so nothing paints until it has run.`, site.framework === "nextjs" ? `Load it with \`<Script strategy="afterInteractive">\` from next/script at ${linkWhere(s, page)}.` : `Add \`defer\` (or \`async\` for analytics) to the tag at ${linkWhere(s, page)}.`, { page, file: s.file ?? page.file, line: s.line, target: s.src }));
    }
    if (page.useClient) out.push(finding("performance.use-client-page", "warn", 'Hint: the page file starts with `"use client"` but uses no state, effects or event handlers, so all of it ships as JavaScript for nothing.', `Remove \`"use client"\` from ${page.useClient.file}; move it into the one component that needs the browser, if any.`, { page, file: page.useClient.file, line: page.useClient.line }));

    // Images whose source is only known at run time (avatars, icons from data) are left out: nothing says what they are.
    const content = page.images.filter((i) => i.src && !ICON.test(`${i.src} ${i.alt ?? ""}`) && !i.small && !i.hidden && !i.spread);
    // An image with `alt=""` is decoration by its author's own word, not the page's main picture.
    const hero = content.find((i) => i.early && i.alt !== "");
    if (hero && !hero.priority && hero.loading === "lazy") {
      const next = hero.component === "Image" || hero.component === "optimised";
      out.push(finding("performance.hero-image", "warn", `Hint: the first image of the page (${hero.src || "set at run time"}) is lazy-loaded, which delays the largest paint.`, next && site.framework === "nextjs" ? `Add \`priority\` to the \`<Image>\` at ${linkWhere(hero, page)}.` : `Use \`loading="eager"\` and \`fetchpriority="high"\` on the image at ${linkWhere(hero, page)}.`, { page, file: hero.file ?? page.file, line: hero.line, target: hero.src }));
    }
    const eager = content.filter((i) => i.early === false && i.loading !== "lazy" && !i.priority && !i.component);
    if (eager.length >= 3) out.push(finding("performance.lazy-loading", "warn", `Hint: ${plural(eager.length, "image")} below the first section load with the page instead of when they scroll into view.`, `Add \`loading="lazy"\` to the \`<img>\` tags below the first section${eager[0].file ? `, starting at ${linkWhere(eager[0], page)}` : ""}.`, { page, file: eager[0].file ?? page.file, line: eager[0].line }));
  }

  const files = Math.max(site.fonts.files, preloads);
  if (files > MAX_FONT_FILES) out.push(finding("performance.font-files", "warn", `Hint: the site loads ${files} font files${site.fonts.files >= preloads ? " (counted in its stylesheets and font setup)" : " (preloaded on one page)"}; each one is a request before text settles.`, "Keep one variable font file per family, or drop weights and styles the design does not use.", { source: site.fonts.files >= preloads ? "static" : "rendered" }));
  for (const f of site.fonts.noDisplay) out.push(finding("performance.font-display", "warn", "Hint: an `@font-face` rule has no `font-display`, so text stays invisible while the font loads.", `Add \`font-display: swap;\` to the rule at ${f.file}:${f.line}.`, { file: f.file, line: f.line, target: `${f.file}:${f.line}` }));
  if (!site.fonts.noDisplay.length && inlineNoDisplay) out.push(finding("performance.font-display", "warn", `Hint: ${plural(inlineNoDisplay, "inline `@font-face` rule")} ${inlineNoDisplay === 1 ? "has" : "have"} no \`font-display\`, so text stays invisible while the font loads.`, "Add `font-display: swap;` to each `@font-face` rule.", { source: "rendered" }));
  return out;
}
