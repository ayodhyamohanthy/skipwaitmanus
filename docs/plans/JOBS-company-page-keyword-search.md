# JOBS-company-page-keyword-search: the company page's "Title or team" search only covers the loaded first page (50 jobs)

| Field | Value |
|---|---|
| Task / tier | `JOBS-company-page-keyword-search` / Tier 2 |
| Lane / branch | `jobs-company-page-keyword-search` / `agent/queue/jobs-company-page-keyword-search` |
| Depends on | none (shares `server/jobCatalogRoutes.ts` and `shared/jobCatalog.ts` with the open company-jobs rows; follows D-884) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-174, D-753) |
| Checked | main `5deb95e5bf`, live API `1bdd8b3e7`, live web `1bdd8b3e7`, D-884 |

## Why

The company page's "Title or team" box filters only the jobs already loaded in the browser (`client/src/pages/explore/CompanyJobs.tsx:82-83`), and the first page holds 50 jobs. On a large employer the seeker sees a small slice of the matching roles and the page says so: "13 matching jobs loaded; search covers loaded jobs. Load more to search further." (`:190`). The API already accepts `q` (`server/jobCatalogRoutes.ts:128,136`), but the client never sends it (`client/src/pages/explore/companyJobsApi.ts:25-50`), and the server's `q` is a raw substring match on title and snippet, so `q=hr` matches "through" and "their".

Live 20 Dec 2026 (API `1bdd8b3e7`, web `1bdd8b3e7`):

| Read | Result |
|---|---|
| `GET https://skipwait.me/explore/stripe` | "Showing 50 of 725 jobs from these checked sources." |
| `GET https://skipwait.me/api/companies/stripe/jobs` | 50 jobs, `nextCursor: "50"`; 15 cursor pages hold 725 jobs, 206 titles contain "manager" (13 on page 1) |
| `GET https://skipwait.me/api/companies/stripe/jobs?q=manager` | 50 jobs, `nextCursor: "50"` (the server can search the whole list) |
| `GET https://skipwait.me/api/companies/stripe/jobs?q=hr` | 7 jobs, 5 matching "hr" inside "through"/"their" in the snippet (e.g. "People Support Associate (Recruitment Coordination)") |
| `GET https://skipwait.me/explore/xero` | "Showing 50 of 108 jobs"; 9 manager titles on page 1 of 22 across all pages |
| `GET https://skipwait.me/api/discovered-companies/jobs?name=Xero&domain=xero.com&q=hr` | 0 jobs; `?q=ai` 14 AI roles (whole-word matching) |

So a seeker who types "manager" on Stripe's company page sees 13 of 206 manager roles and must click "Load more jobs" 14 times to search the rest, while the discovered-company page and the one search box search the whole list.

## What to build (`owns`)

- **`client/src/pages/explore/CompanyJobs.tsx`** (+ `client/src/pages/explore/companyJobs.test.tsx`): send the debounced "Title or team" keyword as `q` to the company jobs query (reset the cursor when the keyword changes), show the server's matching count and list, and keep the "search covers loaded jobs" note only when the server cannot search (e.g. offline or an error); the existing local filter stays as the offline fallback.
- **`client/src/pages/explore/companyJobsApi.ts`**: add `q` to `CompanyJobsFilters` (or the hook's params) and the query key, and send `q` on every page request.
- **`server/jobCatalogRoutes.ts`** (+ `server/jobCatalogRoutes.test.ts`): match `q` as whole words with the reviewed title terms the way the discovered-jobs endpoint and the one search box do (`shared/jobTitleTerms.ts` `jobTitleTermPattern` / `titleTermsSql`), keeping `q` on title and department; `q=hr` must not match "through"/"their" in the snippet.
- **`shared/jobCatalog.ts`** (+ `shared/jobCatalog.test.ts`): keep the response contract unchanged (or add the matching count only if the client needs it); no new required field.
- Red-first tests in `client/src/pages/explore/companyJobs.test.tsx` and `server/jobCatalogRoutes.test.ts`: typing "manager" requests `q=manager` and shows the server's matches across pages; `q=hr` on Stripe does not return "through"/"their" snippet matches; the offline fallback and the existing filters, paging and `preferLocation` behavior stay unchanged.
- This packet and `docs/plans/assignments.json` (row state).

Shares `server/jobCatalogRoutes.ts` and `shared/jobCatalog.ts` with the open company-jobs rows; whoever lands second merges current main and keeps both changes. No schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing a role or team in "Title or team" on a company page gets every matching job at that company, not only the first 50 loaded.
- **Truth:** the count and list come from the server's whole-list match; the loaded-jobs note appears only when the server cannot search; no invented job or count.
- **Unchanged:** Location, Level and Function filters, `preferLocation`, cursor paging, the offline fallback, the discovered-company jobs endpoint and the one search box.
- **Reversible and free:** query matching and one request parameter; no new field, route or dependency.

## Acceptance

- Red-first client and server tests; affected company-jobs, job-catalog and title-term suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/companies/stripe/jobs?q=manager` answers manager roles with `nextCursor` paging; `?q=hr` answers only HR roles (no "through"/"their" snippet matches); signed-out `/explore/stripe` typing "manager" in "Title or team" shows the server's matching count and list without the loaded-jobs note.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `1bdd8b3e7`, web `1bdd8b3e7`): `GET https://skipwait.me/explore/stripe`; `GET https://skipwait.me/api/companies/stripe/jobs` (page 1 and 15 cursor pages); `GET https://skipwait.me/api/companies/stripe/jobs?q=manager`; `GET https://skipwait.me/api/companies/stripe/jobs?q=hr`; `GET https://skipwait.me/explore/xero`; `GET https://skipwait.me/api/companies/xero/jobs`; `GET https://skipwait.me/api/discovered-companies/jobs?name=Xero&domain=xero.com&q=hr` and `&q=ai`.
- `client/src/pages/explore/CompanyJobs.tsx:82-83,190,197`; `client/src/pages/explore/companyJobsApi.ts:25-50`; `server/jobCatalogRoutes.ts:128,136`; `shared/jobCatalog.ts:107`.
- D-503, D-174, D-753, D-153, D-437, D-434, D-200, D-085.

## Status

- JOBS-company-page-keyword-search: todo — registered by CEO review (D-884), 2026-12-20.
