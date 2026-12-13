# AI crawler access

An AI engine can only cite a page its crawler could fetch and read. `shipcite check <domain>` checks that the way the crawlers see it (robots.txt rules, HTTP status, server HTML without JavaScript), scores it 0–100 and gives a fix for every failure.

```bash
shipcite check example.com --page https://example.com/pricing --brand "Example"
```

`--page` (up to two) adds key pages to the content checks. `--brand` sets the brand name when the domain does not spell it. `--json` gives the full report.

## Reading it

- Lead with the score and the one or two things that matter most, in plain words ("Perplexity cannot read any page: robots.txt has `Disallow: /` for PerplexityBot"). Then the other failures and warnings with their fixes. Skip the passes unless asked.
- Blocking **training** crawlers (GPTBot, ClaudeBot, Google-Extended, CCBot, ...) is a legitimate choice and does not keep a site out of AI answers. Never tell the user they must allow them.
- A site may block AI search crawlers on purpose (publishers often do). Say what the block costs, then let the owner decide.
- If the homepage answers 403 or 503, a bot-protection layer (Cloudflare, a WAF, a hosting firewall) is the likely cause. The check is a plain HTTP client, so real AI crawlers may be treated differently: tell the user to check the firewall's bot settings (in Cloudflare: Security → Bots, and "Block AI bots" / "AI Scrapers and Crawlers").
- If robots.txt itself returns a 5xx, crawlers treat the whole site as blocked. That is the first fix.

## Fixing it in the repository

- **robots.txt** comes from `public/robots.txt` or `static/robots.txt`, `app/robots.ts` / `src/app/robots.ts` (Next.js), `src/pages/robots.txt.ts` or an integration in `astro.config.*` (Astro), `robotsTxtOptions` in `next-sitemap.config.js`, or a theme or SEO plugin (WordPress). Cloudflare can also inject a managed robots.txt that is not in the repository.
- The check prints a robots.txt group that lets the blocked AI search crawlers in while keeping the site's narrower Disallow rules. A crawler with its own group stops reading the `*` group, which is why the shared rules are copied in. Adapt it to the file's format (a rules array in `robots.ts`), show the diff, and edit only after a yes.
- **Content and structured data**: make the change in the page's source. One H1 that names the product, a meta description, `Organization` JSON-LD with `sameAs`, `SoftwareApplication` or `Product` JSON-LD with `offers` and a `price`, `FAQPage` for questions already visible on the page. Use real facts from the site; never invent a price, rating or review count.
- **Text missing from the server HTML** means the page renders in the browser. The fix is server rendering or static generation for that page; explain it and point to the page's route rather than rewriting the app unasked.

After the user deploys, run the check again and show what changed.
