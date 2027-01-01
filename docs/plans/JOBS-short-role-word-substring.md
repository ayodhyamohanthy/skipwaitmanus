# JOBS-short-role-word-substring: "hr jobs", "it jobs", "ai jobs", "ui jobs", "bi jobs" and "pr jobs" match substrings in snippets on /jobs

| Field | Value |
|---|---|
| Task / tier | `JOBS-short-role-word-substring` / Tier 2 |
| Lane / branch | `jobs-short-role-word-substring` / `agent/queue/jobs-short-role-word-substring` |
| Depends on | none (shares `server/jobExplorerStore.ts` and `shared/jobTitleTerms.ts` with the open search rows; follows D-876 `SEARCH-abbreviation-place-alias`) |
| Tracked issue | none (measured live on 20 Dec 2026; D-876, D-775, D-501, D-500) |
| Checked | main `a4f1465b9`, live API `1bdd8b3e7`, live web `1bdd8b3e7`, D-876 |

## Why

On `/jobs` a query holding a word shorter than InnoDB's full-text minimum (3 characters) or a stopword falls back to a raw `LIKE '%word%'` over `j.title`, `j.snippet`, `c.name` and `j.locations` (`server/jobExplorerStore.ts:162-181`, `server/jobTitleFulltext.ts:61-75`). A two-letter role word therefore matches inside ordinary words in the snippet — "hr" in "through", "it" in "with", "ai" in "training", "ui" in "building", "bi" in "ability", "pr" in "program" — and returns thousands of unrelated jobs. The one search box reads the same query with whole-word term matching and the reviewed synonyms (`titleTermsSql`, `server/search.ts:1259,1625`), so the two surfaces disagree. Live on 20 Dec 2026 (API `1bdd8b3e7`, web `1bdd8b3e7`):

| Query | `/api/jobs/results?q=…&offset=0` | `/api/search?q=…&locationDetails=1&typos=1&offset=0` |
|---|---|---|
| `hr jobs` | `total` 6521, `splitQuery: "hr"`, first `Part Advisor @ Lucid Motors` (snippet "through") | `total` 319, first `HR Operations Coordinator…`, `HR Business Partner - Operations` |
| `it jobs` | `total` 32956, first `Part Advisor @ Lucid Motors` | `total` 285, first `IT Helpdesk Specialist II` |
| `ai jobs` | `total` 22884, first `Part Advisor @ Lucid Motors` | `total` 2655, first `AI Support Engineer, Ads` |
| `ui jobs` | `total` 20338, first `Part Advisor @ Lucid Motors` | `total` 328, first `UI/UX Designer \| Banking` |
| `bi jobs` | `total` 12978, first `Part Advisor @ Lucid Motors` | `total` 11, first `BI Analyst` |
| `pr jobs` | `total` 27233, first `Part Advisor @ Lucid Motors` | `total` 20, first `PR Lead, EMEA` |
| `qa jobs` | `total` 1013, first `Test job`, `Sustaining Test Engineer` | `total` 441, first `QA Automation Engineer, Oracle ERP` |
| `ml jobs` | `total` 1156, first `Machine Learning Engineer, Growth`, `US Legal Counsel` | `total` 477, first `ML Engineer` |
| `ux jobs` | `total` 1596, first `Founding Talent Recruiter`, `University / Early Talent Recruiter` | `total` 328, first `UX Design Intern` |
| `pm jobs` | `total` 3658, first `Expansion & Market Development Manager` | `total` 1016, first `PM- Channels` |

Controls that already read correctly on `/jobs`: `quality assurance engineer` 228, `human resources` 28, `information technology` 2, `product manager` 1280, `machine learning engineer` 299, `ux designer` 296, `qa engineer remote` 7, `hr manager remote` 9.

Cause: `titleQueryFallsBackToLike` (`server/jobTitleFulltext.ts:61-75`) returns true for any token shorter than 3 characters or in InnoDB's stopword list (which includes `it`), and `titleSearchPredicate` (`server/jobExplorerStore.ts:162-181`) then builds `j.title LIKE '%hr%' OR j.snippet LIKE '%hr%' OR c.name LIKE '%hr%' OR j.locations LIKE '%hr%'` (plus the synonym expansion, which is OR'd after the substring match). The reviewed synonyms already exist (`shared/jobTitleTerms.ts:52-69`: `hr` → `people`, `qa` → `quality assurance`/`test`, `ml` → `machine learning`, `ai` → `artificial intelligence`, `ux`/`ui` → `product designer`, `pm` → `product manager`, `ba` → `business analyst`), and the one search box already matches them as whole words through `jobTitleTermPattern` (`shared/jobTitleTerms.ts:282`) and `titleTermsSql` (`server/search.ts:1259`).

