# SEARCH-role-typo-company-match: search "desiner" / "desiger" answers 180 Deliveroo jobs instead of designer roles

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-11000000000000000000000000.md) · `agent/queue/search-role-typo-company-match` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker who types `desiner` or `desiger` — the two everyday slips for `designer` — is told `Showing results for Deliveroo` and gets 180 Deliveroo jobs (the first is `Senior Account Manager`), on desktop and on a phone. The 1,175 designer jobs are one "Search instead for “desiner”" click away, and that click returns 0. The typo corrector already knows `desiner` → `designer`; a company-name prefix match simply claims the word first. The same mixed path turns `ux desiner` into `Deliveroo ux` (1 job) instead of the 339 `ux designer` jobs.

## Evidence (31 Dec 2026; origin/main `74e131eecd`; live API probe ~17:00 UTC; code and tests read)

- **Live single-word answer.** `GET https://skipwait.me/api/jobs/results?q=desiner` returns `total: 180`, `correctedQuery: "Deliveroo"`; all 180 rows are Deliveroo jobs (first three: `Senior Account Manager` · Deliveroo, `Sales Team Lead` · Deliveroo, `Senior Security Engineer, Proactive Security` · Deliveroo). `q=desiger` answers the same 180 and `correctedQuery: "Deliveroo"`. The control `q=designer` answers `total: 1175`, no `correctedQuery` (top `Designer` · Block); `q=desginer`, `q=desigener`, `q=desiigner`, `q=deigner`, `q=designerr` each answer 1,175 with `correctedQuery: "designer"`.
- **Two-word queries.** `GET /api/jobs/results?q=ux%20desiner` answers `total: 1`, `correctedQuery: "Deliveroo ux"`, the one row `Graduate Product Designer 2027 (London)` · Deliveroo; the control `q=ux%20designer` answers `total: 339` (top `Lead UX Designer` · Act). `q=graphic%20desiner` corrects to `graphic designer` (21) because `graphic` is a job-title word.
- **Live UI, desktop and phone.** Signed-out `/jobs?q=desiner` at 1280x900 and at 390x844 renders `Showing results for Deliveroo.` with `Search instead for “desiner”` and `180 jobs match this search.` (`client/src/pages/jobs/JobsResultsPage.tsx:511-515`); the "Search instead" link sends `exact=1`, which answers `total: 0`.
- **`/api/search` disagrees.** `GET https://skipwait.me/api/search?q=desiner` answers `kind: "job-title"`, `companies: []`, `jobs: []` — the /explore one box neither corrects nor finds a role.
- **Cause.** `correctedTypoQuery` (`server/jobExplorerStore.ts:812-836`) runs only when the literal query finds no jobs (`:1515-1516`). For `desiner`, `queryHasJobTitleWords` (`shared/jobTitleTerms.ts:626-630`) is false (no token is an exact `JOB_TITLE_VOCABULARY` word), so `correctedCompanyNameFrom` (`:789-802`) runs before the role-word correction. `buildCompanyTypoIndex` (`shared/companyTypos.ts:98-131`) accepts a prefix alignment for a query of 5+ characters (`:106`) and `companyTypoBudget(7) = 2` (`:30-33`); `typoAlignment("desiner", "deliveroo", 2)` scores 2 against the prefix `deliver` (`:39-70`), so `Deliveroo` is a "clear" company typo. `correctedRoleWord("desiner")` is `designer` (`shared/jobTitleTerms.ts:244-252`) and `correctedRoleTypoQuery("desiner")` is `designer` (`:257-269`), but the role correction never runs once a company matched. For `ux desiner`, `queryHasJobTitleWords` is true (`ux`) and the mixed path `correctedMixedCompanyQuery` (`server/companySearch.ts:284-302`, via `mixedQueryWords` `:257-282`) forgives `desiner` as the company word, giving `Deliveroo ux`.
- **Not covered** (31 Dec 2026, origin/main `74e131eecd`; `docs/plans/rows/`, `docs/decisions/`, issues and open pull requests' titles and files checked): no row, packet, decision, issue, test or open PR names `desiner`, `desiger` or `Deliveroo`; `SEARCH-role-typos` (1271, D-835), `SEARCH-company-role-typos` (1270), `SEARCH-company-typos` (0067), `JOBS-company-typo-query` (1202) and `SEARCH-place-typo-query` (1291) are done; open PR #7582 (`SEARCH-swe-prefix-match`) changes a synonym group only and not the typo order.

## What to build (`owns`)

`server/jobExplorerStore.ts`, `server/companySearch.ts`, `server/jobExplorerStore.test.ts`, `server/companySearch.test.ts`, this packet and its row file `docs/plans/rows/11000000000000000000000000-SEARCH-role-typo-company-match.json`.

- **`server/jobExplorerStore.ts`** — in `correctedTypoQuery` (`:812-836`), when the query's words include a clear role-word typo (`correctedRoleTypoQuery(q)` non-null), run the role-word correction before the company-name typo correction; the role-corrected query may still carry a company-typo word (`stirpe enginer` → `Stripe engineer` already does). Only when no role-word correction exists run the company typo path (`stirpe` → `Stripe`, `googel` → `Google`). A company match that is only a prefix match (`prefixOnly`) must not beat a clear role-word correction. Keep the `total > 0`, `exact=1` and empty-query gates (`:1515-1516`) unchanged.
- **`server/companySearch.ts`** — in the mixed path used for `ux desiner`: when a company word is itself a clear role-word typo (`correctedRoleWord(word)` non-null), do not forgive it as a company word; correct it as the role word (`ux designer`) while keeping the title words and order. `stirpe engineer` → `Stripe engineer` and `stirpe enginer` → `Stripe engineer` stay unchanged.
- **`server/jobExplorerStore.test.ts`** (red first) — pin `desiner` with a listed `Deliveroo` company: `correctedQuery` is `designer`, not `Deliveroo`, and the corrected read is the designer query (not the Deliveroo one); `ux desiner` → `ux designer`; keep the `SEARCH-role-typos` block (`sofware engineer`, `software enginer`, `enginer`, `product manger`, `develper`, `recruter`, `stirpe enginer`) and the D-773 blocks (`stirpe` → `Stripe`, `exact=1`, `zzzzzz`, `acme`) green.
- **`server/companySearch.test.ts`** (red first) — pin `correctedMixedCompanyQuery` on `ux desiner` (not a company correction) beside `stirpe engineer` (`Stripe engineer` stays).
- **This packet** and its row file.

**Not in scope:** other search words or synonym groups, the company typo budget or index (`shared/companyTypos.ts`), `JOB_TITLE_VOCABULARY`, `server/jobTitleFulltext.ts`, ranking order, `/api/search` and `/explore`, filters, schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## 10/10 precheck

- **Any user, any device:** the same correction serves `/jobs` on desktop and phone; no UI, layout, focus or copy change, and the query schema already accepts `desiner`.
- **Empty, error, old answer:** a query with no corrected role still shows the normal empty state; the `Showing results for … / Search instead for …` line stays as it is; a failed read keeps its existing error and retry states.
- **Trust and truth:** the fix stops telling a seeker the search was corrected to an unrelated company and returns the role they clearly typed; no job, count or company is invented for any other query.

## Acceptance

- Red first: the new `server/jobExplorerStore.test.ts` and `server/companySearch.test.ts` pins fail before the change (`q=desiner` answers `correctedQuery: "Deliveroo"` with the listed Deliveroo company; `ux desiner` returns a company correction) and pass after.
- Focused `server/jobExplorerStore.test.ts`, `server/companySearch.test.ts`, `shared/jobTitleTerms.test.ts` and `shared/companyTypos.test.ts` pass; `pnpm check`, design-token audit, `lint-deploy-migrations.sh`, `check-deploy-triggers.mjs`, `pnpm build` and required CI pass on the exact head (D-082).
- Live readback after the API deploys the fix: `GET https://skipwait.me/api/jobs/results?q=desiner` and `q=desiger` return `correctedQuery: "designer"` with designer jobs (not Deliveroo's list); `q=ux%20desiner` returns `correctedQuery: "ux designer"` with `ux designer` jobs; controls `q=stirpe` → `Stripe`, `q=stirpe engineer` → `Stripe engineer`, `q=sofware engineer` → `software engineer`, `q=designer` and `q=desginer` unchanged.
- No schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `74e131eecd`: `server/jobExplorerStore.ts:789-802,812-836,1515-1516`; `shared/jobTitleTerms.ts:236,244-269,626-630`; `shared/companyTypos.ts:30-33,39-70,98-131`; `server/companySearch.ts:257-282,284-302,303-322`; `client/src/pages/jobs/JobsResultsPage.tsx:511-515`.
- Tests: `server/jobExplorerStore.test.ts:856-910` (SEARCH-role-typos block), `server/companySearch.test.ts:265-323`.
- Live probe (31 Dec 2026, ~17:00 UTC): `GET https://skipwait.me/api/jobs/results?q=desiner` (`total` 180, `correctedQuery` `Deliveroo`), `q=desiger` (180, `Deliveroo`), `q=designer` (1175), `q=desginer`/`desigener`/`desiigner`/`deigner`/`designerr` (1175, `designer`), `q=ux%20desiner` (1, `Deliveroo ux`), `q=ux%20designer` (339), `q=graphic%20desiner` (21, `graphic designer`), `q=desiner&exact=1` (0), `GET /api/search?q=desiner` (job-title, 0), signed-out `/jobs?q=desiner` at 1280x900 and 390x844.
- Related rows and packets: `SEARCH-role-typos` (1271), `SEARCH-company-role-typos` (1270), `SEARCH-company-typos` (0067), `JOBS-company-typo-query` (1202), `SEARCH-place-typo-query` (1291), open PR #7582 (`SEARCH-swe-prefix-match`).
- Decisions: D-503, D-360, D-498, D-773, D-835, D-876, D-775, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- SEARCH-role-typo-company-match: in progress — DeepSeek · 947b — 2026-12-31 — branch agent/queue/search-role-typo-company-match — registered by CEO review (D-085, D-515 stand-in, the seeker journey (search, request, pay) on desktop and phone) on `docs/ceo-review-role-typo-company-match-20261231`, decision D-11000000000000000000000000.
