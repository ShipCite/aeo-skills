---
name: gsc-opportunities
description: Finds the Google searches one change away from more clicks in a site's Search Console data, ranked by extra clicks, then makes the change in the site's code. Four kinds - pages ranking 4 to 20 (close to the top), results that rank but get skipped (title and description), searches that need their own page, and searches where two of the site's pages compete. Reads the Search Console Performance export (Queries.csv) or rows from the API. Use when someone asks how to get more clicks or traffic from Google, what to fix or write next for SEO, or to analyse a Search Console export. No API keys.
license: MIT
---

# Search Console opportunities

Most sites already rank for searches they could win with one change: a page on position 8 that needs a stronger answer, a top-3 result nobody clicks because of its title, a search that deserves its own page, or two pages splitting the same search. This skill finds them in 28 days of Search Console data and ranks them by the clicks they could add.

## Rules

- The rows are the user's data: read them locally, never upload them anywhere.
- The extra-click numbers use an average click-through curve by position. Present them as a ranking of effort, never as a forecast or a promise.
- Ask before editing any file, and never deploy anything.

## Steps

1. **Get 28 days of rows.** Pick the first that works:
   - **A Search Console MCP server is connected:** ask it for the last 28 days with dimensions `query` and `page`, up to 5,000 rows, and save the result as JSON. Query and page together are what reveal competing pages.
   - **The export:** in Search Console, open Performance → Search results, set the date range to the last 28 days, click Export → Download CSV, unzip it and use `Queries.csv`. It has no page column, so competing pages will not show.
   - **The user has their own file** from the API or another tool: a JSON array of `{ query, page, clicks, impressions, position }` or an API response with `rows[].keys` works as is; a CSV needs query, impressions and position columns.

2. **Run it** with the script in this skill's folder (Node 18+, no install):

   ```bash
   node "<this skill's base directory>/scripts/gsc-opportunities.mjs" Queries.csv --brand "Acme" --domain acme.com --limit 25
   ```

   `--brand` and `--domain` leave out searches for the brand itself (people looking for you find you anyway), except when two of your pages compete for them. `--json` gives every field. Outside Claude Code: `npx -y shipcite gsc Queries.csv`.

3. **Report the top five** in plain words: the search, what is wrong, the page, and the change. Group the rest by kind.

4. **Make the changes** in the site's code when you are in its repository and the user agrees, one opportunity at a time:
   - **Ranks well, few clicks:** find where the page's title and meta description are set and rewrite both to answer the search directly (title about 50 to 60 characters, description about 140 to 160). Show before and after.
   - **Close to the top:** open the page and strengthen it for the search: answer it in the first paragraph, add the subtopics the page is missing, and add links to it from two or three related pages using words from the search.
   - **Needs its own page:** write one with the `write-post` skill, aimed at that search.
   - **Two pages compete:** decide with the user which page should win, then merge the other into it (with a redirect) or point it there with a canonical, and link to the winner.

5. **Measure.** Changes take two to four weeks to show in Search Console. Suggest exporting the same 28-day window again then and comparing the same searches.

## Related

- `write-post` writes the new pages this finds, in the repository's own format.
- `ai-crawler-check` checks the same site for AI search.

[ShipCite](https://shipcite.com/?utm_source=github&utm_medium=skill&utm_campaign=gsc-opportunities) connects to Search Console, finds these every week, ships the fixes as pull requests and proves the lift against a control group of pages you did not change.
