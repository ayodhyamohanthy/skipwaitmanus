# KEYWORD-demand-admin-ranking: the wish-demand ranking route has no admin screen

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1700000.md) · `agent/queue/keyword-demand-admin-ranking` · no dependencies. Implementation needs a separate assignment.

**Human:** the admin ranking route that says which companies people asked to be referred at while no verified employee exists went live on 23 Dec (PR #4838, `1a1741047`), but no admin page calls it — an administrator cannot see the ranking that decides where to recruit a first referrer (D-064). `/admin/flow-health` shows the D-064 corridor from pending requests only.

## Evidence (30 Dec 2026; origin/main `e95d853997`; live API/web `04c188b2a5`; code read and live probe)

- **The live admin route.** `shared/companyReferralDemand.ts:10` `ADMIN_COMPANY_REFERRAL_DEMAND_PATH = "/api/admin/company-referral-demand"`; `:33-38` `adminCompanyReferralDemandRowSchema = { companySlug, seekers, firstAskedAt, lastAskedAt }` and `:41-43` `adminCompanyReferralDemandResponseSchema = { companies: [...] }`. `server/companyReferralDemandRoutes.ts:161-180` serves `GET /api/admin/company-referral-demand`: no session → 401 `"Sign in first."`; non-admin → 403 `"Not allowed."` (`:170`); `limit` clamped 1..200 default 50 (`:20-21,171-172`); the rows are ranked by distinct `actorUserId` per company slug from `operationalActivityLogs` action `company_referral_demand.request` (`:18,83-99`); 503 `"We could not load that right now."` on a store failure. Live 30 Dec 2026 ~17:03 UTC: `GET https://skipwait.me/api/admin/company-referral-demand` with no session → `401 {"error":"Sign in first."}`, `Cache-Control: private, no-store`.
- **Nothing calls it.** On main `e95d853997`, `client/src` has 0 occurrences of `company-referral-demand` or `companyReferralDemand`; no admin API helper, page, panel or test names the route. So the live ranking has no screen and stays empty in normal use.
- **Where the D-064 corridor is shown today (and why it is not this).** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:1-22` composes `/admin/flow-health` from `loadFlowHealth` (`client/src/pages/goal/admin-ops/adminOpsApi.ts:115-164`, `fetch("/api/admin/flow-health", { headers, credentials: "include" })`) and panels such as `GoalSignupAttributionPanel` (`:208`), `UnmatchedCompanyDomains` (`:210`) and `GoalFlowBaselinePanel` (`:212`); `GoalFlowBaselinePanel` reads the waiting-demand corridor derived from pending requests / referrer availability (`server/flowBaseline.ts` via `/api/admin/flow-health`), not the wish rows `company_referral_demand.request`.
- **The admin UI patterns to follow.** `client/src/pages/goal/admin-ops/adminOpsApi.ts` holds the `/admin/*` reads with `credentials: "include"`, typed error mapping and strict parsing; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx` and `GoalResponseTimePanel.tsx` show the panel conventions (`OpsPanel`, loading skeleton, empty and unavailable states) tested by `flowHealth.goal.test.tsx`, `GoalJobsCoverage.test.tsx` and `GoalReachPanel.test.tsx`.
- **Tests today.** `server/companyReferralDemandRoutes.test.ts` covers the route's 401/403/ranking/limit over an in-memory store; no client test names the admin ranking.
- **Not covered** (30 Dec 2026, origin/main `e95d853997`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): no row, decision or packet mentions company referral demand or its admin ranking; the nearest rows are the D-064 flow-health and supply reads (`ADMIN-demand-full-list`, `ADMIN-demand-summary`, `ADMIN-supply-reading-email` — done) and the D-086 public demand list (`EXPLORE-demand-list-visible` — done), none of which reads the wish rows; no open pull request touches `shared/companyReferralDemand.ts`, `server/companyReferralDemandRoutes.ts` or the admin-ops files for it.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/adminOpsApi.ts`, `client/src/pages/goal/admin-ops/CompanyReferralDemandPanel.tsx` (new), `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/companyReferralDemand.goal.test.tsx` (new), this packet and its row file.

- **`client/src/pages/goal/admin-ops/adminOpsApi.ts`** — add `loadCompanyReferralDemand()` calling `GET /api/admin/company-referral-demand` with `credentials: "include"` and the same admin headers/error mapping as `loadFlowHealth`, parsing with `adminCompanyReferralDemandResponseSchema`; admin-only, never called on a non-admin page.
- **`client/src/pages/goal/admin-ops/CompanyReferralDemandPanel.tsx`** (new) — a plain-word panel ("Companies where people asked to be referred, with no verified employee yet" or equivalent) rendering the `{ companies }` ranking: company slug (never a private domain, email or person), distinct seekers, first asked and last asked, in a table/list matching the existing admin-ops parts; explicit loading skeleton, honest empty state (no one has asked yet), unavailable/error state with a retry, and a link to the company page (`/explore/<slug>`) where one exists; keyboard reachable, 390 and 1280 layouts; no new network on other admin pages.
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — mount the panel on `/admin/flow-health` beside the baseline panel (`:208-212`), using its own query key and the page's existing re-check/invalidation; the route is always mounted (no switch), so the panel always renders for an admin.
- **`client/src/pages/goal/admin-ops/companyReferralDemand.goal.test.tsx`** (new, red first) — pins: loading, empty, populated rows, unavailable with retry; the request goes to `/api/admin/company-referral-demand` with credentials and renders no person/email/request text; 403/401 render the unavailable state, not a crash; `GoalAdminFlowHealth` renders the panel; nothing renders another account's row.

**Not in scope:** the server route, contract or store (`shared/companyReferralDemand.ts`, `server/companyReferralDemandRoutes.ts`); the seeker control (`KEYWORD-demand-seeker-control`); the promised join email (`KEYWORD-demand-join-email`); the D-064 flow-health baseline or its waiting-demand corridor; the D-086 public demand list; any new endpoint, permission, switch, schema, migration, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`client/src/pages/goal/admin-ops/companyReferralDemand.goal.test.tsx` fails on main `e95d853997` (no panel, no API helper, no caller) and passes after; existing `flowHealth.goal.test.tsx`, `GoalJobsCoverage.test.tsx` and the admin-ops suites stay green.

## 10/10 precheck (D-437)

- **Any admin on desk and phone:** opens `/admin/flow-health`, sees the wish-demand ranking or an honest empty/unavailable state, and can open a company page from a row.
- **Truth (D-153):** every count and date is the route's own answer; zero demand says so instead of printing zeros or invented rows; a failed read says unavailable, never an empty list.
- **Privacy:** aggregate slug and distinct seeker counts only — no person, email, user id, request text or private domain; the panel is admin-only and reads only the admin route.
- **No new cost or risk:** one read on one admin page; no write, no switch, no schema, no dependency.

## Acceptance

- Red-first pins fail before and pass after; `companyReferralDemand.goal.test.tsx`, `flowHealth.goal.test.tsx` and the affected admin-ops suites are green; `pnpm check` and required CI on the exact head pass (D-082).
- The panel loads `/api/admin/company-referral-demand` with credentials, renders loading/empty/error/retry states, and never shows a person, email or request text.
- No change to the server route, contract or store; no change to the seeker control, join email, D-064 baseline or D-086 public demand list; no schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order change.

## Sources

- Code on origin/main `e95d853997`: `shared/companyReferralDemand.ts:10,33-43`; `server/companyReferralDemandRoutes.ts:20-21,83-99,161-180`; `server/companyReferralDemandRoutes.test.ts`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:1-22,208-212`; `client/src/pages/goal/admin-ops/adminOpsApi.ts:115-164`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`; `client/src/pages/goal/admin-ops/GoalResponseTimePanel.tsx`; `flowHealth.goal.test.tsx`; PR #4838 (merged 2026-12-23T01:40:59Z, `1a1741047`: "admin ranking only", "Not in this change: ... the admin screen").
- Live probe 30 Dec 2026 ~17:03 UTC on `https://skipwait.me`: `GET /api/admin/company-referral-demand` (no session) → `401 {"error":"Sign in first."}`, `Cache-Control: private, no-store`; `/api/health/ready` → `04c188b2a5b568d9fbee4095b026773ad969a71b`; `/build-info.json` targetSha the same, builtAt `2026-12-30T17:10:02.512Z`.
- D-1700000, D-064, D-086, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- KEYWORD-demand-admin-ranking: done — e85061583 — DeepSeek · 7726 — 2026-12-30 — branch agent/queue/keyword-demand-admin-ranking — mounted CompanyReferralDemandPanel on /admin/flow-health beside the baseline panel (link per company slug to /explore/<slug>, distinct seekers, first/last asked, loading/empty/unavailable+retry, no person/email/request text) and added loadCompanyReferralDemand in adminOpsApi.ts on GET /api/admin/company-referral-demand (credentials, strict adminCompanyReferralDemandResponseSchema); re-check refreshes a loaded ranking; red-first 8 failing in companyReferralDemand.goal.test.tsx before the fix; Gate: check 0, token audit OK, migration lint OK, deploy triggers OK, admin-ops 13 files / 223 tests pass, build 0; merged with origin/main 8866a8c04 (full suite 36626 passed, 74 skipped: 5 load flakes pass alone, 3 script tests fail on this Mac's /private/var temp path, unrelated); live readback pending.
