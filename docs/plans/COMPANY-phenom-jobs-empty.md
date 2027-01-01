# COMPANY-phenom-jobs-empty: the phenom employers' company pages say there are no jobs while the catalog holds 1,981

**Registration only · 26 Dec 2026 · `todo` · Tier 2 · P1 (named by the decision `D-1279`).** [D-1279](../decisions/D-1279.md) · `agent/queue/company-phenom-jobs-empty` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens `/explore/cisco` (or `/explore/adobe`, `/explore/mastercard`) to see the company's open roles and ask for a referral. The page says "No listed jobs were found in the latest careers-source check." and shows no jobs, while the catalog holds 1,221 Cisco, 288 Adobe and 472 Mastercard jobs and `/api/companies/cisco/jobs` returns them. The page is also left out of the sitemap.

## Evidence (25-26 Dec 2026; main `337090d77`, live web and API `3646e6884`)

Public reads, 25 Dec 2026 19:30-19:45 UTC:

- **The company SEO document is empty for all three phenom employers.** `GET /api/company-seo/directory/cisco` → `state: "empty"`, `total: 0`, `jobs: []`, `sources: [{key: "phenom-1", provider: "phenom", boardUrl: "https://careers.cisco.com/", checkedAt: "2026-12-25T19:00:25.000Z"}]`. Same shape for `adobe` (`careers.adobe.com`) and `mastercard` (`careers.mastercard.com`).
- **The company page says so to a seeker.** Raw `GET /explore/cisco` HTML carries `Jobs at Cisco`, `No jobs were returned by these checked careers sources.` and `Source 1: phenom careers source`; the hydrated page (390×844, signed out) renders `No listed jobs were found in the latest careers-source check.` and a `Retry careers check` button. Same copy on `/explore/adobe` and `/explore/mastercard`.
- **The catalog holds the jobs and the company's own jobs API returns them.** `GET /api/companies/cisco/jobs` → 50 jobs, all `sourceId: 775`, `applyUrl` host `cisco.wd5.myworkdayjobs.com`, `source: {provider: "phenom", boardToken: "careers.cisco.com", status: "verified"}`, `syncedAt: "2026-12-25T19:00:25.000Z"`, `completeness: "complete"`. Same for adobe (`adobe.wd5.myworkdayjobs.com`) and mastercard (`mastercard.wd1.myworkdayjobs.com`).
- **Search totals:** `GET /api/jobs/results?q=cisco&offset=0` → `total` 1,221, first 50 all on `cisco.wd5.myworkdayjobs.com`; `q=adobe` → 288 (all `adobe.wd5.myworkdayjobs.com`); `q=mastercard` → 472 (all `mastercard.wd1.myworkdayjobs.com`).
- **The phenom board itself answers the same links:** `POST https://careers.cisco.com/widgets` (the reader's own body) → 200, `totalHits` 1,221, every sampled `applyUrl` on `cisco.wd5.myworkdayjobs.com`; `careers.adobe.com` → 278 (`adobe.wd5.myworkdayjobs.com`); `careers.mastercard.com` → 471 (`mastercard.wd1.myworkdayjobs.com`).
- **The sitemap drops the three pages:** `GET /sitemap-pages.xml` includes `/explore/stripe` and not `/explore/cisco`, `/explore/adobe` or `/explore/mastercard` (an empty document is not indexable).

Code read on main `337090d77`:

- `server/companySeoSources.ts:135-139` — `withinDomain(host, domain)` and `withinBoard(apply, board)`; `:172-174` in `evidenceFromBoard`: `const onDomain = withinDomain(apply.hostname, input.domain); const boardIndex = boards.findIndex(board => withinBoard(apply, board)); if (!onDomain && boardIndex < 0) continue;`
- `server/companySeoSources.ts:127-131` — `boardUrlsFor` for `phenom` returns `[`https://${host}/`]` (the careers host, e.g. `careers.cisco.com`).
- `server/jobSources/phenom.ts:122` — the reader keeps the site's own apply target (`applyUrl: job.applyUrl`), which for all three admitted hosts is the employer's Workday host.
- `server/jobSources/sourceAdmission.ts:146-150` — `ADMITTED_PHENOM_HOSTS` = `careers.adobe.com`, `careers.cisco.com`, `careers.mastercard.com` (D-1149).
- `server/companySeoSources.ts:257-300` — `readDirectory` reads the selected source's unclosed catalog jobs and passes them to `evidenceFromBoard`, so every phenom job fails the domain/board check and the document is `empty` with `total: 0`.

**No row or open pull request covers it:** the board (1,571 rows) and open pull requests checked 26 Dec 2026 show no row for phenom company pages, an empty SEO document for a phenom employer, or the applyUrl host filter. `JOBS-phenom` (D-1149) built the reader; `JOBS-smartrecruiters-description` is the description reader; `COMPANY-presence-empty-source` is the presence line and share prompt; `EXPLORE-company-jobs-more` is the 50-job cap link; `SEARCH-employer-diversity` is the search page spread.

## What to build (`owns`)

- **`server/companySeoSources.ts`** — make `evidenceFromBoard` list a phenom board's own postings. A phenom board is the employer's own careers host (`careers.cisco.com`), and its payload's own `applyUrl` points at the employer's ATS (`cisco.wd5.myworkdayjobs.com`), which is neither the company domain nor the board path. Accept the applyUrl when it is the employer's own apply target — the host the board's own payload uses — while keeping the existing domain/board-path rule for every other provider and never accepting a link from a caller. Keep the posting's own `applyUrl` (never constructed), the posted-date and dedupe rules, the `phenom-1` source key, and a `state: "ready"` document with up to 50 jobs and the true `total`.
- **`server/companySeoSources.test.ts`** — red-first tests: a phenom record whose jobs apply on the employer's Workday host yields `state: "ready"` with those jobs and `total` = all open jobs; a job whose applyUrl is on an unrelated host is still dropped; a non-phenom provider keeps today's domain/board-path rule; the existing `evidenceFromBoard` tests stay green.
- **`shared/companySeo.ts`** — the public document schema's own apply-URL containment check (`createCompanySeoDocumentSchema`) must accept the same phenom apply host, or the snapshot/document validation rejects the ready evidence and the page answers `unavailable` (found on the live readback after PR #5702: the document schema still required the apply URL on the employer domain or board path). Same rule: for a phenom source only, accept a job whose applyUrl host is the host the board's payload carries (the majority apply host among that source's jobs); any other host is still rejected and every other provider keeps the domain/board-path rule. The document shape is unchanged.
- **`shared/companySeo.test.ts`** — red-first test: a phenom document whose jobs apply on the employer's Workday host parses; a job on an unrelated host (including another Workday employer's host) is still rejected.
- **`docs/plans/COMPANY-phenom-jobs-empty.md`**, **`docs/plans/tasks/1479-COMPANY-phenom-jobs-empty.json`**, **`docs/plans/assignments.json`** — row state only.

Design notes (recommended, not prescriptive):

- The allow rule must be derived from the board's own payload/record, not from a caller-supplied URL and not from a wildcard suffix (`myworkdayjobs.com` is shared by every Workday employer). A phenom record's own `applyUrl` host is the employer's apply target; the same host must be the one the board's payload carries.
- Keep the existing rule for every other provider: a job is listed only when its link stays on the company's domain or on the checked board's own path.

Not in scope: changing the phenom reader, the catalog sync, which jobs are read, the response schema or any UI copy; no new data source, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-fairness change (D-006/D-040: relevance only, never a paid rank).

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run server/companySeoSources.test.ts`, `pnpm build` and the required CI on the exact head pass (D-082).
- Live readback after release: `GET /api/company-seo/directory/cisco` → `state: "ready"`, `total` 1,221 (or the day's count), `jobs` 50, `sources` `phenom-1`; `/explore/cisco` at 390 and 1280 shows the jobs list (not "No jobs were returned by these checked careers sources."); same for `adobe` and `mastercard`; `/sitemap-pages.xml` includes the three pages.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or match-set change.

## Sources

- Live reads 25 Dec 2026 (web and API `3646e6884`): `/api/company-seo/directory/cisco|adobe|mastercard`, `/api/companies/cisco|adobe|mastercard/jobs`, `/api/jobs/results?q=cisco|adobe|mastercard&offset=0`, `POST https://careers.cisco.com/widgets`, `https://careers.adobe.com/widgets`, `https://careers.mastercard.com/widgets`, `/explore/cisco|adobe|mastercard` (raw HTML and 390×844 browser), `/sitemap-pages.xml`.
- `server/companySeoSources.ts:127-139, 155-210, 257-300`; `server/jobSources/phenom.ts:122`; `server/jobSources/sourceAdmission.ts:146-150`; `server/jobCatalogRoutes.ts:211-222, 791-801`.
- D-1149, D-430, D-537, D-452, D-437, D-153, D-434, D-200, D-085.

## Status

- COMPANY-phenom-jobs-empty: in progress — new-provider-20/deepseekv4.1-flash-1214 · ad50 — 2026-12-26 — branch agent/queue/company-phenom-jobs-empty
- COMPANY-phenom-jobs-empty: follow-up — new-provider-20/deepseekv4.1-flash-1214 · ad50 — 2026-12-26 — PR #5702 merged as `29c28a6f6`; live readback on API `b31b8b212` showed the SEO document still `unavailable` because `shared/companySeo.ts`'s document schema rejected the phenom Workday apply host (snapshot validation failed). Added the same phenom apply-host rule to `createCompanySeoDocumentSchema` with a red-first test in `shared/companySeo.test.ts`; owns extended to `shared/companySeo.ts` and `shared/companySeo.test.ts`.
- COMPANY-phenom-jobs-empty: done — 0e572df76 — verified 2026-12-28 (verification re-sync, D-986) by new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 0ef0 — [PR #5718](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5718) (head `6a848febf`, merged 2026-12-26T06:56:53Z) merged as `0e572df7649e1ee9dfe2fcab55ddcde983c92b1d` and PR #5702 merged as `29c28a6f6`, both ancestors of `origin/main` `145afe635` and of live web and API `ec9e09781acb4f5981090faf7d53c9fff3fce324`; PR #5718 changed only `shared/companySeo.ts`, `shared/companySeo.test.ts`, this packet, `docs/plans/tasks/1479-COMPANY-phenom-jobs-empty.json` and `docs/plans/assignments.json`. On `main` `145afe635`: `server/companySeoSources.ts` accepts a phenom job's applyUrl when its host is the board payload's own apply host (`phenomApplyHost`) and keeps the domain/board-path rule for every other provider; `shared/companySeo.ts` accepts the same phenom apply host in `createCompanySeoDocumentSchema` and rejects any other host. Focused `server/companySeoSources.test.ts` + `shared/companySeo.test.ts` pass 2 files / 142 tests. Live 2026-12-28: `GET /api/company-seo/directory/cisco` → `state` ready, `total` 1207, 50 jobs, source `phenom-1` (`https://careers.cisco.com/`), first job applyUrl on `cisco.wd5.myworkdayjobs.com`; `adobe` → ready, `total` 277, 50 jobs; `mastercard` → ready, `total` 464, 50 jobs; `/sitemap-pages.xml` includes `/explore/cisco`, `/explore/adobe` and `/explore/mastercard`. Hydrated signed-out 390 and 1280 (headless Chromium): `/explore/cisco` shows `Jobs at Cisco` + `50 of 1207 jobs from the latest source check. Checked Dec 28.` with 50 job cards; `/explore/adobe` shows `Jobs at Adobe` + 33 job cards; `/explore/mastercard` shows `Jobs at Mastercard` + 50 job cards; none shows "No listed jobs were found" or "No jobs were returned". No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or match-set change. Every remaining live acceptance leg verified.
