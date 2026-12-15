# Internal links

Pages get found, crawled and ranked through the links that point at them. `shipcite links` builds the site's internal link graph from the same pages `shipcite audit` reads and reports what is wrong with it.

```bash
shipcite links                     # the graph of the repository in the current folder
shipcite links --suggest           # plus where a link could be added
shipcite links --page /pricing     # one page: who links to it, with which words, and suggestions
shipcite links --url http://localhost:3000 --suggest   # from the HTML a running server returns
```

Run it when the user asks about internal linking, orphan pages or site structure, and after adding a batch of pages. `--json` gives every list in full.

## Reading it

- **Orphans**: indexable pages no page links to (the home page is left out). A crawler only finds them through the sitemap, and they inherit no weight. Each needs at least one link from a page on the same subject, or it should not exist.
- **More than 3 clicks from the home page**: pages a crawler reaches late and visits rarely. Link them from a hub (the blog index, a category or feature page).
- **Fewer than 2 inbound links**: listed with pricing, product, feature, comparison, alternatives and integration pages first, because those are the pages that earn money.
- **Broken internal links**: with the file and line of the link. Fix these first; they are also `links.broken` failures in the audit.
- **Anchor text**: the words other pages use for each target. A page linked only as "here" or "learn more", or by one identical phrase from every page, tells engines little about itself.

Read from source alone, a site that builds links at run time (from a CMS, Markdown rendered in the browser, data fetched per request) cannot be read in full. The report then says "Possible orphans" instead of "Orphans", names the files and lines where those links are built ("Built at:"), and inbound counts are lower bounds. Do not tell the user a page is an orphan on that evidence: run it with `--url` against their dev server, or on a build folder, first. Never build the site yourself.

## Adding links from the suggestions

`--suggest` uses rules, not a model: it finds pages whose text already names another page (its title, its H1, or the words of its slug) without linking to it, and prints the sentence, the file and line, and the words to turn into the link.

```text
to /blog/cold-water-shock
  from /blog/reading-a-tide-table  src/pages/blog/reading-a-tide-table.md:16
    "If the sea is under twelve degrees, read about cold water shock before you get in."
    anchor: "cold water shock"
```

Apply them like an editor, not like a script:

1. **Read the sentence in its file first.** Add the link only where a reader of that sentence would want the other page. A phrase that matches by coincidence ("pricing" in a sentence about someone else's pricing) is not a link.
2. **One link per paragraph**, and never two links to the same page from one page. If a paragraph already has a link, leave it.
3. **Keep the anchor descriptive and as written.** Link the words that are already there ("cold water shock"); do not rewrite the sentence around a keyword, and do not use the same anchor for one target on every page.
4. **Link from pages that already get traffic.** The suggestions are ordered by target: commercial pages first, then the pages with the fewest links pointing at them. The command does not know traffic; with Search Console data (`references/search-console.md`), prefer source pages that get clicks, and targets ranking in positions 4 to 20.
5. **Orphans and weak commercial pages first.** A pricing or comparison page with one inbound link gains more from a second than a well-linked post does from a tenth.
6. **Edit the source, not the build**, in the format the file uses (a Markdown link, the framework's link component), show the diff, and ask before writing.

Then run `shipcite links` again: the orphan or weak page should have left its list, and no new broken link should have appeared.
