# P0 search follow-ups: a company search lists its jobs, and "no jobs" is said honestly (D-500)

**Why.** D-500 (owner, Dec 9 2026): "users are not getting companies and jobs listed in those companies". `P0-title-search` (#2427) is live and `P0-discovered-empty-board` (#2426) is in review. Measured afterwards on real data ([`SEARCH-real-data-evidence-dec9.md`](./SEARCH-real-data-evidence-dec9.md)), these defects remain:

| Search or pick | Today | After these rows |
|---|---|---|
| coinbase | 1 job (its board holds 255) | Coinbase's own jobs, newest first |
| software engineer | 20 jobs from one company | exact titles first, several companies |
| pm | "Manager, Sales Development" | Product Manager titles |
| stripe frontend engineer | 0 | Stripe's frontend jobs |
| Microsoft, Google, Razorpay, Swiggy picked from search (with #2426) | "We couldn't reach … Try again", every visit | the honest no-jobs screen with the company's site and **Request a referral** |
| Razorpay's careers page (careers-site check) | never read: it sits behind a redirect | read through same-site redirects (its board holds 17 jobs) |

This executes D-500. It adds no decision, switch, schema, migration, money, legal or sign-in change, and it reads no new source.

## Rows, in queue order (right after `P0-title-search`)

### `P0-search-company-jobs` (Tier 2)

**Owns:**
- `server/search.ts`, `server/search.test.ts`
- `shared/jobTitleTerms.ts`, `shared/jobTitleTerms.test.ts`
- this packet

Steps:
- A search that names a directory company (its exact name or a listed other name, or the only name the typing can still become at 3+ characters with no job-title word) lists that company's own open jobs first.
- The bounded candidate read is ordered the way the ranking orders it.
- A term is a word: it starts where a title word starts; a term of one or two characters, a number and a multi-word alternative also end where a word ends. The database gets the same reading as bound `REGEXP_LIKE` patterns built only from the search's letters and digits, with #2427's `LIKE` reading as the fallback if the pattern statement fails.
- A term the title does not say may be a whole word of the company's name ("stripe frontend engineer").
- Keep #2427's exported API and tests. `/api/search` keeps its schema; `/api/jobs/results` is unchanged.
- `P0-search-500` also owns `server/search.ts`. Whichever lands second merges main and keeps both (D-314).

### `P0-discovered-none-reached` (Tier 2; depends on `P0-discovered-empty-board`)

**Owns:**
- `server/jobSources/careerBoards.ts`, `server/jobSources/careerBoards.test.ts`
- `server/jobSources/officialCareers.ts`
- `server/jobSources/careerRead.ts`, `server/jobSources/careerRead.test.ts`
- `server/jobSources/fetch.ts`
- `client/src/pages/explore/DiscoveredCompanyJobs.tsx`, `client/src/pages/explore/discoveredCompanyJobs.test.tsx`
- this packet

Steps:
- **None, not "Try again".** A tenant the provider does not host (a redirect away from the tenant's own host, a 404 or a 410) is "no board here", not a failed read. A guessed official page the site refuses (401, 403, 451) or no longer has (410) is skipped like a 404. A timeout or a 5xx still answers `degraded`.
- The `degraded` screen keeps "Try again" and also shows the company's site and **Request a referral at <Company>** (D-363), like the none screen.
- **Same-site redirects.** The guarded fetcher still follows nothing, but tells a page read where a redirect points. The career reader follows at most 3 redirects that stay on the same registrable domain, through the same guarded fetcher, checking each host's robots.txt again.
- Proof: Microsoft, Google, Razorpay, Swiggy and Deloitte answer `none`; Figma and Notion still list their jobs.

## Status

- `P0-search-company-jobs`: done — #2430, merge `d3e32cb18`, live Dec 9 2026 22:40 UTC ("coinbase" 1 → 20 Coinbase jobs; "software engineer" from 3 companies; "pm" lists Product Manager titles; "stripe frontend engineer" 0 → 4) — Claude Code · vibecode — a named directory company lists its own open jobs first (`server/search.ts`), the bounded read is ordered like the ranking, and terms match whole words through bound `REGEXP_LIKE` patterns from `shared/jobTitleTerms.ts` with the #2427 `LIKE` reading as fallback.
- `P0-discovered-none-reached`: done — #2431, merge `79e15d2e5`, live Dec 9 2026 22:40 UTC (Microsoft, Razorpay, Swiggy and Google answer `none` in 3 to 7 s; Figma still lists its jobs) — Claude Code · vibecode — a tenant the provider does not host and an official page the site refuses are absent, not failed reads (`careerBoards.ts`, `officialCareers.ts`); the degraded screen also shows the company site and the request button; the career reader follows at most 3 same-site redirects through the guarded fetcher (`fetch.ts`, `careerRead.ts`).