## What to build (`owns`)

- **`server/jobExplorerStore.ts`** (+ `server/jobExplorerStore.test.ts`): in `titleSearchPredicate`, when the query falls back to LIKE (short or stopword words), match whole words with the reviewed synonyms the way the one search box does (`titleTermsSql` / `jobTitleTermPattern`) instead of the raw substring `LIKE` over title/snippet/company/locations; keep the fulltext path, the technical-skill path (D-775) and the `titleExpandedGroupsSql` expansion unchanged. `hr jobs` answers the HR roles (not "Part Advisor"), `it jobs` the IT roles, `ai jobs` the AI roles, `ui jobs`/`ux jobs` the design roles, `qa jobs` the QA roles, `ml jobs` the ML roles, `pm jobs` the PM roles, `bi jobs` the BI roles, `pr jobs` the PR roles.
- **`server/jobTitleFulltext.ts`** (+ `server/jobTitleFulltext.test.ts`): if the fallback needs it, expose the short/stopword term plan beside `buildTitleFulltext` so the job explorer and the one search box read the same terms; no change to the fulltext boolean query.
- **`shared/jobTitleTerms.ts`** (+ `shared/jobTitleTerms.test.ts`): if `it` is missing from the reviewed synonyms, add `it` → `information technology` (the stopword list drops it from fulltext, so the LIKE fallback must carry it); keep every existing synonym group unchanged.
- Red-first tests in `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/jobTitleFulltext.test.ts` and `shared/jobTitleTerms.test.ts`: `hr jobs`, `it jobs`, `ai jobs`, `ui jobs`, `ux jobs`, `qa jobs`, `ml jobs`, `pm jobs`, `bi jobs`, `pr jobs` return the role's jobs (matching the one search box's reading, no "Part Advisor" from a snippet substring); `quality assurance engineer`, `human resources`, `information technology`, `product manager`, `machine learning engineer`, `ux designer`, `qa engineer remote`, `hr manager remote`, `remote jobs` and `jobs in bengaluru` keep their answers.
- This packet and `docs/plans/assignments.json` (row state).

Shares `server/jobExplorerStore.ts`, `server/jobTitleFulltext.ts` and `shared/jobTitleTerms.ts` with the open search rows; whoever lands second merges current main and keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "hr jobs", "it jobs", "ai jobs" or "qa jobs" on `/jobs` gets the roles they mean instead of thousands of unrelated jobs whose snippet contains the two letters.
- **Truth:** the result matches the one search box's whole-word reading; no invented job or count.
- **Unchanged:** `quality assurance engineer` (228), `human resources` (28), `product manager` (1280), `machine learning engineer` (299), `ux designer` (296), `qa engineer remote` (7), `hr manager remote` (9), `remote jobs` and `jobs in bengaluru` keep their answers.
- **Reversible and free:** query matching only; no new field, route or dependency.

## Acceptance

