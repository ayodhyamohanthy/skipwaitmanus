# COMPANY-presence-label-consistent: the company page says "Referrers here" in server HTML and the loading shell, then "Verified referrers have joined" after hydration, and the supply kit quotes the wrong label

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10000000.md) · `agent/queue/company-presence-label-consistent` · no dependencies.

**Human:** a seeker opens `/explore/tcs` (a company with verified referrers). The server HTML and the route loading shell say "Referrers here"; once the page hydrates the same line changes to "Verified referrers have joined". The founder's D-064 supply kit (`docs/SUPPLY_SPRINT.md:236`) tells him the company page says "Referrers here", so his script quotes a label the hydrated page no longer shows. One shared company-page label ("Verified referrers have joined") across SSR, the route loading shell and the hydrated page removes the swap; search and job list rows keep their short "Referrers here" label.

## Evidence (30 Dec 2026; origin/main `68907e0d72`; live API/web `6530a7f75c`; code read, raw curl and hydrated Playwright)

- **The rule.** D-153 (frozen writing rule): wording states the actual fact plainly. D-439 sets the no-referrer line "Request now · goes to <Company> employees as they join". D-818's hydrated company presence line for a verified company is "Verified referrers have joined" (`docs/plans/COMPANY-presence-empty-source.md:60,90,108,126`, whose live acceptance records `/explore/tcs` showing `Verified referrers have joined`); D-840 names both public labels "Referrers here" and "Verified referrers have joined".
- **The page contradicts itself between SSR and hydration.** `curl https://skipwait.me/explore/tcs` at 2026-12-30 20:41:18 UTC (live web/API `6530a7f75c2308f9382ef53ac897e5f7925526a6`) contains "Referrers here" 1 and "Verified referrers have joined" 0; the same URL hydrated in Playwright Chromium at 1280x800 (20:41:27 UTC, `meta[name=git-commit]` `6530a7f75c`) body text contains "Referrers here" 0 and "Verified referrers have joined" 1.
- **The three renderers.** `shared/companySeoHtml.ts:53` `presenceMarkup` renders `referrerPresenceLabel(document.presence, document.name)` → "Referrers here" for `present` (`shared/referrerPresenceCopy.ts:11`). `client/src/pages/explore/CompanySeoLoading.tsx:64` (`CompanySeoRouteLoading`, mounted from `client/src/App.tsx:29`) renders `referrerPresenceLabel(company.presence, company.name)` → "Referrers here". `client/src/pages/explore/CompanyPresence.tsx:33` renders the hardcoded "Verified referrers have joined" for `present`; it is used by hydrated `CompanyJobs.tsx:228` and `CompanySeoDirectory.tsx:97`.
- **Search and job rows keep the short label.** `client/src/pages/explore/SearchJobList.tsx:28`, `client/src/pages/jobs/JobsResultsFacts.tsx:6` and `client/src/pages/explore/ExploreDiscoveredCompany.tsx:86` call `referrerPresenceLabel(job.referrerPresence, ...)`; `universalSearch.test.tsx:390`, `JobsResultsPage.test.tsx:184` and `discovery.goal.test.tsx:519` pin "Referrers here" there.
- **The supply kit quotes the wrong label for a company page.** `docs/SUPPLY_SPRINT.md:236`: "A company page says \"Referrers here\" once at least one verified referrer has joined, otherwise \"Request now · goes to {Company} employees as they join\" (D-174, D-176, D-439)." The hydrated company page says "Verified referrers have joined"; `scripts/supplyKitContract.test.ts` has no presence-wording pin.
- **Not covered** (30 Dec 2026, origin/main `68907e0d72`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): `COMPANY-presence-empty-source` (D-818) chose "Verified referrers have joined" for the hydrated line but did not change the SSR or loading label; `COMPANY-presence-freshness` (D-840) covered the staleness verdict, not the wording; no row, packet or decision names the SSR/hydration mismatch or the kit line; open PR #4886 (PULL-standing-ask) touches `shared/referrerPresenceCopy.ts` for other functions (shared-file overlap declared, D-314), and no open PR touches `CompanyPresence.tsx`, `CompanySeoLoading.tsx` or `shared/companySeoHtml.ts`.

## What to build (`owns`)

`shared/referrerPresenceCopy.ts`, `shared/companySeoHtml.ts`, `shared/companySeoHtml.test.ts`, `client/src/pages/explore/CompanyPresence.tsx`, `client/src/pages/explore/CompanySeoLoading.tsx`, `client/src/pages/companySeo.test.tsx`, `client/src/pages/explore/companyJobs.test.tsx`, `docs/SUPPLY_SPRINT.md`, `scripts/supplyKitContract.test.ts`, this packet and its row file.

