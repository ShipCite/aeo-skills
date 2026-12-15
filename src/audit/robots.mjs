/**
 * robots.txt as crawlers read it: present, parseable, not closing the site to search engines or to
 * the AI crawlers that fetch pages for answers, and whether an llms.txt sits next to it.
 */
import { AI_CRAWLERS } from "../bots.mjs";
import { isAllowed, parseRobots } from "../robots.mjs";
import { finding, plural } from "./check.mjs";
import { publicFile, robotsFile } from "./fixes.mjs";

export const CHECKS = {
  "robots.missing": "The site has a robots.txt",
  "robots.parse": "robots.txt has no lines a crawler would ignore",
  "robots.disallow-all": "robots.txt lets search engines in",
  "robots.ai-crawler-blocked": "AI search crawlers and assistants may fetch the site",
  "robots.llms-txt.missing": "The site has an llms.txt",
};

const DIRECTIVES = /^(user-agent|allow|disallow|sitemap|crawl-delay|host|clean-param|request-rate|visit-time|noindex|content-signal|content-usage)$/;

/** Lines of a robots.txt that no crawler acts on: not `key: value`, an unknown key, or a rule before any `User-agent`. */
export function robotsProblems(text) {
  const problems = [];
  let seenAgent = false;
  text.replace(/^﻿/, "").split(/\r\n|\r|\n/).forEach((raw, index) => {
    const line = (raw.includes("#") ? raw.slice(0, raw.indexOf("#")) : raw).trim();
    if (!line) return;
    const colon = line.indexOf(":");
    const key = colon < 0 ? "" : line.slice(0, colon).trim().toLowerCase();
    if (colon < 0) problems.push({ line: index + 1, text: line, why: "is not a `key: value` line" });
    else if (!DIRECTIVES.test(key)) problems.push({ line: index + 1, text: line, why: `uses \`${key}\`, which is not a robots.txt directive` });
    else if (key === "user-agent") seenAgent = true;
    else if ((key === "allow" || key === "disallow") && !seenAgent) problems.push({ line: index + 1, text: line, why: "comes before any `User-agent` line, so it belongs to no group" });
  });
  if (/<(!doctype|html)\b/i.test(text)) return [{ line: 1, text: text.trim().slice(0, 40), why: "is an HTML page, not a robots.txt" }];
  return problems;
}

/**
 * @param {import("./page.mjs").Page[]} _pages
 * @param {any} site
 * @returns {import("./check.mjs").Check[]}
 */
export function robotsChecks(_pages, site) {
  const out = [];
  const { robots } = site;
  const source = robots.source ?? "static";
  const file = robots.file || undefined;
  if (!site.llms.found) out.push(finding("robots.llms-txt.missing", "warn", "No llms.txt: a short map of the site's main pages that some AI tools read. Google ignores it; it is cheap to add.", `Run \`shipcite llms-txt <domain>\` and save the result as ${publicFile("llms.txt", site)}.`, { source: site.llms.source ?? source }));
  if (!robots.found) {
    out.push(finding("robots.missing", "warn", `No robots.txt${site.rendered ? " at /robots.txt" : " in the repository"}: every crawler is allowed, and nothing points at the sitemap.`, `Add ${robotsFile(site)} with \`User-agent: *\`, \`Allow: /\` and a \`Sitemap:\` line.`, { source }));
    return out;
  }
  if (typeof robots.text !== "string") return out;
  const problems = robotsProblems(robots.text);
  if (problems.length) {
    const first = problems[0];
    out.push(finding("robots.parse", "warn", `${plural(problems.length, "line")} of robots.txt ${problems.length === 1 ? "is" : "are"} ignored by crawlers; line ${first.line} (\`${first.text.slice(0, 60)}\`) ${first.why}.`, `Rewrite ${problems.length === 1 ? "that line" : "those lines"} in ${robotsFile(site)} as \`User-agent\`, \`Allow\`, \`Disallow\` or \`Sitemap\` lines.`, { file, line: /\.txt$/.test(file ?? "") ? first.line : undefined, source }));
  }
  const parsed = parseRobots(robots.text);
  const google = isAllowed(parsed, "Googlebot", "/");
  if (!google.allowed) {
    out.push(finding("robots.disallow-all", "fail", `robots.txt closes the whole site to search engines${google.rule ? ` (\`${google.rule}\`)` : ""}.`, `Remove \`Disallow: /\` for \`User-agent: *\` in ${robotsFile(site)}; list only the paths that must stay private.`, { file, source }));
    return out;
  }
  for (const c of AI_CRAWLERS) {
    // Blocking a training crawler is a choice a site may make; it does not affect AI search.
    if (c.purpose === "training" || c.bot === "Googlebot") continue;
    const r = isAllowed(parsed, c.bot, "/");
    if (r.allowed) continue;
    out.push(finding("robots.ai-crawler-blocked", "fail", `robots.txt blocks ${c.bot} (${c.owner}), which ${c.note}${r.rule ? `: \`${r.rule}\`` : ""}.`, `Remove the \`Disallow: /\` that applies to \`${c.bot}\` in ${robotsFile(site)}, or add \`User-agent: ${c.bot}\` with \`Allow: /\`.`, { file, target: c.bot, source }));
  }
  return out;
}
