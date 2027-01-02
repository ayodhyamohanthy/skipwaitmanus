# SEARCH-intern-prefix-match: searching `intern` on `/jobs` and in the one search box lists Internal and International roles

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-20000000000.md) · `agent/queue/search-intern-prefix-match` · no dependencies. Implementation needs a separate assignment.

**Human:** a student or early-career seeker types "intern" into `/jobs` or the one search box to find internships. The page answers 1,397 jobs and puts "Software Engineer, Internal AI Tools" second, "Member of Technical Staff, Internal Platform" fourth and "Staff, Internal Audit" fifth; a quarter of the results are Internal/International roles the seeker did not ask for. The same word typed as "internship" gives the 255 internship-typed roles cleanly, so the seeker cannot tell why the shorter word is worse.

## Evidence (31 Dec 2026; origin/main `de5b957a8e78`; live API `922c9f57b871e6dae5a59dc2ab6874b64129dac2`, web `699d81f35d9bcb4a9292d6e1fabb18a065ca42d4`; live probe and code read)

- **`/jobs` first page.** Live `GET https://skipwait.me/api/jobs/results?q=intern` (06:07 UTC) answers `total: 1397`; the first 50 hold 38 intern-family titles and 12 non-interns at positions 2, 3, 4, 5, 16, 24, 25, 27, 28, 29, 31 and 50. Examples: "Software Engineer, Internal AI Tools"; "Member of Technical Staff, Internal Platform"; "Staff, Internal Audit"; "Internal Fleet Driver"; "Senior Auditor, SOC & Internal Audit"; "Analyste, Audit interne"; "Internal Auditor - Supply Chain_C"; "Senior Software Engineer, Internal Tools".
- **A 400-job sample.** Across the first 400 results (8 pages) 293 titles carry an intern-family word and 107 (26.75%) do not (Internal Audit, Internal AI Tools, Internal Platform, Internal Fleet Driver, International Supplier FSQA, Audit interne, …).
- **One search box.** Live `GET https://skipwait.me/api/search?q=intern&locationDetails=1` answers `kind: "job-title"`; of its first 20 jobs 8 are non-intern at positions 4, 6, 7, 9, 11, 14, 16 and 18 ("Internal Fleet Driver", "International Revenue Accounting", "Internal Audit Manager").
- **Contrast.** `q=internship` = 255 and `employmentType=internship` = 255 (bare "internship" is the employment-type filter, D-812); `q=interns` = 429; `q=intern`'s `facets.employmentTypes` counts 224 internship-typed jobs beside 154 `full_time`.
- **Cause — one long word becomes a prefix term.** `shared/jobTitleTerms.ts:53-71` `SYNONYM_EQUIVALENCES` has no intern family. `:303` `isShortTerm` is length ≤ 2 or digits; `:305-306` `endsAtWordEnd` is true only for a multi-word alternative, a short term, a synonym stem or a technical skill; so `jobTitleTermRequiresWordEnd("intern")` (`:310-312`) is false. `server/jobTitleFulltext.ts:23-36` `booleanTerm` then returns `intern*` (line 33: `jobTitleTermRequiresWordEnd(alternative) ? token : token + "*"`), and `shared/jobTitleTerms.ts:327-335` `jobTitleTermPattern` appends `(?![alnum])` only when `whole || endsAtWordEnd(tokens)`, so the LIKE fallback also has no word end. `server/jobExplorerStore.ts:238-249` `relevantOrder` scores `j.title LIKE 'intern%'` above later matches, so Internal titles get the top positions.
- **Cause — the employment-type phrase reader does not cover intern.** `shared/jobsResults.ts:683-691` `EMPLOYMENT_TYPE_QUERY_PHRASES` holds `["internship"]` and `["internships"]` only; `splitEmploymentTypeQuery("intern")` (`:708-718`) returns null; both callers leave it as a title query (`server/jobExplorerStore.ts:1432`; `server/search.ts:1390`).
- **Why not map bare intern to the Internship filter.** In the 400-job sample the plain word-match intern titles carry no `employmentType` for 213, `full_time` for 27 and `internship` for 52; mapping "intern" to `employmentType=internship` would drop most real intern-titled jobs. `employmentType=internship` (255) also includes typed internships with other words (co-op, Praktikum, Werkstudent), which stay reachable through the `internship` phrase and the filter.
- **Tests today.** `shared/jobTitleTerms.test.ts` and `server/jobTitleFulltext.test.ts` pin synonym stems ("dev", "design", "pm", "hr") and the long-word `token*` rule; `shared/jobsResults.test.ts:892-922` pins the employment-type phrases; no test pins intern against Internal/International.
- **Not covered** (31 Dec 2026, origin/main `de5b957a8e78`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): `SEARCH-employment-type-jobs-query` (D-812) added only `internship`/`internships`; `SEARCH-career-stage-level-query` (D-892) leaves intern/internship as typed; `JOBS-short-role-word-substring` (D-961) covers short words; `SEARCH-role-typos`, `SEARCH-tech-skill-queries` (D-775) and `SEARCH-role-jobs-company-substring` (D-852) cover other queries; no row, packet, decision or open pull request names intern prefix matching.

## What to build (`owns`)

`shared/jobTitleTerms.ts`, `shared/jobTitleTerms.test.ts`, `server/jobTitleFulltext.ts`, `server/jobTitleFulltext.test.ts`, `server/jobExplorerStore.test.ts`, this packet and its row file.

