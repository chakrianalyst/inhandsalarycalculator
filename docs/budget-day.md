# Budget day checklist

The Union Budget is presented on 1 February. Searches for new tax slabs and "how much will I save" peak that day and the
week after. The goal is to publish correct figures the same day.

Every income-tax rule the site uses lives in one place: `YEARS` in `assets/tax.js`. Each tax year is one entry with:
- slabs, rebate limits, surcharge and cess
- standard deductions and deduction caps
- the HRA metro list

The site uses `CURRENT`.

## On Budget day (1 February)

1. **Read the announcements.** Use the Budget speech, the Finance Bill and the PIB summary. Write down only what changes
   for salaried individuals: slabs, the section 87A limit, standard deductions, the 80C, 80D and NPS limits, surcharge
   and cess. Rumours and news previews don't count.
2. **Add the new year to `YEARS`.** Copy the last entry, give it the new key (for example `'2027-28'`) and label
   (`'FY 2027-28'`), and change only what the Budget changed. Add a comment naming the source. Leave `CURRENT` as it is:
   salaries are still taxed under the old year until 31 March.
   - If the Budget changes how a rule works, not just a number (a new kind of rebate, or relief calculated differently),
     the engine code in `make()` needs a change too. Ask for that explicitly and add a test for it.
3. **See what changes:** `node scripts/budget-diff.js`. It prints:
   - the rules that changed, in words: check each against the announcement
   - the monthly in-hand at every CTC under both years: spot-check two of them by hand
4. **Write the Budget article.**
   - Copy `drafts/budget-tax-changes.html` to the site root as `budget-YYYY-income-tax-changes.html`.
   - Fix its canonical link.
   - Replace every `[[WRITE: …]]` with what was actually announced.

   The tables and figures fill themselves from the two years. `npm run check` fails while any placeholder is left.
5. **Link it.** Add it to the home page's featured articles in `scripts/build.js` (`ARTICLE_FEATURED`) and to the new
   regime slabs guide.
6. **Test and publish:**
   - `npm test`
   - `npm run build && npm run check`
   - `npm run test:browser`

   Then open a pull request and merge it on "merge it".
7. **After it's live:** request indexing for the new article in Search Console. Then post one Reddit or Quora answer
   that links to it.

## When the new year starts (1 April)

1. Set `CURRENT` to the new year in `assets/tax.js`. Labels update by themselves: page titles, disclaimers, the LPA
   pages and the footer all read the year from the tax engine.
2. Run `node scripts/budget-diff.js <old year> <new year>` and read the list of source lines that still name the old
   year in words. Most are history and stay (for example "Bengaluru counts as a metro from FY 2026-27"). Update the ones
   that describe the current year.
3. Write the new year's slab guide. Copy `new-tax-regime-slabs-fy-2026-27.html` to a new file named for the new year.
   Keep the old page: people still search for last year's slabs.
4. Run the tests. Article figures that no longer match the new rules fail in `tests/articles.test.js`. Update each
   article, then publish.
