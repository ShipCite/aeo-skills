# Did it work?

Two separate questions, measured two ways.

## Are the answers different?

AI answers can change within days of a page going live and being crawled.

1. Ask the same questions again: `shipcite ask` (the config is unchanged, so the questions are the same).
2. Compare with the run before: `shipcite compare` (the last two runs) or `shipcite compare <earlier> <later>`.
3. Report the change for the product and its main competitor in one sentence, then the questions that flipped (lost before, named now, and the reverse), from the two `report.md` files.

Answers vary from one asking to the next. On ten questions, one answer flipping is noise. Before calling a change, ask the questions that moved again (`shipcite ask --only 3,7 --samples 2`) and see whether it holds. Never present a single run's movement as a result.

## Did Google clicks go up?

Clicks take two to four weeks to settle after a change. `shipcite lift` compares the pages that changed with the pages that did not, so a seasonal dip, a Google update or a traffic spike that moves the whole site does not get credited to (or blamed on) the change.

1. Ask the user for two exports of Search Console's Performance report, **Pages** tab, for two windows of the same length: one ending the day before the change went live, one starting the day after. 28 days each is a good default. Export → Download CSV, unzip, use `Pages.csv` from each.
2. Run it with the pages from `.shipcite/changes.json`, or name them:

   ```bash
   shipcite lift --before before/Pages.csv --after after/Pages.csv
   shipcite lift --before before/Pages.csv --after after/Pages.csv --page https://acme.com/vs/hubdesk
   ```

3. Report the verdict line, what the unchanged pages did, and the changed pages' clicks against what was expected. Say when a page has too few clicks to call, and say what the numbers cannot tell: a lift on a page shows the page did better than the rest of the site, not why.

A page that did not exist before has no "expected": every click it gets is new, and the report says so.
