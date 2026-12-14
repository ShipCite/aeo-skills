# Pages that win buyer questions

AI answers to "X vs Y", "alternatives to X", "best X for <team>" and "does X work with Y" lean on pages built for exactly that question. When a competitor has the page and you do not, the answer is written from their side. `shipcite gaps` shows which of these page types competitors have; the answers in `.shipcite/runs/` show which ones the engines actually cite.

Write these pages the way `references/write-post.md` writes posts: in the repository's own format, checked before they ship. A page type the site has never published (no `/vs/` folder yet) needs a route or a template first: find how similar pages are built (a docs page, a landing page) and propose the smallest addition; ask before adding a new route.

## Comparison page ("Relaydesk vs Hubdesk")

- **Title and H1 name both products**: "Relaydesk vs Hubdesk: which help desk fits a small SaaS team?"
- **Answer first.** Two or three sentences: who each product suits, without hedging. "Hubdesk suits large teams that need complex routing; Relaydesk suits small teams that support customers in Slack."
- **A table of facts** buyers compare: price (as text, with the plan names), what the entry plan includes, the integrations that matter, setup time, support. Every competitor fact comes from the competitor's own public page, linked, with the date it was checked. A fact you could not confirm says "not published", never a guess.
- **Where the competitor is stronger, say so.** Pages that only praise the author are ignored by people and discounted by AI answers. An honest "choose Hubdesk if…" section is what makes the rest credible.
- **Who should switch, and how**: migration steps, what carries over, how long it takes.
- **FAQ** of the real questions in the answers ("Is Relaydesk cheaper than Hubdesk?"), if the site's pages use FAQs.
- No logos of the competitor, no disparaging adjectives, nothing about their customers or funding.

If a competitor already has a page comparing itself with this product (`gaps` lists them under "Competitor pages about you"), write this product's version first: that question is already being answered from the other side.

## Alternatives page ("Hubdesk alternatives")

- For buyers leaving a competitor. Title: "The best Hubdesk alternatives for <the audience>".
- Open with why people look for alternatives, from public evidence (pricing changes, missing features), never invented complaints.
- List 4 to 7 real options including this product, each with who it suits and its price as text. Putting the product first is fine; pretending the others are bad is not.
- A comparison table across the options, then the switching guide for this product.

## Use case or industry page ("Help desk for B2B SaaS")

- The H1 names the audience and the job. The first paragraph says how this product does that job, specifically.
- The workflows that audience runs, each with the feature that does it, one named customer from that audience if the site has one (with a real number only if the site publishes it).

## Integration page ("Relaydesk + Slack")

- What the integration does in one sentence, what syncs in which direction, setup steps, the plans that include it. Link to the docs.

## Every page

- The product name, the category words buyers use and the price as text appear in the server HTML.
- Link it from the pages buyers already visit (pricing, the product page, related posts) and add it to the sitemap if the site lists pages by hand.
- Record it in `.shipcite/changes.json` once it is live.

Competitor names belong only on these pages. If the repository's rules limit where competitors may be named (`shipcite repo-post detect` lists them), follow them: a name allowed "only on a page about it" passes the check when the page's title names it.
