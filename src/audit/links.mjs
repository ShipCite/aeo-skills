/**
 * Links on each page: internal links that lead nowhere or through a redirect, links with no href,
 * and anchors that say nothing about where they go. The link graph (orphans, depth, suggestions)
 * is `src/links.mjs`.
 */
import { finding, isIndexable, quote, readHref } from "./check.mjs";
import { linkWhere } from "./fixes.mjs";
import { pathOf } from "./routes.mjs";

export const CHECKS = {
  "links.broken": "Every internal link leads to a page",
  "links.redirect": "Internal links point at final URLs, not redirects",
  "links.empty-href": "No link has an empty href",
  "links.no-text": "Every link has text or a label",
  "links.generic-anchor": "Link text says where the link goes",
};

export const GENERIC_ANCHORS = new Set(["click here", "here", "read more", "learn more", "more", "this", "this page", "this link", "link", "see more", "more info", "details", "continue", "go", "view", "view more"]);

/**
 * @param {import("./page.mjs").Page[]} pages
 * @param {any} site
 * @returns {import("./check.mjs").Check[]}
 */
export function linkChecks(pages, site) {
  const out = [];
  for (const page of pages) {
    if (page.status !== 200 || page.dynamic && page.source === "rendered") continue;
    const audited = isIndexable(page, site) || page.dynamic;
    for (const link of page.links) {
      const ref = readHref(link, page, site);
      const at = { page, file: link.file ?? page.file, line: link.line };
      const where = linkWhere(link, page);
      if (ref.kind === "internal") {
        const r = site.resolve(ref.path, ref.raw);
        const text = link.text ? ` (${quote(link.text, 40)})` : "";
        if (r.state === "missing") out.push(finding("links.broken", "fail", `Link to ${ref.path}${text} leads to ${r.status ? `a ${r.status}` : "no route of this site"}${r.how === "case" ? `; ${r.to} exists with different letter case` : ""}.`, `Fix the href at ${where}${r.how === "case" ? ` to ${r.to}` : ""}, or restore the page.`, { ...at, target: ref.path }));
        // `next/link` writes the slash that `trailingSlash` asks for, so only a plain `<a>` redirects.
        else if (r.state === "redirect" && !(site.framework === "nextjs" && page.source === "static" && (link.component || page.builder === "markdown") && pathOf(r.to) === pathOf(ref.raw))) out.push(finding("links.redirect", "warn", `Link to ${ref.raw}${text} redirects to ${r.to}.`, `Link straight to ${r.to} at ${where}.`, { ...at, target: ref.raw }));
      }
      if (!audited) continue;
      if (ref.kind === "empty") out.push(finding("links.empty-href", "warn", `Link${link.text ? ` ${quote(link.text, 40)}` : ""} has ${link.href.trim() ? `\`href="${link.href.trim().slice(0, 30)}"\`` : "an empty href"}: crawlers cannot follow it.`, `Give it a real URL at ${where}, or make it a \`<button>\` if it only runs script.`, { ...at, target: link.text || link.href || "(empty)" }));
      else if (!link.labelled && link.textKnown && (ref.kind === "internal" || ref.kind === "external")) out.push(finding("links.no-text", "warn", `Link to ${link.href} has no text and no label.`, `Add link text, or an \`aria-label\` if it wraps an icon, at ${where}.`, { ...at, target: link.href }));
      else if (ref.kind === "internal" && link.textKnown && GENERIC_ANCHORS.has(link.text.trim().toLowerCase().replace(/[\s→›»>.!]+$/u, ""))) out.push(finding("links.generic-anchor", "warn", `Link to ${ref.path} says only ${quote(link.text, 30)}.`, `Write anchor text that names the page it leads to at ${where}.`, { ...at, target: ref.path }));
    }
  }
  return out;
}
