/**
 * What an AI engine can lift from a page: server-rendered text, a date on posts, headings shaped
 * like the questions people ask, an answer straight after the H1, sources, and FAQ markup for FAQ
 * blocks. Rules only: nothing here calls a model.
 */
import { finding, isIndexable, plural, quote, readHref } from "./check.mjs";
import { schemaFix } from "./fixes.mjs";
import { isQuestion, unresolved } from "./page.mjs";
import { schemaTypes } from "./schema.mjs";

export const CHECKS = {
  "ai.client-rendered": "Pages carry their text in the server's HTML",
  "ai.post.no-date": "Posts show a date",
  "ai.post.no-question-heading": "Posts have question-shaped headings",
  "ai.no-direct-answer": "Posts answer in the first paragraph after the H1",
  "ai.no-citations": "Posts link to outside sources",
  "ai.faq-no-schema": "FAQ blocks have FAQPage markup",
};

export const ANSWER_WORDS = 60;
export const CITATION_MIN_WORDS = 300;
const TEASER = /^(in this (post|article|guide|blog)|in today'?s|welcome\b|have you ever|ever wondered|let'?s\b|are you\b|if you'?re\b|picture this|imagine\b|we'?re (excited|thrilled|happy)|today,? (we|i)\b)/i;

/** Why a post's opening is not a direct answer, or "" when it is one. */
export function openingProblem(page) {
  if (!page.intro) return "there is no paragraph between the H1 and the first subheading";
  const first = page.intro.split(/(?<=[.!?])\s+/)[0];
  if (TEASER.test(page.intro)) return `the first paragraph opens with a lead-in (${quote(first, 60)}) instead of the answer`;
  if (/\?\s*$/.test(first)) return `the first paragraph opens with a question (${quote(first, 60)}) instead of the answer`;
  if (first.split(" ").length > ANSWER_WORDS) return `the first sentence runs ${first.split(" ").length} words; an answer an engine can quote fits in ${ANSWER_WORDS}`;
  return "";
}

/**
 * @param {import("./page.mjs").Page[]} pages
 * @param {any} site
 * @returns {import("./check.mjs").Check[]}
 */
export function aiChecks(pages, site) {
  const out = [];
  for (const page of pages) {
    if (!isIndexable(page, site)) continue;
    const file = page.file ?? "the page's source";
    if (page.source === "rendered" && page.shell) {
      out.push(finding("ai.client-rendered", "fail", `The server's HTML holds ${plural(page.words, "word")} of text; the page is drawn by JavaScript, which most AI crawlers do not run.`, clientFix(site, file), { page }));
      continue;
    }
    const textKnown = !unresolved(page, "text");
    if (page.faq >= 2 && !unresolved(page, "jsonld") && !schemaTypes(page).includes("FAQPage")) {
      out.push(finding("ai.faq-no-schema", "warn", `The page has an FAQ block (${plural(page.faq, "question")}) but no FAQPage markup.`, schemaFix("FAQPage", page, site), { page }));
    }
    if (page.kind !== "post") continue;
    if (!page.dated && textKnown) out.push(finding("ai.post.no-date", "warn", "The post shows no date, so an engine cannot tell whether it is current.", `Print the published (and updated) date in a \`<time datetime="…">\` element near the title, in ${page.source === "static" && page.builder === "markdown" ? `the layout that renders ${file} (from a \`date:\` in its frontmatter)` : file}.`, { page }));
    const headings = page.headings.filter((h) => h.level === 2 || h.level === 3);
    if (headings.length >= 3 && headings.every((h) => !h.unknown) && !headings.some((h) => isQuestion(h.text))) {
      out.push(finding("ai.post.no-question-heading", "warn", `None of the post's ${headings.length} subheadings is a question (first: ${quote(headings[0].text, 50)}); engines match headings against the questions people ask.`, `Rewrite two or three H2s in ${file} as the question the section answers.`, { page }));
    }
    if (!textKnown) continue;
    const problem = openingProblem(page);
    if (problem) out.push(finding("ai.no-direct-answer", "warn", `No direct answer after the H1: ${problem}.`, `Open ${file} with one or two sentences (under ${ANSWER_WORDS} words) that answer the title's question outright.`, { page }));
    const external = page.links.filter((l) => readHref(l, page, site).kind === "external").length;
    if (page.words >= CITATION_MIN_WORDS && external === 0) out.push(finding("ai.no-citations", "warn", `The post is ${page.words} words with no link to an outside source.`, `Link the claims and numbers in ${file} to their primary sources.`, { page }));
  }
  return out;
}

function clientFix(site, file) {
  switch (site.framework) {
    case "nextjs":
      return `Render the page's content in a Server Component: fetch its data in ${file} and keep \`"use client"\` for the interactive parts only.`;
    case "nuxt":
      return "Turn server rendering back on (`ssr: true` in nuxt.config.ts) or prerender the route.";
    case "sveltekit":
      return "Remove `export const ssr = false` from the route's +page.ts or +layout.ts, or prerender it.";
    case "gatsby":
    case "astro":
      return `Render the content at build time in ${file} instead of inside a client-only component.`;
    default:
      return "Prerender or server-render the route so its text is in the first HTML response.";
  }
}
