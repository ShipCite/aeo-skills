# Write a post like this repository's

A post only helps if the site renders it. Most AI-written posts fail there: wrong folder, wrong format, missing frontmatter fields, a made-up image path, a word the team banned. Read how the repository already publishes posts, write the new one in that exact shape, and check it before anything is committed.

## Rules

- Never invent facts: no made-up statistics, customer names, quotes, prices, ratings or dates. A fact you cannot source from the repository, the live site or the user gets a `[verify: what to check]` marker, and the check refuses to pass until it is resolved.
- Never reference a file that does not exist (images, components, other posts).
- Write the post file only. Do not touch the site's code, config or other posts unless the user asks.

## Steps

1. **Read the repository's convention** from its root:

   ```bash
   shipcite repo-post detect .
   ```

   It prints the folder new posts go in, the format and file naming, the post to copy (and a second one), the post type and where it is defined, every field in order, the public URL pattern, the repository's content rules (banned words and names, no fixed prices, required wording) and the existing posts with their URLs. `--lang de` picks another language folder.

   If it finds no posts, stop and ask the user where posts live and how the site renders them. Do not guess a folder.

2. **Read the sources it names, in full:** the template post, the second sample, the post type file (limits written in its comments, such as "at most 60 characters", are rules), and the rules files. Note the voice, the length, the heading pattern, how links and images are written, and how dates and tags look.

3. **Settle the topic.** Use the user's topic, a question the site loses in `.shipcite/runs/<run>/report.md`, or a search from `shipcite gsc`. Compare it with the existing posts: if one already covers it, propose updating that post instead of writing a near-duplicate.

4. **Write the post** in the template's shape:
   - same folder, file naming (`<slug>.md`, `<slug>/index.mdx`, `YYYY-MM-DD-<slug>.md`, `<slug>.ts`), fields in the same order with the same quoting, today's date where the template has a date, tags or categories that already exist in other posts;
   - for a data module (`.ts`, `.js`, `.json`), the same export shape and type annotation as the template;
   - the body in the template's format (Markdown or HTML), without repeating the title as an H1 if the template does not;
   - an image only if the template's pattern can be followed with files that exist (a shared category image, for example); otherwise leave the field out if it is optional, or ask.

   Write it to be cited:
   - answer the title's question in the first two sentences, plainly, then explain;
   - one idea per section, with headings phrased the way people ask;
   - specific, checkable statements with the product and category named, not "our solution";
   - a comparison table or numbered steps where the topic is a choice or a process;
   - when the post answers a question the site loses, cover what the cited pages covered (from step 3 of the loop) and what they missed;
   - an FAQ only if the template has one (in its own field if the type has one);
   - two to four links to related existing posts, using the URLs from step 1, and one link to the product page that fits.

5. **Check it** and fix until it passes:

   ```bash
   shipcite repo-post check path/to/new-post.md
   ```

   It fails on a banned word or name (a name allowed "only on a page about it" passes when the title names it), a fixed price when the rules forbid them, fields the template has that the post lacks (or adds), the wrong folder or extension, and any `[verify: …]` marker left in. Resolve markers with the user or remove the claim.

6. **Hand it over.** Show the file and a one-line summary. If the repository has a cheap content check (a type check, a lint for content, a build of that page), offer to run it. When the user says yes, create a branch `post/<slug>`, commit only the new file, and open a pull request with `gh pr create` that says what the post targets and which rules files were checked. Mention anything the repository's instructions ask for around a new post that is outside the repository (submitting the URL to a search engine, sharing it).
