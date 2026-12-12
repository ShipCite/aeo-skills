/**
 * A repository often carries its own writing rules (CLAUDE.md, AGENTS.md, CONTRIBUTING.md, a content
 * style guide): products that must never be named, no fixed prices, a required wording. This reads
 * those files into rules, gives the writer the parts about content, and checks a draft against them.
 *
 * Ported from ShipCite's shipping engine, which refuses to open a pull request that breaks them.
 */
/** Rules files, in the order they are read. Style guides are also found by name anywhere in the tree. */
const RULES_FILES = ["CLAUDE.md", "AGENTS.md", "CONTRIBUTING.md", ".github/CONTRIBUTING.md", "docs/CONTRIBUTING.md", "STYLE.md", "STYLEGUIDE.md", ".cursorrules", ".github/copilot-instructions.md"];
const STYLE_GUIDE = /(^|\/)([\w-]*[-_])?(style[-_ ]?guide|content[-_ ]?(guide|rules|style)|writing[-_ ]?(guide|rules|style)|editorial[-_ ]?(guide|rules)?|brand[-_ ]?voice|voice[-_ ]and[-_ ]tone)\.(md|mdx|txt)$/i;
/** Paths of rules files present in the repository, at most `limit`. */
export function rulesFilesIn(files, limit = 5) {
    const set = new Set(files);
    const named = RULES_FILES.filter((f) => set.has(f));
    const guides = files.filter((f) => STYLE_GUIDE.test(f) && !/(^|\/)node_modules\//.test(f)).sort((a, b) => a.split("/").length - b.split("/").length);
    return [...new Set([...named, ...guides])].slice(0, limit);
}
function sections(md) {
    const out = [];
    let current = { heading: "", text: "" };
    for (const line of md.split("\n")) {
        const h = /^#{1,4}\s+(.+)$/.exec(line);
        if (h) {
            if (current.text.trim() || current.heading)
                out.push(current);
            current = { heading: h[1].trim(), text: "" };
        }
        else
            current.text += `${line}\n`;
    }
    out.push(current);
    return out;
}
/** Sections about tooling rather than words on the page. Their "never" sentences are not content rules. */
const TECHNICAL = /\b(design|stack|build|deploy|setup|set up|install|develop|testing|tests|ci|infrastructure|architecture|commands?|scripts?|environment|git|database|api|code style|coding|lint|typescript)\b/i;
const CONTENT = /\b(rules?|copy|content|writing|write|style|tone|voice|brand|blog|posts?|seo|wording|words|claims?|naming|competitors?|pricing|prices?|never|hard rules|editorial|guidelines?)\b/i;
const strip = (s) => s
    .replace(/\*\*|__/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");
/** Splits text into sentences, keeping quoted text together. */
function sentencesOf(text) {
    const out = [];
    for (const block of text.split(/\n\s*\n|\n(?=\s*[-*]\s|\s*\d+\.\s)/)) {
        const flat = block.replace(/^\s*[-*]\s+|^\s*\d+\.\s+/gm, "").replace(/\s*\n\s*/g, " ").trim();
        if (!flat)
            continue;
        let buf = "";
        let inQuote = false;
        for (let i = 0; i < flat.length; i++) {
            const c = flat[i];
            buf += c;
            if (c === '"')
                inQuote = !inQuote;
            // A sentence can end inside bold or italics: "**Don't write prices.** Say …".
            const close = /^[*_]*(?=\s|$)/.exec(flat.slice(i + 1));
            if (!inQuote && /[.!?;]/.test(c) && close && !/\b(e\.g|i\.e|etc|vs|incl)\.$/i.test(buf)) {
                buf += close[0];
                i += close[0].length;
                out.push(buf.trim());
                buf = "";
            }
        }
        if (buf.trim())
            out.push(buf.trim());
    }
    return out;
}
const NEG = /\b(never|don't|do not|no|not|avoid|banned|forbidden|must not|mustn't|shouldn't|should not)\b/i;
const ALLOW = /\b(is fine|are fine|is ok|are ok|is okay|allowed|welcome|exception)\b/i;
const VERBS = /^(mention|name|say|use|write|include|cite|recommend|list|promise)\b/i;
/** Items of a comma / "or" / "and" list, without trailing parentheses. */
function listItems(s) {
    return s
        .replace(/\([^)]*\)/g, " ")
        .split(/,|\bor\b|\band\b|\bnor\b|\//)
        .map((x) => x.trim().replace(/^["']|["']$/g, "").replace(/[.:;]+$/, "").trim())
        .filter(Boolean);
}
const isName = (s) => /^[A-Z0-9][\w.'-]*(?:\s+[A-Z0-9][\w.'-]*){0,3}$/.test(s) || /^[a-z0-9-]+\.[a-z]{2,}$/i.test(s);
function pushTerm(out, term, when, source, rule) {
    const t = term.trim().replace(/\s+/g, " ");
    if (t.length < 2 || t.length > 60)
        return;
    if (/^(the|a|an|any|this|that|it|them|they|one|ones|anything|everything)$/i.test(t))
        return;
    // "unfollow" and "unfollows" are one rule: the pattern of either already matches the other.
    const existing = out.find((b) => b.term.toLowerCase() === t.toLowerCase() || fullMatch(termPattern(b.term), t) || fullMatch(termPattern(t), b.term));
    if (existing) {
        if (when === "always")
            existing.when = "always";
        return;
    }
    out.push({ term: t, when, source, rule: rule.slice(0, 300) });
}
/** Banned terms, the fixed-price rule and required wording from one rules file. */
export function extractRules(path, content) {
    const banned = [];
    const requiredPhrases = [];
    let noFixedPrices = null;
    // 1. A banned-copy grep anywhere in the file (often under "Build and check"): grep -E "a|b|c" … must print nothing.
    for (const line of content.split("\n")) {
        if (!/\bgrep\b/.test(line) || !/\b(banned|forbidden|must print nothing|should print nothing|must be empty|never)\b/i.test(line))
            continue;
        for (const m of line.matchAll(/["']([^"']*\|[^"']*)["']/g)) {
            for (const part of m[1].split("|")) {
                const term = part.replace(/\\b|\\s\+?|\\/g, (x) => (x.startsWith("\\s") ? " " : "")).trim();
                if (term && !/[()[\]{}^$*+?]/.test(term))
                    pushTerm(banned, term, "always", path, strip(line.trim()));
            }
        }
    }
    // 2. Required wording: a quoted sentence set in bold after "claim", "line", "wording" or "use exactly".
    for (const m of content.matchAll(/(?:claim|line|wording|phrase|tagline|sentence|say|use(?: exactly)?)\s*:?\s*\*\*\s*["“]([^"”]{12,240})["”]\s*\*\*/gi)) {
        if (!requiredPhrases.some((r) => r.phrase === m[1]))
            requiredPhrases.push({ phrase: m[1].trim(), source: path });
    }
    // Code blocks are examples, not rules: their quoted strings are props and values, not banned copy.
    const prose = content.replace(/```[\s\S]*?```/g, "\n");
    for (const sec of sections(prose)) {
        if (TECHNICAL.test(sec.heading) && !CONTENT.test(sec.heading.replace(TECHNICAL, "")))
            continue;
        for (const raw of sentencesOf(sec.text)) {
            const s = strip(raw);
            if (s.length > 1200)
                continue;
            // The same sentence without inline code, for the quoted-phrase rule.
            const plain = strip(raw.replace(/`[^`]*`/g, " "));
            // 3. "Never A, B, C or D." with nothing but names after it.
            const bare = /^(?:and\s+)?never\s+(.+?)[.;]?$/i.exec(s);
            if (bare && !VERBS.test(bare[1])) {
                const items = listItems(bare[1]);
                if (items.length && items.every(isName))
                    for (const it of items)
                        pushTerm(banned, it, "always", path, s);
            }
            // 4. "Never mention / name / say X, Y or Z": single words, names and quoted phrases.
            for (const m of s.matchAll(/\b(?:never|don't|do not|must not|avoid)\s+(?:mention(?:ing)?|nam(?:e|ing)|say(?:ing)?|us(?:e|ing)|writ(?:e|ing)|includ(?:e|ing)|promis(?:e|ing))\s+((?:[^.;:]|[.:](?=\S))+)/gi)) {
                // Quoted phrases are taken by rule 5; domains in brackets ("The Ick (theick.io)") are banned too.
                for (const d of m[1].matchAll(/\(([^)]*)\)/g))
                    for (const dom of d[1].matchAll(/\b[a-z0-9-]+\.[a-z]{2,}\b/gi))
                        pushTerm(banned, dom[0], "always", path, s);
                // A quoted object is rule 5's. What follows a dash, "not about", "except" or "unless" is context, not more bans.
                if (/^["“]/.test(m[1].trimStart()))
                    continue;
                const object = m[1].split(/\s[—–-]\s|\b(?:not about|except|unless|instead|other than|apart from)\b/i)[0] ?? "";
                const body = object.replace(/\([^)]*\)/g, " ").replace(/"[^"]*"|“[^”]*”/g, " ");
                const items = listItems(body).filter((it) => !/^(the|a|an|any|it|them|either|too|also|copy|text|words?|this|that)$/i.test(it));
                // Only a clean list of words or names: "an exact ml amount or shape" is a description, not two banned words.
                const clean = items.every((it) => /^[a-z][\w-]*$/i.test(it) || (isName(it) && it.split(" ").length <= 3));
                if (clean)
                    for (const it of items)
                        pushTerm(banned, it, "always", path, s);
            }
            // 5. Quoted phrases after a negation in the same sentence: no "100% free", never write ("x", "y").
            // The negation has to be close before the quote (a long spec sentence that says "no" somewhere is not a ban).
            if (plain.length <= 400 && !ALLOW.test(plain.split('"')[0])) {
                let pos = 0;
                for (const m of plain.matchAll(/"([^"]{2,80})"/g)) {
                    const before = plain.slice(pos, m.index);
                    const negated = NEG.test(plain.slice(Math.max(0, (m.index ?? 0) - 60), m.index));
                    if (negated && !ALLOW.test(before) && !/^[A-Z][^"]{30,}[.!?]$/.test(m[1]))
                        pushTerm(banned, m[1], "always", path, s);
                    pos = (m.index ?? 0) + m[0].length;
                }
            }
            // 6. Products allowed only on a page about them: "**X** and **Y** only on a page that compares directly against them".
            const only = /^(.+?)\s+only\s+(?:on|in)\s+(?:a\s+|the\s+)?(?:pages?|posts?|articles?)\s+(?:that|which|about)\b/i.exec(s);
            if (only) {
                const names = listItems(only[1].replace(/^.*?:\s*/, ""))
                    .map((x) => x.replace(/\s*\([^)]*\)/, ""))
                    .filter(isName);
                const domains = [...only[1].matchAll(/\(([a-z0-9-]+\.[a-z]{2,})\)/gi)].map((d) => d[1]);
                for (const n of [...names, ...domains])
                    pushTerm(banned, n, "unless_topic", path, s);
            }
            // 7. No fixed prices.
            if (!noFixedPrices &&
                (/\b(never|don't|do not|no|avoid)\b[^.]{0,60}\b(fixed|specific|hard-?coded|exact|static)\s+prices?\b/i.test(s) ||
                    /\bprices?\s+(?:are|is)\s+regional\b/i.test(s) ||
                    /\b(never|don't|do not)\s+(?:write|put|include|state|quote|mention)\s+[^.]{0,40}\bprices?\s+(?:in|into|on)\s+(?:blog\s+)?(?:posts?|articles?|copy|content|pages?)\b/i.test(s))) {
                noFixedPrices = { source: path, rule: s.slice(0, 300) };
            }
        }
    }
    return { banned, noFixedPrices, requiredPhrases };
}
/** The content-related sections of a rules file, for the writer's prompt. */
export function rulesExcerpt(content, max = 5000) {
    if (content.length <= max)
        return content.trim();
    const picked = [];
    let size = 0;
    for (const sec of sections(content)) {
        const technical = TECHNICAL.test(sec.heading) && !CONTENT.test(sec.heading.replace(TECHNICAL, ""));
        if (technical || !CONTENT.test(`${sec.heading} ${sec.text}`))
            continue;
        const block = `${sec.heading ? `## ${sec.heading}\n` : ""}${sec.text.trim()}\n`;
        if (size + block.length > max) {
            if (!picked.length)
                picked.push(block.slice(0, max));
            break;
        }
        picked.push(block);
        size += block.length;
    }
    return picked.join("\n").trim();
}
/** Combines the rules of every file that was read. */
export function buildRepoRules(repo, files, now = new Date()) {
    const banned = [];
    const requiredPhrases = [];
    let noFixedPrices = null;
    const excerpts = [];
    const per = Math.max(1500, Math.floor(6000 / Math.max(1, files.length)));
    for (const f of files) {
        const r = extractRules(f.path, f.content);
        for (const b of r.banned)
            pushTerm(banned, b.term, b.when, b.source, b.rule);
        for (const p of r.requiredPhrases)
            if (!requiredPhrases.some((x) => x.phrase === p.phrase))
                requiredPhrases.push(p);
        noFixedPrices ??= r.noFixedPrices;
        const ex = rulesExcerpt(f.content, per);
        if (ex)
            excerpts.push(`From ${f.path}:\n${ex}`);
    }
    return { files: files.map((f) => f.path), banned, noFixedPrices, requiredPhrases, excerpt: excerpts.join("\n\n").slice(0, 6500), repo, fetchedAt: now.toISOString() };
}
function fullMatch(re, s) {
    re.lastIndex = 0;
    const m = re.exec(s);
    return Boolean(m && m.index === 0 && m[0].length === s.length);
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Regex for a banned term: case-insensitive, whole words, plural and verb endings of a single word included. */
export function termPattern(term) {
    const words = term.trim().split(/\s+/).map(escapeRe);
    if (words.length === 1 && /^[A-Za-z]{4,}$/.test(term)) {
        const stem = term.replace(/(es|s)$/i, "");
        return new RegExp(`(?<![\\w-])${escapeRe(stem)}(?:s|es|ed|ing|er|ers)?(?![\\w-])`, "gi");
    }
    return new RegExp(`(?<![\\w-])${words.join("[\\s-]+")}(?![\\w-])`, "gi");
}
// A price ends on a digit: "$29." at the end of a sentence is "$29".
const PRICE = /(?:[$€£¥₹]\s?\d(?:[\d.,]*\d)?|\b\d(?:[\d.,]*\d)?\s?(?:USD|EUR|GBP|dollars|euros)\b|\b(?:USD|EUR|GBP)\s?\d(?:[\d.,]*\d)?)/g;
function contextOf(text, index) {
    const start = Math.max(text.lastIndexOf("\n", index), text.lastIndexOf(". ", index) + 1, index - 140, 0);
    let end = text.indexOf("\n", index);
    if (end === -1 || end - index > 160)
        end = Math.min(text.length, index + 160);
    return text.slice(start, end).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}
/**
 * Checks a draft (title, description, body) against the repository's rules. A term allowed only on a
 * page about that product is allowed when the post's title names it.
 */
export function checkDraftAgainstRules(text, rules, opts = {}) {
    const out = [];
    const title = opts.title ?? "";
    // Link targets are not copy: a URL that contains a word is not the word on the page.
    const copy = text.replace(/\]\([^)]*\)/g, "]").replace(/\b(href|src)="[^"]*"/g, "");
    const hits = [];
    for (const b of rules.banned) {
        const re = termPattern(b.term);
        if (b.when === "unless_topic" && termPattern(b.term).test(title))
            continue;
        const m = re.exec(copy);
        if (m && !hits.some((h) => h.at === m.index))
            hits.push({ kind: "banned_term", found: m[0], context: contextOf(copy, m.index), source: b.source, rule: b.rule, at: m.index });
    }
    for (const { at: _at, ...h } of hits.sort((a, b) => a.at - b.at)) {
        void _at;
        out.push(h);
    }
    if (rules.noFixedPrices) {
        const seen = new Set();
        for (const m of copy.matchAll(PRICE)) {
            if (seen.has(m[0]) || seen.size >= 5)
                continue;
            seen.add(m[0]);
            out.push({ kind: "fixed_price", found: m[0].trim(), context: contextOf(copy, m.index ?? 0), source: rules.noFixedPrices.source, rule: rules.noFixedPrices.rule });
        }
    }
    return out;
}
/** One line per violation, for an error message or a PR body. */
export function describeViolations(v, repo) {
    return v
        .map((x) => x.kind === "fixed_price"
        ? `"${x.found}" is a fixed price, and ${x.source} in ${repo} says not to write fixed prices into copy (in: "${x.context}").`
        : `"${x.found}" is not allowed by ${x.source} in ${repo} (in: "${x.context}").`)
        .join(" ");
}
/** The block given to the writer: the rules excerpt plus the exact lists the check enforces. */
export function rulesForWriter(rules, title) {
    const always = rules.banned.filter((b) => b.when === "always" || !termPattern(b.term).test(title)).map((b) => b.term);
    const lines = [`The site's repository (${rules.repo}) has its own content rules. Follow them; they override anything else here.`];
    if (always.length)
        lines.push(`Never write these words or names anywhere in the page: ${always.map((t) => `"${t}"`).join(", ")}.`);
    if (rules.noFixedPrices)
        lines.push("Never write a fixed price or currency amount. Point readers to the pricing page instead.");
    for (const p of rules.requiredPhrases)
        lines.push(`When the page talks about this topic, use exactly: "${p.phrase}"`);
    if (rules.excerpt)
        lines.push(`Rules as written in the repository:\n${rules.excerpt}`);
    return lines.join("\n");
}
