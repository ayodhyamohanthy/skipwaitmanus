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

- `SEARCH-company-typos`: done — Claude Code · db76 (took over from GPT-6.1 Sol · 0c9c after its claim went quiet) — 2026-12-11 — branch `agent/queue/search-company-typos`
- Built: `shared/companyTypos.ts` (banded optimal-string-alignment matcher over directory names and aliases, joined/split words, a typo inside a prefix for 5+ characters, a character-mask prefilter; about 2 ms warm on 50,000 names, timing test under 20 ms), `searchCompaniesForgiving` in `server/companySearch.ts` (runs only when the existing match finds nothing; a failing lookup answers as before with one closed-code report, D-499), additive `correctedQuery`/`suggestions` on `/api/companies/search` (forgiving unless `exact=1`) and on `/api/search` when the caller asks with `typos=1` (only when no company, no job and no job-title word matched), the public MCP `search_referrals` (`showingResultsFor`, `searchedFor`, `didYouMean` with request pages), and `client/src/pages/explore/SearchCorrection.tsx` on `/explore` ("Showing results for X. Search instead for “Y”" re-asks with `exact=1`; "Did you mean" links to company pages; `role="status"`; Clarity names only: corrected, declined, suggested, picked). The goal discovery page keeps uncorrected search.
- A clear winner is one whose score beats every other candidate, or a whole-name match whose only rival is a longer name starting with it ("infosis" → Infosys over Infosys BPM). A typo never invents a company: only listed companies are offered; the worldwide D-423 lookup keeps its own matching.
- Proof: 17 matcher, 14 forgiving-search, route and MCP tests; 3 Explore tests (correction line, "Search instead" sends `exact=1`, "Did you mean" links); captures at 1280 and 390 from a local production build: "wiprp" corrected to Wipro, after "Search instead", and "neutrino" (Neutrinos, a real match, no line). The 5-company local directory has no ambiguous typo, so the "Did you mean" capture renders a stubbed `suggestions` field on the real server answer; the server side of that case is proven by route tests. No page errors, no horizontal overflow at either width.
- Review the decline rate (`journey_company_typo_declined` ÷ `journey_company_typo_corrected`) 14 days after release; tighten the thresholds if it is over 30%.
- Goal: forgive a clear company-name typo without inventing a company, while keeping the correction visible and undoable.
- Gauge: intent 2 · win 2 · trust 2 · return 1 = 7/8 (return: forgiving search helps the next visit, but nothing new brings the person back)
- Agent: read 2 · act 2 = 4/4 (`typos=1`/`exact=1` and the MCP fields give an agent the same correction, undo and choices as a person)
- Human: a seeker typing fast on a phone fears "SkipWait doesn't have my company"; error tolerance and recovery (Nielsen heuristic 9), shown and undoable in one tap, never silent.
