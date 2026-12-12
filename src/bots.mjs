/**
 * The AI crawlers and robots.txt tokens the check looks at. `search` crawlers build the indexes AI
 * answers are drawn from, `user` agents fetch a page while answering someone's question, and
 * `training` crawlers collect pages for model training. Blocking training does not keep a site out
 * of answers; blocking search or user agents does.
 *
 * Same list and weights as the hosted checker at shipcite.com/tools/ai-crawler-checker.
 */

/** @typedef {{ bot: string, owner: string, purpose: "search" | "user" | "training", note: string }} AiCrawler */

/** @type {AiCrawler[]} */
export const AI_CRAWLERS = [
  { bot: "OAI-SearchBot", owner: "OpenAI", purpose: "search", note: "builds the ChatGPT search index" },
  { bot: "ChatGPT-User", owner: "OpenAI", purpose: "user", note: "fetches a page when a ChatGPT user asks about it" },
  { bot: "GPTBot", owner: "OpenAI", purpose: "training", note: "collects data for model training" },
  { bot: "PerplexityBot", owner: "Perplexity", purpose: "search", note: "builds the Perplexity search index" },
  { bot: "Perplexity-User", owner: "Perplexity", purpose: "user", note: "fetches a page when a Perplexity user asks about it" },
  { bot: "Claude-SearchBot", owner: "Anthropic", purpose: "search", note: "builds the search index behind Claude answers" },
  { bot: "Claude-User", owner: "Anthropic", purpose: "user", note: "fetches a page when a Claude user asks about it" },
  { bot: "ClaudeBot", owner: "Anthropic", purpose: "training", note: "collects data for model training" },
  { bot: "Googlebot", owner: "Google", purpose: "search", note: "builds Google's index, which also feeds AI Overviews and AI Mode" },
  { bot: "Google-Extended", owner: "Google", purpose: "training", note: "is a robots.txt token (not a crawler) that controls Gemini training and grounding" },
  { bot: "Bingbot", owner: "Microsoft", purpose: "search", note: "builds Bing's index, which Copilot answers from" },
  { bot: "Applebot-Extended", owner: "Apple", purpose: "training", note: "is a robots.txt token that controls Apple model training" },
  { bot: "meta-externalagent", owner: "Meta", purpose: "training", note: "collects data for Meta's AI models" },
  { bot: "Bytespider", owner: "ByteDance", purpose: "training", note: "collects data for ByteDance's models" },
  { bot: "CCBot", owner: "Common Crawl", purpose: "training", note: "builds the Common Crawl dataset used to train many models" },
];

/** How much each crawler counts toward the score. Unlisted search and user agents count 3; training counts 0. */
export const CRAWLER_WEIGHTS = {
  "OAI-SearchBot": 10,
  Googlebot: 10,
  PerplexityBot: 8,
  Bingbot: 6,
  "Claude-SearchBot": 6,
  "ChatGPT-User": 5,
  "Perplexity-User": 3,
  "Claude-User": 3,
};
