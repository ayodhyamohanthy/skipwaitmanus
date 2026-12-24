# SEARCH-company-careers-query: a company name plus "careers" or "jobs" finds the company and its jobs in the one search box (D-765)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-company-careers-query` / Tier 2 |
| Lane / branch | `search-company-careers-query` / `agent/queue/search-company-careers-query` |
| Checked | main `22ca2d322`, D-765 |

## Why

Live 19 Dec 2026 (web `65f91bf0f`, API `7a3c6408f`), the `/explore` search box says "Job title, company or job link" (`client/src/pages/Explore.tsx:391,592`). A seeker types the most common way to look up a company's jobs — the company name plus "careers" or "jobs" — and gets nothing:

- `GET /api/search?q=stripe%20careers` → `{"kind":"job-title","query":"stripe careers","companies":[],"discovered":[],"discoveryState":"ok","jobLink":null,"jobs":[],"catalogState":"ok"}`.
- `GET /api/search?q=stripe` → `{"kind":"company-name","companies":[{"slug":"stripe","name":"Stripe",...}],"jobs":20,...}` (the company and its jobs).
- The same empty answer for `stripe jobs`, `stripe openings`, `stripe hiring`, `jobs at stripe`, `careers at stripe`, `stripe careers india`, `google careers`, `google jobs`, `google careers india`, `amazon jobs`, `microsoft careers`, `openai careers`.
- Live `/explore?q=stripe+careers` shows "No matching companies yet" (`client/src/pages/Explore.tsx:316`) and the link "Paste a stripe careers job link to request a referral" (`client/src/pages/Explore.tsx:679`).

Cause:

- `searchCompanies` (`server/companySearch.ts:29-39`) matches the normalized query against the company name and aliases (prefix, alias, contains). `normalizeCompanyName("stripe careers")` = "stripe careers", which neither starts with nor is contained in "stripe".
- `splitTrailingLocation` (`server/locationSearch.ts:45-61`) skips "careers"/"jobs" via `JOB_SEARCH_WORDS` (D-758), so no split happens.
- `queryHasJobTitleWords("stripe careers")` (`shared/jobTitleTerms.ts:451-454`) is false (neither word is in `JOB_TITLE_VOCABULARY`), so `classifyTextSearchKind` (`shared/jobTitleTerms.ts:464-483`) answers `"job-title"`.
- `rankJobTitleWithSynonyms` (`shared/jobTitleTerms.ts:372-450`) requires every term to match the title or the company name; "careers" matches neither, so 0 jobs.

## What to build (`owns`)

1. **Strip a company-search word for company matching:** in `server/search.ts`'s text branch, when the whole query names no company and no job title, try the query with the company-search word removed — a trailing `careers`, `jobs`, `openings`, `hiring`, `vacancies`, `positions` (the same `JOB_SEARCH_WORDS` list from D-758) or a leading `jobs at` / `careers at` — and when the remaining words name a directory company (exact or prefix via `searchCompanies`), answer as that company: `kind: "company-name"`, the company hit, and its own open jobs first (the existing `companiesNamedBy` path). Keep the whole-query match first; never strip when the whole query already matches a company, a job title or a job link; never strip a word that is part of a company's own name; keep "Remote roles" (D-758) and the location split (D-441/D-759) unchanged.
2. **Keep the location split for the rest:** for `stripe careers india` / `stripe jobs in bengaluru`, strip the company-search word and let the existing trailing-location split handle the place, so the answer is the company and its jobs in that place.
3. **Honest no-match line:** the no-match line must not say "Paste a stripe careers job link to request a referral" for a text query that is not a job link; keep the link to `/ask` with an honest line (e.g. "Try a company name or job title" / "Paste a job link to request a referral") — coordinate with `SEARCH-board-job-link` (D-763), which owns the same line for job-link queries.
4. **Red-first tests:** `server/search.test.ts` — `stripe careers`, `stripe jobs`, `jobs at stripe`, `careers at stripe`, `stripe careers india`, `google careers`, `amazon jobs`; a company whose own name contains "jobs"/"careers" still matches whole; a job-title query that happens to contain "jobs" (e.g. "jobs") unchanged; a query with no company match unchanged; `client/src/pages/explore/universalSearch.test.tsx` and `client/src/pages/explore.test.tsx` for the no-match line.
5. **Live readback:** after deploy, `GET /api/search?q=stripe%20careers` answers `kind: "company-name"` with Stripe and its jobs; `/explore?q=stripe+careers` at 390 and 1280 shows the company and jobs, not "No matching companies yet".

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change.

Owns: `server/search.ts`, `server/search.test.ts`, `server/companySearch.ts`, `server/companySearch.test.ts`, `client/src/pages/Explore.tsx`, `client/src/pages/explore/universalSearch.ts`, `client/src/pages/explore/universalSearch.test.tsx`, `client/src/pages/explore.test.tsx`, `docs/plans/SEARCH-company-careers-query.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person typing "stripe careers" or "google jobs"** gets the company and its jobs, the same as typing "stripe" or "google".
- **Truth:** the company comes from the directory; no company is invented; a query that names no company is unchanged.
- **Money and privacy:** no price, credit, plan, consent, login or identity change.
- **Reversible:** one query normalization in the text search path and one copy fix; no schema or switch.

## Acceptance

- `GET /api/search?q=stripe%20careers` (and `stripe jobs`, `jobs at stripe`, `google careers`) answers `kind: "company-name"` with the company and its jobs; `/explore?q=stripe+careers` at 390 and 1280 shows the company and jobs.
- Focused tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass.
- No schema, migration, switch, env key, dependency, price, money, login-rule, identity, privacy or legal-text change.

## Sources

- Live reads 19 Dec 2026 on web `65f91bf0f`, API `7a3c6408f`; `server/companySearch.ts:13,29-39`; `server/search.ts:555-575,645-672`; `server/locationSearch.ts:45-61`; `shared/jobTitleTerms.ts:372-450,451-454,464-483`; `client/src/pages/Explore.tsx:316,391,592,679`; `client/src/pages/explore/universalSearch.ts:136`; D-360, D-463, D-500, D-758, D-759, D-153, D-437, D-434, D-200, D-085.

## Status

- 19 Dec 2026: registered by CEO review D-765 under D-200; docs-only carrier.
- 19 Dec 2026: in progress — new-provider-18/deepseekv4.1-flash-1214 · e5f2 — 2026-12-19 — branch agent/queue/search-company-careers-query. Owns widened to add `client/src/pages/explore/companySearch.test.tsx` (the existing no-match line assertions move to the honest copy), `design/goal-ui/captures/search-company-careers-query/` (the 1280/390 captures D-765 names) and `e2e/group-plan.e2e.ts` (a flaky substring assertion in the merged GROUP-qa test: a small request id like 11 occurs inside a UUID; the check now compares JSON values); no runtime change beyond the D-765 search and copy fix.
