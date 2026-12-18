# QUALITY-ten: 10/10 for every change and the whole platform (D-528)

> **Owner, Dec 16 2026:** "10/10 only meets the global standard else we cant become #1 in job referral platform"; "10/10 is our goal for entire platform we should strive to make it 10/10".

## What 10/10 means

A change is 10/10 only when every item below holds and links to its evidence. A score without a link counts as 0.

1. The D-437 precheck is written in the packet before the build: any user, device, entry path, location and network, and the empty, error and offline states.
2. Signed-in journeys pass for each audience on desktop and phone, with 1280 and 390 captures (D-430).
3. `Gauge: … = 8/8` for a user surface ([`MAGIC_GAUGE.md`](../MAGIC_GAUGE.md)).
4. `Agent: … = 4/4` for a user surface or public endpoint ([`AGENT_READY.md`](../AGENT_READY.md)).
5. Every sentence is true today (D-153).
6. Required CI is green.

**Exception:** a P0 fix for live breakage or a money, privacy, safety or sign-in defect ships at once. Its row stays open until the surface is back at 10/10.

## Rows

### `PROCESS-ten-gate` (Tier 2, P1)
- The pull-request template asks for the 10/10 evidence (items 1-6).
- A CI check (`scripts/ten-gate.mjs`, with tests) refuses a pull request that changes `client/` or a public endpoint unless its body carries `Gauge: … = 8/8` and `Agent: … = 4/4` lines, each with at least one link, or a line `P0 exception: <row id>`.
- Acceptance: red-first tests for a missing line, a score below the bar, a line with no link and the P0 exception; the check runs in required CI.
- Landed: `scripts/ten-gate.mjs` and `scripts/tenGate.test.ts` (18 tests), the `10/10 evidence gate` step in the required `typecheck` job of `.github/workflows/ci.yml` (pull requests only, skipped for a verified empty diff), and the `10/10 evidence` section in `.github/pull_request_template.md`. Editing the PR body does not re-trigger CI; push again (an empty commit is fine) so the gate reads the new body. The public-endpoint list lives in `PUBLIC_ENDPOINT_FILES` + `functions/` in the script; a test fails if any listed file stops existing.

### `QUALITY-platform-audit` (Tier 3, P1)
- Score every live surface and journey (seeker, referrer, employer, admin, agent) against items 2-5 with evidence, at 1280 and 390, using the signed-in Live QA runner (no passwords in sessions).
- Publish the table below, one row per surface, with each score and its evidence link.
- Register one queue row per gap, named for the surface and the failing check.
- Acceptance: every route in `docs/plans/GOAL_UI_COVERAGE.md` has a row; every score below the bar has a queued row.

**Audit result (16–17 Dec 2026):** the platform scorecard below covers all 124 route lines of `GOAL_UI_COVERAGE.md` §2 with their evidence links, and the seven gap rows below are registered in `docs/plans/assignments.json`.

### Gap rows registered by `QUALITY-platform-audit` (16–17 Dec 2026)

Each row's packet is this file; the scorecard's Gap row column names them. An evidence row proves or scores its surface; any real defect it finds becomes its own row (D-200).

| Row | Tier | Surface | Failing check |
| --- | --- | --- | --- |
| `QUALITY-public-agent-read` | 2 | the 15 public URLs that serve the home shell (`/help`, `/sign-in`, `/guidelines`, `/safety`, `/report`, `/suggest-company`, `/for-companies`, `/developers`, `/offline`, `/app-states`, `/emails`, `/verify`, `/reviewer-sign-in`, `/forgot-password`, `/reset-password`) and `/status` without JSON-LD | Agent read 0/2 (1/2 on `/status`) |
| `QUALITY-public-10-evidence` | 3 | live public routes without a recorded 10/10 proof | Gauge 8/8, Agent 4/4, 1280/390 journeys, true-today link |
| `QUALITY-seeker-10-evidence` | 3 | live seeker routes outside the core journey (`JOURNEY-seeker-10`) | same |
| `QUALITY-referrer-10-evidence` | 3 | live referrer routes outside the verified journey states (`JOURNEY-referrer-10`) | same |
| `QUALITY-employer-10-evidence` | 3 | `/employer`, `/employer/talent`, `/employer/billing`, `/employer/opportunities`, `/post-opportunity` | same |
| `QUALITY-admin-10-evidence` | 3 | `/admin*` and `/admin-review` | same (sandbox/e2e proof; production blocked by `QA-admin-demo-access`) |
| `QUALITY-tokenised-10-evidence` | 3 | `/fast/:linkCode`, `/refer/:companySlug/:vanityAlias`, `/r/:token`, `/appeal/:token`, `/share-card/:token` | same |

## Platform scorecard

Filled by `QUALITY-platform-audit` on 16–17 Dec 2026, audited against `main` `c9daf3d2a` (before D-536 landed the employer Live QA mode and D-537 returned `SEO-company-backend` to the queue; neither changes a live surface score). Every route line in [`GOAL_UI_COVERAGE.md`](GOAL_UI_COVERAGE.md) §2 has a row below. A score without an evidence link counts as 0 (D-528).

### Audit release and evidence sources

