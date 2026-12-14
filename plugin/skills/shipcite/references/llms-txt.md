# llms.txt

llms.txt is a short Markdown file at the root of a site that tells AI tools what the site is and which pages matter. It is optional: Google ignores it and no major AI search engine has said it requires one. It is cheap to publish and some AI tools and coding agents read it. Say this plainly if the user expects it to change rankings.

## Steps

1. **Generate it:**

   ```bash
   shipcite llms-txt example.com --max 24
   ```

   It reads the homepage and the sitemap, ranks pages so pricing, product, comparison and docs pages come before deep blog archives, and uses each page's own title and meta description (no AI-written summaries). `--max` sets how many pages to list (default 24, up to 100). `--out path` writes the file. `--json` gives the pages and sections.

2. **Review it with the user.** The `>` summary must say in one or two sentences what the product is and who it is for (tighten marketing copy with facts from the site). Remove pages that should not be there (thank-you pages, logins, near-duplicates); add the ones an evaluator needs (pricing, main features, comparisons, docs, the best guides) with their real titles. If no sitemap was found, build the list from the site's navigation and suggest publishing `/sitemap.xml`.

3. **Put it where the site serves it at `/llms.txt`**, after a yes: `public/llms.txt` (Next.js, Astro, Vite, Remix), `static/llms.txt` (SvelteKit, Hugo), the root of the published folder (Jekyll, plain static sites), or a file upload or SEO plugin (WordPress, Webflow, Shopify).

4. **Check it** after deploy: `curl -s https://example.com/llms.txt | head` should print Markdown, not an HTML page.
