/**
 * robots.txt as crawlers read it (RFC 9309): groups by user agent, longest match wins, Allow wins a
 * tie, a 4xx means no restrictions and a 5xx (or 429) means everything is disallowed.
 */

/**
 * @typedef {{ type: "allow" | "disallow", pattern: string }} RobotsRule
 * @typedef {{ agents: string[], rules: RobotsRule[] }} RobotsGroup
 * @typedef {{ groups: RobotsGroup[], sitemaps: string[], mode: "parsed" | "allow_all" | "disallow_all" }} ParsedRobots
 */

/** @returns {ParsedRobots} */
export function parseRobots(txt) {
  /** @type {RobotsGroup[]} */
  const groups = [];
  const sitemaps = [];
  /** @type {RobotsGroup | null} */
  let current = null;
  let collectingAgents = false;
  for (const rawLine of txt.replace(/^﻿/, "").split(/\r\n|\r|\n/)) {
    const hash = rawLine.indexOf("#");
    const line = (hash >= 0 ? rawLine.slice(0, hash) : rawLine).trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!current || !collectingAgents) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      collectingAgents = true;
      if (value) current.agents.push(value.toLowerCase());
    } else if (key === "allow" || key === "disallow") {
      collectingAgents = false;
      // Rules before any user-agent line belong to no group and are ignored.
      if (current && value) current.rules.push({ type: key, pattern: value });
    } else if (key === "sitemap") {
      if (value) sitemaps.push(value);
    }
    // Other directives (crawl-delay, host, ...) neither add rules nor end a group's user-agent list.
  }
  return { groups, sitemaps, mode: "parsed" };
}

/** @returns {ParsedRobots} */
export function robotsForResponse(status, body) {
  if (status >= 200 && status < 300) return parseRobots(body);
  if (status >= 500 || status === 429) return { groups: [], sitemaps: [], mode: "disallow_all" };
  return { groups: [], sitemaps: [], mode: "allow_all" };
}

function patternToRegExp(pattern) {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const source = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}${anchored ? "$" : ""}`);
}

/**
 * @param {ParsedRobots} robots
 * @returns {{ allowed: boolean, rule?: string }}
 */
export function isAllowed(robots, userAgentToken, path) {
  const target = path.startsWith("/") ? path : `/${path}`;
  if (target === "/robots.txt") return { allowed: true };
  if (robots.mode === "disallow_all") return { allowed: false, rule: "robots.txt returned a server error" };
  if (robots.mode === "allow_all") return { allowed: true };
  const token = userAgentToken.trim().toLowerCase();
  // Groups naming the product token win over `*`; several groups for the same token are merged.
  let matching = robots.groups.filter((g) => g.agents.includes(token));
  if (matching.length === 0) matching = robots.groups.filter((g) => g.agents.includes("*"));
  /** @type {{ rule: RobotsRule, length: number } | null} */
  let best = null;
  for (const group of matching) {
    for (const rule of group.rules) {
      if (!patternToRegExp(rule.pattern).test(target)) continue;
      const length = rule.pattern.length;
      if (!best || length > best.length || (length === best.length && rule.type === "allow" && best.rule.type === "disallow")) best = { rule, length };
    }
  }
  if (!best) return { allowed: true };
  return { allowed: best.rule.type === "allow", rule: `${best.rule.type === "allow" ? "Allow" : "Disallow"}: ${best.rule.pattern}` };
}