- Red-first server tests; affected job-explorer, fulltext and term suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=hr%20jobs&offset=0` answers the HR roles (first result an HR title, not `Part Advisor`); `?q=it%20jobs&offset=0` answers the IT roles; `?q=ai%20jobs&offset=0`, `?q=ui%20jobs&offset=0`, `?q=qa%20jobs&offset=0`, `?q=ml%20jobs&offset=0`, `?q=pm%20jobs&offset=0`, `?q=bi%20jobs&offset=0` and `?q=pr%20jobs&offset=0` answer their roles; `?q=quality%20assurance%20engineer&offset=0` still answers 228.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `1bdd8b3e7`, web `1bdd8b3e7`): `GET https://skipwait.me/api/jobs/results` with `q=hr%20jobs`, `q=it%20jobs`, `q=ai%20jobs`, `q=ui%20jobs`, `q=bi%20jobs`, `q=pr%20jobs`, `q=qa%20jobs`, `q=ml%20jobs`, `q=ux%20jobs`, `q=pm%20jobs`, `q=quality%20assurance%20engineer`, `q=human%20resources`, `q=information%20technology`, `q=it%20support`, `q=product%20manager`, `q=machine%20learning%20engineer`, `q=ux%20designer`, `q=qa%20engineer%20remote`, `q=hr%20manager%20remote`; `GET https://skipwait.me/api/search` with the same ten short role queries.
- `server/jobExplorerStore.ts:162-181`; `server/jobTitleFulltext.ts:61-75`; `shared/jobTitleTerms.ts:52-69,282`; `server/search.ts:1259,1576-1625`.
- D-876, D-775, D-501, D-500, D-783, D-795, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- JOBS-short-role-word-substring: done — f1e315b92 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · b1c8 — 2026-12-21 — branch agent/queue/jobs-short-role-word-substring. Built: `titleSearchPredicate` sends a LIKE-fallback query through `buildTitleFallbackTerms` (new in `server/jobTitleFulltext.ts`) and `titleTermPlansSql` (the one search box's `titleTermsSql` reading: whole-word `jobTitleTermPattern` synonyms on title/company), so `hr`, `it`, `ai`, `ui`, `ux`, `qa`, `ml`, `pm`, `bi`, `pr` no longer run the raw substring LIKE over title/snippet/company/locations; added `it` → `information technology` to the reviewed synonyms; the full-text, technical-skill and `titleExpandedGroupsSql` paths are unchanged. Red first: 43 failed / 797 passed in `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/jobTitleFulltext.test.ts`, `shared/jobTitleTerms.test.ts`; after the fix and main merge at `20318d5d9`, those four suites pass 840/840. `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest reported 28,724 passed / 70 skipped / 5 failed: the three known macOS-host script tests (`scripts/branchHygiene.test.ts`, `scripts/syncClone.test.ts`, `scripts/syncTidy.test.ts`, also failing on the main checkout) and two auth route tests (`server/referralCircles.test.ts`, `server/referralDrives.test.ts`) that pass alone. Required PR CI and live check pending.

- JOBS-short-role-word-substring: takeover merge — Kimi k3.1 pro · 4000 — 2026-12-21 — branch agent/queue/jobs-short-role-word-substring — took the row after the picker handed it back with PR #4233 CONFLICTING (behind main by 550). Merged current `origin/main` and kept both rows' changes as the packet asks: D-961's term reading and D-964's connector. The source merge needed no edit — `titleSearchPredicate` now reads the fallback query through `buildTitleFallbackTerms` + `titleTermPlansSql`, and `buildJobTitleTermPlans` already reads through `stripRoleAtConnector`, so "for software engineer" still searches software and engineer, never "for", and still never splits "for" as Fortaleza. Every conflict was in tests, and each resolved by keeping both blocks: `shared/jobTitleTerms.test.ts` (D-961's ten short role words beside main's `SEARCH-for-connector-query` block), `server/jobExplorerRoutes.test.ts` (D-961's route block beside main's `SEARCH-place-typo-query` and `SEARCH-company-remote-role-query` blocks) and `server/jobExplorerStore.test.ts` (imports). The D-964 connector assertions in `server/jobExplorerStore.test.ts` that pinned the old param shape (`%engineer%`, `%forbes%` substrings) now pin the same protection against the shape D-961 gives a fallback query — whole-word `jobTitleTermPattern` regexes — through `titleTermMatches` (the pattern matches "Software Engineer") and `searchesFor` (regex or LIKE), with the `%for%` negatives unchanged; nothing was relaxed, and the 18 connector tests pass again. Gates on the merged head `6e6e0cef4`: the seven search suites pass (2,587 tests), `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass, full local vitest 29,187 passed / 70 skipped / 8 failed where the three `scripts/*` host tests fail identically on the untouched main checkout and the rest pass alone, and PR #4233's 13 required checks pass on `6e6e0cef4`. Live readback of `q=hr%20jobs`, `q=it%20jobs`, `q=ai%20jobs`, `q=ui%20jobs`, `q=qa%20jobs`, `q=ml%20jobs`, `q=pm%20jobs`, `q=bi%20jobs`, `q=pr%20jobs` and the `quality assurance engineer` control pending the merge and deploy.