- Live release during the audit: API `c9daf3d2a88c2e3d5ab2bffb6c44761a135059f7`, web `c9daf3d2a88c2e3d5ab2bffb6c44761a135059f7` (the journeys and referrer-journey evidence below ran on `c9daf3d2a`); earlier same-day runs recorded API `4c98a5968` / web `9a8d43515`, API `ca9a97e11` / web `9a8d43515`, and API `040ab5747` / web `ec2f49b70`.
- **LQ-all** — Live QA navigate, `roles=all`, [run 49870610097](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097): seeker 16 routes, referrer 8 routes and employer 3 routes at 1280 and 390 (54 checks); all three sign-ins answered 200; 0 fails, 0 findings. Artifact `live-qa-9a8d43515…`.
- **LQ-nav** — scheduled Live QA navigate, [run 49755567159](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) `live-qa` job: seeker 32 + referrer 16 checks; 0 fails.
- **LQ-a11y** — same run, `a11y` job: 7 public routes (`/`, `/explore`, `/explore/wipro`, `/jobs`, `/sign-in`, `/pricing`, `/help`), seeker (/requests, /ask, /explore), referrer (/sign-in, /referrer-home, /inbox, /queue, `/conversation/:demo-request`) at 1280 and 390; WCAG 2.2 AA axe 0 serious/critical violations; keyboard steps pass; one failure: `/` at 390, primary accessible name differs from visible action text → open bug [#2541](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2541).
- **LQ-net** — same run, `network` job: 390 slow-4G budgets (LCP ≤ 4000 ms): `/` 2136 ms pass; `/explore` 4408 ms fail ([#2661](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2661)); `/explore/wipro` 4144 ms fail ([#2662](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2662)); `/jobs` 4096 ms fail ([#2663](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2663)); `/sign-in` 4168 ms fail ([#2664](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2664)); `/requests` 4096 ms fail ([#2665](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2665)); `/offline` cold start pass; `/ask` offline retry pass (one request created, withdrawn).
- **LQ-journeys** — Live QA journeys, [run 49872845815](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49872845815): 44/44 steps pass (wallet, document upload, create, preview privacy, claim, accept, reveal, cross-role denial, step-back, withdraw, decline, ledger, job-link, landed, release-stable); cleanup leaves 0 requests.
- **LQ-referrer-journey** — Live QA referrer journey, [run 49876813328](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49876813328) on `c9daf3d2a`: 43/44 checks pass at 320/390/1280 (referrer home, inbox, conversation open/accept/refer/step-back/pass states, pause/resume, link states, `/refer` own-link signed-out); one failure: `/inbox#slow-4g` 390 commit usable 6814 ms > 5000 ms → open bug [#2739](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2739).
- **LQ-seeker-journey** — Live QA seeker journey, [run 49878114891](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49878114891) (also [49871665126](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49871665126)): failed `journey_step_failed`; every seeker-journey step at 320/390/1280 is missing → open bug [#2671](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2671).
- **LQ-inbox-signin** — Live QA inbox sign-in, [run 49722682450](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49722682450): 8/8 seeker and referrer code and link cases at 1280 and 390 (D-525).
- **Plain-HTTP audit** — this session, 17 Dec 2026: plain `fetch` of 49 public URLs plus `/wall`, `/app-states`, `/emails`, `/start`, `/verify`, `/reviewer-sign-in`, `/forgot-password`, `/reset-password`, and the agent files/endpoints; results in §Plain-HTTP audit below. No passwords in sessions (D-373).
- **Queue** — `docs/plans/assignments.json` on `c9daf3d2a`; open automated QA issues #2541, #2661–#2665, #2671, #2739, #2030, #2184.

### Scoring rules

- **Gauge /8** — the recorded score with its evidence link; where a live check contradicts the win or trust check, the failure is named in the same cell. No recorded link counts as 0 (D-528 (1)).
- **Agent /4** — public pages: `read r · act a = r+a/4`. Read comes from the plain-HTTP audit: 2 = own title, canonical, h1/facts and matching JSON-LD; 1 = own page without JSON-LD; 0 = the server returns the home page's title, canonical and h1 (`home-shell fallback`). Act is 2 when the a11y run's axe, primary-name and keyboard checks pass on the page at both widths, 1 when partial, 0 when there is no link. Signed-in pages: `read n/a` (AGENT_READY: private data stays behind sign-in) and the bar is Act 2/2, proven by the same role/name checks or an agent API path.
- **Journeys 1280/390** — pass when a live signed-in run captured both widths with no failure; fail names the evidence and the open issue; 0 = no link.
- **True today** — pass with a pinned test or merged evidence; fail names the open row or issue; 0 = no link.
- **Gap row** — the queued row(s) or open bug issue(s) that close the below-bar check. New rows are defined in §Gap rows registered by `QUALITY-platform-audit`; any real defect one of those rows finds becomes its own row (D-200).
- `off — <switch>` — route or feature not live on `main`; its release row is named. `n/a` — redirect or DEV-only showcase.

### Result summary

- 124 route lines: 120 routes, 3 redirects (`/request`, `/notifications`, `/wallet`) and 1 DEV-only showcase (`/components`). 114 live routes scored; 6 switched off (`/companies/:domain`, `/company/claim`, `/company/dashboard/:slug`, `/skippy`, `/share-target`, `/admin/feedback`); 4 n/a.
- **Gauge:** 7 routes record 8/8 (`/`, `/explore`, `/requests`, `/referrer-home`, `/inbox`, `/alerts`, `/privacy`); 1 records 6/8 (`/agents`, controls off until `AGENT-PAY-release`); 106 have no recorded Gauge link (104 marked `0 — no link`; `/sign-in` and `/jobs` show their live win failure; `/explore/:slug` shows no recorded score with the representative company-page LCP failure). Live failures: `/` trust (a11y 390, #2541), `/explore` win (LCP 4408 ms, #2661), `/explore/:slug` win on the representative company page (LCP 4144 ms, #2662), `/jobs` win (LCP 4096 ms, #2663), `/sign-in` win (LCP 4168 ms, #2664), `/requests` win (LCP 4096 ms, #2665), `/inbox` referrer journey slow-4G commit 6814 ms (#2739).
- **Agent:** 4 public routes at 4/4 (`/explore`, `/explore/:slug`, `/pricing`, `/jobs`), 1 at 3/4 (`/`), 32 at 2/4 (read 2, act 0), 1 at 1/4 (`/status`), 15 public pages at 0/4 on the home-shell fallback; 6 signed-in routes at Act 2/2 (`/requests`, `/ask`, `/referrer-home`, `/conversation/:requestId`, `/inbox`, `/queue`), 25 signed-in routes at Act 0/2 and 30 routes with no link.
- **Journeys 1280/390:** 31 live routes pass (navigate, a11y or the journeys modes), 2 fail (`/` and `/inbox`), 81 have no link.
- **True today:** 7 pass with a pinned test or merged evidence, 7 fail against open truth rows/issues, 100 have no link.
- 112 of 114 live routes have at least one below-bar or no-link check. `/referrer-home` is the only route whose four cells are all evidenced and passing. `/explore` records 8/8 Gauge with 4/4 Agent and passing journeys, but its live slow-4G win fails (#2661).

### Scorecard (every route in `GOAL_UI_COVERAGE.md` §2)

| Surface | Audience | Gauge /8 | Agent /4 | Journeys 1280/390 | True today | Gap row |
| --- | --- | --- | --- | --- | --- | --- |
| `/` | public | 8/8 [PR #2668](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2668); 390 primary-name fails live [LQ-a11y · #2541](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2541) | read 2 · act 1 = 3/4 — [curl](https://skipwait.me/) · [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) | fail 390 — primary accessible name [LQ-a11y · #2541](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2541) | pass — [PR #2668](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2668) | #2541 · JOURNEY-seeker-10 · QUALITY-public-10-evidence |
| `/fast/:linkCode` | tokenised | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-tokenised-10-evidence |
| `/refer/:companySlug/:vanityAlias` | tokenised | 0 — no link | 0 — no link | pass 320/390/1280 — [LQ-referrer-journey](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49876813328) | 0 — no link | QUALITY-tokenised-10-evidence |
| `/r/:token` | tokenised | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-tokenised-10-evidence |
| `/appeal/:token` | tokenised | 0 — no link | 0 — no link | 0 — no link | 0 — no link | AUDIT-appeal-path · QUALITY-tokenised-10-evidence |
| `/share-card/:token` | tokenised | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-tokenised-10-evidence |
| `/email-review/:linkToken` | referrer | 0 — no link | 0 — no link | 0 — no link | 0 — no link | JOURNEY-referrer-10 · QUALITY-referrer-10-evidence |
| `/start` | seeker | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | EXTENSION-handoff · QUALITY-seeker-10-evidence |
| `/request` | n/a | n/a | n/a | n/a | n/a | — |
| `/requests` | seeker | 8/8 [PR #2484](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2484); live win fails: LCP 4096 ms [LQ-net · #2665](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2665) | act 2/2 (read n/a, private) — [LQ-a11y] | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | fail — open [issue #2030](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2030) and FIRSTVISIT-money-truth | #2665 · #2030 · JOURNEY-seeker-10 · FIRSTVISIT-money-truth · QUALITY-seeker-10-evidence |
| `/verify` | referrer | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/verify) | 0 — no link | 0 — no link | QUALITY-public-agent-read · JOURNEY-referrer-10 · QUALITY-referrer-10-evidence |
| `/ask` | seeker | 0 — no link | act 2/2 (read n/a, private) — [LQ-a11y] | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | fail — open [issue #2030](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2030) and FIRSTVISIT-money-truth | #2030 · JOURNEY-seeker-10 · FIRSTVISIT-money-truth · QUALITY-seeker-10-evidence |
| `/explore` | public | 8/8 [PR #2564](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2564); live win fails: LCP 4408 ms [LQ-net · #2661](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2661) | read 2 · act 2 = 4/4 — [curl](https://skipwait.me/explore) · [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | pass — [PR #2564](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2564) | #2661 · PERF-explore-lcp · JOURNEY-seeker-10 · QUALITY-public-10-evidence |
| `/explore/:slug` | public | 0 — no recorded score; representative /explore/wipro win fails: LCP 4144 ms [LQ-net · #2662](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2662) | read 2 · act 2 = 4/4 — representative [curl](https://skipwait.me/explore/wipro) · [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) | pass 1280/390 — representative /explore/wipro [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) · [LQ-journeys](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49872845815) | 0 — no link | #2662 · JOURNEY-seeker-10 · QUALITY-public-10-evidence |
| `/companies/:domain` | public | off — COMPANY_SEO_ENABLED=false | off — COMPANY_SEO_ENABLED=false | off — COMPANY_SEO_ENABLED=false | off — COMPANY_SEO_ENABLED=false | SEO-company-pages |
| `/alerts` | seeker | 8/8 [PR #2463](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2463) | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | pass — [PR #2639](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2639) | QUALITY-seeker-10-evidence |
| `/notifications` | n/a | n/a | n/a | n/a | n/a | — |
| `/onboarding` | seeker | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | QUALITY-seeker-10-evidence |
| `/profile` | seeker+referrer | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | QUALITY-seeker-10-evidence · QUALITY-referrer-10-evidence |
| `/work` | seeker | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | QUALITY-seeker-10-evidence |
| `/p/:handle` | public | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/referrer-home` | referrer | 8/8 [PR #2628](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2628) · [PR #2488](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2488) | act 2/2 (read n/a, private) — [LQ-a11y] | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | pass — [PR #2628](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2628) | JOURNEY-referrer-10 · QUALITY-referrer-10-evidence |
| `/invite` | seeker+referrer | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | QUALITY-seeker-10-evidence · QUALITY-referrer-10-evidence |
| `/referrer-setup` | referrer | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | JOURNEY-referrer-10 · QUALITY-referrer-10-evidence |
| `/safety` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/safety) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/help` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/help) | pass 1280/390 — [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/landed` | seeker | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-journeys](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49872845815) | 0 — no link | QUALITY-seeker-10-evidence |
| `/sign-in` | public | win fails: LCP 4168 ms [LQ-net · #2664](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2664) | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/sign-in) | pass 1280/390 — [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) | pass — [loginRule.test.tsx](https://github.com/ayodhyamohanthy/skipwaitmanus/blob/main/client/src/pages/loginRule.test.tsx) | QUALITY-public-agent-read · #2664 · AUTH-password-everyone · QUALITY-public-10-evidence |
| `/reviewer-sign-in` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/reviewer-sign-in) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/report` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/report) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/suggest-company` | seeker | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/suggest-company) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-seeker-10-evidence |
| `/company/claim` | employer | off — COMPANY_CLAIM_ENABLED=false | off — COMPANY_CLAIM_ENABLED=false | off — COMPANY_CLAIM_ENABLED=false | off — COMPANY_CLAIM_ENABLED=false | COMPANY-claim-release |
| `/company/dashboard/:slug` | employer | off — COMPANY_CLAIM_ENABLED=false | off — COMPANY_CLAIM_ENABLED=false | off — COMPANY_CLAIM_ENABLED=false | off — COMPANY_CLAIM_ENABLED=false | COMPANY-claim-release |
| `/for-companies` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/for-companies) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/admin-review` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/app-states` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/app-states) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/emails` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/emails) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/developers` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/developers) | 0 — no link | fail — FIRSTVISIT-pricing-consistency open | QUALITY-public-agent-read · FIRSTVISIT-pricing-consistency · QUALITY-public-10-evidence |
| `/assistants` | seeker | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | AGENT-release · QUALITY-seeker-10-evidence |
| `/skippy` | seeker | off — SKIPPIE_SEEKER_ENABLED off | off — SKIPPIE_SEEKER_ENABLED off | off — SKIPPIE_SEEKER_ENABLED off | off — SKIPPIE_SEEKER_ENABLED off | D-048-R-skippy |
| `/agents` | seeker | 6/8 [PR #2689](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2689) — below bar, controls off until AGENT-PAY-release | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | fail — draft-only limit labels and server event detail (GOAL_UI_COVERAGE §6.5a) | AGENT-PAY-release · AGENT-release · QUALITY-seeker-10-evidence |
| `/approve` | seeker | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | AGENT-release · QUALITY-seeker-10-evidence |
| `/connect-assistant` | seeker | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | AGENT-release · QUALITY-seeker-10-evidence |
| `/developer-console` | seeker | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | QUALITY-seeker-10-evidence |
| `/forgot-password` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/forgot-password) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/reset-password` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/reset-password) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/wallet` | n/a | n/a | n/a | n/a | n/a | — |
| `/thread` | seeker+referrer | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | QUALITY-seeker-10-evidence · QUALITY-referrer-10-evidence |
| `/thread/:requestId` | seeker+referrer | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | QUALITY-seeker-10-evidence · QUALITY-referrer-10-evidence |
| `/conversation/:requestId` | seeker+referrer | 0 — no link | act 2/2 (read n/a, private) — [LQ-a11y] | pass 1280/390 — [LQ-a11y] · [LQ-referrer-journey](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49876813328) · [LQ-journeys](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49872845815) | 0 — no link | JOURNEY-seeker-10 · JOURNEY-referrer-10 · QUALITY-seeker-10-evidence · QUALITY-referrer-10-evidence |
| `/messages` | seeker | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | QUALITY-seeker-10-evidence |
| `/share` | seeker | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | QUALITY-seeker-10-evidence |
| `/share-target` | seeker | off — MOBILE_DEVICE_NATIVE=false | off — MOBILE_DEVICE_NATIVE=false | off — MOBILE_DEVICE_NATIVE=false | off — MOBILE_DEVICE_NATIVE=false | MOBILE-device-native-release |
| `/warm-paths` | seeker | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | QUALITY-seeker-10-evidence |
| `/inbox` | seeker+referrer | 8/8 [PR #2488](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2488) · [PR #2479](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2479) | act 2/2 (read n/a, private) — [LQ-a11y] | fail — /inbox#slow-4g 390 commit usable 6814 ms [LQ-referrer-journey · #2739](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2739); navigate 1280/390 pass [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | pass — [PR #2479](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2479) | #2739 · JOURNEY-referrer-10 · QUALITY-seeker-10-evidence · QUALITY-referrer-10-evidence |
| `/queue` | referrer | 0 — no link | act 2/2 (read n/a, private) — [LQ-a11y] | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) · [LQ-journeys](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49872845815) | 0 — no link | JOURNEY-referrer-10 · QUALITY-referrer-10-evidence |
| `/settings` | seeker+referrer | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | QUALITY-seeker-10-evidence · QUALITY-referrer-10-evidence |
| `/referrer` | referrer | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | JOURNEY-referrer-10 · QUALITY-referrer-10-evidence |
| `/refer` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/refer) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/referrer/impact` | referrer | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | JOURNEY-referrer-10 · QUALITY-referrer-10-evidence |
| `/premium` | seeker | 0 — no link | act 0/2 — no link | 0 — no link | fail — FIRSTVISIT-pricing-consistency open | FIRSTVISIT-pricing-consistency · QUALITY-seeker-10-evidence |
| `/plans` | seeker | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | fail — FIRSTVISIT-pricing-consistency open | FIRSTVISIT-pricing-consistency · FIRSTVISIT-money-truth · QUALITY-seeker-10-evidence |
| `/billing` | seeker | 0 — no link | act 0/2 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | FIRSTVISIT-money-truth · QUALITY-seeker-10-evidence |
| `/privacy` | public | 8/8 [PR #2708](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2708) · [PR #2695](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2695) | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/privacy) | 0 — no link | pass — [trustPrivacy.test.tsx](https://github.com/ayodhyamohanthy/skipwaitmanus/blob/main/client/src/pages/trustPrivacy.test.tsx) | QUALITY-public-10-evidence |
| `/terms` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/terms) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/refunds` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/refunds) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/shipping` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/shipping) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/cancellations` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/cancellations) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/about` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/about) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/contact` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/contact) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/pricing` | public | 0 — no link | read 2 · act 2 = 4/4 — [curl](https://skipwait.me/pricing) · [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) | pass 1280/390 — [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) | fail — FIRSTVISIT-pricing-consistency open | FIRSTVISIT-pricing-consistency · QUALITY-public-10-evidence |
| `/support` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/support) | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | QUALITY-public-10-evidence |
| `/status` | public | 0 — no link | read 1 · act 0 = 1/4 — [curl](https://skipwait.me/status) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/guidelines` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/guidelines) | 0 — no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/job-referral-platforms` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/job-referral-platforms) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/what-is-skipwait` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/what-is-skipwait) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/skipwait-vs-job-boards` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/skipwait-vs-job-boards) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/how-to-apply-for-jobs` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/how-to-apply-for-jobs) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/job-applying-platforms` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/job-applying-platforms) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/for-employees` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/for-employees) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/choosing-a-job-referral-platform` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/choosing-a-job-referral-platform) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/how-employees-refer-candidates` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/how-employees-refer-candidates) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/referral-request-message-template` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/referral-request-message-template) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/how-to-ask-for-a-referral` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/how-to-ask-for-a-referral) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/how-to-get-a-referral-without-knowing-anyone` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/how-to-get-a-referral-without-knowing-anyone) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/linkedin-referral-message-examples` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/linkedin-referral-message-examples) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/referral-vs-cold-application` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/referral-vs-cold-application) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/job-referral-platform-india` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/job-referral-platform-india) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/es` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/es) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/pt-br` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/pt-br) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/hi/job-referral-kaise-maange` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/hi/job-referral-kaise-maange) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/hi/job-referral-platform` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/hi/job-referral-platform) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/es/como-pedir-un-referido` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/es/como-pedir-un-referido) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/es/elegir-plataforma-de-referidos` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/es/elegir-plataforma-de-referidos) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/pt-br/como-pedir-uma-indicacao` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/pt-br/como-pedir-uma-indicacao) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/pt-br/como-escolher-plataforma-de-indicacoes` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/pt-br/como-escolher-plataforma-de-indicacoes) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/how-it-works` | public | 0 — no link | read 2 · act 0 = 2/4 — [curl](https://skipwait.me/how-it-works) | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/offline` | public | 0 — no link | read 0 · act 0 = 0/4 — home-shell fallback [curl](https://skipwait.me/offline) | 390 pass — [LQ-net]; 1280 no link | 0 — no link | QUALITY-public-agent-read · QUALITY-public-10-evidence |
| `/wall` | public | 0 — no link | act 0/2 — no link | 0 — no link | 0 — no link | QUALITY-public-10-evidence |
| `/jobs` | public | win fails: LCP 4096 ms [LQ-net · #2663](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2663) | read 2 · act 2 = 4/4 — [curl](https://skipwait.me/jobs) · [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) | pass 1280/390 — [LQ-a11y](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49755567159) | 0 — no link | #2663 · GROWTH-perf-budget · QUALITY-public-10-evidence |
| `/employer` | employer | 0 — no link | 0 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | QUALITY-employer-10-evidence |
| `/employer/talent` | employer | 0 — no link | 0 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | QUALITY-employer-10-evidence |
| `/employer/billing` | employer | 0 — no link | 0 — no link | pass 1280/390 — [LQ-all](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49870610097) | 0 — no link | QUALITY-employer-10-evidence |
| `/employer/opportunities` | employer | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-employer-10-evidence |
| `/admin` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/partners` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/bonuses` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/post-opportunity` | employer | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-employer-10-evidence |
| `/admin/activity` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/approvals` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/approvals/:kind/:id` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/payments` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/catalog-sync` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/privacy-requests` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/flow-health` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/token-recovery` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/users` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/users/:id/support` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/schema` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/smoke` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/money-check` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/skippie` | admin | 0 — no link | 0 — no link | 0 — no link | 0 — no link | QUALITY-admin-10-evidence · QA-admin-demo-access |
| `/admin/feedback` | admin | off — GIVE_FEEDBACK_ENABLED=false | off — GIVE_FEEDBACK_ENABLED=false | off — GIVE_FEEDBACK_ENABLED=false | off — GIVE_FEEDBACK_ENABLED=false | FEEDBACK-release |
| `/components` | n/a | n/a | n/a | n/a | n/a | — |

### Plain-HTTP audit (Agent read evidence), 17 Dec 2026

| Result | Routes |
| --- | --- |
| Own title, canonical, h1 and matching JSON-LD in plain HTML | `/`, `/explore`, `/explore/:slug` (checked `/explore/wipro`), `/jobs`, `/pricing`, `/privacy`, `/terms`, `/refunds`, `/shipping`, `/cancellations`, `/about`, `/contact`, `/support`, `/how-it-works`, `/refer`, all 20 guides (including the six `/hi`, `/es` and `/pt-br` guide twins) and the `/es` and `/pt-br` landing twins |
| Own title, canonical and h1, no JSON-LD | `/status`, `/wall` |
| Home page's title, canonical `https://skipwait.me/` and h1 served for the route (`home-shell fallback`) | `/help`, `/sign-in`, `/guidelines`, `/safety`, `/report`, `/suggest-company`, `/for-companies`, `/developers`, `/offline`, `/app-states`, `/emails`, `/verify`, `/reviewer-sign-in`, `/forgot-password`, `/reset-password` |

- `/llms.txt` 200 (plain-language scope, public pages, public read endpoints, what needs sign-in); `/robots.txt` 200 (allows `/api/search`, `/api/companies`, `/api/jobs`, `/api/locations`; keeps the rest of `/api/`, `/admin/`, `/conversation/`, `/inbox`, `/messages`, `/notifications`, `/requests` disallowed); `/sitemap.xml` 200 with 296 URLs.
- Public read endpoints answered 200 JSON with no sign-in: `GET /api/search?q=engineer`, `GET /api/companies?search=wipro`, `GET /api/jobs`, and `POST /api/mcp/public` (`tools/list` returns `search_referrals`, `get_company`, `how_it_works`).


## Status

- Registered — Claude Code (cloud session) — 2026-12-16 — D-528.
- QUALITY-public-10-evidence: in progress — Claude Code · 7b00 — 2026-12-17 — branch agent/queue/quality-public-10-evidence.

### Live public evidence run — 17 Dec 2026

- QUALITY-public-10-evidence: in progress — Claude Code · 7b00 — 2026-12-17 — live evidence run on web `53298aa8e6ebe55cc28566dd6ba7e992ce26e5ad` / API `d5e4f71dd08ec0b27c997244c6a7bbe697377a3e`. Captured every static public route at 1280 and 390 (84 captures, 84 answered 200, 0 with horizontal overflow; `design/goal-ui/captures/quality-public/routes/index.json`). Public a11y run: `/`, `/explore`, `/explore/wipro`, `/jobs`, `/sign-in`, `/pricing`, `/help` at both widths, 13/14 pass; `/` at 390 fails the known primary accessible name issue #2541; signs-in roles and axe for the wider public set remain unproven because demo secrets are not available locally. Gauge 8/8, Agent act 2/2 and true-today links are recorded per route below only where evidence exists; remaining routes stay explicitly unscored.

| Route | 1280 | 390 | Plain read | Recorded Gauge | Acting journey |
| --- | --- | --- | --- | --- | --- |
| `/` | [png](design/goal-ui/captures/quality-public/routes/home-1280.png) | [png](design/goal-ui/captures/quality-public/routes/home-390.png) | 2/2 own meta + JSON-LD | 8/8 [PR #2668](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2668) | 1/2 [a11y summary](design/goal-ui/captures/quality-public/a11y/summary.json) |
| `/about` | [png](design/goal-ui/captures/quality-public/routes/about-1280.png) | [png](design/goal-ui/captures/quality-public/routes/about-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/cancellations` | [png](design/goal-ui/captures/quality-public/routes/cancellations-1280.png) | [png](design/goal-ui/captures/quality-public/routes/cancellations-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/choosing-a-job-referral-platform` | [png](design/goal-ui/captures/quality-public/routes/choosing-a-job-referral-platform-1280.png) | [png](design/goal-ui/captures/quality-public/routes/choosing-a-job-referral-platform-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/contact` | [png](design/goal-ui/captures/quality-public/routes/contact-1280.png) | [png](design/goal-ui/captures/quality-public/routes/contact-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/employer` | [png](design/goal-ui/captures/quality-public/routes/employer-1280.png) | [png](design/goal-ui/captures/quality-public/routes/employer-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/es` | [png](design/goal-ui/captures/quality-public/routes/es-1280.png) | [png](design/goal-ui/captures/quality-public/routes/es-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/es/como-pedir-un-referido` | [png](design/goal-ui/captures/quality-public/routes/como-pedir-un-referido-1280.png) | [png](design/goal-ui/captures/quality-public/routes/como-pedir-un-referido-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/es/elegir-plataforma-de-referidos` | [png](design/goal-ui/captures/quality-public/routes/elegir-plataforma-de-referidos-1280.png) | [png](design/goal-ui/captures/quality-public/routes/elegir-plataforma-de-referidos-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/explore` | [png](design/goal-ui/captures/quality-public/routes/explore-1280.png) | [png](design/goal-ui/captures/quality-public/routes/explore-390.png) | 2/2 own meta + JSON-LD | 8/8 [PR #2564](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2564) | 2/2 [a11y summary](design/goal-ui/captures/quality-public/a11y/summary.json) |
| `/for-employees` | [png](design/goal-ui/captures/quality-public/routes/for-employees-1280.png) | [png](design/goal-ui/captures/quality-public/routes/for-employees-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/hi/job-referral-kaise-maange` | [png](design/goal-ui/captures/quality-public/routes/job-referral-kaise-maange-1280.png) | [png](design/goal-ui/captures/quality-public/routes/job-referral-kaise-maange-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/hi/job-referral-platform` | [png](design/goal-ui/captures/quality-public/routes/job-referral-platform-1280.png) | [png](design/goal-ui/captures/quality-public/routes/job-referral-platform-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/how-employees-refer-candidates` | [png](design/goal-ui/captures/quality-public/routes/how-employees-refer-candidates-1280.png) | [png](design/goal-ui/captures/quality-public/routes/how-employees-refer-candidates-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/how-it-works` | [png](design/goal-ui/captures/quality-public/routes/how-it-works-1280.png) | [png](design/goal-ui/captures/quality-public/routes/how-it-works-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/how-to-apply-for-jobs` | [png](design/goal-ui/captures/quality-public/routes/how-to-apply-for-jobs-1280.png) | [png](design/goal-ui/captures/quality-public/routes/how-to-apply-for-jobs-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/how-to-ask-for-a-referral` | [png](design/goal-ui/captures/quality-public/routes/how-to-ask-for-a-referral-1280.png) | [png](design/goal-ui/captures/quality-public/routes/how-to-ask-for-a-referral-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/how-to-get-a-referral-without-knowing-anyone` | [png](design/goal-ui/captures/quality-public/routes/how-to-get-a-referral-without-knowing-anyone-1280.png) | [png](design/goal-ui/captures/quality-public/routes/how-to-get-a-referral-without-knowing-anyone-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/job-applying-platforms` | [png](design/goal-ui/captures/quality-public/routes/job-applying-platforms-1280.png) | [png](design/goal-ui/captures/quality-public/routes/job-applying-platforms-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/job-referral-platform-india` | [png](design/goal-ui/captures/quality-public/routes/job-referral-platform-india-1280.png) | [png](design/goal-ui/captures/quality-public/routes/job-referral-platform-india-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/job-referral-platforms` | [png](design/goal-ui/captures/quality-public/routes/job-referral-platforms-1280.png) | [png](design/goal-ui/captures/quality-public/routes/job-referral-platforms-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/jobs` | [png](design/goal-ui/captures/quality-public/routes/jobs-1280.png) | [png](design/goal-ui/captures/quality-public/routes/jobs-390.png) | 2/2 own meta + JSON-LD | none recorded | 2/2 [a11y summary](design/goal-ui/captures/quality-public/a11y/summary.json) |
| `/linkedin-referral-message-examples` | [png](design/goal-ui/captures/quality-public/routes/linkedin-referral-message-examples-1280.png) | [png](design/goal-ui/captures/quality-public/routes/linkedin-referral-message-examples-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/plans` | [png](design/goal-ui/captures/quality-public/routes/plans-1280.png) | [png](design/goal-ui/captures/quality-public/routes/plans-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/premium` | [png](design/goal-ui/captures/quality-public/routes/premium-1280.png) | [png](design/goal-ui/captures/quality-public/routes/premium-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/pricing` | [png](design/goal-ui/captures/quality-public/routes/pricing-1280.png) | [png](design/goal-ui/captures/quality-public/routes/pricing-390.png) | 2/2 own meta + JSON-LD | none recorded | 2/2 [a11y summary](design/goal-ui/captures/quality-public/a11y/summary.json) |
| `/privacy` | [png](design/goal-ui/captures/quality-public/routes/privacy-1280.png) | [png](design/goal-ui/captures/quality-public/routes/privacy-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/pt-br` | [png](design/goal-ui/captures/quality-public/routes/pt-br-1280.png) | [png](design/goal-ui/captures/quality-public/routes/pt-br-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/pt-br/como-escolher-plataforma-de-indicacoes` | [png](design/goal-ui/captures/quality-public/routes/como-escolher-plataforma-de-indicacoes-1280.png) | [png](design/goal-ui/captures/quality-public/routes/como-escolher-plataforma-de-indicacoes-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/pt-br/como-pedir-uma-indicacao` | [png](design/goal-ui/captures/quality-public/routes/como-pedir-uma-indicacao-1280.png) | [png](design/goal-ui/captures/quality-public/routes/como-pedir-uma-indicacao-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/refer` | [png](design/goal-ui/captures/quality-public/routes/refer-1280.png) | [png](design/goal-ui/captures/quality-public/routes/refer-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/referral-request-message-template` | [png](design/goal-ui/captures/quality-public/routes/referral-request-message-template-1280.png) | [png](design/goal-ui/captures/quality-public/routes/referral-request-message-template-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/referral-vs-cold-application` | [png](design/goal-ui/captures/quality-public/routes/referral-vs-cold-application-1280.png) | [png](design/goal-ui/captures/quality-public/routes/referral-vs-cold-application-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/referrer` | [png](design/goal-ui/captures/quality-public/routes/referrer-1280.png) | [png](design/goal-ui/captures/quality-public/routes/referrer-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/refunds` | [png](design/goal-ui/captures/quality-public/routes/refunds-1280.png) | [png](design/goal-ui/captures/quality-public/routes/refunds-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/shipping` | [png](design/goal-ui/captures/quality-public/routes/shipping-1280.png) | [png](design/goal-ui/captures/quality-public/routes/shipping-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/skipwait-vs-job-boards` | [png](design/goal-ui/captures/quality-public/routes/skipwait-vs-job-boards-1280.png) | [png](design/goal-ui/captures/quality-public/routes/skipwait-vs-job-boards-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/status` | [png](design/goal-ui/captures/quality-public/routes/status-1280.png) | [png](design/goal-ui/captures/quality-public/routes/status-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/support` | [png](design/goal-ui/captures/quality-public/routes/support-1280.png) | [png](design/goal-ui/captures/quality-public/routes/support-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/terms` | [png](design/goal-ui/captures/quality-public/routes/terms-1280.png) | [png](design/goal-ui/captures/quality-public/routes/terms-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/wall` | [png](design/goal-ui/captures/quality-public/routes/wall-1280.png) | [png](design/goal-ui/captures/quality-public/routes/wall-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |
| `/what-is-skipwait` | [png](design/goal-ui/captures/quality-public/routes/what-is-skipwait-1280.png) | [png](design/goal-ui/captures/quality-public/routes/what-is-skipwait-390.png) | 2/2 own meta + JSON-LD | none recorded | not proven |

Every route here is a live 200 capture on the release above. The Agent act column and true-today sentences are not yet proven for routes outside the a11y run; those gaps stay open until a signed-in-by-audience journey and pinned true-today link exist. No product, money, price, login or legal text changed.
- PROCESS-ten-gate: done — 21791eed9 — deepseek-v4.1-flash · 3230 — 2026-12-17 — `scripts/ten-gate.mjs` with 18 tests (`scripts/tenGate.test.ts`), required-CI step in the typecheck job, PR template 10/10 section; focused 151 tests, `pnpm check`, `pnpm build`, token audit, migration lint, deploy triggers, canonical check pass; full vitest 20,671 pass with 3 macOS script-harness failures reproducing on main; exact-head required CI and merge pending.
- QUALITY-platform-audit: done — 768eeae81 — DeepSeek V4.1 Flash · bbf5 — 2026-12-17 — branch agent/queue/quality-platform-audit; scorecard covers all 124 route lines of GOAL_UI_COVERAGE.md §2 with evidence links; gap rows QUALITY-public-agent-read, QUALITY-public-10-evidence, QUALITY-seeker-10-evidence, QUALITY-referrer-10-evidence, QUALITY-employer-10-evidence, QUALITY-admin-10-evidence and QUALITY-tokenised-10-evidence registered in docs/plans/assignments.json; live evidence runs 49870610097 (navigate all), 49755567159 (a11y/network), 49872845815 (journeys), 49876813328 (referrer journey), 49878114891 (seeker journey), 49722682450 (inbox sign-in); open bugs #2541, #2661–#2665, #2671 and #2739 named. Required CI and landing follow this commit.
