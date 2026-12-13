# Search Console wins

Most sites already rank for searches they could win with one change: a page on position 8 that needs a stronger answer, a top-3 result nobody clicks because of its title, a search that deserves its own page, or two pages splitting the same search. `shipcite gsc` finds them in 28 days of Search Console data and ranks them by the clicks they could add.

The rows are the user's data: read them locally, never upload them anywhere. The extra-click numbers use an average click-through curve by position: present them as a ranking of effort, never as a forecast.

## Steps

1. **Get 28 days of rows.** Pick the first that works:
   - **A Search Console MCP server is connected:** ask it for the last 28 days with dimensions `query` and `page`, up to 5,000 rows, and save the result as JSON. Query and page together are what reveal competing pages.
   - **The export:** in Search Console, open Performance → Search results, set the date range to the last 28 days, click Export → Download CSV, unzip it and use `Queries.csv`. It has no page column, so competing pages will not show.
   - **The user's own file** from the API or another tool: a JSON array of `{ query, page, clicks, impressions, position }` or an API response with `rows[].keys` works as is; a CSV needs query, impressions and position columns.

2. **Run it:**

   ```bash
   shipcite gsc Queries.csv --brand "Acme" --domain acme.com --limit 25
   ```

   `--brand` and `--domain` leave out searches for the brand itself, except when two of the site's pages compete for them. `--json` gives every field.

3. **Report the top five** in plain words: the search, what is wrong, the page, and the change. Group the rest by kind.

4. **Make the changes** in the site's code, one at a time, after a yes:
   - **Ranks well, few clicks:** rewrite the page's title and meta description to answer the search directly (title about 50 to 60 characters, description about 140 to 160). Show before and after.
   - **Close to the top:** answer the search in the page's first paragraph, add the subtopics it is missing, and link to it from two or three related pages using words from the search.
   - **Needs its own page:** write one with `references/write-post.md`, aimed at that search.
   - **Two pages compete:** decide with the user which page should win, then merge the other into it (with a redirect) or point it there with a canonical, and link to the winner.

5. **Record** each changed page in `.shipcite/changes.json`, and measure it after two to four weeks with `references/measure.md`.