- **`shared/jobTitleTerms.ts`** — add the reviewed intern-family equivalence `["intern", "interns", "internship", "internships"]` to `SYNONYM_EQUIVALENCES` (`:53-71`), or an equivalent reviewed term-plan change, so a bare `intern`/`interns` query reads its alternatives as whole words: `jobTitleTermRequiresWordEnd` true and `jobTitleTermPattern` (`:327-335`) ending at a word end. Keep every other synonym group, short-term (`:303`), technical-skill and compound rule unchanged; `jobTitleTermPattern("intern", …)` must still match a title that starts the word ("Intern - Internal Audit") because the boundary is at the end of the word only.
- **`server/jobTitleFulltext.ts`** — with that reading `booleanTerm` (`:23-36`) emits the exact whole words (`intern`, `interns`, `internship`, `internships`) joined in the group instead of `intern*`; `buildTitleFulltext("intern")` (`:77`) still returns `mode: "fulltext"`.
- **Do not** add `intern`/`interns` to `EMPLOYMENT_TYPE_QUERY_PHRASES` (`shared/jobsResults.ts:683-691`); the `internship`/`internships` employment-type mapping stays as today; no ranking-order change (`server/jobExplorerStore.ts:238-249`).
- **Red-first tests.** `shared/jobTitleTerms.test.ts` and `server/jobTitleFulltext.test.ts`: `buildTitleFulltext("intern").booleanQuery` contains no `intern*` and reads the intern-family alternatives as whole words; the LIKE/REGEXP pattern matches "Software Engineer Intern", "Intern - Internal Audit" and "Internship in International Mobility" and rejects "Software Engineer, Internal AI Tools", "Member of Technical Staff, Internal Platform", "Internal Fleet Driver" and "International Revenue Accounting"; `buildTitleFulltext("engineer").booleanQuery` still carries `engineer*` (the long-word prefix rule is unchanged); the employment-type queries `internship` and `internships` still split to `{ employmentType: "internship" }`. `server/jobExplorerStore.test.ts`: pin the `q=intern` SQL predicate (whole-word intern alternatives, no `intern*`) while the existing short-term, synonym-stem, employment-type, career-stage and role-typo tests stay green.
- **This packet** and its row file.

**Not in scope:** mapping bare `intern` to the `employmentType` filter, other words' prefix rules or synonym groups, ranking order, SEO page copy (`shared/jobsListPageHtml.ts`), company search, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text.

## Red-first check (fails before the change)

Before the change the new assertions fail: `buildTitleFulltext("intern").booleanQuery` is `+intern*` and the LIKE/REGEXP pattern for "intern" has no trailing word boundary, so "Software Engineer, Internal AI Tools" matches and ranks second on `/jobs`; live `q=intern` answers 1,397 with 12 of the first 50 non-interns, and the one search box puts non-interns at 8 of its first 20.

## 10/10 precheck (D-437)

- **Any seeker on desk and phone:** `/jobs` and the one search box show internships for "intern" without Internal AI Tools, Internal Audit or International roles; phrase queries ("remote intern", "software engineering intern") keep working; loading, empty, error and no-results states are unchanged.
- **Truth (D-153):** "intern" finds the intern-family titles and the count no longer includes unrelated Internal/International roles; the Internship employment-type filter and `q=internship` still answer the same 255.
- **No false refinement:** "engineer" still finds Engineering, "dev" still finds DevOps and never Development; the short-term and technical-skill readings are untouched.
- **No new cost or risk:** no schema, query shape, API field, switch, dependency or environment key changes; the same shared helper serves `/jobs`, the one search box and the server HTML builder.

## Acceptance

- Red-first pins fail before and pass after; `shared/jobTitleTerms.test.ts`, `server/jobTitleFulltext.test.ts`, `server/jobExplorerStore.test.ts`, `shared/jobsResults.test.ts` and the affected `/jobs` and one-box suites are green; `pnpm check` and required CI on the exact head pass (D-082).
- Live after deploy: `GET /api/jobs/results?q=intern` returns intern-family titles only (no "Internal AI Tools", "Internal Platform", "Internal Audit", "Internal Fleet Driver", "International Revenue Accounting"); `q=internship` and `employmentType=internship` still answer the same 255; `q=engineer` still matches Engineering.
- No change to the employment-type phrase reader, ranking order, response schema, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or any other surface.

## Sources

- Code on origin/main `de5b957a8e78`: `shared/jobTitleTerms.ts:53-71,303,305-306,310-312,327-335`; `server/jobTitleFulltext.ts:23-36,77`; `shared/jobsResults.ts:683-691,708-718`; `server/jobExplorerStore.ts:238-249,1432`; `server/search.ts:1390`.
- Tests: `shared/jobTitleTerms.test.ts`; `server/jobTitleFulltext.test.ts`; `server/jobExplorerStore.test.ts`; `shared/jobsResults.test.ts:892-922`.
- Live probe 31 Dec 2026 06:07 UTC (live API `922c9f57b871e6dae5a59dc2ab6874b64129dac2`, web `699d81f35d9bcb4a9292d6e1fabb18a065ca42d4`): `/api/jobs/results?q=intern` → total 1397, page 1 38 intern / 12 non-intern, 400-job sample 293 / 107; `q=internship` → 255; `employmentType=internship` → 255; `q=interns` → 429; `/api/search?q=intern&locationDetails=1` → first 20 jobs, 8 non-intern at positions 4, 6, 7, 9, 11, 14, 16, 18.
- Decisions: D-20000000000, D-812, D-892, D-961, D-500, D-503, D-775, D-852, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- SEARCH-intern-prefix-match: todo — registered by CEO review (D-085, D-515 stand-in — the seeker journey: search, request, pay on desktop and phone), 31 Dec 2026, origin/main `de5b957a8e78`.
