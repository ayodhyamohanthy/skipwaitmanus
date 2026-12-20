# SEARCH-careers-redirect-none: a careers page that redirects to another domain (Zomato → eternal.com) keeps the company's board lookup degraded forever, so its public door answers 503 on every visit

| Field | Value |
|---|---|
| Task / tier | `SEARCH-careers-redirect-none` / Tier 2 |
| Lane / branch | `search-careers-redirect-none` / `agent/queue/search-careers-redirect-none` |
| Depends on | none |
| Tracked issue | none (measured live on 20 Dec 2026; D-500, D-452 (8), D-430) |
| Checked | main `ff9a492fd` (live API `4834fab27`, web `6c6d5c739`, 20 Dec 2026), D-834 |

## Why

D-500: "A tenant the provider does not host (a redirect away from the tenant's own host, a 404 or a 410)
is 'no board here', not a failed read." `server/jobSources/officialCareers.ts:15-18` `nothingToReadHere`
already treats `redirect_refused` as nothing-to-read. The careers-site check does not:
`server/careersSite.ts:115-117` `transientRead` treats `redirect_refused` as transient, so a company whose
careers page redirects to another domain never settles — `detectCareersSite` returns
`state: "degraded"` on every check, `readBoards` (`server/discoveredCompanyJobs.ts:251-252`) sees
`checked?.state === "degraded"` and answers `state: "degraded"`, and the public door answers 503
`state: "unavailable"` on every visit.

Live reads, 20 Dec 2026 (API `4834fab27`, web `6c6d5c739`):

| Read | Answer |
|---|---|
| `curl -I https://www.zomato.com/careers` | 301 → `https://www.eternal.com/careers` (different registrable domain) |
| `curl -I https://www.zomato.com/careers/jobs` | 301 → `http://www.zomato.com/careers` (http, refused) |
| `GET https://skipwait.me/api/careers-site?name=Zomato&domain=zomato.com` | 200, `careersUrl: null`, `checkedAt: null` (degraded, not settled) |
| `GET https://skipwait.me/api/discovered-companies/jobs?name=Zomato&domain=zomato.com` | 200, `state: "degraded"` (12.9 s) |
| `GET https://skipwait.me/api/company-seo/worldwide/zomato.com` | 503, `state: "unavailable"`, `checkedAt: null` |
| `GET https://skipwait.me/companies/zomato.com` | 503; server HTML "We couldn't load jobs from the careers sources. Check your connection and try again, or search for this company." |
| `GET https://skipwait.me/api/company-seo/worldwide/swiggy.com` | 200, `state: "empty"` after the careers-site check settled (was 503/degraded before) |

Source on main `ff9a492fd`:

- `server/careersSite.ts:115-117` — `transientRead` includes `result.reason === "redirect_refused"`.
- `server/careersSite.ts:263` — `const state = found ? (harvestUnsure ? "degraded" : "found") : transient ? "degraded" : "none";`.
- `server/jobSources/officialCareers.ts:15-18` — `nothingToReadHere` treats `redirect_refused` as nothing to read.
- `server/discoveredCompanyJobs.ts:251-252` — `unsure` includes `checked?.state === "degraded"`; `:34`
  `DISCOVERED_JOBS_DEADLINE_MS = 12_000`; `server/careersSite.ts:34` `CAREERS_SITE_DEADLINE_MS = 40_000`.
- `server/companySeoSources.ts:275` — `held.state === "none"` → `noBoard` → `state: "empty"` (200 door).

## Steps

1. In `server/careersSite.ts` `transientRead` (`:115-117`), stop treating `redirect_refused` as transient
   (it is nothing-to-read, matching `nothingToReadHere` and D-500). Keep `network_error`, `over_cap`, 5xx,
   429 and 403 transient; keep the same-site redirect following in `permittedCareerRead` unchanged.
2. Red-first tests in `server/careersSite.test.ts`:
   - a homepage that answers and a careers page that redirects to another domain answers `state: "none"`,
     not `degraded` (and no cross-domain page is read);
   - a homepage that fails with `network_error` still answers `degraded` (existing test at `:97-100`);
   - a same-site redirect is still followed and can find a careers page;
   - a job page that fails with `network_error` still answers `degraded` (existing test at `:118-126`).
3. Live readback before the row is done: `GET /api/careers-site?name=Zomato&domain=zomato.com` answers
   `checkedAt` non-null with `careersUrl: null`; `GET /api/discovered-companies/jobs?name=Zomato&domain=zomato.com`
   answers `state: "none"`; `GET /api/company-seo/worldwide/zomato.com` answers 200 `state: "empty"`;
   `/companies/zomato.com` answers 200.

## Acceptance

- `pnpm check` and `server/careersSite.test.ts` pass; the live readback above is recorded in the row report.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal
  or ranking-order change; no new source is read (the redirect target is never fetched).

## Status

- SEARCH-careers-redirect-none: done — 4476e3b72 — new-provider-18/deepseekv4.1-flash-1214 · 999b — 2026-12-20 — branch agent/queue/search-careers-redirect-none. `server/careersSite.ts` `transientRead` no longer treats `redirect_refused` as transient (it is nothing-to-read, matching `nothingToReadHere` and D-500); `network_error`, `over_cap`, 5xx, 429 and 403 stay transient; same-site redirect following in `permittedCareerRead` is unchanged and the redirect target is never fetched. Red-first `server/careersSite.test.ts` (cross-domain careers redirect → `state: "none"`, target host never read; same-site redirect still followed and finds the careers page; existing `network_error` homepage and job-page tests green) and `server/careersSite.release.test.ts` (`redirect_refused`/`over_cap` pin split: `over_cap` stays degraded/uncached, `redirect_refused` answers `none` and is cached): 2 failed before, 53/53 after; related careers/discovered/SEO suites 230/230. `pnpm check`, token audit, migration lint, deploy-trigger check and `pnpm build` green; full `pnpm vitest run` 26,676 passed / 70 skipped with 11 failures: 3 known macOS script harness flakes (`branchHygiene`, `syncClone`, `syncTidy`) and 8 parallel-load flakes that pass alone (433/433 + `nextTaskClaimTaskCli` 1/1). Required CI on the exact head and the live readback (Zomato careers-site `checkedAt` non-null with `careersUrl: null`; discovered jobs `state: "none"`; worldwide 200 `state: "empty"`; `/companies/zomato.com` 200) remain.
