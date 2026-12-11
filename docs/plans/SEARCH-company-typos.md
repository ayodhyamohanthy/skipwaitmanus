# Company name typos: autocorrect and "Did you mean" (D-498)

**Owner, Dec 9 2026:** "company autocorrection should be there if users misspell company names".

## The person's moment

- A seeker types the company they want a referral at, fast, on a phone keyboard. Examples: "infosis", "goggle", "neutrino", "accentur", "micosoft".
- Today a typo returns nothing. Company search matches only on a name prefix, an alias or the name containing the query (`server/companySearch.ts:17-24`; the universal search's company part is the same in `server/search.ts:73-75`). There is no typo tolerance anywhere (no edit-distance or similarity code in `server/`, `shared/` or `client/src/`).
- What the seeker then believes: "SkipWait doesn't have my company." That ends the journey within 30 seconds, the opposite of the magic gauge.
- **Principle:** error tolerance and recovery (Nielsen heuristic 9; the long-standing "Showing results for … / Search instead for …" web-search pattern). The person keeps control: the correction is shown and can be undone with one tap, never forced silently.

## What to build: `SEARCH-company-typos` (Tier 2)

**Owns:**
- `server/companySearch.ts`
- new `shared/companyTypos.ts` (pure matcher and contract fields) and its test
- `server/search.ts` (the company part only)
- `server/searchRoutes.ts`
- `server/companyDirectoryRoutes.ts` (the `/api/companies/search` handler only)
- `shared/search.ts` (additive response fields only)
- `client/src/pages/explore/universalSearch.ts`
- `client/src/pages/explore/useCompanySearch.ts`
- the explore search result component that renders the line
- tests beside each
- this packet

1. **Matcher**, a pure function in `shared/companyTypos.ts`:
   - It runs over the same directory names and aliases as today, normalised by `normalizeCompanyName`.
   - It scores by optimal-string-alignment (Damerau) distance, so swapped letters count once:
     - no correction under 4 characters;
     - distance at most 1 for 4-6 characters, at most 2 for 7 or more.
   - It also tries joined and split words ("goneutrinos" to "go neutrinos", "pay pal" to "paypal"), and a typed prefix with a typo ("accentur" to Accenture).
   - It runs **only when** the existing prefix, alias and contains match finds no company, so an exact or real match always wins. For example "Meta" never becomes "Beta".
   - Ties break by directory sort order, then name. Prefilter by length bucket and first letter or bigram, so a directory of 50,000 names answers in under 20 ms (add a timing test).
2. **Response fields (additive, so old clients are unaffected):**
   - `correctedQuery`: the company name, when exactly one candidate is clearly best (best distance beats the next by at least 1).
   - `suggestions`: up to 3 names, when it is not clear.
   - Apply this to `/api/companies/search`, the company part of `/api/search`, and the public MCP `search_referrals` (it reads the same search), so agents get the same help (D-443).
3. **Screen:**
   - **Clear winner:** show that company's results with one line above them: "Showing results for **Infosys**. Search instead for "infosis"". The second part is a link that re-runs the search with `exact=1` and no correction.
   - **Unclear:** show "Did you mean: Infosys · Infosys BPM · Infor?". Each is a link to that company. The existing honest empty state stays below it.
   - **Nothing close:** unchanged. The worldwide company lookup and the D-363 "Request now · goes to <Company> employees as they join" path still apply.
   - Works with keyboard and screen readers: the line is announced with `role="status"`. It must also work at 390 px.
4. **Worldwide companies** not in the directory: the D-423 lookup keeps its own matching. This row does not guess at companies we have never listed. A typo never invents a company or a domain (D-086).
5. **Analytics:** consent-gated counts of correction shown, accepted (the person stayed) and declined ("Search instead"). No query text is stored. Review the decline rate after 14 days; if over 30%, tighten the thresholds.
6. **Proof:**
   - Unit tests for every edit type, the thresholds, exact-match precedence, ties, and the "Search instead" bypass.
   - Route tests for the additive fields.
   - Captures at 1280 and 390 of "infosis" (corrected), an ambiguous typo (suggestions) and "neutrino" (Neutrinos).

No schema, migration, money or sign-in change. No new dependency: the distance function is about 30 lines.

Gauge to write in the PR:
- intent: the company they meant
- win: results instead of nothing
- trust: the correction is shown and undoable
- return: search that forgives typos is the one people come back to

## Status

- `SEARCH-company-typos`: in progress — GPT-6.1 Sol · 0c9c — 2026-12-11 — branch `agent/queue/search-company-typos`
- Goal: forgive a clear company-name typo without inventing a company, while keeping the correction visible and undoable.
- Gauge: intent pending · win pending · trust pending · return pending = pending/8
- Agent: read pending · act pending = pending/4