- **`shared/referrerPresenceCopy.ts`** — add `companyPresenceLabel(presence, companyName)`: "Verified referrers have joined" for `present`, `referrerPresenceLabel("none", companyName)` for `none`; keep `referrerPresenceLabel`'s "Referrers here" for search and job list rows.
- **`shared/companySeoHtml.ts:53`** and **`client/src/pages/explore/CompanySeoLoading.tsx:64`** — render `companyPresenceLabel(...)` so the server-rendered page and the route loading shell match the hydrated page.
- **`client/src/pages/explore/CompanyPresence.tsx:33`** — render `companyPresenceLabel(presence, name)` instead of the hardcoded string (same output).
- **`docs/SUPPLY_SPRINT.md:236`** — "A company page says \"Verified referrers have joined\" once at least one verified referrer has joined, otherwise \"Request now · goes to {Company} employees as they join\" (D-174, D-176, D-439). Search and job rows beside a company say \"Referrers here\"."
- **Red-first pins:** `shared/companySeoHtml.test.ts:200-205` (present SSR text equals "Verified referrers have joined", not "Referrers here"); `client/src/pages/companySeo.test.tsx` (route loading shell and hydrated company page say "Verified referrers have joined"); `scripts/supplyKitContract.test.ts` (kit sentence says the company page says "Verified referrers have joined" and names "Referrers here" only for search and job rows); keep `companyJobs.test.tsx`, `universalSearch.test.tsx`, `JobsResultsPage.test.tsx` and `discovery.goal.test.tsx` green.

## Red-first test (fails before the change)

- `shared/companySeoHtml.test.ts` present-SSR case fails on today's `shared/companySeoHtml.ts` (raw HTML says "Referrers here" via `referrerPresenceLabel`); the loading-shell pin in `client/src/pages/companySeo.test.tsx` fails on today's `CompanySeoLoading.tsx`; the supply kit pin fails on today's `docs/SUPPLY_SPRINT.md:236`; all pass after the helper and kit sentence change.

## 10/10 precheck (D-437)

- **Any seeker on a company page:** the presence line is the same in the server HTML, the route loading shell and the hydrated page ("Verified referrers have joined" or "Request now · goes to <Company> employees as they join"), and it does not change after hydration.
- **List rows unchanged:** search, job and discovery lists keep "Referrers here", pinned by their existing tests.
- **Truth:** presence verdicts unchanged (`server/companyDirectory.ts`, D-840); only the wording source is shared.
- **No new cost or risk:** one helper used by three renderers, tests and one kit sentence; no server, data, switch or dependency change.

## Acceptance

- Red-first pins fail before and pass after; `shared/companySeoHtml.test.ts`, `client/src/pages/companySeo.test.tsx`, `client/src/pages/explore/companyJobs.test.tsx`, `client/src/pages/explore/universalSearch.test.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/goal/discovery/discovery.goal.test.tsx` and `scripts/supplyKitContract.test.ts` are green; `pnpm check` and required CI on the exact head pass (D-082).
- No change to presence computation, `referrerPresenceLabel`'s list wording, availability, privacy, schema, migration, switch, environment key, dependency, price, money, login rule, identity, legal text or ranking order.

## Sources

- Code on origin/main `68907e0d72`: `shared/referrerPresenceCopy.ts:11`; `shared/companySeoHtml.ts:53`; `shared/companySeoHtml.test.ts:200-205`; `client/src/pages/explore/CompanyPresence.tsx:33`; `client/src/pages/explore/CompanySeoLoading.tsx:64`; `client/src/pages/explore/CompanySeoDirectory.tsx:97`; `client/src/pages/explore/CompanyJobs.tsx:228`; `client/src/pages/explore/SearchJobList.tsx:28`; `client/src/pages/jobs/JobsResultsFacts.tsx:6`; `client/src/App.tsx:29`; `docs/SUPPLY_SPRINT.md:236`; `scripts/supplyKitContract.test.ts`.
- Docs: `docs/decisions/D-10000000.md`; `D-439` and `D-840` lines in `docs/DECISIONS.md`; `docs/plans/COMPANY-presence-empty-source.md:60,90,108,126`; `D-153.md`; `D-437.md`; `D-434.md`; `D-200.md`; `D-085.md`; `D-515.md`.
- Live readback, 30 Dec 2026 20:41 UTC: raw `GET https://skipwait.me/explore/tcs` "Referrers here" 1, "Verified referrers have joined" 0; hydrated Playwright 1280x800 at `meta[name=git-commit]` `6530a7f75c2308f9382ef53ac897e5f7925526a6` "Referrers here" 0, "Verified referrers have joined" 1; `/api/health/ready` commitSha and `/build-info.json` targetSha `6530a7f75c2308f9382ef53ac897e5f7925526a6` (builtAt 2026-12-30T20:20:59.960Z).

## Status

- COMPANY-presence-label-consistent: in progress — ZCode DeepSeek · 16f2 — 2026-12-30 — branch agent/queue/company-presence-label-consistent (red-first pins, then the companyPresenceLabel helper and kit line; claim 2a0418bd91).
