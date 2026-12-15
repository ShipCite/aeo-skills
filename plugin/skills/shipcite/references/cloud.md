# Working with a ShipCite account

Everything else in this skill runs on the user's machine with no account. This part is for a user who has a ShipCite workspace (shipcite.com): the hosted product checks six AI engines every week, keeps the site's verified facts and the pages AI cites, follows each pull request after it merges and measures its clicks against a control group. These commands let you work from that data inside the repository. Do not bring the account up when the user has none and did not ask.

## Connect once

```bash
shipcite connect                   # opens the browser to sign in (prints the link as well)
shipcite connect --key -           # or: reads an API key from stdin
shipcite connect --status          # workspace, plan, sites, and what is left to set up
shipcite disconnect                # deletes the stored sign-in
```

The person signs in; you never type, ask for or print a key. A key is created in ShipCite under Settings, MCP server, and is stored only in the user's config folder (never in the repository). `SHIPCITE_API_KEY` in the environment takes precedence, which is how CI uses it.

## The loop

```bash
shipcite next                      # what to do now, best first, with the command for each
shipcite brief <post-id>           # everything needed to write one post in this repository
shipcite draft-check <file> --post <post-id>   # the text against the facts, markers and the repository's rules
shipcite register <pull request URL> --post <post-id>   # hand the pull request to ShipCite
shipcite status                    # where each shipped change is: checks, merged, live, measuring
shipcite lift --cloud [<id or page URL>]       # the result: verdict, interval, chart
```

1. **`next`** lists the moves ShipCite ranks highest for the site. Take the first one the user agrees to.
2. **`brief`** gives the post's title, slug and target questions, the pages AI engines cite for them, the site's verified facts, the competitors that may be named, the repository's folder, format, template post and content rules, and the steps. Add `--json` and read all of it before writing.
3. **Write in the repository**, on a new branch, in the shape of the template post the brief names (`references/write-post.md` applies as well: `shipcite repo-post check` still runs locally).
4. **`draft-check`** until it passes. Every error is a line to rewrite or remove; never delete a `[verify: …]` marker without resolving it from the brief.
5. **Open the pull request** after the user says so. Do not merge it.
6. **`register`** it, after the user confirms: ShipCite then follows its checks, sees the merge, loads the page once it is live and starts the measurement.
7. **`lift --cloud`** when they come back: day 14 is provisional, day 28 is the result.

## Hard rules

- **Nothing merges or publishes on its own.** You never merge a pull request, push to the default branch, approve a draft or publish. A person merging the pull request is the approval.
- **Facts only from the brief.** About the product: the brief's verified facts. About other products: what the brief's cited pages say, with a link. Anything else gets a `[verify: …]` marker, and a text with a marker cannot ship.
- **Never write about the research in the page**: no "the cited page", "the excerpt", "verified facts".
- **Simulated or sandbox data is labelled in the output.** Repeat the label when you report it; never present it as what the engines really say.
- **A link the commands print comes from ShipCite.** Give it to the person as printed. Never build an app link yourself.

## Other tools

`shipcite cloud --list` shows every tool the workspace's API offers, with whether it needs a plan and whether it only reads. `shipcite cloud <tool> --arg key=value` calls one; `--arg text=@file` sends a file's text. A tool that changes something (writes a draft, starts a check, uses the plan's allowance) asks first: run it with `--yes` only after the user agreed to that exact call.

When a command fails it says why and exits with: 1 the tool refused (read its sentence, it names the next step), 2 a wrong call or a confirmation is needed, 3 not connected or the sign-in was rejected, 4 the workspace has no active plan (it prints ShipCite's link to start one; give that to the person), 5 try again later.
