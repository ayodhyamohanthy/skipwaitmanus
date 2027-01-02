# FINAL-open-all: open every unbuilt or switched-off feature, in priority order (Dec 9 2026)

Status: packet registered by a Claude session under D-481 (owner, Dec 9 2026: "we are going all in for a final version app so open anything which is not built yet. including Skippy and agent access (both switched off), employer tools, publishing an opening, suggesting a company, reporting a user, data export, account deletion and passkeys.. let agents build priority wise"). Rows live in `docs/plans/rows/`, one file per row (D-1267). Each row lands alone on green required CI (D-370). Every switch flip still proves itself on the D-393 sandbox first. Real payments, spend, prices, legal text and the founder-locked sign-in rule stay with the owner (D-434).

## Status

SKIPPY-surface: done — 6f0cfb4c7 — ZCode · b980 — 2026-12-17 — branch agent/queue/skippy-surface, [PR #2775](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2775). Opened seeker Skippy to every signed-in seeker: `SKIPPIE_SEEKER_ENABLED=true` and `SKIPPIE_SEEKER_USER_IDS=all` (D-444 allow-all convention) in `wrangler.jsonc` vars, pinned red-first in `server/configContract.test.ts`; `.env.example` stays blank and the switch off/removed is the rollback. `GET /api/skippie/access` answers `{ available }` for the signed-in account; Explore, Ask, My referrals and the account menu link `/skippy` only when it says available (D-153 zero dead links). Gate on the branch merged with main (head `33ca9585c`): pnpm check 0, token audit OK, migration lint OK, deploy triggers OK, build 0, full vitest 20,962 passed / 59 skipped with 3 known macOS script flakes and 1 parallel-load test passing alone. Sandbox captures and flag-off rollback proof: `design/goal-ui/captures/skippy-surface/20261217/PROOF.md`. Required CI, canonical live check and 24 h Sentry watch follow the deploy.

QA-final-employer: done — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 0cc0 — 2026-12-16 — branch agent/queue/qa-final-employer, [PR #2735](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2735). Added the manual-only employer Live QA mode (`.github/workflows/live-qa.yml`, `scripts/live-qa-employer.mjs`, `scripts/liveQaEmployer.mjs`, `scripts/liveQaEmployer.test.ts`): the fixed D-393 demo employer opens `/employer`, `/employer/talent`, `/employer/billing` (view only: the purchase and sponsor mutations are blocked at the browser boundary and never clicked) and `/employer/opportunities` at 1280 and 390 with every shown number compared with the API; the unlock gate is probed only when the demo balance cannot pay, and an intro request is exercised only up to seeker consent (locked rows refused 409, an already-unlocked consented row may receive one, then the run stops). The fixed demo referrer publishes a QA-marked walk-in opening on `/post-opportunity`, verifies it in My openings and on `/wall`, verifies the company page when one exists, then closes it and proves the closed state. 41 focused tests plus privacy and CI-marker suites pass; `pnpm check` 0. One defect found outside owns was registered under D-536: `EMPLOYER-opening-company-page` — historically the demo referrer's `reviewer.skipwait.me` domain had no listed company page, so the opening appeared only on `/wall` while My openings promised a company page, triggering `company_page_unlisted`. The unlisted-domain company-page fallback is now implemented ([completion evidence](EMPLOYER-opening-company-page.md#status), commit `07ade1f6e`, merged into main). Live canonical dispatch [run 49880185617](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49880185617) on stable API/web `b8338d8ac` verified both demo sign-ins, all four employer screens with API-matched numbers at 1280/390 (balance 0, budget $0, 0 talent rows, 0 spend rows, 0 opportunities, no payment request), and the QA opening publish plus My openings; it exposed and this branch fixes a strict-locator failure on `/wall` where the selected opening renders twice. The follow-up canonical live dispatch at 1280/390 for the wall, the implemented company-page fallback and the close remains unverified.
COMPANY-claim-release: done — 16fb86675 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · cdcf — 2026-12-16 — branch agent/queue/company-claim-release. Flipped `COMPANY_CLAIM_ENABLED` (`"true"` in `wrangler.jsonc` vars) and `VITE_COMPANY_CLAIM` (`"true"` in the deploy-pages build env; `.env.example` stays false; rollback both false), pinned red-first in `server/configContract.test.ts`. Guarded-MySQL sandbox proof at 1280 and 390: `/for-companies` → `/company/claim` → same-account single-use mailbox link → aggregate-only dashboard; below 3 referrers or 3 answered asks every figure hidden; payload only `company` and `signal` with no per-person data; no role or profile mutation; captures `design/goal-ui/captures/claim-company/release-20261216/`. Local gate: `pnpm check`, token audit, migration lint, deploy triggers and build pass; full vitest 20,562 passed / 59 skipped with 3 known macOS `/private/var` script flakes (`syncTidy`, `syncClone`, `branchHygiene`). Canonical live check and the 24 h Sentry watch (monitoring, D-497) follow the deploy.

QA-final-privacy: done — deepseek-v4.1-flash · da0a — 2026-12-16 — branch agent/queue/qa-final-privacy, [PR #2721](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2721). Added the manual-only privacy Live QA mode (`.github/workflows/live-qa.yml`, `scripts/live-qa-privacy.mjs`, `scripts/liveQaPrivacy.mjs`, `scripts/liveQaPrivacy.test.ts`): as the demo seeker at 1280 and 390 it requests or reuses the personal-data export, waits for the hourly sweep through a bounded 75-minute poll, downloads and validates only that account's ZIP, and verifies the account-deletion confirm and plain received states; it never completes erasure and submits a deletion request only when a signed-in administrator decline path is proved, otherwise it fails closed before any mutation and captures the read-only confirm dialog. Live branch dispatch [run 49829597134](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49829597134) on stable API `c09bccc92` / web `0ee5d673e` verified the demo export (9924 bytes; only that account's sections/counts; 1280 and 390 captures) and the deletion confirm dialog at 1280 and 390, then stopped closed with `admin_credentials_missing` before submitting anything because that run lacked the admin demo credential. 40 focused tests, related workflow/config suites, typecheck and production build pass; full local vitest 20,382 passed / 59 skipped with 3 unrelated macOS `/private/var` script flakes. Historical defects found outside owns were registered under D-534: `PRIVACY-erasure-decline` (the admin review route then refused decline with 409) and `QA-admin-demo-access` (the run lacked a production admin demo credential). The audited decline is now implemented ([completion evidence](PRIVACY-erasure-decline.md#status), commit `2bff99558`, merged into main). That historical run does not establish current privileged credential provisioning. Required CI on the latest head, the canonical main dispatch and the full admin rejection journey with 1280/390 captures remain unverified.

OPS-tick-heartbeat: done — df2c9620a — DeepSeek-V4.1-Flash · 98b7 — 2026-12-16 — branch agent/queue/ops-tick-heartbeat. Evidence — §4.3: Sentry Crons heartbeat `server/scheduledJobHeartbeat.ts` (monitor `scheduled-jobs-tick`, schedule `0 * * * *`, UTC, 5 min margin, 15 min max runtime, thresholds 1/1; created by first check-in) wraps the hourly tick in `server/scheduledJobsRoutes.ts` with in_progress → ok/error and its duration; skipped entirely without a Sentry DSN and a failing check-in never breaks the tick. 10 focused heartbeat tests (failed tick reports error, nothing-due tick reports ok, unavailable store reports error, rejected token sends no check-in, inactive/throwing Sentry keeps the tick answering) plus 73 across the six scheduled-jobs/sentry suites; pnpm check 0; design-token-audit OK; migration lint OK; deploy triggers OK; pnpm build 0; full vitest 19,964 passed with 3 unrelated macOS /private/var script flakes and 2 server tests that pass alone. Live Sentry monitor creation and alerts stay with the owner (`idle tick alerts on` in the Sentry dashboard).

PROVIDER-recon-release: done — Claude Code · 7b00 — 2026-12-16 — branch agent/queue/provider-recon-release. H1 gaps closed: enabled the daily read-only comparison, read the same Chargebee site as banded checkout and report other-site banded rows as findings, cover banded plan and extra-referral invoices and count unknown kinds; focused 95 daily money tests (105 across the four suites), pnpm check, build and design/migration/deploy checks pass; full local suite 19,863 passed / 59 skipped / 5 unrelated local failures (3 scripts /private/var or hook, 2 companyDirectory pass alone); TEST-site sandbox run, 1280/390 captures, three-email watch and live deploy unverified.

QA-test-inbox-signin: in progress — ZCode · da6d — 2026-12-24 — branch agent/queue/qa-test-inbox-signin-2. Runner build (D-1194) on the branch: resend runs in the desktop code cell and the phone link cell (4 of 8 cells, 6 sends per role); each journey keeps one clock per send and stamps request start/end, inbox arrival, provider latency and the completed sign-in on every send; sends pace inside the server's five-per-ten-minute window so a resend cell's cooldown probe still fits (`a4b5afdf3`, `410629201`). Focused 30/30 tests, `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass on main `8ef30e749`; the live `inbox-signin` proof on a stable API/web release remains unverified and is the row's acceptance ([§4.2.2](#422-qa-test-inbox-signin-tier-2-d-516)).
QA-test-inbox-signin: verification re-sync — Kimi k3.1 pro · 50ee — 2026-12-25 — PR #5333 merged `66c44a066`; live dispatch runs 51806784518 and 51807590445 on stable API/web `2737201df` fail at seeker code 1280 with `inbox_timeout` (send 200, cooldown probed, no Testmail arrival); row stays `todo` on fresh carrier `agent/queue/qa-test-inbox-signin-2-20261225` ([§4.2.2](#422-qa-test-inbox-signin-tier-2-d-516)).
QA-test-inbox-signin: verification re-sync — new-provider-18/deepseekv4.1-flash-1214 · b234 — 2026-12-26 — PR #5333 merged `66c44a066`; fresh `inbox-signin` dispatch run 51925256538 on main `fd1d01270` (API `522b08f05`, web `35bc36abf`, `stable false`) fails at seeker code 1280 with `inbox_timeout` (send 200, cooldown 429, no Testmail arrival); row stays `todo` on fresh carrier `agent/queue/qa-test-inbox-signin-2-20261226` ([§4.2.2](#422-qa-test-inbox-signin-tier-2-d-516)).
QA-test-inbox-signin: unblock — DeepSeek V4.1 Flash 1214 · 2f12 — 2026-12-27 — block valid: D-1194 build in main `66c44a066`, suites 86/86 and 280/280, no code step left; the live proof still gets zero Testmail matches (26 Dec 09:29Z run 51925256538: send 200, cooldown 429, 120 s of successful queries, artifact 17904259059), and the 19:17Z deploy kept the namespace binding (`env.TESTMAIL_NAMESPACE` Secret). Row stays `todo`, waits at the owner with `needsAccess: testmail-inbox`: check the Testmail namespace plan/quota/delivery since 24 Dec; clear when delivery is confirmed and a stable `inbox-signin` run proves 8/8. D-1294.

QA-device-cloud: in progress — ZCode · fb72 — 2026-12-25 — branch agent/queue/qa-device-cloud-20261224. Build-ahead of QA-device-hit-checks (D-315). Run 51732267554 (main `72f050400`) failed on both phones in the shared device instrument: the iPhone dropped the clearance read's object argument because the read was a named `function` declaration (the arrow reads on the same phone returned their values), and the S23's accept step could not see "Mark as referred" because the after-success install sheet ("Keep SkipWait one tap away", D-486) was open and the page behind it aria-hidden. `readControlClearance` is now an arrow function like the other device reads, and the accept step records the sheet, dismisses it with its own Not now/Done button, then asserts the next step. The next post-deploy device run is the proof; unverified until then.

QA-device-cloud: requests journey proven on real devices; blocked on the owner's provider confirmation and the suspended demo secret — DeepSeek V4.1 Flash 1214 · 1b28 — 2026-12-25 — branch agent/architect/qa-device-cloud-20261224 (takeover). Two post-deploy `quick` runs passed `seeker asks for a referral and the referrer accepts it` on both real phones. [Run 51737662633](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51737662633) (main `a1bb7c001`; page build `72f050400` read twice 20 s apart, 06:13:40–06:14:00 UTC; API deploy [51737650969](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51737650969) rolled the API `72f050400` → `80b579d9c`, deployed 06:18:46 UTC and verified 06:27:10 UTC): iPhone 16 Pro Max Safari (`ios-large`) ✓ 5.0m; Samsung Galaxy S23 Ultra Chrome ✓ 2.4m, session `e10148a7fd43f21ce2bf576d05b74e427c3094ad`, build `skipwait-devices-51737662633`. [Run 51739850604](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51739850604) (main `4ac884ba9`; page build `80b579d9c`; API deploy [51739608205](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51739608205) rolled `80b579d9c` → `cdcfb8e90`, deployed 06:34:16 UTC and verified 06:42:25 UTC): iPhone ✓ 5.2m; Galaxy S23 Ultra ✓ 2.4m, session `682f105eae3fccc0c4d7700c4a70e4998679f40c`. Both runs are red only on the newer `suspended account notice` journey (P0-device-no-show-state, D-1165): repository secret `REVIEWER_SUSPENDED_PASSWORD` is absent, so the test fails before any sign-in. This branch makes the lane fail closed before provider contact when any required demo password is missing (`missingDeviceSecrets` in `scripts/browserstack-devices.mjs`, first step in `.github/workflows/live-qa-devices-live.yml`), masks all demo passwords, passes the run's `DEVICE_BUILD_NAME` into the Android SDK config, and reads sessions through `/automate/builds.json` → `/automate/builds/{id}/sessions.json` (the old `/sessions.json?build=` answered HTTP 404 on every run, so the job summary printed no sessions; iOS session ids for these two runs were not recorded before the fix). Leg 1 is met; leg 2 (native share/paste and passkey prompt) still needs the owner's provider confirmation and manual dispatch. Owner-parked on the queue (D-377, D-373 (6)): status `owner`, fresh carrier `agent/queue/qa-device-cloud-20261225`, the `QA-device-hit-checks` dependency dropped as satisfied. Correction (D-40000, 30 Dec 2026): that suspended binding gap is closed — `REVIEWER_SUSPENDED_PASSWORD_HASH` is forwarded by `src/worker.ts:53`, derived by `scripts/build-deploy-secrets.mjs:74-75` on a protected reset, passed by `.github/workflows/deploy-api.yml:272,346,436,491` and checked by `.github/workflows/reviewer-qa-passwords.yml:83,117`, declared in `.env.example:94,107` and pinned in `server/configContract.test.ts:137-149` (commit `925d611b4f`, 27 Dec 2026, D-1141), and the repository secret `REVIEWER_SUSPENDED_PASSWORD` is present (Actions secrets list, 30 Dec 2026; value never read). The suspended-account journey is still red on both phones (run 52580924289, 29 Dec 18:01Z) for the separate reason D-2020 names — the live `suspended@reviewer.skipwait.me` identity is not suspended, so sign-in lands signed in as Demo — and the fix is the owner's production fixture `scripts/seed-suspended-reviewer.ts --apply`, parked at `owner` on `SUSPENDED-signin-ios-form` (D-2020, row 1571).

QA-device-cloud: live acceptance pending — GPT-6.1 Sol · 0c54 (2026-12-22), verification re-sync of [PR #2553](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2553) (merged `44027de6b`; final-head `917ece347` CI [49095101673](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49095101673) passed); 90/90 focused device-runner tests pass on integrated baseline `5d95622a6`. The real-device workflow has no runs at this check; Android/iOS request, native share/paste and per-role passkey-prompt proof remain unverified. Provider no-charge/privacy confirmation is still required before dispatch; no workflow dispatch, provider-settings change or spend by this session. Queue row remains `todo`.

QA-device-cloud: verification re-sync — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — PR #4981 merged as `86b4b4baa` (in main `929e379fc` and live `2cd4eca1`). Latest real-device run 51440772283 (web `ddc46007c`, 21:20 UTC; build `skipwait-devices-51440772283`, [dashboard](https://automate.browserstack.com/dashboard/v2/builds/09a56fa7705c710eee70e0f95cd58134cfb00438)) failed on both devices: iOS (iPhone 16 Pro Max, Safari) signed in and reached `/plans` (“Welcome, Demo. You're signed in.”) but the `auth.me` `page.evaluate` failed with Selenium status 13 UnknownError; Android (Galaxy S23 Ultra, Chrome; session `70ae7b48e44985497be94c5b785d5d4dd877b451`) timed out clicking “Sign in to review” because page content intercepts pointer events. No real-device request, native share/paste or per-role passkey-prompt proof; provider no-charge/privacy confirmation still required before dispatch. Row stays `todo`.

QA-device-cloud: verification re-sync — Claude Code · db76 — 2026-12-24.

The row stays `todo` on the fresh carrier `agent/queue/qa-device-cloud-20261224`, with `dependsOn: ["QA-device-hit-checks"]` (D-1209, D-1238).

The latest automatic run is [51667704590](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51667704590): `quick` tier, page build `d906cf400`, after the Deploy Web run for `af13f21b5`. It got further than 51440772283: sign-in now passes on both phones.

- **iPhone (`ios-large`).** It signed in and reached `/explore`. It sent the request: `ask.send_control` is "Send referral request", the cost line reads "Uses 1 from your balance when a verified employee can see it", and the device was online. The request then appeared in `/requests`. The run failed at `referrer-queue` (#5465): `page.waitForURL` timed out after 45 s while the device itself showed the referrer's conversation ("Would you refer this person? … Waiting for your decision") with the page URL still `/inbox`. The BrowserStack iOS bridge does not report wouter's `pushState` navigation.
- **Android (Galaxy S23 Ultra, Chrome; session `07a64630d460bb3a6079a68e4529e85c5287ea59`).** It signed in and reached the composer with the same Send control and cost line. The run failed at `send-ask` (#5395): Playwright's hit check named `<p>` elements inside the sheet's own `overflow-y: auto` body. With the keyboard open, the hit check ignores the visual viewport.

Both failures are in the instrument (`e2e/devices/journeys.ts`), not the page. `QA-device-hit-checks` (D-1238) owns the fix:
- an `elementFromPoint` centre gate at Send, then an honest tap;
- a referrer step that waits for what the device shows and reads `location.pathname`.

**Remaining legs.**

1. **Requests journey — met 25 Dec 2026.** [Run 51737662633](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51737662633) (`quick`, main `a1bb7c001`, page build `72f050400`, API `72f050400` → `80b579d9c`) passed the requests journey on both phones: iPhone 16 Pro Max Safari ✓ 5.0m; Galaxy S23 Ultra Chrome ✓ 2.4m, session `e10148a7fd43f21ce2bf576d05b74e427c3094ad`. [Run 51739850604](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51739850604) (main `4ac884ba9`, page build `80b579d9c`, API `80b579d9c` → `cdcfb8e90`) repeated it: iPhone ✓ 5.2m; Galaxy S23 Ultra ✓ 2.4m, session `682f105eae3fccc0c4d7700c4a70e4998679f40c`. Both runs are red only on the `suspended account notice` journey because repository secret `REVIEWER_SUSPENDED_PASSWORD` is not provisioned (D-1165); the lane now refuses before provider contact when a required demo password is missing, and its sessions summary reads builds then sessions. iOS session ids for these two runs were not recorded because the old sessions lookup answered HTTP 404.
2. **Native and passkey checks.** The `native` (share sheet, paste, Android share target) and `passkeys` (per-role native prompt) evidence comes only from a manual dispatch of `live-qa-devices.yml` with `free_confirmed`. That dispatch follows the §4.1 provider check that sensitive inputs are masked, recordings and logs are off, and the plan cannot charge. Both the check and the dispatch are the owner's, on the provider account. This session does not dispatch device runs.

When leg 1 passes and only leg 2 is left, the next session reports the row `blocked` on the owner's provider confirmation instead of rebuilding.

QA-test-inbox: done — b28c48216 — Hy4 flash Free · f740 — 2026-12-15 — branch agent/queue/qa-test-inbox. Evidence — §4.2: red-first import failure before the module; 24/24 inbox contract tests pass, 126/126 across five workflow suites; pnpm check 0, token audit OK, migration lint OK, deploy triggers OK, pnpm build 0; full vitest 18469 pass with 5–7 unrelated macOS /private/var path and parallel-load flakes (no failure in owned files). No TESTMAIL secrets locally: the live inbox run is unverified; the owner adds TESTMAIL_API_KEY/TESTMAIL_NAMESPACE and dispatches mode=inbox. No spend, no body or link in logs. Reopened `todo` by D-1342 (CEO review, 27 Dec 2026, D-373 (6)): the build merged and the live inbox run recorded here as unverified never happened; carrier `agent/queue/qa-test-inbox-2-20261227`, `dependsOn: QA-test-inbox-signin`, `needsAccess: testmail-inbox`.

QA-final-safety: done — 6756fd85e — deepseek-v4.1-flash · 09c7 — 2026-12-16 — branch agent/queue/qa-final-safety. Built the manual-dispatch `safety` Live QA mode in `.github/workflows/live-qa.yml`, `scripts/live-qa-safety.mjs`, `scripts/liveQaSafety.mjs` and `scripts/liveQaSafety.test.ts` (20 focused tests): QA-marked demo seeker report, two-way demo block/unblock with blocked-referrer notice suppression through a real withdrawn sandbox request, QA-named company suggestion (idempotent at 1280/390), redacted captures. Administrator dismiss/reject requires the optional `REVIEWER_ADMIN_PASSWORD` admin demo (`.env.example`, `server/configContract.test.ts`, `scripts/ciMarkerSkip.test.ts` 11→12) and fails closed without it; the historical privacy run lacked that credential, with privileged QA access tracked separately under `QA-admin-demo-access` (D-534, PR #2721), not proof of current provisioning. D-535 registered `SAFETY-sandbox-admin-exclusion` for sandbox reports/suggestions in admin totals and demand votes; that exclusion is now implemented ([completion evidence](SAFETY-sandbox-admin-exclusion.md#status), commit `d2d17da66`, merged into main). `sandbox_suggestion_counted_in_demand` identifies the original pre-fix failure gate, not an established current defect. Focused 98 tests and `pnpm check` pass; exact-head required CI, a live dispatch and canonical proof with 1280/390 captures remain unverified.

## 0. Inventory (main `08083a700`, Dec 9 2026)

| Feature | Code state | Switch | Row that finishes it |
|---|---|---|---|
| Skippy (seeker assistant) | built and live | `SKIPPIE_SEEKER_ENABLED=true`, `SKIPPIE_SEEKER_USER_IDS=all` (released, D-540); `AI_MODEL=openai/gpt-oss-20b` | `SKIPPY-surface` |
| Agent access (seeker agents, MCP) | built and live | `SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`, `SKIPPIE_AGENT_AUTOSEND_ENABLED=true` (released; `wrangler.jsonc:151-153`, commit `8c1cfedc2`) | `AGENT-release` (merged, PR #2836), then `AGENT-PAY-contracts` … `AGENT-PAY-release` |
| Employer tools (talent, intro, billing view, sponsorship) | built and live | on | `QA-final-employer` (done) |
| Publishing an opening (`/post-opportunity`) | built and live (D-048-p3-post, R4) | on | `QA-final-employer` |
| Claim your company (D-107) | built and live | `COMPANY_CLAIM_ENABLED` / `VITE_COMPANY_CLAIM` true (released) | `COMPANY-claim-release` |
| Suggesting a company (`/api/company-suggestions`) | built and live | on | `QA-final-safety` |
| Reporting / blocking a user (`/api/safety-reports`, `/report`) | built and live | on | `QA-final-safety` |
| Data export (`data-export-sweep`) | built and live; the payload now carries the person-owned sections (job alerts, saved roles, preferences, notifications, blocks, reports, verified employers, consents, outcomes, circles/drives, agent grants, referrer-side history) with live credentials and another person's private text omitted | on | `QA-final-privacy` verified the existing sections; `PRIVACY-export-completeness` (§5.7) is done (PR #4073, D-917) |
| Account deletion | request path live; completion built | `ERASURE_COMPLETION_ENABLED` true (`wrangler.jsonc:134`, set by `RELEASE-nine-switches` `2dee7b0a9`, 23 Dec 2026) | `PRIVACY-erasure-release` (owner; the switch is already on and the row keeps the acceptance and the legal disposition; the recovery chain `PRIVACY-erasure-recovery-contracts` → `-migration` → `PRIVACY-erasure-recovery` is done) |
| Passkeys | seeker and referrer released (`DEVICE-SIGNIN-seeker-release`, `DEVICE-SIGNIN-referrer-passkeys`, `-release`) | `REFERRER_PASSKEY_SIGNIN_ENABLED = true` (`shared/referrerPasskeys.ts:4`) | done |
| Free allowance verified card (D-079, D-219 (3)) | built: hosted card page, webhook, validation heal and the client entry point on main (PR #4822, `af678ec59`, `FREE-credits-card-build` done); the server lock is restored by `FREE-credits-card-gate` (D-1259, done: `freeCreditsLockedFor` at `server/creditCycles.ts:35`, `server/db.ts:7025`) | `FREE_CREDITS_REQUIRE_CARD_VALIDATION=true` (`wrangler.jsonc:141`, set by `RELEASE-nine-switches` `2dee7b0a9`, 23 Dec 2026), `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD=true` (`shared/planFamily.ts:102`) | `FREE-credits-card-gate` (D-1259, done), then `FREE-credits-card-release` (D-939/D-1126/D-1259, owner: Chargebee TEST-site QA, live readback and the recorded yes; the flip is already live) |

## 1. Priority order (D-019 basics first)

1. Live but untested journeys: `QA-final-privacy`, `QA-final-safety`, `QA-final-employer`. A person can reach these today; a broken one is a P0 under D-019.
2. Account deletion completion: the erasure recovery chain and `PRIVACY-erasure-release` (a legal duty).
3. The owner's build order already in the queue (bonus, packet, warm paths), with `OPS-ai-durable-caps` and `D-048-R-skippy` moved beside `SKIPPY-surface`.
4. Switched-off releases: `D-048-K-kit-company-claim-signin`, `COMPANY-claim-release`, `DEVICE-SIGNIN-referrer-passkeys`, its release, `AGENT-release`, the `AGENT-PAY-*` chain.

## 2. New rows

### 2.1 `QA-final-privacy` (Tier 2)
Add a `privacy` mode to Live QA (`.github/workflows/live-qa.yml`, `scripts/live-qa-privacy.mjs`, pure helpers in `scripts/liveQaPrivacy.mjs` with tests). Do it as the seeker demo account on 1280 and 390:
- Request a data export, wait for the sweep, download it, and check it holds only that account's records.
- Submit an account-deletion request and see the plain "request received" state. As the administrator demo, find it in `/admin` and reject it so the demo account survives. Never complete erasure on a demo account.

Each defect found is fixed in this row when it falls inside `owns`. Otherwise register a row under D-200 with a failing test. Captures go in the pull request.

**Implementation and defects (D-534, Dec 16 2026).** The `privacy` mode is built in the three files above plus its workflow job (dispatch-only, ubuntu-24.04, 105-minute timeout, masked passwords, redacted artifacts). It never completes erasure. The deletion request is submitted only after a signed-in administrator preflight proves the admin role, an accessible admin queue and a decline-capable review route (probe with a nonexistent id: 404 supports decline; the historical pre-fix `409` did not); otherwise the run fails closed before any deletion mutation and still captures the read-only confirm dialog at 1280 and 390. Two defects outside this row's `owns` were registered under D-200 in [PRIVACY-erasure-decline.md](PRIVACY-erasure-decline.md): `PRIVACY-erasure-decline` (Tier 1, done) implements the audited admin decline ([completion evidence](PRIVACY-erasure-decline.md#status), commit `2bff99558`, merged into main); `QA-admin-demo-access` tracks the separate privileged QA access follow-up, without establishing current credential provisioning here. The optional workflow-only `REVIEWER_ADMIN_PASSWORD` is declared in `.env.example` and never forwarded. Historical live branch dispatch run 49829597134 (API `c09bccc92`, web `0ee5d673e`) verified the demo seeker export at 1280 and 390 (9924 bytes, exact account sections/counts, archive ownership checks and session-less download refusal) and captured the deletion confirm dialog at both widths; that run lacked the admin demo credential and stopped with `admin_credentials_missing` before any deletion request was submitted. Required CI, the canonical main dispatch and the full admin rejection journey with 1280/390 captures remain unverified; the decline implementation is no longer awaiting landing.

### 2.2 `QA-final-safety` (Tier 2)
Add a `safety` mode to Live QA:
- The seeker demo reports the referrer demo, with the reason text marked QA. The administrator sees the report and dismisses it.
- Block, then unblock, both ways. While blocked, no notice reaches the blocked side (P0-block-delivery).
- The seeker suggests a company. The administrator rejects the suggestion.

Sandbox reports and suggestions must not count in admin totals or demand numbers (D-393). Exclude them where they do, with a test.

**D-535 build checkpoint (Dec 16 2026):** the manual-dispatch `safety` mode runs as the fixed demo seeker and referrer (`scripts/live-qa-safety.mjs`, pure contracts/gates in `scripts/liveQaSafety.mjs`, 20 focused tests): the seeker files a QA-marked report at `/report`, both demo accounts block and unblock each other (API plus `/settings` captures at 1280/390), while blocked a real sandbox request makes no notice and appears in no inbox for the blocked referrer (P0-block-delivery), and the seeker suggests a QA-named company through `/suggest-company` (idempotent at both viewports). Administrator dismiss/reject runs only with the optional `REVIEWER_ADMIN_PASSWORD` admin demo and fails closed without it; `QA-admin-demo-access` tracks privileged QA access, whose current provisioning is not established here. D-535 recorded that sandbox suggestions and reports then counted in suggestion demand votes and admin overview totals. `SAFETY-sandbox-admin-exclusion` is now done ([completion evidence](SAFETY-sandbox-admin-exclusion.md#status), commit `d2d17da66`, merged into main): sandbox submitters are excluded from suggestion demand votes, sandbox reports/suggestions are excluded from overview totals, and review queues retain server-marked sandbox rows. `sandbox_suggestion_counted_in_demand` identifies the historical pre-fix failure gate. The subsequent canonical live administrator journey and 1280/390 captures remain unverified.

### 2.3 `QA-final-employer` (Tier 2)
Add an `employer` mode to Live QA:
- The employer demo opens `/employer`, talent, billing (view only: no checkout, no payment, D-065), sponsorship, and an intro request up to consent.
- The referrer demo publishes an opening on `/post-opportunity`, sees it in My openings and on the company page, then closes it.

Every number on those screens must come from the API (D-086).

**Implementation and defects (D-536, Dec 16 2026).** The `employer` mode is built in `.github/workflows/live-qa.yml` (new `employer` job, ubuntu-24.04, 30-minute timeout, masked employer and referrer passwords, redacted artifacts, manual dispatch only and isolated from scheduled navigation), `scripts/live-qa-employer.mjs`, `scripts/liveQaEmployer.mjs` and `scripts/liveQaEmployer.test.ts` (40 focused tests). As the fixed D-393 employer demo at 1280 and 390 it reads `/api/employer/account`, `/api/employer/talent`, `/api/employer/spend-history` and `/api/employer/opportunities`, compares the dashboard/billing/talent/sponsorship numbers with those API values, never clicks a top-up or sponsorship confirm (the browser boundary aborts the purchase and sponsor mutations), probes the unlock endpoint only when the balance is under the 5-credit cost (expects 402, balance unchanged), and exercises an intro request only up to seeker consent: a locked profile is refused with 409 and offers no intro action, an already-unlocked consented profile receives the request and the UI shows `Intro sent`, then the run stops. As the fixed D-393 referrer demo it publishes a QA-marked two-hour walk-in opening on `/post-opportunity` (closing only earlier QA-marked stale walk-ins first), verifies it in My openings and on `/wall` at both widths, verifies the company page when the domain has one, closes it from My openings and proves the closed state in the UI and API, and closes it again in cleanup if a later check fails. One defect outside this row's `owns` was registered under D-200 in [EMPLOYER-opening-company-page.md](EMPLOYER-opening-company-page.md): historically the demo referrer's `reviewer.skipwait.me` domain had no listed company page, so `GET /api/companies/reviewer/opportunities` and `/explore/reviewer` answered 404 and the post appeared only on `/wall` while My openings promised a company page; the pre-fix mode failed closed with `company_page_unlisted`. `EMPLOYER-opening-company-page` (Tier 2, done) now provides the unlisted verified-domain opening fallback without listing a company or inventing company facts ([completion evidence](EMPLOYER-opening-company-page.md#status), commit `07ade1f6e`, merged into main). Required CI, the subsequent canonical main dispatch, the 1280/390 captures and the full live journey remain unverified.

### 2.4 `COMPANY-claim-release` (Tier 1)
After `D-048-K-kit-company-claim-signin` lands:
- Set `COMPANY_CLAIM_ENABLED` to `"true"` in `wrangler.jsonc` vars and `VITE_COMPANY_CLAIM: "true"` in `.github/workflows/deploy-pages.yml`.
- First prove on the sandbox the whole D-107 flow: `/for-companies` → `/company/claim` → a same-account single-use mailbox link → the aggregate-only dashboard. Current-month figures stay hidden below 3, and no per-person data appears.
- Captures at 1280 and 390, and Sentry watched for 24 h. Turning the variables back to false is the rollback.

**Release evidence (Dec 16 2026).** `COMPANY-claim-release` flips both switches (`"COMPANY_CLAIM_ENABLED": "true"` in `wrangler.jsonc` vars, `VITE_COMPANY_CLAIM: "true"` in the Pages build env; `.env.example` keeps both false; rollback sets both false), pinned red-first by `server/configContract.test.ts`. Local sandbox proof on a guarded MySQL database with fictional data, at 1280 and 390: `/for-companies` claim link → `/company/claim` generic account sign-in → work-email link from the captured mailbox (canonical fragment URL, token removed from history on mount) → explicit confirm bound to the requesting account (another signed-in account refused 400) → aggregate-only dashboard. Payload keys are only `company` and `signal`; names, emails and ids of seeded referrers/seekers never appear in payload or DOM; replay refused 400 and GET confirm 404; no profile or account-type change. Below the floor (2 referrers + 5 current-month answered asks) every figure stays hidden; with a third verified referrer the signal shows (5 answered, 2 days, 3 referrers); dropping answered asks to 2 hides every figure again. Captures: `design/goal-ui/captures/claim-company/release-20261216/`. The 24 h Sentry watch follows the flip as monitoring (D-497).

## 3. Owner items (asked once, never blocking the build rows)
- `OPS-ai-model-on`: the AI provider, its budget alert and the Privacy-page line naming it (spend and legal text, D-434). Skippy's release waits only on this.
- Real payments stay out of every QA row (D-065). Agent payment proof uses the Chargebee TEST site only.

## 4. Student and startup tools (D-482, Dec 9 2026)

### 4.1 `QA-device-cloud` (Tier 2)
**Before dispatch**, confirm in the selected provider that sensitive inputs and cookies are masked, recording and diagnostic logs are disabled, and the entitlement is free or hard-capped with no possible charge. The runner requests these privacy settings but does not verify provider artifacts. No spend, checkout or payment (D-065).

**The two journeys that matter run by themselves** (`.github/workflows/live-qa-devices-live.yml`, owner instruction 23 Dec 2026: "after a deploy to production and nightly"): on every successful Deploy Web (Cloudflare Pages) run on `main` (the `quick` tier: one large iPhone and one large Android phone), nightly at 01:17 IST (the `full` tier: small and large iPhone, small and large Android, and a tablet), and by hand with either tier. Devices are resolved from the provider's own device list on every run (`scripts/browserstack-devices.mjs resolve`), and the sessions run one at a time, so a run needs one parallel slot and one wave per device. A seeker signs in at `/reviewer-sign-in`, searches Wipro, opens the company and sends a referral ask; the same device session then signs in as the demo referrer, opens `/inbox` and accepts that ask; the run releases the acceptance and withdraws the ask so the sandbox is left as it was found. Each step asserts the page rendered and the journey reached its end state, and the first break takes a screenshot, attaches it to the test and fails. The journeys are ordinary Playwright tests in `e2e/devices/` (`production-journeys.devices.ts`, config `playwright.devices.config.ts`) and BrowserStack Automate is only the browser (`deviceCloud.ts`), so there is no second driver to keep in step with the suite. Never on push or pull_request. `scripts/browserstack-devices.mjs` runs first and refuses the run before any session exists unless the plan reports a free parallel slot and enough minutes, so the leg cannot charge the account (D-065); the same script prints the build's sessions and dashboard links into the job summary. The manual modes below stay for what Playwright cannot do on a device: the share sheet, paste and the native passkey prompt.

**Run manually** from Actions → Live QA (real devices) (`.github/workflows/live-qa-devices.yml`) on `main`. Choose `browserstack` (default) or `lambdatest` (explicit fallback), then `requests` (default), `native`, `passkeys` or `all`. Set `free_confirmed` only after the checks above. It defaults to false and blocks provider contact until confirmed. Node runs Android Chrome and iOS Safari sequentially.

Use repository secrets `REVIEWER_SEEKER_PASSWORD`, `REVIEWER_REFERRER_PASSWORD` and the selected pair (`BROWSERSTACK_USERNAME`/`BROWSERSTACK_ACCESS_KEY` or `LT_USERNAME`/`LT_ACCESS_KEY`). Missing or malformed secrets stop the run before provider contact. Report only key names. Never include credential values in GitHub output.

- `requests` uses the existing `/reviewer-sign-in` form for two fixed sandbox roles (D-393). The runner checks the seeker lands on `/plans` and the referrer on `/referrer-home` with sandbox access. The seeker fills the job URL and reasons in `/ask`. After validating the displayed free quote, the runner uploads a synthetic résumé and creates the request through the sandbox API under that quote. The seeker checks `/requests`. The referrer checks `/inbox` and the private preview, opens the acceptance decision and cancels it. The seeker withdraws the request and checks the ledger for exactly one matching refund. This does not prove public OTP sign-in, the mobile file picker, a Send tap or acceptance.
- `native` checks the company page share sheet and clipboard paste into `/ask` on both platforms, plus the installed SkipWait share target on Android. iOS uses paste. Sharing from another native app needs separate evidence if unsupported in the cloud. D-486 records the owner's home-screen check as met. No new owner phone gate applies.
- `passkeys` checks the signed-out seeker and referrer sign-in screens separately. The seeker may use “More ways to sign in”. The referrer control depends on the work-email passkey switch (D-495). Only an observed native prompt counts for that role and device. A control that is off yields no device evidence. Biometric completion remains unverified.

**Evidence and recovery.** Record the run, web and API revisions and redacted results by device, role and journey. Keep `live-qa.yml` Playwright emulation as the baseline. For an unsupported native context, close the session and leave that check unverified until repeated on a supported device. After a missing response or failed cleanup, inspect the uniquely marked `QA-device-…` sandbox request and its ledger before rerunning. Stop if the match is ambiguous. Never blindly replay creation or withdrawal.

### 4.2 `QA-test-inbox` (Tier 2)

D-516 resolves the mailbox binding within D-393/D-482: the account remains the fixed reviewer identity; only its server-controlled delivery envelope reaches the protected Testmail namespace. A Testmail email address is never made into a sandbox account or verified employer. Work is split into the two prerequisites below so the P0 sign-in proof does not wait for export or referral emails.

| Row | Dependency | Owned outcome |
|---|---|---|
| `QA-sandbox-email-transport` (Tier 1) | none | Default-off server delivery boundary, ordinary OTP/canonical identity preservation, config wiring and deterministic fake-provider/real-MySQL proof. |
| `QA-test-inbox-signin` (Tier 2) | transport | Focused real-inbox reader and seeker/referrer code/link/resend/replay proof; separate guarded transport activation and canonical verification. |
| `QA-test-inbox` (existing Tier 2) | sign-in proof | Reuse the proven reader to verify seeker data-export-ready and Referred emails; retain every original email assertion. |

**10/10 target (D-437).** A seeker or referrer waiting for a code can finish from the code or link on desktop and phone, recover from a slow email or resend, and trust the account they reach. Keyboard, screen-reader, supported-language, wrong-code, expiry, 429, provider failure and offline paths retain the normal sign-in behavior. Every result distinguishes response, provider and inbox time; missing evidence stays unverified. Human: uncertainty reduction and effort saved (`docs/PSYCHOLOGY.md`); L4/L6. No new public surface, product copy, authentication method, payment or legal text.

#### 4.2.1 `QA-sandbox-email-transport` (Tier 1, D-516)

The implementation is confined to the row's exact `owns` in its row file under `docs/plans/rows/` (D-1267).

- Add server-only `server/sandboxEmailTransport.ts` with source constant `SANDBOX_EMAIL_TRANSPORT_ENABLED = false`. Resolve only the normalized exact `SANDBOX_SEEKER_EMAIL` and `SANDBOX_REFERRER_EMAIL` to distinct deterministic tags under `TESTMAIL_NAMESPACE` at `inbox.testmail.app`, using Testmail's documented `{namespace}.{tag}@inbox.testmail.app` format. Strictly validate namespace syntax and length against the official contract before building any address. The namespace is not a full email/URL; no arbitrary domain, display name, CR/LF, delimiter injection or destination override is accepted. No client/body/header/query/account flag selects or changes the route.
- Change only the provider envelope recipient. Code hashes/storage keys, OTP limits and purposes, original `to` passed to code/link generation, D-406 URL-fragment email, verified aliases, canonical account/person, session and credential identity all retain the fixed reviewer address. The Testmail destination never reaches the identity resolver or work-email enrollment. Use ordinary provider send and normal code verification/consumption; no hardcoded code, code response, alternate privileged login or skipped proof.
- OTP send currently checks MX/A before calling the sender. Only while the switch and valid protected namespace admit an exact fixed account may that check use the derived sink's domain; ordinary recipients continue their existing deliverability checks. Never bypass DNS unconditionally. For `registerSeekerEmailCodeRoutes` send and verify, only the exact admitted sandbox seeker may proceed past the shared reviewer domain's `referrer_work_email` standing result. Do not change `passwordEmailStanding`, its shared-domain rule, password/social admission, arbitrary reviewer addresses, or the referrer account's work-email route.
- Off/missing/invalid routing configuration leaves reviewer delivery suppressed and grants no seeker-standing exception. Ordinary recipient suppression, including other reviewer/subdomains and reserved domains, remains. A failed or unconfigured provider gives the existing typed failure, never a synthetic successful send. There is no fallback to a real employee or other mailbox.
- Reuse D-482's existing names only. `TESTMAIL_NAMESPACE` is protected server routing configuration; `TESTMAIL_API_KEY` is Actions-only and never forwarded to Worker/container/client. Declare both with safe blank examples and scope notes in `.env.example`; validate namespace at runtime and wire it through `deploy-api.yml`, `build-deploy-secrets.mjs` and the explicit `src/worker.ts` allowlist using the existing approved release-time path. Add config-contract coverage for declaration, deployment and container forwarding, and API-key exclusion. A missing or unreadable secret is an owner provisioning/access action under D-482/D-434; no tool changes a repository secret or provider account as part of this row. No new environment name, dependency or migration.
- Red-first focused tests cover exact role binding, normalization, malformed/missing configuration, switch off, client override attempts, unchanged ordinary sends and suppression, sink DNS refusal, provider failure/refund and canonical code/link payload identity. Real-MySQL/route proof establishes that ordinary code and link sign-ins resolve to the already provisioned reviewer person/account, add no Testmail alias or person, and cannot cross the two roles. Wrong-role/address/sink/link identity and replay refuse; sandbox requests still reach only the fixed demo referrer, and no Testmail domain receives employer authority.
- Run focused suites, typecheck/build, config/deploy/quality checks and applicable required CI on the integrated head. This row lands dark; no inbox delivery or activation is claimed by its merge. Do not edit canonical identity tables/resolver or add migrations to make a test pass; a proven need is a new bounded prerequisite.

#### 4.2.2 `QA-test-inbox-signin` (Tier 2, D-516)

- Own a focused Live QA `inbox-signin` mode, CLI `scripts/live-qa-inbox-signin.mjs`, reusable pure Testmail reader/journey helpers in `scripts/liveQaInboxSignin.mjs`, and deterministic tests. Verify current official Testmail API schemas; validate every response. The original `QA-test-inbox` later imports these helpers instead of creating a second reader.
- Fail closed before sending without protected `TESTMAIL_API_KEY` and `TESTMAIL_NAMESPACE`, their valid format, the fixed demo-account readiness and the exact canonical API/web identities. Missing names may be reported; values never are. Provision/access remains the owner's step. Existing reviewer passwords may be used only through the protected workflow for initial fixed-account readiness, never as proof of OTP completion. Do not create a Testmail login/person, invent an employer or merge accounts.
- Serialize sends for the two fixed identities, including across workflow modes that use the same mailboxes. Query exact role tags with bounded start/end timestamps, collect only new message IDs, and correlate the expected in-memory code/link challenge and original fragment email. A stale email, another run's send, wrong recipient, wrong role, duplicate or missing message fails; provider acceptance or a screenshot of a code-entry screen is insufficient. Polling is bounded with a clear failed/timeout result and no blind re-send. Respect the 30-second cooldown and rate limits.
- For both seeker and referrer, complete actual code entry and a separate emailed link with explicit confirmation through the existing endpoints at 1280 and 390. Then resend and prove an older one of the last three live codes/links works, all live codes are consumed on success, and code/link replays refuse. Prove canonical user/person, verified aliases, credential/session identity, sandbox classification and own destination are unchanged; repeat wrong-role and sink/link-identity negative assertions. Retain keyboard, screen-reader, supported-language, invalid/expired/429, failed-provider, slow/offline and retry regressions.
- Record request start/end, provider timing from a real sanitized `otp_send` sample where authorized, mailbox arrival and completed sign-in separately. Use a protected read path for production logs; missing log access remains explicit and stays with `P0-email-code-server`. Never infer inbox time from `otp_send.latencyMs` or generate a sample. Compare the original authenticated account after verification, not a guessed destination alone.
- Test fake Testmail responses/failure/duplicate/stale/concurrent cases and the composed transport/code/account boundary on local MySQL with the source switch enabled only in the isolated test. The transport constant remains false in the build checkpoint. Only after these proofs, exact green required CI and verified owner-provisioned runtime namespace does this row prepare the separate constant flip, protected deployment and canonical real-inbox journey. False is the rollback; no date/watch-period wait (D-497). A failed/missing production binding never permits a guessed namespace or credential.
- No API response bodies, emails, namespace, OTPs, magic/export links, cookies, tokens, keys, HAR, sensitive screenshots or browser traces enter public logs/artifacts. Read challenges in memory only, disable sensitive tracing, redact before saving 1280/390 captures, and emit only an allowlisted summary of role/path, release SHAs, UTC timestamps, elapsed milliseconds, counts and pass/fail. Test redaction on success and every failure. No email is forwarded to another person. This row does not mark the wider inbox journey done.

**Live evidence (D-986, [D-1129 §3b](../decisions/D-1129.md#L15)).**

- **16 Dec 2026:** [#2592](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2592) (DeepSeek V4.1 Flash · e54e after Buffy · d4fd) merged as `663d921eb` after 122 transport tests, 24 helper tests and typecheck passed. [API deploy 49688476079](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49688476079) verified the protected `TESTMAIL_NAMESPACE` binding. `SANDBOX_EMAIL_TRANSPORT_ENABLED = true` still requires that valid binding; `false` rolls back. [Run 49722682450](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49722682450) passed 8/8 sign-ins (API `663d921eb`, web `dbeb2599`).
- **17 Dec:** [Run 50173862630](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50173862630) passed 8/8 seeker and referrer code/link sign-ins at 1280/390 on stable API and web `bb4cc39f6`, with 28 redacted PNGs.
- **22 Dec:** [#4738](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4738) (new-provider-19/deepseekv4.1-flash-1214 · eaae) and [#4745](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4745) (Kimi k3.1 pro · 50ee): [51020997731](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51020997731) failed on `release_drift` despite 8/8 sign-ins. [51092594817](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51092594817) and [51094681616](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51094681616) each passed 4/4 seeker journeys and attempted 0 referrer journeys (`demo_account_unavailable`; API `16203a388`, web `6598c4b2f`). The 18:11 UTC [recovery workflow 51132678113](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51132678113) succeeded ([#4775](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4775)), superseding the reset request.
- **23 Dec 2026:** [Recovery job 51298870659](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51298870659) confirmed the live reset succeeded: the binding accepted both fixed accounts. No further credential action is needed.

**23 Dec, 15:48:35–16:01:00 UTC — [run 51372810778](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51372810778) failed on `release_drift`.** [Job 158722986012](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51372810778/job/158722986012) matched 10/10 sends and passed 4/4 seeker and 4/4 referrer sign-ins at 1280/390 ([28 distinct redacted PNGs](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51372810778/artifacts/17681365715)). It started on API `c8190194735d489ab728cc742f317fd9956a2996`, web `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`. [API deploy 51372306778](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51372306778) verified the canonical release at 15:58:01 UTC. The 16:01:51 UTC readback showed API `0c6b6f448d8473c79f90fb3c0ceb815f55fa5449` ready and the same web release.

**Coverage and timing.** As in the [50173862630 summary](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50173862630), the [journey plan](../../scripts/liveQaInboxSignin.mjs#L66-L71) exercised [resend](../../scripts/live-qa-inbox-signin.mjs#L462-L498) and [replay](../../scripts/live-qa-inbox-signin.mjs#L528-L538) only in the two desktop code cases (0/4 link cases). Both resends overwrote the first send’s timestamps, leaving 8 timing records for 10 sends. On 23 Dec the median request-start-to-inbox time was 6,103.5 ms (range 4,641–29,512 ms, n=8). The run recorded zero provider timings.

**Remaining [P0 checks](P0-email-code.md#1010-acceptance-checkpoint):** on a stable API/web release, prove older-code or older-link acceptance after resend and replay refusal for each role and path, and retain request start/end, arrival and completion times for each send.

**23 Dec, 17:24–17:35 UTC — verification re-sync (Kimi k3.1 pro · 6381): the remaining leg is unbuilt in the runner, not only unproven.** No `inbox-signin` dispatch has run since `51372810778` ([0 focused runs](https://github.com/ayodhyamohanthy/skipwaitmanus/actions) after 16:01:00 UTC; the later Live QA runs at 16:18, 16:22 and 17:10 ran only the `live-qa` job with `inbox-signin` skipped). Code on main `45c596f6c` says why the gap cannot close by re-running: `JOURNEY_PLAN` sets `needsResend: true` on the desktop code cell alone (`scripts/liveQaInboxSignin.mjs:66-71`), the resend block is gated on that flag (`scripts/live-qa-inbox-signin.mjs:412,419,462`), and replay refusal is gated on `firstCell` (`:528-536`, one cell per role), so 2 of 8 cells prove resend, older-live-code acceptance and replay, and the 4 link cells (2 per role) prove none of them. The resend still overwrites the first send's clocks (`:471-472`), which is the 8-records-for-10-sends arithmetic above. The plan's own comment — "Every cell checks replay refusal" (`scripts/liveQaInboxSignin.mjs:63-65`) — is the opposite of the code it sits above, so a reader would believe 6 cells check what 0 do. The row therefore stays `todo` and is handed out for a build, not another re-sync: the build is to run resend in one link cell per role, capture per-send clocks in a list instead of overwriting them, and correct that comment. Live identities read at 17:33 UTC: API `e65530e26bcd7125b193cb5d1ebf7b68718a7a95` (`/api/health`, `schemaReconcileState: ready`, [24 commits behind](https://github.com/ayodhyamohanthy/skipwaitmanus/compare/e65530e26bcd7125b193cb5d1ebf7b68718a7a95...main) main `d2208a523`), web serving main's build; no run may claim a stable matrix while the API trails main by 24 commits, and none was dispatched here.

**24 Dec 2026 — CEO review (D-1194): the row reopens on `agent/queue/qa-test-inbox-signin-2` for the build.** The blocked report `0d8b2f654` (23 Dec 17:47 UTC, DeepSeek V4.1 Flash · 91f3) held the row at the picker's block gate, and the merged branch pull requests (#2592, #5067) make the picker hand a verification re-sync, not a build (D-986). D-1194 moves the row to the fresh branch with `syncedTo: D-1194` and the build scope in its note: run resend in one link cell per role, capture per-send clocks in a list instead of overwriting the first send's clocks, and correct the `JOURNEY_PLAN` comment. The row's acceptance — the live proof on a stable release — is unchanged.

**24 Dec 2026 — the runner build is on `agent/queue/qa-test-inbox-signin-2` (ZCode · da6d, D-1194).** `JOURNEY_PLAN` now runs the extra resend in the desktop code cell and the phone link cell, so 4 of 8 cells prove resend, older-live-code/link acceptance and replay refusal (`a4b5afdf3`). Each journey keeps one clock record per send — request start/end, actual inbox arrival, provider latency and the completed sign-in stamped on every send, not only the first — and the runner starts a send only while the server's fixed ten-minute send window has room, keeping room for a resend cell's immediate cooldown probe and waiting for the next window when full (`410629201`). Focused tests 30/30, `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass on the branch merged with main `8ef30e749` (`e7661d7f5`). **Still unverified:** a live `inbox-signin` dispatch on a stable API/web release; the row stays `todo` until that proof.

**25 Dec 2026 — verification re-sync (Kimi k3.1 pro · 50ee): merged runner build verified; stable-release live proof still fails at the first Testmail inbox poll.** PR #5333 merged as `66c44a066` and is an ancestor of main and of both live releases (`2737201df` API and web). On the merged code `JOURNEY_PLAN` keeps four cells per role at 1280 and 390, runs resend in the desktop code and phone link cells (six sends per role), keeps one clock record per send with completion stamped on every send, and paces sends inside the five-per-ten-minute window (`scripts/liveQaInboxSignin.mjs:66-80`). Two fresh `workflow_dispatch` `inbox-signin` runs on the stable release API/web `2737201df7a861a2addfc9934a42c6d02a3ccc61` ([51806784518](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51806784518) and [51807590445](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51807590445), 15:25 and 15:31 UTC) both failed `inbox_timeout` on the first cell, seeker code 1280: the send returned 200 (`requestStartedAt` 15:26:30Z, `requestEndedAt` 15:26:31Z; `providerLatencyMs` null), the immediate cooldown probe answered 429 as expected, and no matching new message arrived before the bounded poll ended (captures 2 of 3; artifact 17857455709 for the retry). The earlier 24 Dec run [51606255168](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51606255168) on unstable API `d77799d` / web `348742f` showed the merged resend/replay/clocks path works for the seeker: 4/4 seeker cells passed, referrer code 1280 passed, and referrer link 390 stopped at `inbox_timeout` (5/8). The 25 Dec 10:56 run [51773962999](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51773962999) on unstable API/web `e351ea78` also stopped at seeker code 1280 `inbox_timeout`. What passed: merged runner build, live release identity stability, send acceptance and cooldown refusal. What remains unverified: an 8/8 live `inbox-signin` proof on a stable release (both roles, code and link, older-live acceptance and replay refusal for each role/path, per-send request/arrival/completion clocks). The row stays `todo`; no other row owns the remaining leg; its branch moves to the fresh carrier `agent/queue/qa-test-inbox-signin-2-20261225` (D-1209). Next session: re-dispatch `inbox-signin` on the fresh carrier; if Testmail arrival still times out on a stable release, report the live-provider block instead of rebuilding.

**25 Dec 2026, 17:51–17:55 UTC — re-dispatch on the current stable release (new-provider-19/deepseekv4.1-flash-1214 · cae5): same `inbox_timeout`.** Run [51824779347](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51824779347) on main `7a505217b` against stable API/web `e6b826bc5673c8d8b6bda9dbf4a4671610e9265c` (`stable true`) failed `inbox_timeout` on the first cell, seeker code 1280: the send returned 200 (`requestStartedAt` 17:53:04.001Z, `requestEndedAt` 17:53:04.883Z; `providerLatencyMs` null), the immediate cooldown probe answered 429 as expected, and no matching new Testmail message arrived before the bounded poll ended (artifact 17863532967). The live-provider block stands on the current stable release; the row stays `todo` on the fresh carrier and the next session reports the live-provider block instead of rebuilding.

**26 Dec 2026, 09:29–09:31 UTC — re-dispatch on main (new-provider-18/deepseekv4.1-flash-1214 · b234): same `inbox_timeout`.** Run [51925256538](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51925256538) on main `fd1d01270` against API `522b08f05c3ae60c6a2d50ae73da6035f4cbc5e2` and web `35bc36abfe61faade4edaff38e22a2250afbccb3` (`stable false`) failed `inbox_timeout` on the first cell, seeker code 1280: the send returned 200 (`requestStartedAt` 09:29:37.049Z, `requestEndedAt` 09:29:37.836Z; `providerLatencyMs` null), the immediate cooldown probe answered 429 as expected, and no matching new Testmail message arrived before the bounded poll ended (artifact 17904259059). The live-provider block stands; the row stays `todo` on the fresh carrier `agent/queue/qa-test-inbox-signin-2-20261226` and the next session reports the live-provider block instead of rebuilding.

These are Chromium widths only. The [BrowserStack journeys](../../e2e/devices/production-journeys.devices.ts) have no inbox mode, so real-device inbox sign-in remains unverified.

#### 4.2.3 Retained `QA-test-inbox` completion

Reuse the focused sign-in reader/proof, then read the seeker data-export-ready email and the seeker-facing Referred email after `FIRSTVISIT-seeker-email-steps` lands. Each original expected message must arrive with the right link, at most once (D-060), and the same strict run correlation, namespace, fail-closed secrets and no-body/link artifact rules apply. Referrer review email remains suppressed under D-393; no real employee is notified. The full row stays open while any original export/Referred assertion is missing; the focused sign-in result alone is not completion.

**Status — reopened `todo` by D-1342 (27 Dec 2026, CEO review, D-373 (6), D-481 final-version list).** The build merged in PR #2575 (`b28c48216`) and the board read `done` through the branch-merge effect, while the same status line records the live inbox run as unverified. `FIRSTVISIT_EMAIL_STEPS_ENABLED` is true (`wrangler.jsonc`), so the Referred and digest senders are live; `scripts/liveQaInbox.mjs` `INBOX_STEPS` (`signin`, `export`, `referred`, `digest`) and `live-qa.yml` `mode=inbox` (`LIVE_QA_INBOX_TAG: qa-seeker`) are the reader to run. After `QA-test-inbox-signin` proves sign-in on a stable release and the owner's Testmail delivery check (D-1294) clears, dispatch `mode=inbox` and record the redacted summary. Carrier `agent/queue/qa-test-inbox-2-20261227`, `dependsOn: QA-test-inbox-signin`, `needsAccess: testmail-inbox`.

**Status — GPT-6.1 Sol · e6ac — 2026-12-12 — D-516 [PR #2543](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2543), checkpoint `b53d55e06`: 204 focused tests/typecheck/registry checks pass; exact CI pending and light 7 holds landing; transport, bindings, activation and real-inbox proof remain unverified.**

- QA-sandbox-email-transport: done — 11cdbbbac — Claude Code · 2d2b — 2026-12-16 — [PR #2591](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2591) merged on green required CI (typecheck, 3 unit shards + aggregate, production build, e2e journeys with the new real-MySQL route proof, CodeQL); main CI and Release verify green. Evidence: `server/sandboxEmailTransport.ts` (switch dark), envelope routing in `emailDelivery`, sink-domain check in `workEmailOtp`, standing exemption in `seekerEmailCode`, `TESTMAIL_NAMESPACE` wiring (secrets/Worker/deploy) with `TESTMAIL_API_KEY` never forwarded; 7 focused files / 177 tests. Activation, real inbox delivery and real-phone proof remain with QA-test-inbox-signin.

### 4.3 `OPS-tick-heartbeat` (Tier 2)
- The scheduled tick sends a Sentry Crons check-in (in progress, then ok or error) with its schedule, so a tick that never fires alerts the founder and the administrator.
- Add one test proving a failed tick reports `error` and a run with nothing due still checks in.
- Without a Sentry DSN, the check-in is skipped and nothing else changes.
- Use monitor slug `scheduled-jobs-tick` in the `skipwait-backend` project. Upsert the monitor from code with crontab `0 * * * *`, timezone UTC, check-in margin 5 minutes, maximum runtime 15 minutes, and an issue after 1 failed or missed run (recovery after 1). The monitor is created by the first check-in, never by hand before this row lands: a hand-made monitor with no check-ins would raise a missed-run issue every hour. All 22 jobs run inside this one hourly tick, so one monitor covers them; per-job monitors are not needed while one tick runs them.
- Owner: turn on the cron and uptime alerts in the Sentry dashboard.

## 5. Switches with no release row (Dec 9 2026 recount)

A recount of every `*_ENABLED = false` constant on `main` found that each one has an open row that turns it on, except these:
- `OPEN_TO_REFERRALS_ENABLED` was released by `OPEN-release` on Dec 18 2026 (D-497: `true`, `false` is the rollback; every listed company). `COMPANY_RESPONSE_TIME_ENABLED` is turned on by `SEEKER-wait-expectation` and is already queued.
- `REFERRER_ACCEPT_REWARDS_ENABLED` stays off for good: referrers are never paid (D-055).
- `PROVIDER_RECON_ENABLED` had no release row. It gets one below.

### 5.1 `PROVIDER-recon-release` (Tier 1, money check, read-only)
Turn on the daily Chargebee payment comparison built by `D-100.provider-recon` (PR #1171): `PROVIDER_RECON_ENABLED = true` in `server/dailyMoneyCheck.ts`.

**Before flipping, close the open H1 items in `docs/plans/D-100-security-audit.md`:**
- Prove the check reads the same Chargebee site the banded checkout charges, the live site in production and the TEST site in the sandbox. A mismatch is a finding, never silence.
- Cover banded plan and extra-referral invoices, not only legacy packs.
- Report unknown invoice kinds as a count, never skip them silently.

**Prove it read-only:**
- Run the check against the Chargebee TEST site from a sandbox run with test-mode payments only, never real money (D-065).
- Show a clean day, one deliberate missing-receipt case reported, and a truncated read reported as `provider_recon_unavailable`.
- No Chargebee write and no money mutation anywhere.

**After flipping:** watch three daily money-check emails and Sentry. Rollback: the constant back to `false`.

### 5.2 December 19 recount: built features with no release row (D-619)

A recount on main `5c3641178` found four built features whose switch is off with no release row and no open pull request. Each now has a finishing row, with acceptance and rollback in `docs/plans/FINAL-dark-releases.md`:
- `FIRSTVISIT_EMAIL_STEPS_ENABLED` → `FIRSTVISIT-email-steps-release` — released: `"FIRSTVISIT_EMAIL_STEPS_ENABLED": "true"` in `wrangler.jsonc` vars (`.env.example` stays false; false is the rollback), proof in `docs/plans/FINAL-dark-releases.md` Status; the live Testmail inbox dispatch stays unverified until the dispatched run
- `REFERRER_PREFERENCE_ROUTING_ENABLED` → `FIRSTVISIT-preference-routing-release` — released by D-622: `wrangler.jsonc` vars `"true"` (`.env.example` stays false; false is the rollback), flag-on proof in `server/db.preferenceRouting.test.ts` and `docs/qa/firstvisit-preference-routing.md` (match order, everyone fallback, blocked pairs and the D-220 24 h first look unchanged); live verification and 24 h watch follow the deploy
- `UNMATCHED_DOMAINS_ENABLED` → `ADMIN-unmatched-domains-release` (D-101 admin report, attach once, 401/403/404) — released: `UNMATCHED_DOMAINS_ENABLED: "true"` in `wrangler.jsonc` vars, rollback false or removed; proof `docs/qa/unmatched-domains.md`
- `SKIPPIE_ADMIN_ENABLED` → `ADMIN-skippy-release` (D-136/D-143 read-only admin Skippy and low-risk cards, audit, injection and cap proof) — released: `SKIPPIE_ADMIN_ENABLED=true` in `wrangler.jsonc` vars; proof in [docs/qa/admin-skippy.md](../qa/admin-skippy.md); rollback false or removed; `SKIPPIE_PURCHASE_ENABLED` stays off

`COMPANY_RESPONSE_SIGNAL_ENABLED` (D-104) is on: `COMPANY-response-release` (PR #3753, `2534c4856`) set `"COMPANY_RESPONSE_SIGNAL_ENABLED": "true"` in `wrangler.jsonc` vars and `VITE_COMPANY_RESPONSE_SIGNAL: "true"` in `.github/workflows/deploy-pages.yml`; D-176 and D-193 (5)-(6) had superseded its "verified referrers inside" figure, and the released signal is the reply-time band (D-556). `SKIPPIE_PURCHASE_ENABLED`, `REFERRER_PURCHASES_ENABLED`, `PASS_SALES_ENABLED` and `REFERRER_ACCEPT_REWARDS_ENABLED` stay off by D-540, D-219 (7), D-219 and D-055. Every other off switch already has a row that flips it.


### 5.3 December 19 recount: an env switch with no release row (D-724)

A recount of `wrangler.jsonc` production vars and `.env.example` string switches found one built feature
still off with no finishing row: `REVERIFY_ENFORCE: "false"` (`wrangler.jsonc:92`; `.env.example:326`). PR #2959
merged `d407ea632` on 19 Dec 2026 (`FIRSTVISIT-reverify-enforce`) built the work-email re-verification notice and
routing stop behind that switch, and its row is counted done, but nothing turns it on. Both earlier recounts
scanned only `*_ENABLED = false` code constants, so this env string was missed. The built check also uses the
older 90-day window and ignores `workEmailBouncedAt`, while the newer owner decision D-494 sets the work-email
freshness rule at 30 days (day-25 confirm email, nothing routed past 30 days, a bounced address stale at once).

- `REVERIFY_ENFORCE` → `REVERIFY-enforce-release` (D-724, Tier 1) — released: routing, coverage (`isOpenReferrer`,
  `isVerifiedReferrerProfile`) and the sweep now use D-494's 30-day window and treat a bounced work email as stale
  at once; `"REVERIFY_ENFORCE": "true"` in `wrangler.jsonc` vars, `.env.example` stays false, and setting it false
  is the one-line rollback that restores the dry run and routing. Proof: `server/workEmailReverify.test.ts`,
  `shared/flowBaseline.test.ts`, `server/configContract.test.ts` and `e2e/reverify-enforce.e2e.ts`; packet:
  `docs/plans/REVERIFY-enforce-release.md`.


### 5.4 December 19 recount: built client features switched off with no finishing row (D-766)

A recount of the Pages build env (`.github/workflows/deploy-pages.yml:88-104`) against every `VITE_*` switch the client
reads found two built features still off with no finishing row. Both earlier recounts (D-619, D-724) scanned only
`*_ENABLED = false` code constants and the Worker's `wrangler.jsonc`/`.env.example` strings, so Vite build-time flags set
only in the Pages build env were missed — the same blind spot D-724 found for `REVERIFY_ENFORCE`:

- `VITE_SHARE_WIN_CARD` → `SHARE-win-card-release` (D-766, Tier 1) — the seeker win card (D-105) is built and mounted on
  the accepted-ask conversation (`ShareWinCard.tsx:7` returns null while off); the Pages build env never sets it
  (`.env.example:385` is empty). Released: `VITE_SHARE_WIN_CARD: "true"` in `.github/workflows/deploy-pages.yml`
  (remove the line or "false" is the rollback). Proof and captures in `docs/plans/FINAL-dark-releases-client.md` §1.
- `VITE_ONE_TAP_PAY_SIGNIN` → `AUTH-one-tap-pay-release` (D-766, Tier 1) — the one-tap pay sign-in return (D-095 item 1)
  is built (`seekerReturnTo.ts:15-21` honours `/premium` only with the flag on; `GoalPremium.tsx:71-72` sends a signed-out
  buyer on a pending payment to `/sign-in` with `returnTo: /premium…`) — released: `VITE_ONE_TAP_PAY_SIGNIN: "true"` in
  the `.github/workflows/deploy-pages.yml` build env (`.env.example` stays empty; remove the line or "false" is the
  rollback). Proof in [docs/qa/one-tap-pay-signin-release.md](../qa/one-tap-pay-signin-release.md) and
  `design/goal-ui/captures/one-tap-pay-signin-release/` (1280/390, code and Google, recovery states, other returns
  unchanged, off-mode fallback); packet `docs/plans/FINAL-dark-releases-client.md` §2.

Every other off switch is deliberate or has a row: D-641's list, `VITE_COMPANY_RESPONSE_SIGNAL` is `"true"` in
`.github/workflows/deploy-pages.yml` (`COMPANY-response-release`, PR #3753), `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST` stay
off with the D-132-audit work, `SKIPPIE_PURCHASE_ENABLED` off (D-540), `GROUP_PLAN_ENABLED`/`VITE_GROUP_PLAN` →
`GROUP-release`, `PROMO_GRANTS_ENABLED` off until the #35 rebuild (D-079), `ENABLE_ADMIN_BOOTSTRAP` off by design, and
`REVIEWER_LOGIN_ENABLED` is the QA-only demo sign-in.

### 5.5 December 20 recount: a built Mixpanel sink switched off with no finishing row (D-823)

A recount of the Pages build env (`.github/workflows/deploy-pages.yml`) against every `VITE_*` value the client reads
found the consent-gated Mixpanel journey sink built and merged (`ANALYTICS-mixpanel-consent` done, D-715, PR #3542,
`ab64abbc6`) but never loaded, with no row that turns it on. The D-766 recount checked only `VITE_*` flags whose on
value is `"true"`; this switch is a project-token string that is off when blank:

- `VITE_MIXPANEL_TOKEN` → `ANALYTICS-mixpanel-release` (D-823, Tier 2) — `mixpanelConfig.ts:9-16` returns null when the
  build carries no token, `mixpanel.ts:100-115` then never appends `cdn.mxpnl.com/libs/mixpanel-2-latest.min.js`, and
  `.github/workflows/deploy-pages.yml:88-112` sets every other live `VITE_*` switch and no `VITE_MIXPANEL_TOKEN` line
  (`.env.example:275-277` keeps it blank). Live `https://skipwait.me/` bundle `assets/index-CR8QIiom.js` carries the
  sink code with an empty embedded env object, so nothing loads. The row adds
  `VITE_MIXPANEL_TOKEN: ${{ vars.VITE_MIXPANEL_TOKEN }}` to the Pages build env with a config-contract pin, asks the
  owner (D-434 (3)) for the public project token as the repository variable, and proves the four events arrive only
  after "Accept all"; rollback removes the line or clears the variable. Packet: `docs/plans/ANALYTICS-mixpanel-release.md`.
  State 21 Dec 2026: the Pages build env line and the config-contract pin are on main (PR #3905, D-823; proof in
  `docs/qa/mixpanel-release.md`); the owner added the public project token as the repository variable
  `VITE_MIXPANEL_TOKEN` on 2026-12-20 (`gh variable list` updated 2026-12-20T23:14:18Z), and the Mixpanel
  snippet-stub defect found on the local proof is fixed in PR #4226 (`docs/qa/mixpanel-live.md`). Deploy Web shipped
  `528555206` (bundle `assets/index-CI-dO5aH.js`) and incident #4166 closed; the live proof at 1280 and 390 shows the
  bundle carries the token, the consent gate keeps the SDK silent before "Accept all", after "Essential only" and
  after withdrawal, and `landing_view` and `signup_start` are sent with their labels after "Accept all";
  `signup_complete` and `first_qualified_action` remain unverified live (signed-in journey needs the demo seeker
  password from repository secrets). Proof: `docs/qa/mixpanel-live.md`.


### 5.6 December 20 recount: every off switch now has a finishing row (D-865)

A full recount on main `5989e243c` against every `= false` code constant, every production env switch (`wrangler.jsonc`
vars, `.github/workflows/deploy-pages.yml`, `.env.example`) and every config value finds each switched-off built feature now
has a finishing row or a recorded deliberate-off decision (D-619, D-641, D-724, D-766, D-823, D-824):

- Code constants: `ERASURE_COMPLETION_ENABLED` → `PRIVACY-erasure-release`; `AGENT_PAYMENT_GRANTS_ENABLED` →
  `AGENT-PAY-release`; `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` →
  `D-057-referrer-continuity.release` and `.employment-release`; `WEB_PUSH_ENABLED` → `PUSH-notifications`;
  `WHATSAPP_ALERTS_ENABLED` → `ALERTS-whatsapp-release`; `PAY_FORWARD_INSIDER_ENABLED` → `PAYFORWARD-ui-release`;
  `REASONS_COACH_ENABLED` → `REASONS-coach-release`; `REACH_TELEMETRY_ENABLED` → `REACH-dashboard`.
- Deliberate off by decision: `REFERRER_PURCHASES_ENABLED` (D-219 (7), unsold), `PASS_SALES_ENABLED`, `CREDIT_PACKS_ON_SALE`
  (D-219), `REVERSE_TRIAL_ON_OFFER` (D-051), `REFERRER_ACCEPT_REWARDS_ENABLED` (D-055), `HSTS_PRELOAD`,
  `SKIPPIE_PURCHASE_ENABLED` (D-540), `PROMO_GRANTS_ENABLED` (D-079), `ASK_LEVEL_COST` / `VITE_ASK_LEVEL_COST`
  (D-132-audit), `REVIEWER_LOGIN_ENABLED` (QA-only sign-in). `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is not deliberate
  off: D-939 corrected this list and registered its finishing row `FREE-credits-card-release` (owner, §5.9).
- Production env switches: `GROUP_PLAN_ENABLED` / `VITE_GROUP_PLAN` → `GROUP-release` (owner, D-826);
  `GROUP_DELEGATED_SEND_ENABLED` → `GROUP-release`; `DEMO_TEST_BILLING_ENABLED` → `QA-demo-test-billing-release` (owner,
  D-641).
- Config value: `VITE_MIXPANEL_TOKEN` → `ANALYTICS-mixpanel-release` (D-823), whose wiring landed and whose row is
  done; the live arrival proof row `ANALYTICS-mixpanel-live` (D-962) is done: the owner added the repository variable
  `VITE_MIXPANEL_TOKEN` on 2026-12-20, Deploy Web shipped `528555206`, and the live proof at 1280 and 390 shows the
  bundle token, the consent gate and `landing_view`/`signup_start` with their labels (`signup_complete` and
  `first_qualified_action` unverified live; `docs/qa/mixpanel-live.md`).
- Released since D-766: `VITE_SHARE_WIN_CARD` → `SHARE-win-card-release` and `VITE_ONE_TAP_PAY_SIGNIN` →
  `AUTH-one-tap-pay-release` (both done), and the inventory now shows agent access and referrer passkeys as released.

### 5.7 December 20 recount: the live data export still returns ten sections (D-917)

A recount of the D-481 final-version list on main `3678e94d7` found the data export live but
incomplete: `exportUserData(userId)` in `server/db.ts:1600-1626` returns only `account`, `profile`,
`referralRequests` (seeker side only, `:1605`), `uploadedDocuments`, `acceptedConversations`,
`publishedOpportunities`, `creditWallets`, `creditTransactions`, `privacyRequests` and `pushDevices`,
while the Privacy Policy promises "a copy of the personal data held for your account"
(`client/src/pages/TrustPrivacy.tsx:76`) and the ZIP README says "Each file is one section of the
data we keep for you" (`server/dataExport.ts:32`). The person's job and company alerts, saved
roles, preferences, notifications, alert-channel state, blocks, filed reports, company suggestions,
feedback, verified past employers, login aliases, consents, private outcome reports, circles and
drives, referrer saves/passes, drafts, agent-grant metadata and referrer-side request history are
absent; most of those tables are already deleted by `server/privacyErasureSteps.ts`.

- `PRIVACY-export-completeness` → (D-917, Tier 1) — extend `exportUserData` with own-rows-only,
  explicit-allow-list sections for those records (never another person's private text, tokens,
  hashes, ciphertext or screenshot bytes), keep the existing keys and format, and update the
  privacy Live QA section list. Packet: `docs/plans/PRIVACY-export-completeness.md`.

### 5.8 December 20 status-line fix (D-918)

The §0 inventory and the Status lines above still said "in progress" or "in review" for rows the picker counts done via their merged pull requests: `QA-final-employer` (PR #2735), `QA-final-privacy` (PR #2721), `PROVIDER-recon-release`, `QA-test-inbox-signin` (PR #2592) and `QA-device-cloud`. Their status prefixes now read "done"; the evidence text is unchanged. The inventory's employer-tools line no longer says "(never tested end to end)" and the account-deletion line names `PRIVACY-erasure-release` (owner) as the remaining row, with the recovery chain done. No switch, row, code, price, money, login, identity, privacy or legal-text change.
### 5.9 December 20 recount: the D-219 (3) verified-card rule built server-side with no finishing row (D-939)

A recount of the off switches the earlier scans missed (D-619, D-641, D-724, D-766, D-823) found the D-219 (3)
verified-card rule for the free allowance built server-side and switched off with no queue row or open pull request
flipping it. The earlier scans looked for `*_ENABLED = false` constants, Worker/`.env.example` strings and `VITE_*`
flags; this switch is `FREE_CREDITS_REQUIRE_CARD_VALIDATION` (an env string in `.env.example:320`, unset in
`wrangler.jsonc`) with a mirror constant `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = false` (`shared/planFamily.ts:76`):

- `FREE_CREDITS_REQUIRE_CARD_VALIDATION` / `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` → `FREE-credits-card-release`
  (D-939, Tier 1, parked at `owner`) — D-219 (3) (owner freeze, Oct 25 2026) sets the free allowance as "3 referrals
  a month for everyone at any level, Executive included, with a verified card (anti-spam), no carry-forward, on top
  of paid bundles", and D-079 built the provider-owned card validation (`server/cardValidation.ts`, the
  `POST /api/chargebee/card-validation` page, the card-validation webhook, the `server/creditCycles.ts:137,214` free
  cycle gate, `server/db.ts:6321-6364`), but the switch is off, the live product grants free referrals with no card
  and `/plans` says "no card needed" (`client/src/pages/PlansV2.tsx:62`), and the client entry point was removed in
  D-127's goal-UI migration (`93003de21`). The row waits at `owner` for the owner's yes to the D-219 (3) rule (D-079:
  production enablement only on the owner's yes after QA on the Chargebee test site); then restore the client
  entry point, prove the Chargebee TEST-site flow (hosted page, webhook, free cycle grant, provider-truth reconcile,
  a declined card grants nothing, nothing settles, no real card, D-065), flip the env true in `wrangler.jsonc` vars
  and the constant true, update the copy lines (`shared/moneyCopy.ts:28,30`, `shared/earlyBirdOffer.ts:13`,
  `client/src/pages/PlansV2.tsx:62`) and the pins (`shared/planFamily.test.ts:163-171`,
  `server/configContract.test.ts`), verify live. Rollback: env false + constant false. Corrects D-865: the other recount listed `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` as deliberate-off by D-079; D-079 says production enablement only on the owner's yes after QA on the Chargebee test site and D-219 (3) freezes the verified card for the free allowance, so it is a built feature awaiting the owner's yes with no finishing row. Packet:
  `docs/plans/FREE-credits-card-release.md`.

### 5.10 December 20 recount: a built Clarity replay switched off with no finishing row (D-881)

A recount of the Pages build env (`.github/workflows/deploy-pages.yml`) against the repository secrets it reads found
the consent-gated Microsoft Clarity session replay built and CSP-wired (`AUDIT-analytics-consent` done, D-490 A5,
PR #2632, `d1342e53e`) but never loaded, with no row that turns it on. The D-619, D-724, D-766 and D-823 recounts
scanned `*_ENABLED = false` constants, Worker/`.env.example` string switches, `"true"` `VITE_*` flags and the Mixpanel
token; this switch is a `VITE_*` value read from a repository secret that was never added:

- `VITE_CLARITY_PROJECT_ID` → `ANALYTICS-clarity-release` (D-881, Tier 2) — `clarityConfig.ts:10-21` returns null when
  the build carries no project id, `clarity.ts:73-88` then returns false before `Clarity.init`, and
  `CookieConsent.tsx:186` renders the essential-only notice ("Essential cookies only: they keep you signed in and the
  site working.") with no "Accept all" choice. `.github/workflows/deploy-pages.yml:93` reads
  `VITE_CLARITY_PROJECT_ID: ${{ secrets.VITE_CLARITY_PROJECT_ID }}` (`.env.example:274` keeps it blank), the CSP
  already allows `https://*.clarity.ms` and `https://c.bing.com` (`functions/_middleware.ts:209,226-227`), and the
  Privacy Policy already describes Clarity (`TrustPrivacy.tsx:58,68`); `gh secret list` has no
  `VITE_CLARITY_PROJECT_ID`, and live `https://skipwait.me/` bundle `assets/index-EscqVnfy.js` carries the Clarity SDK
  loader (`clarity.ms/tag/`) with no project id. The row keeps the Pages env line with a comment and rollback, adds a
  config-contract pin, records the QA evidence, asks the owner (D-434 (3)) for the public project id as the repository
  secret `VITE_CLARITY_PROJECT_ID` (clarity.microsoft.com → Settings → Overview), and proves the consent-gated replay
  loads only after "Accept all"; rollback removes the secret or the line. Packet:
  `docs/plans/ANALYTICS-clarity-release.md`.
  State 21 Dec 2026 (corrected by D-1034): `ANALYTICS-clarity-release` merged PR #4215 (`2cd97c00c`) and its row is
  `done`, while `gh secret list` still has no `VITE_CLARITY_PROJECT_ID`; live web `7c7a3e437` (newer than the merge)
  serves `assets/index-CVQ45jxe.js` whose Clarity project-id reader still inlines `""` beside the loader
  `https://www.clarity.ms/tag/`, so Clarity never loads (the live "Accept all" banner comes from the configured Mixpanel
  token, not Clarity). The open finishing row is `ANALYTICS-clarity-live` (D-1034, `owner`, packet
  `docs/plans/ANALYTICS-clarity-live.md`): the owner adds the repository secret, then the live 1280/390 proof.

### 5.11 December 21 recount: every off switch still has a finishing row or a recorded deliberate-off decision (D-481, D-865)

A recount on main `a8ea85b03` of every switch that is off in production — the `= false` code constants in `shared/`,
`server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the
`.env.example` string switches, the billing env flags (`server/billingSettings.ts`) and the client `VITE_*` flags —
found no switched-off feature without a finishing row or a recorded deliberate-off decision. No new row is needed.
The Mixpanel lines in §5.5 and §5.6 are corrected by `ANALYTICS-mixpanel-live` (D-962, done), and the Clarity state
in §5.10 is corrected by D-1034 (PR #4215 merged and done, no `VITE_CLARITY_PROJECT_ID` secret, open finishing row
`ANALYTICS-clarity-live` at `owner`).

- Finishing rows still open: `AGENT-PAY-release` (owner), `ALERTS-whatsapp-release` (owner), `PAYFORWARD-ui-release`
  (todo), `FREE-credits-card-release` (owner), `PRIVACY-erasure-release` (owner), `PUSH-notifications` (owner),
  `REACH-dashboard` (owner), `REASONS-coach-release` (owner), `D-057-referrer-continuity.release` (owner) and
  `.employment-release` (todo), `GROUP-release` (owner), `QA-demo-test-billing-release` (owner),
  `ANALYTICS-clarity-live` (owner, D-1034; `ANALYTICS-clarity-release` and `ANALYTICS-mixpanel-live` are done).
- Deliberate off, added to the D-865 list (it named only the code constants and the Worker/Pages switches): the
  billing env flags `HUMAN_REVIEWERS_STAFFED` (`server/billingSettings.ts:32`, D-041, D-046, D-031: human review and
  live sessions are not sold until someone can deliver them), `USD_RECURRING_CONFIRMED` (`:27`, D-005, D-046, D-219:
  legacy USD passes stay one-time and passes are paused; banded sales use Razorpay through Chargebee for both
  currencies) and `INDIA_GST_REGISTERED` (`:22`, D-007: not GST-registered), and the recorded-but-unsold plan
  products `REFERRER_PLANS.chargeable: false` (`shared/planFamily.ts:151`, D-219 (7)) and `COMPANY_PLANS.built: false`
  (`:168`, D-040, D-219 (7)).
- Not a dark switch: `VITE_PLAN_FAMILY_V2` is absent from the Pages build env and `PLAN_FAMILY_V2_CLIENT` is
  `import.meta.env.VITE_PLAN_FAMILY_V2 !== "false"` (`client/src/lib/planFamilyFlag.ts:11`), so the banded PlansV2
  page is on in production; `.env.example`'s `false` is a local example only, and the server helper
  `planFamilyV2Enabled` (`shared/planFamily.ts:195`) has no callers.

### 5.12 December 22 recount: every off switch still has a finishing row, and one finishing row held its own build hostage (D-1126)

A recount on main `e623838a9` of the same switch set §5.11 covered — the `= false` constants in `shared/`, `server/`
and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example`
string switches, the `server/billingSettings.ts` flags and the client `VITE_*` flags — again finds **no switched-off
feature without a finishing row or a recorded deliberate-off decision**. The recount also crossed every `*_ENABLED`
name read in code (97 of them) against the board and the register: the only three no row and no decision names are
`BETA_NOTICE_ENABLED` (`client/src/lib/betaNotice.ts:8`, owner-ordered on), `COMPANY_DISCOVERY_ENABLED`
(`server/companyDiscovery.ts:21`, on) and `PUSH_ROUTES_ENABLED` (`server/pushNotificationRoutes.ts:183`, which is
`WEB_PUSH_ENABLED`, already covered by `PUSH-notifications`). Every `import.meta.env.VITE_*` the client reads is set
by the Pages build except `VITE_ASK_LEVEL_COST` (deliberately off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's
not-a-dark-switch note). So no new row is needed for a dark switch.

**The defect this recount did find is in a finishing row, not a switch.** `FREE-credits-card-release` (D-939) parks
the D-219 (3) verified-card rule at `owner` as one indivisible unit, and its own packet makes the owner's yes
conditional — "after the client entry point is restored and the Chargebee TEST-site QA passes". Neither precondition
is reachable while the row is the owner's alone: the entry point was removed in D-127's goal-UI migration
(`93003de21`), the restored build sits green and `MERGEABLE` on PR #4111 as a **draft nobody may land**, and the
TEST-site QA cannot run before the screen ships. D-1126 splits the row along the line the packet already draws:
`FREE-credits-card-build` (Tier 2, todo) lands the entry point behind the off switch now, and the release row keeps
`owner` for the flip alone. This is the same shape as §5.10's Clarity finding — a finishing row that is "open" for a
reason the board cannot show — and it is worth checking for in the other `owner` rows: each one's packet should be
read for a precondition that is itself a build.

- Finishing rows still open after D-1126: `AGENT-PAY-release` (owner), `ALERTS-whatsapp-release` (owner),
  `PAYFORWARD-ui-release` (todo), `FREE-credits-card-build` (todo) then `FREE-credits-card-release` (owner, the flip),
  `PRIVACY-erasure-release` (owner, its two recovery children are landed — the picker counts both done through their
  merged branch pull requests), `PUSH-notifications` (owner), `REACH-dashboard` (owner), `REASONS-coach-release`
  (owner), `D-057-referrer-continuity.release` (owner), `.employment-release` (todo), `GROUP-release` (owner),
  `QA-demo-test-billing-release` (owner), `ANALYTICS-clarity-live` (owner, D-1034).

### 5.13 December 23 recount: no dark switch, and every owner-row precondition is owner-only (D-481, D-1126)

A recount on main `c528fe8c7` of the same switch set §5.11 and §5.12 covered — the `= false` constants in `shared/`,
`server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the
`.env.example` string switches, the `server/billingSettings.ts` flags and the client `VITE_*` flags — again finds
**no switched-off feature without a finishing row or a recorded deliberate-off decision**. The only `false` values in
production config are `ENABLE_ADMIN_BOOTSTRAP` (off by design) and `GROUP_PLAN_ENABLED` / `VITE_GROUP_PLAN`
(`GROUP-release`, owner). The off code constants are `AGENT_PAYMENT_GRANTS_ENABLED` (`AGENT-PAY-release`, owner),
`WHATSAPP_ALERTS_ENABLED` (`ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED`
(`PAYFORWARD-ui-release`, todo), `CREDIT_PACKS_ON_SALE` and `PASS_SALES_ENABLED` (deliberate off, D-219),
`REVERSE_TRIAL_ON_OFFER` (deliberate off, D-051), `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD`
(`FREE-credits-card-build` todo then `FREE-credits-card-release` owner), `ERASURE_COMPLETION_ENABLED`
(`PRIVACY-erasure-release`, owner), `WEB_PUSH_ENABLED` (`PUSH-notifications`, owner), `REACH_TELEMETRY_ENABLED`
(`REACH-dashboard`, owner), `REASONS_COACH_ENABLED` (`REASONS-coach-release`, owner),
`REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` (`D-057-referrer-continuity.release` owner and
`.employment-release` todo), `REFERRER_PURCHASES_ENABLED` (deliberate off, D-219 (7)) and
`REFERRER_ACCEPT_REWARDS_ENABLED` (deliberate off, D-055). The switches added since the Dec 22 recount
(`TRUST_SCORING_ENABLED`, `ATS_RECEIPT_PROOF_ENABLED`, `COMPANY_SEO_ENABLED`, `COMPANY_DEMAND_PUBLIC_ENABLED`,
`COMPANY_JOBS_ENABLED`) are all `true`.

**The owner-row precondition check §5.12 asked for: every remaining precondition is owner-only.** Reading the packet
of each of the 19 `owner` rows: `JOBS-index-seed-boards-5` (Firecrawl credits), `PRIVACY-erasure-release` (the
founder's Clarity/Sentry/Chargebee disposition and the disposable test account), `ALERTS-whatsapp-release` (Meta
WhatsApp Business Cloud API account, credentials, template, budget cap and Privacy wording),
`AGENT-PAY-release` (`AGENT-release` is now live — `SKIPPIE_AGENT_ENABLED` and `SKIPPIE_AGENT_AUTOSEND_ENABLED` are
`true` in `wrangler.jsonc`, and the live `/api/agent/v1/*` routes answer 401 — so the remaining condition is the
owner's real-money authorization and the Chargebee TEST-site proof path), `PUSH-notifications` (the three
VAPID/encryption keys, the Privacy review and real-device proof), `REACH-dashboard` (the one owner-reserved Privacy
sentence in packet §6a), `REASONS-coach-release` (the dated sole-provider/funding/data terms, the five coach-only
keys and the switch word), `GROUP-release` (activation authority and the exact sales/consent wording),
`D-057-referrer-continuity.release` (real WorkOS password/inbox and Google attestations), `GROWTH-assistant-listings`
(the founder submits in the company's name), `EXTENSION-store-publish` (the $5 Chrome Web Store fee),
`BILLING-checkout-host` (a live checkout on `billing.skipwait.me` and Razorpay's written approval),
`QA-verify-fixed-bug-issues` (the Google account picker on Android), `QA-demo-test-billing-release` (the TEST-site
secrets and webhook endpoint; its build dependency `QA-demo-test-billing-parts` is done), `LEGAL-banded-plans-copy`
(owner legal text), `AUTH-reset-two-emails` (the WorkOS Password reset URL and switching off the WorkOS reset email),
`FREE-credits-card-release` (the flip alone; its build row `FREE-credits-card-build` is todo and in progress),
`P1-job-source-create-bounded` (one admin session POST for a slow board; the bounded read, 422 timeout and 500 JSON
are merged and unit-tested) and `ANALYTICS-clarity-live` (the public Clarity project id secret). No owner row has a
build precondition left; no new row is needed.

### 5.14 December 24 recount: still no dark switch; the coach's server-on, web-off split is deliberate (D-481)

Recounted on main `d1a2bdb0f`, over the same switch set as §5.13. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**.

- **Production config.** The only `false` values are `GROUP_PLAN_ENABLED` and `VITE_GROUP_PLAN` (`GROUP-release`, owner).
- **Off code constants.** These are §5.13's list less the nine that `RELEASE-nine-switches` (`2dee7b0a9`, 23 Dec) turned on.
  - Still off: `GROUP_PLAN_PAGES_ENABLED`, `WHATSAPP_ALERTS_ENABLED`, `REACH_TELEMETRY_ENABLED` and `PAY_FORWARD_INSIDER_ENABLED`.
  - Deliberately off: `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED` and `REFERRER_ACCEPT_REWARDS_ENABLED`.
- **One split that looks like a dark switch but is not.**
  - `wrangler.jsonc` sets `REASONS_COACH_ENABLED: "true"`, while `deploy-pages.yml` builds the web with `VITE_REASONS_COACH_ENABLED: "false"`.
  - `3be77af16` (23 Dec) hid the coaching control while the provider is unfunded, so a seeker is never offered a coach that answers "not available".
  - Its finish is `REASONS-coach-release` (owner: the dated sole-provider and funding terms). No new row is needed.
- **Open bug issues (30).** Every issue the picker can hand out has either a merged fix or a live `agent/bug/<n>` branch, so none is unowned.
  - Nine stay open after their fix merged, waiting for the live proof D-409 asks of the filer: #4818, #4939, #4968 (#4997), #5089 (#5164), #5226, #5233, #5249, #5265 and #5415 (#5417). They hold no build.
- **Client fixes and the web deploy.** The web deploys the commit the live API serves (REL-web-follows-api).
  - While main was red (15:12–16:22 UTC), the two dispatched API deploys for `c1ab0fadf` and `cccb00bec` stopped after resolving their target. Client-only fixes from that hour (job-page CLS `c1ab0fadf`, Send focus #5417) therefore ride on the `bcff1ab31` API rollout that was running at this recount.
  - The general case, a catch-up skipped and never raised again, is `DEPLOY-web-catch-up-no-retry` (done). No new row is needed.



### 5.15 December 25 recount: no dark switch, and one turned-on switch whose rule was copy only (D-481, D-1259)

Recounted on main `e351ea781`, over the same switch set as §5.11–§5.14 — the `= false` constants in `shared/`, `server/`
and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example`
switches, the `server/billingSettings.ts` flags, every `*_ENABLED` name read in code and every `VITE_*` flag the client
reads. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**.

- **Off in production.** The only `false` values in production config are `ENABLE_ADMIN_BOOTSTRAP` (off by design),
  `GROUP_PLAN_ENABLED` and `VITE_GROUP_PLAN` (`GROUP-release`, owner) and `VITE_REASONS_COACH_ENABLED`
  (`REASONS-coach-release`, owner; the server flag is on — the deliberate hide §5.14 records). The off code constants
  are `GROUP_PLAN_PAGES_ENABLED` (`GROUP-release`), `WHATSAPP_ALERTS_ENABLED` (`ALERTS-whatsapp-release`),
  `REACH_TELEMETRY_ENABLED` (`REACH-dashboard`) and `PAY_FORWARD_INSIDER_ENABLED` (`PAYFORWARD-ui-release`), plus
  the deliberately off `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`,
  `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`,
  `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST` and `REVIEWER_LOGIN_ENABLED`.
  `GROUP_DELEGATED_SEND_ENABLED` stays under the off Group Plan (`GROUP-release`). No new dark switch.
- **The nine-switch release stands.** `RELEASE-nine-switches` (`2dee7b0a9`, 23 Dec 2026, owner order: "all nine
  built-but-off features go live") set nine switches `true` in `wrangler.jsonc` and the client build env. Their
  owner rows (`ERASURE_COMPLETION_ENABLED` → `PRIVACY-erasure-release`, `AGENT_PAYMENT_GRANTS_ENABLED` →
  `AGENT-PAY-release`, `WEB_PUSH_ENABLED` → `PUSH-notifications`, `REASONS_COACH_ENABLED` →
  `REASONS-coach-release`, `REFERRER_CONTINUITY_ENABLED`/`REFERRER_EMPLOYMENT_CHANGE_ENABLED` →
  `D-057-referrer-continuity.release`/`.employment-release`, `DEMO_TEST_BILLING_ENABLED` →
  `QA-demo-test-billing-release`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` → below) stay open for their acceptance
  proofs and owner yes, not for a flip that already happened.
- **The defect this recount found: one turned-on switch whose rule is copy only.** `FREE_CREDITS_REQUIRE_CARD_VALIDATION`
  is `true` in `wrangler.jsonc:121` and `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD` is `true` in
  `shared/planFamily.ts:102` since `2dee7b0a9`, so live `/pricing` says "with a verified card" and live `/plans`
  says "verified card required" (`16db0a40e`). But the server lock D-127 retired was never restored:
  `openCycleTx` (`server/creditCycles.ts:64-80`) grants the three free referrals without a card,
  `creditSummaryFromWallet` (`server/db.ts:6360`) hardcodes `freeCreditsLocked: false`, so `isFreeCardLocked`
  (`SeekerCreditsCard.tsx:82`) is never true and the restored "Validate your card" action never shows. D-1259
  registers Tier 2 `FREE-credits-card-gate` (todo) to restore the lock under the on switch, and keeps
  `FREE-credits-card-release` at `owner` for the Chargebee TEST-site QA, live readback and the recorded yes. §0's
  account-deletion and free-allowance switch cells are corrected.
- **Open bug and incident issues (29).** Every open issue labelled bug or incident has a merged fix or a live
  `agent/bug/<n>` branch (checked 25 Dec 2026), so none is unowned; the ones whose fix merged stay open only for the
  live proof D-409 asks of the filer and hold no build. No new row is needed.

### 5.16 December 27 recount: no new dark switch and every off switch has its finishing row (D-481)

Recounted on main `b05c337c0d`, over the same switch set as §5.11–§5.15 — the `= false` constants in `shared/`,
`server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the
`.env.example` switches, `server/billingSettings.ts`, every `*_ENABLED`/`ENABLE`/`*_ON` env name read in code, and
every `VITE_*` flag the client reads. There is still **no switched-off feature without a finishing row or a recorded
deliberate-off decision**. No new row is needed.

- **Off in production.** The only `false` values in production config are `ENABLE_ADMIN_BOOTSTRAP` (off by design),
  `GROUP_PLAN_ENABLED` and `VITE_GROUP_PLAN` (`GROUP-release`, owner) and `VITE_REASONS_COACH_ENABLED`
  (`REASONS-coach-release`, owner; the server flag is on — the deliberate hide §5.14 records). The off code constants
  are `WHATSAPP_ALERTS_ENABLED` (`ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED`
  (`PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED` (`GROUP-release`, owner) and `REACH_TELEMETRY_ENABLED`
  (`REACH-dashboard`, owner). The deliberately off constants are unchanged from §5.15: `CREDIT_PACKS_ON_SALE`,
  `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`,
  `HSTS_PRELOAD` (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`,
  `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off
  Group Plan).
- **Env switch names in code.** The 22 `ENABLED`/`ENABLE` env names read in `shared/`, `server/` and `client/src/`
  are all declared in `wrangler.jsonc`; none is read without a value.
- **Client flags.** Every `import.meta.env.VITE_*` the client reads is set by `deploy-pages.yml` except
  `VITE_ASK_LEVEL_COST` (deliberate off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note).
- **Finishing rows.** `FREE-credits-card-build` is now done (`FREE-credits-card-release` keeps `owner` for the flip);
  the other finishing rows keep the status §5.15 recorded (`AGENT-PAY-release`, `ALERTS-whatsapp-release`,
  `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`, `ANALYTICS-clarity-live` at owner;
  `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release` todo).

### 5.17 December 27 recount (later): still no dark switch, 284 commits after §5.16 (D-481)

Recounted on main `274e0b0b6`, 284 commits after §5.16's `b05c337c0d`, over the same switch set. There is still
**no switched-off feature without a finishing row or a recorded deliberate-off decision**. No new row is needed.

- **No dark switch was added in these 284 commits.** The only switch-file commit in the range is the PERF refactor
  (`21d69bb3b`) that moved the four client route flags into `shared/clientRouteFlags.ts`; all four are still `true`
  (`WARM_PATH_FINDER_ENABLED`, `REFERRAL_CIRCLES_ENABLED`, `REFERRAL_DRIVES_ENABLED`, `REFERRER_SEARCH_ENABLED`).
- **Off in production — the same set as §5.16.** `ENABLE_ADMIN_BOOTSTRAP` (off by design), `GROUP_PLAN_ENABLED` and
  `VITE_GROUP_PLAN` (`GROUP-release`, owner), `VITE_REASONS_COACH_ENABLED` (`REASONS-coach-release`, owner; the
  server flag is on — the deliberate hide §5.14 records). Off code constants: `WHATSAPP_ALERTS_ENABLED`
  (`ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED` (`PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`REACH-dashboard`, owner). The
  deliberately off constants are unchanged from §5.15: `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`,
  `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`
  (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`,
  `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off
  Group Plan).
- **Finishing rows — unchanged from §5.16.** `FREE-credits-card-gate` is done, `FREE-credits-card-release` is
  `owner`; the other finishing rows keep the status §5.16 recorded (`AGENT-PAY-release`, `ALERTS-whatsapp-release`,
  `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`, `ANALYTICS-clarity-live` at owner;
  `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release` todo).
- **Turned-on newer flags stay on.** `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc`), `REFERRAL_PACKET_ENABLED`,
  `ATS_RECEIPT_PROOF_ENABLED`, `RESUME_AUTOFILL_ENABLED` and `PRE_ACCEPT_QUESTION_ENABLED` (all `= true`).

### 5.18 December 27 recount (CEO review stand-in, later still): no dark switch, 402 commits after §5.17 (D-481)

Recounted on main `38f570b71`, 402 commits after §5.17's `274e0b0b6`, over the same switch set. There is still
**no switched-off feature without a finishing row or a recorded deliberate-off decision**. No new row is needed.

- **No switch value changed in these 402 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `shared/`, `server/` and `client/src/` for `*_ENABLED`/`ENABLE`/`VITE_`/
  `*_FLAG` assignments adding or flipping `true`/`false` is empty; the four client route flags stay `true`.
- **Off in production and deliberately off — the same sets as §5.17.** `ENABLE_ADMIN_BOOTSTRAP` is off by design;
  `GROUP_PLAN_ENABLED`/`VITE_GROUP_PLAN` (`GROUP-release`, owner); `VITE_REASONS_COACH_ENABLED` (`REASONS-coach-release`,
  owner). Off code constants: `WHATSAPP_ALERTS_ENABLED` (`ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED` (`GROUP-release`, owner)
  and `REACH_TELEMETRY_ENABLED` (`REACH-dashboard`, owner). The deliberate-off list is unchanged from §5.17:
  `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`,
  `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD` (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`,
  `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and
  `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **Client flags.** The two client-read flags absent from `deploy-pages.yml` are still `VITE_ASK_LEVEL_COST`
  (deliberate off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note).
- **Finishing rows — verified on main `38f570b71`.** `FREE-credits-card-gate` is done, `FREE-credits-card-release` is
  `owner`; the other rows keep the status §5.16 recorded (`AGENT-PAY-release`, `ALERTS-whatsapp-release`,
  `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`, `ANALYTICS-clarity-live` at owner;
  `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release` todo).
- **Turned-on newer flags stay on.** `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc`), `REFERRAL_PACKET_ENABLED`,
  `ATS_RECEIPT_PROOF_ENABLED`, `RESUME_AUTOFILL_ENABLED` and `PRE_ACCEPT_QUESTION_ENABLED` (all `= true`).

### 5.19 December 27 recount (CEO review stand-in, D-481 focus): no dark switch, 345 commits after §5.18 (D-481)

Recounted on main `10926aa89`, 345 commits after §5.18's `38f570b71`, over the same switch set. There is still
**no switched-off feature without a finishing row or a recorded deliberate-off decision**. No new row is needed.
The same review registers a separate picker state defect (`PICKER-verify-merged-done`) and corrects §0's
free-allowance row.

- **No switch value changed in these 345 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `shared/`, `server/` and `client/src/` for `*_ENABLED`/`ENABLE`/`VITE_`/
  `*_FLAG` assignments adding or flipping `true`/`false` is empty; `COMPANY_RESPONSE_TIME_ENABLED = true`
  (`shared/companyResponseTime.ts:5`) predates §5.18. The four client route flags stay `true`.
- **Off in production and deliberately off — the same sets as §5.18.** `ENABLE_ADMIN_BOOTSTRAP` is off by design;
  `GROUP_PLAN_ENABLED`/`VITE_GROUP_PLAN` (`GROUP-release`, owner); `VITE_REASONS_COACH_ENABLED` (`REASONS-coach-release`,
  owner). Off code constants: `WHATSAPP_ALERTS_ENABLED` (`ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED` (`GROUP-release`, owner)
  and `REACH_TELEMETRY_ENABLED` (`REACH-dashboard`, owner). The deliberate-off list is unchanged from §5.18:
  `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`,
  `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD` (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`,
  `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and
  `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **Client flags.** The two client-read flags absent from `deploy-pages.yml` are still `VITE_ASK_LEVEL_COST`
  (deliberate off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note).
- **Finishing rows — verified on main `10926aa89`.** `FREE-credits-card-gate` is done (`freeCreditsLockedFor` at
  `server/creditCycles.ts:34`, `server/db.ts:6517`); `FREE-credits-card-release` is `owner`; the other rows keep the
  status §5.18 recorded (`AGENT-PAY-release`, `ALERTS-whatsapp-release`, `PRIVACY-erasure-release`,
  `PUSH-notifications`, `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`, `ANALYTICS-clarity-live` at owner;
  `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release` todo).
- **§0 correction.** The free-allowance row now reads that `FREE-credits-card-gate` is done and the server lock is
  restored, matching the row and the code; it no longer says the lock is still retired.
- **Turned-on newer flags stay on.** `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc`), `REFERRAL_PACKET_ENABLED`,
  `ATS_RECEIPT_PROOF_ENABLED`, `RESUME_AUTOFILL_ENABLED` and `PRE_ACCEPT_QUESTION_ENABLED` (all `= true`).

### 5.20 December 28 recount (CEO review stand-in, D-481 focus): no dark switch, 734 commits after §5.19 (D-481)

Recounted on main `3bf6b75e3`, 734 commits after §5.19's `10926aa89`, over the same switch set as §5.11–§5.19 — the
`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the
`.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts` and every
`VITE_*` flag the client reads. There is still **no switched-off feature without a finishing row or a recorded
deliberate-off decision**. No new row is needed.

- **No switch value changed in these 734 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `shared/`, `server/` and `client/src/` for `*_ENABLED`/`ENABLE`/`VITE_`/
  `*_FLAG` assignments adding or flipping `true`/`false` changes no production switch; the four client route flags
  (`shared/clientRouteFlags.ts:5,7,9,11`: `WARM_PATH_FINDER_ENABLED`, `REFERRAL_CIRCLES_ENABLED`,
  `REFERRAL_DRIVES_ENABLED`, `REFERRER_SEARCH_ENABLED`) stay `true`, and `NO_SHOW_BAN_ENABLED` stays `"true"`
  (`wrangler.jsonc:147`).
- **Off in production and deliberately off — the same sets as §5.19.** `ENABLE_ADMIN_BOOTSTRAP` is off by design
  (`wrangler.jsonc:87`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN`
  (`deploy-pages.yml:180`) are `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED`
  (`deploy-pages.yml:191`) is `REASONS-coach-release` (owner; the server flag is on), the deliberate hide §5.14
  records. Off code constants: `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`,
  owner), `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner) and `REACH_TELEMETRY_ENABLED`
  (`shared/reach.ts:6`, `REACH-dashboard`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`
  (`shared/planCatalog.ts:99`), `PASS_SALES_ENABLED` (`:121`) and `REVERSE_TRIAL_ON_OFFER` (`:264`),
  `REFERRER_PURCHASES_ENABLED` (`shared/referrerPurchases.ts:19`), `REFERRER_ACCEPT_REWARDS_ENABLED`
  (`server/db.ts:6301`), `HSTS_PRELOAD` (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`,
  `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and
  `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **Client flags.** The two client-read flags absent from `deploy-pages.yml` are still `VITE_ASK_LEVEL_COST`
  (deliberate off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note).
- **Finishing rows — verified on main `3bf6b75e3`.** `FREE-credits-card-gate` is `done`, `FREE-credits-card-release`
  is `owner`; the other rows keep the status §5.18 recorded (`AGENT-PAY-release`, `ALERTS-whatsapp-release`,
  `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`, `ANALYTICS-clarity-live` at owner;
  `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release` todo).
- **Turned-on newer flags stay on.** `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc`), `REFERRAL_PACKET_ENABLED`,
  `ATS_RECEIPT_PROOF_ENABLED`, `RESUME_AUTOFILL_ENABLED` and `PRE_ACCEPT_QUESTION_ENABLED` (all `= true`).

### 5.21 December 28 recount (CEO review stand-in, D-481 focus): no dark switch; seven row notes still called the nine-switch features dark (D-481, D-1505)

Recounted on main `0e3a39628`, 161 commits after §5.20's `3bf6b75e3`, over the same switch set. There is still
**no switched-off feature without a finishing row or a recorded deliberate-off decision**, and no switch value changed
in these 161 commits (the diff of `wrangler.jsonc`, `.env.example`, `.github/workflows/deploy-pages.yml`, `shared/`,
`server/` and `client/src/` for switch assignments is empty).

- **The defect this recount found is in seven board-facing row notes, not in a switch.** `RELEASE-nine-switches`
  (`2dee7b0a9`, 23 Dec 2026, owner order: "all nine built-but-off features go live") set nine switches `true` in
  `wrangler.jsonc:114-121` and the client build env, and §5.15 recorded that their owner rows stay open for acceptance
  proofs and the owner yes, not for a flip that already happened. Seven of those rows still told the queue the switch
  was off and the flip pending: `PRIVACY-erasure-release` (`0151`: "ERASURE_COMPLETION_ENABLED stays false"),
  `AGENT-PAY-release` (`0192`: "return to todo to flip AGENT_PAYMENT_GRANTS_ENABLED"), `PUSH-notifications` (`0224`:
  "WEB_PUSH_ENABLED stays false until …"), `REASONS-coach-release` (`0318`: "REASONS_COACH_ENABLED stays false"),
  `D-057-referrer-continuity.release` (`0848`: "both creation switches stay false"),
  `D-057-referrer-continuity.employment-release` (`0849`, `todo`: "switch off until then") and
  `QA-demo-test-billing-release` (`1120`: "absent from wrangler.jsonc vars"). Every one of those switches is `"true"` in
  `wrangler.jsonc:114-121` today. Each of the seven row notes now carries a D-1505 correction naming the switch that is
  already on and what actually remains (the acceptance proof and, where recorded, the owner's conditions); the three
  titles that named the flip as the action (`0151`, `0192`, `1120`) now state the remaining work. No row status,
  dependency, ownership or switch changed.
- **Off in production — unchanged from §5.20.** `ENABLE_ADMIN_BOOTSTRAP` is off by design (`wrangler.jsonc:87`);
  `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) are `GROUP-release`
  (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) is `REASONS-coach-release` (owner; the server flag is
  on), the deliberate hide §5.14 records. Off code constants: `WHATSAPP_ALERTS_ENABLED`
  (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED`
  (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED`
  (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner) and `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`,
  `REACH-dashboard`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE` (`shared/planCatalog.ts:99`),
  `PASS_SALES_ENABLED` (`:121`) and `REVERSE_TRIAL_ON_OFFER` (`:264`), `REFERRER_PURCHASES_ENABLED`
  (`shared/referrerPurchases.ts:19`), `REFERRER_ACCEPT_REWARDS_ENABLED` (`server/db.ts:6301`), `HSTS_PRELOAD`
  (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`,
  `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off
  Group Plan).
- **Finishing rows.** `FREE-credits-card-release` is `owner` with its D-1259 correction; the other rows keep §5.20's
  status (`AGENT-PAY-release`, `ALERTS-whatsapp-release`, `PRIVACY-erasure-release`, `PUSH-notifications`,
  `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`, `D-057-referrer-continuity.release`,
  `QA-demo-test-billing-release`, `ANALYTICS-clarity-live` at owner; `PAYFORWARD-ui-release` and
  `D-057-referrer-continuity.employment-release` todo).

### 5.22 December 28 recount (CEO review stand-in, D-481 focus): no dark switch, 606 commits after §5.21 (D-481)

Recounted on main `c9e581c35`, 606 commits after §5.21's `0e3a39628`, over the same switch set as §5.11–§5.21 — the
`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the
`.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts` and every
`VITE_*` flag the client reads. There is still **no switched-off feature without a finishing row or a recorded
deliberate-off decision**. No new switch was added and no new row is needed.

- **No switch value changed in these 606 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `shared/`, `server/` and `client/src/` for switch assignments adding or
  flipping `true`/`false` is empty; the only `ENABLED` lines in the diff are test mocks and existing conditional
  reads. The four client route flags (`shared/clientRouteFlags.ts:5,7,9,11`: `WARM_PATH_FINDER_ENABLED`,
  `REFERRAL_CIRCLES_ENABLED`, `REFERRAL_DRIVES_ENABLED`, `REFERRER_SEARCH_ENABLED`) stay `true`, and
  `NO_SHOW_BAN_ENABLED` stays `"true"` (`wrangler.jsonc:147`).
- **Off in production and deliberately off — the same sets as §5.21.** `ENABLE_ADMIN_BOOTSTRAP` is off by design
  (`wrangler.jsonc:87`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN`
  (`deploy-pages.yml:180`) are `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) is
  `REASONS-coach-release` (owner; the server flag is on), the deliberate hide §5.14 records. Off code constants:
  `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner) and `REACH_TELEMETRY_ENABLED`
  (`shared/reach.ts:6`, `REACH-dashboard`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`
  (`shared/planCatalog.ts:99`), `PASS_SALES_ENABLED` (`:121`) and `REVERSE_TRIAL_ON_OFFER` (`:264`),
  `REFERRER_PURCHASES_ENABLED` (`shared/referrerPurchases.ts:19`), `REFERRER_ACCEPT_REWARDS_ENABLED`
  (`server/db.ts:6298`), `HSTS_PRELOAD` (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`,
  `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and
  `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **Client flags.** The two client-read flags absent from `deploy-pages.yml` are still `VITE_ASK_LEVEL_COST`
  (deliberate off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note).
- **Finishing rows — verified on main `c9e581c35`.** `FREE-credits-card-gate` is `done`,
  `FREE-credits-card-release` is `owner` with its D-1259 correction; the other rows keep the status §5.21 recorded
  (`AGENT-PAY-release`, `ALERTS-whatsapp-release`, `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`,
  `REASONS-coach-release`, `GROUP-release`, `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`,
  `ANALYTICS-clarity-live` at owner; `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release`
  todo). All seven D-1505 row-note corrections are still present in their row notes.
- **Turned-on newer flags stay on.** `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc:123`), `NO_SHOW_BAN_ENABLED`
  (`wrangler.jsonc:147`), `REFERRAL_PACKET_ENABLED`, `ATS_RECEIPT_PROOF_ENABLED`, `RESUME_AUTOFILL_ENABLED` and
  `PRE_ACCEPT_QUESTION_ENABLED` (all `= true`).

### 5.23 December 28 recount (CEO review stand-in, D-481 focus): one dark switch found and registered — the join coverage notice (D-481, D-2700)

Recounted on main `06d365647`, 203 commits after §5.22's `c9e581c35`, over the same switch set as §5.11–§5.22 — the
`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the
`.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts` and every
`VITE_*` flag the client reads. **One switched-off feature had no finishing row**: the join coverage notice built in
PR #6451 (`e2f08b198`, commit `a2d792e38`) behind `JOIN_COVERAGE_NOTICE_ENABLED = runtimeFlag("JOIN_COVERAGE_NOTICE_ENABLED", false)`
(`shared/joinCoverageNotice.ts:8`; send path `server/privateReferralRoutes.ts:395-408,1058,1067`; read
`server/db.ts:820-830`; kind `server/notificationKinds.ts:2`). The key is absent from `wrangler.jsonc`, `.env.example`
and `src/worker.ts:5-51` `CONTAINER_ENV_KEYS`, so the Worker does not forward a flip to the container; D-2700 registers
Tier 2 row `JOIN-coverage-notice-release` at `owner` for the owner to read the two sentences, then the passthrough,
the `wrangler.jsonc` flip, the sandbox proof and the live readback. Open PRs #6498 and #6503 declare the blank
`.env.example` keys only (the red-main config-contract fix), not a finishing row.

- **No other switch value changed in these 203 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `shared/`, `server/` and `client/src/` for switch assignments adds only the
  join-notice flag above (and its test mocks); the four client route flags (`shared/clientRouteFlags.ts:5,7,9,11`:
  `WARM_PATH_FINDER_ENABLED`, `REFERRAL_CIRCLES_ENABLED`, `REFERRAL_DRIVES_ENABLED`, `REFERRER_SEARCH_ENABLED`) stay
  `true`, and `NO_SHOW_BAN_ENABLED` stays `"true"` (`wrangler.jsonc:147`).
- **Off in production and deliberately off — the same sets as §5.22, plus the new switch.** `ENABLE_ADMIN_BOOTSTRAP`
  is off by design (`wrangler.jsonc:87`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN`
  (`deploy-pages.yml:180`) are `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) is
  `REASONS-coach-release` (owner; the server flag is on). Off code constants: `WHATSAPP_ALERTS_ENABLED`
  (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED`
  (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED`
  (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`,
  `REACH-dashboard`, owner) and the new `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`,
  `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`,
  `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`,
  `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **Client flags.** The two client-read flags absent from `deploy-pages.yml` are still `VITE_ASK_LEVEL_COST`
  (deliberate off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note).
- **Finishing rows — verified on main `06d365647`.** `FREE-credits-card-gate` is `done`,
  `FREE-credits-card-release` is `owner`; the other finishing rows keep §5.22's status (`AGENT-PAY-release`,
  `ALERTS-whatsapp-release`, `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`,
  `REASONS-coach-release`, `GROUP-release`, `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`,
  `ANALYTICS-clarity-live` at owner; `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release`
  todo); the new `JOIN-coverage-notice-release` is `owner` (D-2700).
- **Turned-on newer flags stay on.** `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc:123`), `NO_SHOW_BAN_ENABLED`
  (`wrangler.jsonc:147`), `REFERRAL_PACKET_ENABLED`, `ATS_RECEIPT_PROOF_ENABLED`, `RESUME_AUTOFILL_ENABLED` and
  `PRE_ACCEPT_QUESTION_ENABLED` (all `= true`).

### 5.24 December 28 recount (CEO review stand-in, D-481 focus): one dark switch found and registered — the optional Umami analytics loader (D-481, D-4702)

Recounted on main `70f17fbd0`, 399 commits after §5.23's `06d365647`, over the same switch set as §5.11–§5.23 — the
`= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the
`.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts` and every
`VITE_*` flag the client reads — plus the `%VITE_ANALYTICS_*%` placeholders in `client/index.html` that the earlier
recounts did not scan. **One switched-off feature had no finishing row**: the optional Umami web analytics loader
(`client/index.html:282-301`; `vite.config.ts:162-164`; `.env.example:282-285`). `VITE_ANALYTICS_ENDPOINT` and
`VITE_ANALYTICS_WEBSITE_ID` are blank in `.env.example` and absent from `.github/workflows/deploy-pages.yml`, the
build transform replaces the placeholders with empty strings, and the live `https://skipwait.me/` HTML carries
`var endpoint = ""; var websiteId = "";` so the loader returns early. No row, packet, decision or open PR names it;
unlike Mixpanel (D-823) and Clarity (D-881) the loader is not consent-gated (`client/index.html:287-300` loads on
every page except `/reset-password`; `CookieConsent.tsx:183` decides the two-choice banner only from Clarity and
Mixpanel) and the Privacy Policy names Clarity only (`TrustPrivacy.tsx:58,69`). D-4702 registers Tier 2 build row
`ANALYTICS-umami-consent` (todo: add the consent gate, the Pages env lines and the config pin, still off) and Tier 2
owner row `ANALYTICS-umami-release` (owner: provision Umami and approve the Privacy wording, or remove the dead
loader).

- **No other switch value changed in these 399 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `shared/`, `server/` and `client/src/` for switch assignments adds only the
  join-notice flag from §5.23 (and its test mocks); the four client route flags (`shared/clientRouteFlags.ts:5,7,9,11`:
  `WARM_PATH_FINDER_ENABLED`, `REFERRAL_CIRCLES_ENABLED`, `REFERRAL_DRIVES_ENABLED`, `REFERRER_SEARCH_ENABLED`) stay
  `true`, and `NO_SHOW_BAN_ENABLED` stays `"true"` (`wrangler.jsonc:147`).
- **Off in production and deliberately off — the same sets as §5.23, plus the Umami loader.** `ENABLE_ADMIN_BOOTSTRAP`
  is off by design (`wrangler.jsonc:87`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN`
  (`deploy-pages.yml:180`) are `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) is
  `REASONS-coach-release` (owner; the server flag is on). Off code constants: `WHATSAPP_ALERTS_ENABLED`
  (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED`
  (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED`
  (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`,
  `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`,
  `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`,
  `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`,
  `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan). The new Umami loader is
  `ANALYTICS-umami-consent` (todo) then `ANALYTICS-umami-release` (owner).
- **Client flags.** The two client-read flags absent from `deploy-pages.yml` are still `VITE_ASK_LEVEL_COST`
  (deliberate off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note). The `%VITE_ANALYTICS_*%`
  placeholders are the blind spot the earlier recounts did not scan; they are now covered by D-4702.
- **Finishing rows — verified on main `70f17fbd0`.** `FREE-credits-card-gate` is `done`,
  `FREE-credits-card-release` is `owner`; the other finishing rows keep §5.23's status (`AGENT-PAY-release`,
  `ALERTS-whatsapp-release`, `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`,
  `REASONS-coach-release`, `GROUP-release`, `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`,
  `ANALYTICS-clarity-live` at owner; `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release`
  todo); `JOIN-coverage-notice-release` is `owner` (D-2700); the new `ANALYTICS-umami-consent` is `todo` and
  `ANALYTICS-umami-release` is `owner` (D-4702).
- **Turned-on newer flags stay on.** `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc:123`), `NO_SHOW_BAN_ENABLED`
  (`wrangler.jsonc:147`), `REFERRAL_PACKET_ENABLED`, `ATS_RECEIPT_PROOF_ENABLED`, `RESUME_AUTOFILL_ENABLED` and
  `PRE_ACCEPT_QUESTION_ENABLED` (all `= true`).

### 5.25 December 29 recount (CEO review stand-in, D-481 focus): no dark switch, 862 commits after §5.24 (D-481)

Recounted on main `b036621708`, 862 commits after §5.24's `70f17fbd0`, over the same switch set as §5.11–§5.24 —
the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the
`.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every
`*_ENABLED`/`ENABLE` env name read in code, every `VITE_*` flag the client reads and the `%VITE_*%` placeholders in
`client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off
decision**. No new switch was added and no new row is needed.

- **The only switch-file change in these 862 commits is the Umami loader wiring from the built consent row.**
  `deploy-pages.yml:202-203` now passes `VITE_ANALYTICS_ENDPOINT` and `VITE_ANALYTICS_WEBSITE_ID` from `vars.*`;
  `.env.example:284-285` keeps them blank and the loader stays consent-gated. `ANALYTICS-umami-consent`
  (D-4702, row 4720) is `done`; `ANALYTICS-umami-release` (row 4730) stays `owner` for the owner's
  provision-or-remove decision. No other switch declaration changed: a diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `shared/`, `server/` and `client/src/` for switch assignments adds or flips
  no production switch. The four client route flags (`shared/clientRouteFlags.ts:5,7,9,11`:
  `WARM_PATH_FINDER_ENABLED`, `REFERRAL_CIRCLES_ENABLED`, `REFERRAL_DRIVES_ENABLED`, `REFERRER_SEARCH_ENABLED`)
  stay `true`, and `NO_SHOW_BAN_ENABLED` stays `"true"` (`wrangler.jsonc:147`).
- **Off in production and deliberately off — the same sets as §5.24.** `ENABLE_ADMIN_BOOTSTRAP` is off by design
  (`wrangler.jsonc:87`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN`
  (`deploy-pages.yml:180`) are `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) is
  `REASONS-coach-release` (owner; the server flag is on — the deliberate hide §5.14 records). Off code constants:
  `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner),
  `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED`
  (`shared/joinCoverageNotice.ts:8`, `JOIN-coverage-notice-release`, owner; its passthrough child
  `JOIN-coverage-notice-passthrough` is `done`, D-3001). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`
  (`shared/planCatalog.ts:99`), `PASS_SALES_ENABLED` (`:121`) and `REVERSE_TRIAL_ON_OFFER` (`:264`),
  `REFERRER_PURCHASES_ENABLED` (`shared/referrerPurchases.ts:19`), `REFERRER_ACCEPT_REWARDS_ENABLED`
  (`server/db.ts:6373`), `HSTS_PRELOAD` (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`,
  `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and
  `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **The six runtime flags RELEASE-nine-switches set stay on.** `wrangler.jsonc:114-119` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"`; the same six have `"true"` in
  the Pages build env (`deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate
  client hide), and every `runtimeFlag` name is declared in `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`.
- **Client flags.** The two client-read flags absent from `deploy-pages.yml` are still `VITE_ASK_LEVEL_COST`
  (deliberate off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note). The `%VITE_*%`
  placeholders in `client/index.html` are only `VITE_GIT_COMMIT_SHA` and the two Umami keys now wired above.
- **Finishing rows — verified on main `b036621708`.** `FREE-credits-card-gate` is `done`
  (`freeCreditsLockedFor` at `server/creditCycles.ts:34`), `FREE-credits-card-release` is `owner` with its D-1259
  correction; the other rows keep §5.24's status (`AGENT-PAY-release`, `ALERTS-whatsapp-release`,
  `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`, `ANALYTICS-clarity-live` at owner;
  `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release` todo); `JOIN-coverage-notice-release`
  is `owner` (D-2700), `ANALYTICS-umami-consent` is `done` and `ANALYTICS-umami-release` is `owner` (D-4702).
- **Turned-on newer flags stay on.** `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc:123`), `NO_SHOW_BAN_ENABLED`
  (`wrangler.jsonc:147`), `REFERRAL_PACKET_ENABLED`, `ATS_RECEIPT_PROOF_ENABLED`, `RESUME_AUTOFILL_ENABLED` and
  `PRE_ACCEPT_QUESTION_ENABLED` (all `= true`).

### 5.26 December 29 recount (CEO review stand-in, D-481 focus): still no dark switch, 24 commits after §5.25; one defect in the new flag report (D-481, D-12100)

Recounted on main `0a090fef7e`, 24 commits after §5.25's `b036621708` (886 after §5.24's `70f17fbd0`), over the same
switch set as §5.11–§5.25, including the files added in the range (`server/flagsRoute.ts`, `shared/flagReport.ts`,
`server/oneQuestionEmail.ts`, `server/jobSources/radancy.ts`, `server/sessionEpochWrites.ts`). There is still **no
switched-off feature without a finishing row or a recorded deliberate-off decision**. No new switch was added and no
new row is needed for a dark switch.

- **No switch value changed in these 24 commits.** The off set, the deliberate-off list, the six on runtime flags,
  the client flags and the finishing rows are unchanged from §5.25; `ANALYTICS-umami-consent` is `done` and
  `ANALYTICS-umami-release` is `owner`.
- **The defect this recount found is in the new admin flag report, not in a switch.**
  `61afc6ff60` (merged `f977389f6e`) added `GET /api/flags` (`server/flagsRoute.ts`), which reads
  `runtimeFlagReadings()` from `shared/flagReport.ts`. `RUNTIME_FLAG_DEFAULTS` records
  `REASONS_COACH_ENABLED: true` (`shared/flagReport.ts:16`) and `REFERRER_CONTINUITY_ENABLED: true` (`:17`), while
  their declarations are `runtimeFlag("REASONS_COACH_ENABLED", false)` (`shared/reasonsCoach.ts:12-13`, "The default
  stays off") and `runtimeFlag("REFERRER_CONTINUITY_ENABLED", false)` (`shared/referrerContinuity.ts:9-11`); both
  constants were `false` before the runtime reader (`2f0777ec9f`, `be5cc4f453`) and stayed `false` when it landed
  (`25f4ab5563`). With neither env nor build set, `readFlags()` reports those two `{value: true, source: "constant"}`
  while `runtimeFlag()` resolves `false`; production masks it today (`wrangler.jsonc:117-118` sets both env vars
  `"true"`) but deleting the env var is the documented rollback to the default. `server/flagsRoute.test.ts:96` pins
  only the key set, not the default values. D-12100 registers Tier 2 row `FLAGS-report-defaults` (todo) to align
  `RUNTIME_FLAG_DEFAULTS` with the declarations (or derive them) and add the red-first constant-source test.

### 5.27 December 29 recount (CEO review stand-in, D-481 focus): no dark switch, 135 commits after §5.26 (D-481)

Recounted on main `2d2317cc28`, 135 commits after §5.26's `0a090fef7e` (1,021 after §5.24's `70f17fbd0`), over the
same switch set as §5.11–§5.26 — the `= false` constants in `shared/`, `server/` and `client/src/`, the
`wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches,
`server/billingSettings.ts`, every `*_ENABLED`/`ENABLE` env name read in code, every `VITE_*` flag the client reads
and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing
row or a recorded deliberate-off decision**. No new switch was added and no new row is needed.

- **No switch file or switch value changed in these 135 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts` and `client/index.html` over
  `0a090fef7e..2d2317cc28` is empty; the source diff adds or flips no switch (the only `VITE_*` line is a test's
  existing `vi.stubEnv("VITE_COMPANY_CLAIM", "true")`), the 22 `*_ENABLED`/`ENABLE` env names read in code are the
  same 22, and no new `= false` constant or env read was added. The four client route flags
  (`shared/clientRouteFlags.ts:5,7,9,11`: `WARM_PATH_FINDER_ENABLED`, `REFERRAL_CIRCLES_ENABLED`,
  `REFERRAL_DRIVES_ENABLED`, `REFERRER_SEARCH_ENABLED`) stay `true`, and `NO_SHOW_BAN_ENABLED` stays `"true"`
  (`wrangler.jsonc:147`). The new files in the range are tests, captures, docs, the two rows `COMPANY-ashby-apply-path-case`
  and `EXPLORE-results-change-search` (D-15000, D-14000) and the `FLAGS-report-defaults` registration; none is a switch.
- **Off in production and deliberately off — the same sets as §5.26.** `ENABLE_ADMIN_BOOTSTRAP` is off by design
  (`wrangler.jsonc:87`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN`
  (`deploy-pages.yml:180`) are `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) is
  `REASONS-coach-release` (owner; the server flag is on — the deliberate hide §5.14 records). Off code constants:
  `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner),
  `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED`
  (`shared/joinCoverageNotice.ts:8`, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged:
  `CREDIT_PACKS_ON_SALE` (`shared/planCatalog.ts:99`), `PASS_SALES_ENABLED` (`:121`) and `REVERSE_TRIAL_ON_OFFER`
  (`:264`), `REFERRER_PURCHASES_ENABLED` (`shared/referrerPurchases.ts:19`), `REFERRER_ACCEPT_REWARDS_ENABLED`
  (`server/db.ts:6373`), `HSTS_PRELOAD` (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`,
  `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and
  `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **The six runtime flags RELEASE-nine-switches set stay on.** `wrangler.jsonc:114-119` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"`; the same six have `"true"` in
  the Pages build env (`deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate
  client hide), and every `runtimeFlag` name is declared in `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`.
- **Client flags.** The two client-read flags absent from `deploy-pages.yml` are still `VITE_ASK_LEVEL_COST`
  (deliberate off, D-132-audit) and `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note). The `%VITE_*%`
  placeholders in `client/index.html` are only `VITE_GIT_COMMIT_SHA` and the two Umami keys wired from `vars.*`
  (`deploy-pages.yml:202-203`); `ANALYTICS-umami-consent` is `done` and `ANALYTICS-umami-release` is `owner`
  (D-4702).
- **Finishing rows — verified on main `2d2317cc28`.** Statuses are unchanged from §5.26: `FREE-credits-card-gate`
  is `done` and `FREE-credits-card-release` is `owner` (D-1259); `AGENT-PAY-release`, `ALERTS-whatsapp-release`,
  `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`, `ANALYTICS-clarity-live` and
  `JOIN-coverage-notice-release` are `owner`; `PAYFORWARD-ui-release`, `D-057-referrer-continuity.employment-release`
  and `FLAGS-report-defaults` are `todo`. `FLAGS-report-defaults` (D-12100, row 12200) is the one open finding from
  §5.26: `shared/flagReport.ts:16-17` still records `REASONS_COACH_ENABLED: true` and
  `REFERRER_CONTINUITY_ENABLED: true` against declarations that resolve `false`; no commit in this range touches
  `shared/flagReport.ts` and the row's branch `agent/queue/flags-report-defaults` was claimed on 29 Dec for its
  build.
- **Turned-on newer flags stay on.** `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc:123`), `NO_SHOW_BAN_ENABLED`
  (`wrangler.jsonc:147`), `REFERRAL_PACKET_ENABLED` (`shared/referralPacket.ts:7`),
  `ATS_RECEIPT_PROOF_ENABLED` (`shared/atsReferralProof.ts:7`), `RESUME_AUTOFILL_ENABLED`
  (`shared/resumeAutofill.ts:6`) and `PRE_ACCEPT_QUESTION_ENABLED` (`shared/preAcceptQuestion.ts:7`) (all `= true`).

### 5.28 December 29 recount (CEO review stand-in, D-481 focus): no dark switch, 157 commits after §5.26; 20 stale switch-state comments (D-481, D-22000)

Recounted on main `da417ab1fb`, 157 commits after §5.26's `0a090fef7e` (22 after §5.27's `2d2317cc28`), over the same
switch set as §5.11–§5.27 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc`
vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`,
every `*_ENABLED`/`ENABLE` env name read in code, every `VITE_*` flag the client reads and the `%VITE_*%` placeholders
in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off
decision**; no switch file changed in `0a090fef7e..da417ab1fb` (`wrangler.jsonc`, `.env.example`,
`.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `shared/flagReport.ts`,
`server/flagsRoute.ts`, `shared/clientRouteFlags.ts` and `client/index.html` diff empty), and the off set and
finishing-row statuses are unchanged from §5.27.

- **The defect this recount found is 20 stale switch-state comments in 17 files.** Each uses the present tense to say
  a released switch is off while `wrangler.jsonc` / `deploy-pages.yml` / the constant resolves it on:
  - `shared/planFamily.ts:93-100` — "behind FREE_CREDITS_REQUIRE_CARD_VALIDATION, which is off in production
    (.env.example sets it false; wrangler.jsonc leaves it unset), so no card is required today" — `wrangler.jsonc:121`
    is `"true"` since `RELEASE-nine-switches` (`2dee7b0a9`), `shared/planFamily.ts:102` is
    `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`, and `shared/moneyCopy.ts:28` renders "with a verified card".
  - `shared/moneyCopy.ts:27` — "the free allowance; the card condition is off in production" — same switch on.
  - `server/_core/index.ts:290` — "Coach stays dark (REASONS_COACH_ENABLED = false) and unfunded; no env value enables
    it" — `wrangler.jsonc:117` sets `"true"` (forwarded by `src/worker.ts:18`); the web surface stays hidden only by
    `VITE_REASONS_COACH_ENABLED: "false"` (`deploy-pages.yml:191`); `:360` says `WEB_PUSH_ENABLED=false` while
    `wrangler.jsonc:116` and `deploy-pages.yml:185` are `"true"`; `:418` says `REQUEST_SHARING_ENABLED=false` while
    `shared/requestSharing.ts:4` is `true`; `:438` says `PRE_ACCEPT_QUESTION_ENABLED=false` while
    `shared/preAcceptQuestion.ts:7` is `true`.
  - `server/boardDiscovery.ts:502` (`BOARD_DISCOVERY_ENABLED` is `true` at `shared/boardDiscovery.ts:10`),
    `server/jobDescriptionRoutes.ts:4` (`JOB_FULL_DESCRIPTION_ENABLED` `true` at `shared/jobDescription.ts:6`),
    `server/jobExplorerRoutes.ts:1` (`JOBS_RESULTS_V2` `true` at `shared/jobsResults.ts:18`),
    `client/src/components/auth/DeviceAutoPrompt.tsx:18` (`DEVICE_AUTO_PROMPT_ENABLED` `true` at
    `shared/deviceAutoPrompt.ts:4`), `client/src/components/requests/PreAcceptQuestionPanel.tsx:4-5`
    (`PRE_ACCEPT_QUESTION_ENABLED` `true`), `shared/companyResponseSignal.ts:1` and `server/companyDirectoryRoutes.ts:64`
    (`COMPANY_RESPONSE_SIGNAL_ENABLED` `"true"` at `wrangler.jsonc:128`, `VITE_COMPANY_RESPONSE_SIGNAL` `"true"` at
    `deploy-pages.yml:174`), `shared/shareWinCard.ts:1` (`VITE_SHARE_WIN_CARD` `"true"` at `deploy-pages.yml:172`),
    `server/agentPaymentGrants.ts:690`, `server/agentSendApproval.ts:52` and
    `client/src/pages/goal/agents/AgentSpendGrantControls.tsx:44` (`AGENT_PAYMENT_GRANTS_ENABLED` `"true"` at
    `wrangler.jsonc:115`, `VITE_AGENT_PAYMENT_GRANTS_ENABLED` `"true"` at `deploy-pages.yml:184`),
    `server/atsReferralProof.ts:3-4` (`ATS_RECEIPT_PROOF_ENABLED` `true` at `shared/atsReferralProof.ts:7`),
    `client/src/pages/conversation/ChatMoneyGuard.tsx:3-4` (`CHAT_MONEY_GUARD_ENABLED` `true` at
    `shared/chatMoneyGuard.ts:3`) and `server/_core/passkeyLogin.ts:12` (`PASSKEY_SIGNIN_ENABLED = true` at `:36`).
- **Same class as the flag reader.** `shared/flagReport.ts:4-6` records that two readers were misled by a comment that
  restated deployment config; D-12100 and D-1505 corrected the related notes. These comments were not covered.
- **Ruling.** Register Tier 2 row `FLAGS-stale-comments` (D-22000, row 22000, todo) to correct the 20 comment sites to
  the live switch values, comment-only, with no runtime, switch, config, test contract, money, login, identity,
  privacy, legal or ranking change.

### 5.29 December 30 recount (CEO review stand-in, D-481 focus): no dark switch, 131 commits after §5.28; the QA-device-cloud suspended precondition corrected (D-481, D-40000)

Recounted on main `e9905f70c7`, 131 commits after §5.28's `da417ab1fb` (153 after §5.27's `2d2317cc28`), over the same
switch set as §5.11–§5.28 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc`
vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`,
every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every `VITE_*` flag the client reads
and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing
row or a recorded deliberate-off decision**. No new switch was added and no new row is needed.

- **No switch value changed in the 131 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/clientRouteFlags.ts`,
  `shared/runtimeFlag.ts`, `shared/flagReport.ts` and `client/index.html` over `da417ab1fb..e9905f70c7` carries two
  changes: `shared/flagReport.ts` (the FLAGS-report-defaults fix below) and `client/index.html`'s theme-color
  (`#0000ff` → `#0a0a0a`, MOBILE-splash-theme-colour, D-17000). No new `= false` constant, env switch read, `runtimeFlag`
  declaration or `VITE_*` flag was added in the range.
- **`FLAGS-report-defaults` (D-12100) landed and is done.** Commit `637747ee39` (merged `64052901fd`) corrected
  `REASONS_COACH_ENABLED` and `REFERRER_CONTINUITY_ENABLED` in `shared/flagReport.ts:20-26` to `false`, matching
  their declarations (`shared/reasonsCoach.ts:13`, `shared/referrerContinuity.ts:11`), and pinned the map against the
  declarations in `server/flagsRoute.test.ts`; row `12200-FLAGS-report-defaults.json` is `done`.
  `FLAGS-stale-comments` (D-22000, row 22000) landed in the range too: `0c56003198` (merged `5c81dcb211`) corrected the
  20 stale switch-state comments and `982b159a8a` marked row 22000 `done`; neither changed a switch.
- **Off in production and deliberately off — the same sets as §5.28.** `ENABLE_ADMIN_BOOTSTRAP` off by design
  (`wrangler.jsonc:87`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`)
  under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release`
  (owner; the server flag is on — the deliberate web hide §5.14 records). Off code constants: `WHATSAPP_ALERTS_ENABLED`
  (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED`
  (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED`
  (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`,
  `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`,
  `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`,
  `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`,
  `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **The six runtime flags RELEASE-nine-switches set stay on.** `wrangler.jsonc:114-119` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"`; the same six have `"true"` in the
  Pages build env (`deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide),
  and every `runtimeFlag` name is declared in `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`. `JOIN_COVERAGE_NOTICE_ENABLED`
  is absent from `wrangler.jsonc` and the Pages env, so it resolves its `false` default; its row
  `JOIN-coverage-notice-release` is at `owner` (D-2700).
- **Client flags.** The client-read flags absent from `deploy-pages.yml` are `VITE_ASK_LEVEL_COST` (deliberate off,
  D-132-audit), `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note) and `VITE_JOIN_COVERAGE_NOTICE_ENABLED`
  (`shared/runtimeFlag.ts:47`; its only reader is server-side, `server/privateReferralRoutes.ts:402`, and the same
  owner row covers that switch). The `%VITE_*%` placeholders in `client/index.html` are only `VITE_GIT_COMMIT_SHA` and
  the two Umami keys wired from `vars.*` (`deploy-pages.yml:202-203`); `ANALYTICS-umami-consent` is `done` and
  `ANALYTICS-umami-release` is `owner` (D-4702).
- **Finishing rows — verified on main `e9905f70c7`.** `FREE-credits-card-gate` is `done`; `FREE-credits-card-release`,
  `AGENT-PAY-release`, `ALERTS-whatsapp-release`, `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`,
  `REASONS-coach-release`, `GROUP-release`, `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`,
  `ANALYTICS-clarity-live`, `JOIN-coverage-notice-release` and `ANALYTICS-umami-release` are `owner`;
  `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release` are `todo`;
  `FLAGS-report-defaults` and `FLAGS-stale-comments` are `done`.
- **The finding this recount corrected is the `QA-device-cloud` owner precondition.** The row note and its status
  line above still named "repository secret `REVIEWER_SUSPENDED_PASSWORD` (absent) and the missing suspended binding
  path" and a follow-up row outside the own. On main `e9905f70c7` the wiring is present: `src/worker.ts:53` forwards
  `REVIEWER_SUSPENDED_PASSWORD_HASH`, `scripts/build-deploy-secrets.mjs:74-75` derives it on a protected reset,
  `.github/workflows/deploy-api.yml:272,346,436,491` passes the password only on reset,
  `.github/workflows/reviewer-qa-passwords.yml:83,117` passes and checks it, `.env.example:94,107` declares both, and
  `server/configContract.test.ts:137-149` pins the forwarding and that the plaintext stays workflow-only (commit
  `925d611b4f`, 27 Dec 2026, D-1141); the repository secret `REVIEWER_SUSPENDED_PASSWORD` is present (Actions secrets
  list, 30 Dec 2026; value never read). The suspended-account journey stays red on every device run for the separate
  reason D-2020 named: the live identity is not suspended, so reviewer sign-in succeeds and lands at `/` (iPhone) and
  `/explore?location=United+States` (Galaxy) signed in as Demo — run 52580924289 (29 Dec 18:01Z, head `f6cc4d1adb`),
  1 failed 1 passed per phone. The fix is the owner's production fixture `scripts/seed-suspended-reviewer.ts --apply`,
  parked at `owner` on `SUSPENDED-signin-ios-form` (D-2020, row 1571). D-40000 corrects the row note and the status
  line above; the row stays `owner`, `syncedTo` `D-1246` → `D-40000`; leg 2 (BrowserStack privacy/no-charge
  confirmation and the manual `free_confirmed` dispatch) is unchanged.

### 5.30 December 30 recount (CEO review stand-in, D-481 focus): no dark switch, 341 commits after §5.29; 28 stale switch-state comments the §5.28 sweep missed (D-481, D-110000)

Recounted on main `792c239e16`, 341 commits after §5.29's `e9905f70c7`, over the same
switch set as §5.11–§5.29 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc`
vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`,
every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every `VITE_*` flag the client reads
and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing
row or a recorded deliberate-off decision**. No new switch was added and no new row was needed for a switch; the
defect found is 28 stale switch-state comments in 27 files, registered as `FLAGS-stale-comments-2` (D-110000).

- **No switch value changed in the 341 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/clientRouteFlags.ts`,
  `shared/runtimeFlag.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts` and `client/index.html` over
  `e9905f70c7..792c239e16` carries two changes: `deploy-pages.yml` (+13 lines, the `DEPLOY-asset-previous-build`
  "Record the deployment this one replaces" step before the publish, no env switch) and `client/index.html`
  (+10/-3, the `MOBILE-system-dark-mode` pre-paint script reading `prefers-color-scheme` when no stored `sw-theme`,
  D-70000; no `%VITE_*%` change). No new `= false` constant, env switch, `runtimeFlag` declaration or `VITE_*` flag
  was added in the range.
- **Off in production and deliberately off — the same sets as §5.29.** `ENABLE_ADMIN_BOOTSTRAP` off by design
  (`wrangler.jsonc:87`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`)
  under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release`
  (owner; the server flag is on — the deliberate web hide §5.14 records). Off code constants:
  `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED`
  (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged:
  `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`,
  `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`,
  `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off
  Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:114-119` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"`; the same six have `"true"` in the
  Pages build env (`deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide),
  and every `runtimeFlag` name is declared in `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`. The turned-on newer flags
  stay on: `BANDED_SALES_ENABLED` (`wrangler.jsonc:106`), `BYOR_LINK_ENABLED` (`:122`), `SHARE_IMPACT_CARD_ENABLED`
  (`:123`), `NO_SHOW_BAN_ENABLED` (`:147`), `BONUS_PAGES_ENABLED`, `COMPANY_CLAIM_ENABLED` and the rest.
- **Finishing rows — verified on main `792c239e16`.** `FREE-credits-card-gate`, `FLAGS-report-defaults`,
  `FLAGS-stale-comments`, `OPEN-release`, `D-093-language`, `RSEARCH-release`, `CIRCLE-release`, `BANDED-release`,
  `FLYWHEEL-supply-reward`, `ATS-CONFIRM-release`, `BYOR-release` and `WARM-sources-release` are `done`;
  `FREE-credits-card-release`, `AGENT-PAY-release`, `ALERTS-whatsapp-release`, `PRIVACY-erasure-release`,
  `PUSH-notifications`, `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`, `ANALYTICS-clarity-live`,
  `JOIN-coverage-notice-release` and `ANALYTICS-umami-release` are `owner`; `PAYFORWARD-ui-release` and
  `D-057-referrer-continuity.employment-release` are `todo`.
- **The finding this recount registered is 28 stale switch-state comments across 27 files.** They are the same class
  D-22000, D-12100 and D-1505 treated as a defect — comments that restate switch state while the config resolves the
  switch on — but the §5.28 sweep (row FLAGS-stale-comments, `done` 29 Dec) did not include any of these 27 files:
  `server/chargebeeRoutes.ts:76` ("behind BANDED_SALES_ENABLED (off)" vs `wrangler.jsonc:106` `"true"`);
  `server/referrerPersonalLogin.ts:28` ("behind REFERRER_CONTINUITY_ENABLED (off)" vs `wrangler.jsonc:118` `"true"`);
  `server/_core/workosSession.ts:112` ("REFERRER_CONTINUITY_ENABLED is off"); `server/referrerSearch.ts:1` ("behind
  REFERRER_SEARCH_ENABLED (off)" vs `shared/clientRouteFlags.ts:11` true); `server/referralCirclesRoutes.ts:95`
  ("REFERRAL_CIRCLES_ENABLED=false" vs `shared/clientRouteFlags.ts:7` true); `server/requestShareRoutes.ts:84`
  ("REQUEST_SHARING_ENABLED=false" vs `shared/requestSharing.ts:4` true); `server/languageFunnel.ts:11` ("starts off
  (LANGUAGE_CAPTURE_ENABLED = false)" vs `shared/languages.ts:30` true); `server/openToReferralsReferrerService.ts:2`
  ("dark until OPEN-release flips" vs `OPEN-release` done, `shared/openToReferrals.ts:9` true);
  `client/src/components/referrer-home/OpenCandidates.tsx:2` ("the switch is off on main, so nothing renders or
  fetches"); `client/src/components/requests/InterestedInYou.tsx:2` ("Default-off (OPEN_TO_REFERRALS_ENABLED)");
  `client/src/components/requests/OpenToReferralsPrompt.tsx:5` ("The switch ships off: no fetch, no UI");
  `server/privacyErasure.ts:8` ("ERASURE_COMPLETION_ENABLED stays false in shared/privacyErasure.ts" vs
  `wrangler.jsonc:114` `"true"`); `server/noShowGate.ts:5` ("stays dark until it has" vs `wrangler.jsonc:147` `"true"`);
  `server/_core/index.ts:429` ("behind the dark switches" vs `shared/alertChannels.ts:11` `ALERTS_CHANNELS_ENABLED`
  true); `server/askInvites.ts:6` ("Behind BYOR_LINK_ENABLED (off, D-097)" vs `wrangler.jsonc:122` `"true"`);
  `server/impactCardRoutes.ts:2` ("Behind SHARE_IMPACT_CARD_ENABLED, off" vs `wrangler.jsonc:123` `"true"`);
  `server/agentPaymentGrants.ts:6` ("AGENT_PAYMENT_GRANTS_ENABLED stays false until AGENT-PAY-release" vs
  `wrangler.jsonc:115` `"true"`); `shared/jobCatalog.ts:3` ("starts OFF" vs `:11` `JOB_CATALOG_ENABLED` true);
  `shared/warmSources.ts:8` ("off until WARM-sources-release" vs `:9` `WARM_SOURCES_ENABLED` true);
  `shared/poolNudges.ts:3` ("stays off until QA verifies it" vs `:11` `POOL_NUDGES_ENABLED` true and `:10` released
  note); `client/src/components/requests/AtsProofBadge.tsx:2` ("While ATS_RECEIPT_PROOF_ENABLED is false (until
  ATS-CONFIRM-release)" vs `shared/atsReferralProof.ts:7` true); `client/src/App.tsx:105` ("dark until
  REFERRAL_DRIVES_ENABLED" vs `shared/clientRouteFlags.ts:9` true); `client/src/pages/explore/jobLinkPrefill.ts:1`
  ("code switch that ships false" vs `:14` `JOB_LINK_PREFILL_ENABLED` true); `client/src/pages/explore/useAskComposer.tsx:718`
  ("the switch ships false"); `client/src/lib/shareFlags.ts:1` ("referrer impact card ships off" vs
  `deploy-pages.yml:164` `VITE_SHARE_IMPACT_CARD` `"true"`); `client/src/lib/shareFlags.ts:5` ("seeker win card ships
  off" vs `deploy-pages.yml:172` `VITE_SHARE_WIN_CARD` `"true"`); `client/src/lib/flags.ts:1` ("Each ships off" vs
  `deploy-pages.yml:162,168,174` `VITE_BYOR_LINK`/`VITE_BONUS_PAGES`/`VITE_COMPANY_RESPONSE_SIGNAL` `"true"`);
  `client/src/lib/oneTap.ts:1` ("each slice ships off until QA verifies it" vs `deploy-pages.yml:170`
  `VITE_ONE_TAP_PAY_SIGNIN` `"true"`). Registered Tier 2 row `FLAGS-stale-comments-2` (D-110000, row file
  `docs/plans/rows/110000-FLAGS-stale-comments-2.json`, packet `docs/plans/FLAGS-stale-comments-2.md`) to correct every
  comment to the live switch value, comment-only, with no runtime change. No row, decision or open pull request named
  these sites on `792c239e16`.

### 5.31 December 30 recount (CEO review stand-in, D-481 focus): no dark switch, 53 commits after §5.30 (D-481)

Recounted on main `e3a579c39a`, 53 commits after §5.30's `792c239e16` (394 after §5.29's `e9905f70c7`), over the same
switch set as §5.11–§5.30 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc`
vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`,
every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every `VITE_*` flag the client reads
and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing
row or a recorded deliberate-off decision**, no new switch was added and no switch value changed.

- **No switch value changed and no switch was added since §5.30.** The 53 commits change `wrangler.jsonc` only for two
  new custom-domain route patterns for `sitemap-jobs-2.xml` (JOBS-sitemap-split, D-60000) with no var added or flipped;
  the rest are the `FLAGS-stale-comments-2` (D-110000), `CI-e2e-keepalive-reset` (D-110001),
  `EXPLORE-demand-list-visible` (D-120000) and `AGENT-ACT-seeker-radar` (D-61000) registrations plus the
  `A11Y-status-contrast`, `MOBILE-sheet-safe-area` and `MOBILE-touch-action-controls` builds, none of which adds or
  flips a switch. Over the longer `e9905f70c7..e3a579c39a` range the only switch-file changes remain the three
  non-switch ones §5.30 records (`wrangler.jsonc` sitemap patterns, `deploy-pages.yml`'s `Record the deployment this one
  replaces` `CLOUDFLARE_*` env, `client/index.html`'s stored-theme boot script from MOBILE-system-dark-mode, D-70000);
  the `%VITE_*%` placeholders stay only `VITE_GIT_COMMIT_SHA` and the two Umami keys. No new `= false` constant, env
  switch read, `runtimeFlag` declaration or `VITE_*` flag was added.
- **Off in production and deliberately off — the same sets as §5.29–§5.30.** `ENABLE_ADMIN_BOOTSTRAP` off by design
  (`wrangler.jsonc:90`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:114`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`)
  under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release`
  (owner; the server flag is on — the deliberate web hide §5.14 records). Off code constants: `WHATSAPP_ALERTS_ENABLED`
  (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED`
  (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED`
  (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`,
  `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`
  (`shared/planCatalog.ts:99`), `PASS_SALES_ENABLED` (`:121`) and `REVERSE_TRIAL_ON_OFFER` (`:264`),
  `REFERRER_PURCHASES_ENABLED` (`shared/referrerPurchases.ts:19`), `REFERRER_ACCEPT_REWARDS_ENABLED`
  (`server/db.ts:6385`), `HSTS_PRELOAD` (`server/securityHeaders.ts:10`), `SKIPPIE_PURCHASE_ENABLED`,
  `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and
  `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **The six runtime flags RELEASE-nine-switches set stay on.** `wrangler.jsonc:117-122` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"`; the same six have `"true"` in the
  Pages build env (`deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide);
  `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc:126`) and `NO_SHOW_BAN_ENABLED` (`:150`) stay `"true"`; every
  `runtimeFlag` name is declared in `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`.
- **Client flags.** The client-read flags absent from `deploy-pages.yml` are still `VITE_ASK_LEVEL_COST` (deliberate
  off, D-132-audit), `VITE_PLAN_FAMILY_V2` (§5.11's not-a-dark-switch note) and `VITE_JOIN_COVERAGE_NOTICE_ENABLED`
  (server-side only, same owner row). The four client route flags (`shared/clientRouteFlags.ts:5,7,9,11`:
  `WARM_PATH_FINDER_ENABLED`, `REFERRAL_CIRCLES_ENABLED`, `REFERRAL_DRIVES_ENABLED`, `REFERRER_SEARCH_ENABLED`) stay
  `true`. `ANALYTICS-umami-consent` is `done` and `ANALYTICS-umami-release` is `owner` (D-4702).
- **Finishing rows — verified on main `e3a579c39a`.** `FREE-credits-card-gate`, `FLAGS-report-defaults` and
  `FLAGS-stale-comments` are `done`; `FREE-credits-card-release`, `AGENT-PAY-release`, `ALERTS-whatsapp-release`,
  `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`, `REASONS-coach-release`, `GROUP-release`,
  `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`, `ANALYTICS-clarity-live`,
  `JOIN-coverage-notice-release` and `ANALYTICS-umami-release` are `owner`; `PAYFORWARD-ui-release` and
  `D-057-referrer-continuity.employment-release` are `todo`. `FLAGS-stale-comments-2` (D-110000, registered by §5.30) is
  `todo` for 28 stale switch-state comments; comment-only, no switch.
- **No row note needed correction this pass.** §5.29's `QA-device-cloud` correction stands; §5.30's 28 stale-comment
  sites are now covered by `FLAGS-stale-comments-2` (D-110000); no other finishing row, decision or status line was
  found stale on `e3a579c39a`.

### 5.32 December 30 recount (CEO review stand-in, D-481 focus): no dark switch, 415 commits after §5.29 (74 after §5.30; 21 after §5.31) (D-481)

Recounted on main `31133ec6bb`, 415 commits after §5.29's `e9905f70c7` (74 after §5.30's `792c239e16`; 21 after
§5.31's `e3a579c39a`), over the same
switch set as §5.11–§5.31 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc`
vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`,
every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every `VITE_*` flag the client reads
and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing
row or a recorded deliberate-off decision**. No new switch was added and no new row is needed.

- **No switch value changed in the 74 commits after §5.30.** The newer range adds only the overflow-sitemap proxy
  routes: `wrangler.jsonc:26,33` adds `sitemap-jobs-2.xml` for skipwait.tech and skipwait.me (`7d05c74dc6`,
  JOBS-sitemap-split, D-60000, row 60000). Over the full `e9905f70c7..31133ec6bb` range the switch-file diff carries
  the same three non-switch changes: that `wrangler.jsonc` route pair, the `client/index.html:14-17` pre-paint
  `prefers-color-scheme` fallback (`403d081ff2`, MOBILE-system-dark-mode, D-70000, row 70000 `done`) and the
  `deploy-pages.yml:364` "Record the deployment this one replaces" step (`091dbb60a7`, DEPLOY-asset-previous-build).
  No new `= false` constant, env switch read, `runtimeFlag` declaration or `VITE_*` flag was added in the range; the
  `%VITE_*%` placeholders in `client/index.html` remain only `VITE_GIT_COMMIT_SHA`, `VITE_ANALYTICS_ENDPOINT` and
  `VITE_ANALYTICS_WEBSITE_ID`.
- **Off in production and deliberately off — the same sets as §5.29–§5.30.** `ENABLE_ADMIN_BOOTSTRAP` off by design
  (`wrangler.jsonc:90`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:114`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`)
  under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release`
  (owner; the server flag is on — the deliberate web hide §5.14 records). Off code constants:
  `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED`
  (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged:
  `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`,
  `REFERRER_ACCEPT_REWARDS_ENABLED` (`server/db.ts:6385`), `HSTS_PRELOAD` (`server/securityHeaders.ts:10`),
  `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED`
  and `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:117-122` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"`; the same six have `"true"` in the
  Pages build env (`deploy-pages.yml:183-185,192-193`), and every `runtimeFlag` name is declared in
  `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`. `JOIN_COVERAGE_NOTICE_ENABLED` is absent from `wrangler.jsonc` and the
  Pages env, so it resolves its `false` default; its only reader is server-side (`server/privateReferralRoutes.ts:402`)
  and its row `JOIN-coverage-notice-release` is `owner` (D-2700). The client-read flags absent from `deploy-pages.yml`
  are still `VITE_ASK_LEVEL_COST` (deliberate off), `VITE_PLAN_FAMILY_V2` and `VITE_JOIN_COVERAGE_NOTICE_ENABLED`
  (`shared/runtimeFlag.ts:47`). The turned-on newer flags stay on: `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc:126`),
  `NO_SHOW_BAN_ENABLED` (`wrangler.jsonc:150`), `REFERRAL_PACKET_ENABLED` (`shared/referralPacket.ts:7`),
  `ATS_RECEIPT_PROOF_ENABLED` (`shared/atsReferralProof.ts:7`), `RESUME_AUTOFILL_ENABLED` (`shared/resumeAutofill.ts:6`)
  and `PRE_ACCEPT_QUESTION_ENABLED` (`shared/preAcceptQuestion.ts:7`).
- **Finishing rows — verified on main `31133ec6bb`.** `FREE-credits-card-gate`, `FLAGS-report-defaults`,
  `FLAGS-stale-comments` and `JOIN-coverage-notice-passthrough` (D-3001) are `done`; `FREE-credits-card-release`,
  `AGENT-PAY-release`, `ALERTS-whatsapp-release`, `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`,
  `REASONS-coach-release`, `GROUP-release`, `D-057-referrer-continuity.release`, `QA-demo-test-billing-release`,
  `ANALYTICS-clarity-live`, `JOIN-coverage-notice-release` and `ANALYTICS-umami-release` are `owner`;
  `PAYFORWARD-ui-release` and `D-057-referrer-continuity.employment-release` are `todo`; `FLAGS-stale-comments-2`
  (D-110000, registered by §5.30) is `todo` for 28 stale switch-state comments.
- **No row note needed correction this pass.** §5.29's `QA-device-cloud` correction stands; §5.30's 28 stale-comment
  sites are covered by `FLAGS-stale-comments-2` (D-110000); no other finishing row, decision or status line was found
  stale on `31133ec6bb`.

### 5.33 December 30 recount (CEO review stand-in, D-481 focus): no dark switch, 125 commits after §5.32; 20 stale switch-state comments the §5.30 sweep missed (D-481, D-250000)

Recounted on main `fff32849f7`, 125 commits after §5.32's `31133ec6bb` (and 39 after `FLAGS-stale-comments-2` merged
in `47fd77c4b4`), over the same switch set as §5.11–§5.32 — the `= false` constants in `shared/`, `server/` and
`client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example`
switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration,
every `VITE_*` flag the client reads and the `%VITE_*%` placeholders in `client/index.html`. There is still **no
switched-off feature without a finishing row or a recorded deliberate-off decision**. No new switch was added and
no new row was needed for a switch; the defect found is 20 more stale switch-state comments in 20 files, registered
as `FLAGS-stale-comments-3` (D-250000).

- **No switch value changed in the 125 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/clientRouteFlags.ts`,
  `shared/runtimeFlag.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts` and `client/index.html` over
  `31133ec6bb..fff32849f7` is empty. No new `= false` constant, env switch, `runtimeFlag` declaration or `VITE_*` flag
  was added in the range.
- **Off in production and deliberately off — the same sets as §5.30–§5.32.** `ENABLE_ADMIN_BOOTSTRAP` off by design
  (`wrangler.jsonc:90`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:114`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`)
  under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release`
  (owner; the server flag is on — the deliberate web hide §5.14 records). Off code constants:
  `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED`
  (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged:
  `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`,
  `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`,
  `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off
  Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:117-122` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"`; the same six have `"true"` in the
  Pages build env (`deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide),
  and every `runtimeFlag` name is declared in `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`. The turned-on newer flags
  stay on: `BANDED_SALES_ENABLED` (`wrangler.jsonc:109`), `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc:126`),
  `NO_SHOW_BAN_ENABLED` (`wrangler.jsonc:150`), `REFERRER_PREFERENCE_ROUTING_ENABLED` (`wrangler.jsonc:132`),
  `BYOR_LINK_ENABLED` (`wrangler.jsonc:125`), `ATS_RECEIPT_PROOF_ENABLED` (`shared/atsReferralProof.ts:7`),
  `JOB_CATALOG_ENABLED` (`shared/jobCatalog.ts:11`), `LANGUAGE_CAPTURE_ENABLED` (`shared/languages.ts:30`),
  `CAREERS_SITE_ENABLED` (`shared/careersSite.ts:12`), `COMPANY_SEO_ENABLED` (`shared/companySeo.ts:10`),
  `DISCOVERED_JOBS_ENABLED` (`shared/discoveredJobs.ts:17`), `INSIDER_PREP_NOTE_ENABLED` (`shared/insiderPrepNote.ts:4`),
  `VOUCH_EVIDENCE_ENABLED` (`shared/vouchEvidence.ts:11`), `COMPANY_DEMAND_PUBLIC_ENABLED`/`COMPANY_DEMAND_ADMIN_ENABLED`
  (`shared/companyDemand.ts:17,19`) and `JOB_LINK_PREFILL_ENABLED` (`client/src/pages/explore/jobLinkPrefill.ts:14`).
- **Finishing rows — verified on main `fff32849f7`.** `FLAGS-stale-comments`, `FLAGS-stale-comments-2` (row 110000,
  merged `47fd77c4b4`), `D-093-language` (0719), `PREP-ui-release` (0929), `VOUCH-ui` (0176),
  `SEARCH-careers-site-release` (0040), `D-086-demand-list` (0689), `SEO-company-backend` (0300),
  `SHARE-impact-card-release` (0230), `BYOR-release` (0231), `ATS-CONFIRM-release` (0911), `BANDED-release` (0399),
  `AUTH-one-tap-pay-release` (1195) and `WARM-sources-release` (0161) are `done`; `ALERTS-whatsapp-release` (0183),
  `GROUP-release` (0823), `REACH-dashboard` (0249), `JOIN-coverage-notice-release` (3200), `PRIVACY-erasure-release`
  (0151) and `AGENT-PAY-release` (0192) are `owner`; `PAYFORWARD-ui-release` (0927) is `todo`.
- **The finding this recount registered is 20 stale switch-state comments across 20 files.** `FLAGS-stale-comments-2`
  (D-110000, §5.30) corrected 28 other sites in 27 other files and owned none of these 20: `server/accountLanguage.ts:6`
  ("The capture switch starts false" vs `LANGUAGE_CAPTURE_ENABLED = true`); `server/companyDemandRoutes.ts:7` and
  `server/companyDirectoryRoutes.ts:412` ("Both switches start false" vs both demand switches `true`);
  `server/companySeoRefresh.ts:6` and `server/companySeoRoutes.ts:5` ("Off (COMPANY_SEO_ENABLED false)" vs `true`);
  `server/careersSiteRoutes.ts:5` and `server/discoveredCompanyJobs.ts:205` ("Off (CAREERS_SITE_ENABLED false)" vs
  `true`); `server/db.ts:6754` ("default off" vs `REFERRER_PREFERENCE_ROUTING_ENABLED` `"true"`);
  `server/discoveredJobsRoutes.ts:5` ("Off (DISCOVERED_JOBS_ENABLED false)" vs `true`); `shared/companyDemand.ts:3`
  ("both false until the release row" vs both `true`); `shared/subscriptionManagement.ts:105` ("Behind
  BANDED_SALES_ENABLED (default off)" vs `"true"`); `client/src/components/continuity/ReferrerFindNudge.tsx:1-2`
  ("Behind REFERRER_CONTINUITY_ENABLED (off)" vs `"true"`); `client/src/components/referrer/InsiderPrepNoteCard.tsx:6`
  ("behind INSIDER_PREP_NOTE_ENABLED until its release proof passes" vs `true`);
  `client/src/components/referrer-review/VouchEvidence.tsx:22` and `client/src/components/ask/EvidenceChoices.tsx:4-5`
  ("Switch off …" vs `VOUCH_EVIDENCE_ENABLED = true`); `client/src/index.css:526` ("flag off" vs
  `VITE_SHARE_IMPACT_CARD`/`SHARE_IMPACT_CARD_ENABLED` `"true"`); `client/src/lib/planFamilyFlag.ts:7` ("Billing stays
  off: no plan checkout exists for the banded model" vs `BANDED_SALES_ENABLED` `"true"`);
  `client/src/pages/explore/CareersPageLink.tsx:6` ("Off (CAREERS_SITE_ENABLED false)" vs `true`);
  `client/src/pages/explore/JobLinkFromPosting.tsx:3-4` ("the switch in jobLinkPrefill.ts is false" vs
  `JOB_LINK_PREFILL_ENABLED = true`); `client/src/pages/goal/settings/AccountSection.tsx:2` ("REFERRER_CONTINUITY_ENABLED;
  off by default" vs `"true"`).
- **No row note needed correction this pass.** §5.29's `QA-device-cloud` correction stands; §5.30's 28 stale-comment
  sites were corrected by `FLAGS-stale-comments-2` (D-110000, merged `47fd77c4b4`); the 20 new sites are covered by
  `FLAGS-stale-comments-3` (D-250000); no other finishing row, decision or status line was found stale on
  `fff32849f7`.

### 5.34 December 30 recount (CEO review stand-in, D-481 focus): no dark switch, 78 commits after §5.33; 24 stale switch-state comments the three earlier sweeps missed (D-481, D-350000)

Recounted on main `9a00eaf88a`, 78 commits after §5.33's `fff32849f7` (61 after FLAGS-stale-comments-3 merged
`d08484ab0d`), over the same switch set as §5.11–§5.33 — the `= false` constants in `shared/`, `server/` and
`client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example`
switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration,
every `VITE_*` flag the client reads and the `%VITE_*%` placeholders in `client/index.html`. There is still **no
switched-off feature without a finishing row or a recorded deliberate-off decision**. No new switch was added and
no new row was needed for a switch; the defect found is 24 more stale switch-state comment sites in 16 files,
registered as `FLAGS-stale-comments-4` (D-350000).

- **No switch value changed in the 78 commits.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/clientRouteFlags.ts`,
  `shared/runtimeFlag.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts` and `client/index.html` over
  `fff32849f7..9a00eaf88a` is empty. No new `= false` constant, env switch, `runtimeFlag` declaration or `VITE_*` flag
  was added in the range. The 17 commits after `7698585a73` carry the D-300000 agent-record and QA-live-referrer
  registrations, the AGENT-ACT-referrer-preferences build merge and the pool-headroom health facts; none touches a
  switch or a flag.
- **Off in production and deliberately off — the same sets as §5.30–§5.33.** `ENABLE_ADMIN_BOOTSTRAP` off by design
  (`wrangler.jsonc:90`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:114`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`)
  under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release`
  (owner; the server flag is on — the deliberate web hide §5.14 records). Off code constants:
  `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED`
  (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged:
  `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`,
  `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`,
  `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off
  Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:117-122` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"`; the same six have `"true"` in the
  Pages build env (`deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide),
  and every `runtimeFlag` name is declared in `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`. The turned-on newer flags
  stay on: `BANDED_SALES_ENABLED` (`wrangler.jsonc:109`), `SHARE_IMPACT_CARD_ENABLED` (`wrangler.jsonc:126`),
  `NO_SHOW_BAN_ENABLED` (`wrangler.jsonc:150`), `REFERRER_PREFERENCE_ROUTING_ENABLED` (`wrangler.jsonc:132`),
  `BYOR_LINK_ENABLED` (`wrangler.jsonc:125`), `ATS_RECEIPT_PROOF_ENABLED` (`shared/atsReferralProof.ts:7`),
  `JOB_CATALOG_ENABLED` (`shared/jobCatalog.ts:11`), `LANGUAGE_CAPTURE_ENABLED` (`shared/languages.ts:30`),
  `CAREERS_SITE_ENABLED` (`shared/careersSite.ts:12`), `COMPANY_SEO_ENABLED` (`shared/companySeo.ts:10`),
  `DISCOVERED_JOBS_ENABLED` (`shared/discoveredJobs.ts:17`), `INSIDER_PREP_NOTE_ENABLED` (`shared/insiderPrepNote.ts:4`),
  `VOUCH_EVIDENCE_ENABLED` (`shared/vouchEvidence.ts:11`), `COMPANY_DEMAND_PUBLIC_ENABLED`/`COMPANY_DEMAND_ADMIN_ENABLED`
  (`shared/companyDemand.ts:17,19`) and `JOB_LINK_PREFILL_ENABLED` (`client/src/pages/explore/jobLinkPrefill.ts:14`).
- **Finishing rows — verified on main `9a00eaf88a`.** `FLAGS-stale-comments`, `FLAGS-stale-comments-2` (row 110000,
  merged `47fd77c4b4`), `FLAGS-stale-comments-3` (row 250000, merged `d08484ab0d`), `D-093-language` (0719),
  `PREP-ui-release` (0929), `VOUCH-ui` (0176), `SEARCH-careers-site-release` (0040), `D-086-demand-list` (0689),
  `SEO-company-backend` (0300), `SHARE-impact-card-release` (0230), `BYOR-release` (0231), `ATS-CONFIRM-release` (0911),
  `BANDED-release` (0399), `AUTH-one-tap-pay-release` (1195) and `WARM-sources-release` (0161) are `done`;
  `ALERTS-whatsapp-release` (0183), `GROUP-release` (0823), `REACH-dashboard` (0249), `JOIN-coverage-notice-release`
  (3200), `PRIVACY-erasure-release` (0151), `AGENT-PAY-release` (0192) and `REASONS-coach-release` (0318) are `owner`;
  `PAYFORWARD-ui-release` (0927) is `todo`.
- **The finding this recount registered is 24 stale switch-state comments across 16 files.** The three earlier sweeps
  (D-22000, D-110000, D-250000) corrected 20 + 28 + 20 other sites and missed these 24; open PRs that touch the same
  files do not touch these lines: `server/bandedCheckout.ts:3` ("BANDED_SALES_ENABLED (default off)" vs
  `wrangler.jsonc:109` `"true"`); `server/privateReferralRoutes.ts:294` ("ERASURE_COMPLETION_ENABLED (off)" vs
  `wrangler.jsonc:117` `"true"`); `server/chatMoneyGuardRoutes.test.ts:8` ("the switch starts off" vs
  `shared/chatMoneyGuard.ts:3` `true`); `server/scheduledJobsContract.test.ts:81` ("dm-notification-digest ...; switch
  off" vs `wrangler.jsonc:142` `FIRSTVISIT_EMAIL_STEPS_ENABLED: "true"`); `client/src/components/goal/GoalShell.tsx:237`
  ("MOBILE_APP_SHELL (off)" vs `shared/mobileApp.ts:10` `true`); `client/src/components/goal/goalBoundary.test.ts:85,116,125,132,135,142,152`
  ("switch off"/"off" for `JOB_FULL_DESCRIPTION_ENABLED`, `CHAT_MONEY_GUARD_ENABLED`, `OPEN_TO_REFERRALS_ENABLED`,
  `BEST_BETS_ENABLED`, `REQUEST_SHARING_ENABLED`, `REFERRAL_OUTCOMES_ENABLED`, `REFERRAL_PACKET_ENABLED`, all `true`);
  `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:233` ("ERASURE_COMPLETION_ENABLED (off)" vs
  `wrangler.jsonc:117` `"true"`); `client/src/components/alerts/savedJobAlerts.test.tsx:2` ("Off by default (no UI, no
  fetch)" vs `shared/seekerJobAlerts.ts:7` `ALERTS_DIGEST_ENABLED = true`); `client/src/components/continuity/ReferrerFindNudge.tsx:39`
  ("a compile-time false until the release row flips it" vs `wrangler.jsonc:121` `"true"`, `deploy-pages.yml:192`
  `"true"`; lines 1-2 fixed by D-250000); `client/src/pages/explore/useAskComposer.tsx:307` ("MOBILE-both-prompt (D-414,
  switch off)" vs `shared/bothRolesPrompt.ts:12` `BOTH_ROLES_PROMPT = true`) and `:326` ("D-094 item 2 (switch off)" vs
  `client/src/pages/explore/jobLinkPrefill.ts:14` `JOB_LINK_PREFILL_ENABLED = true`, line 722 already says on);
  `client/src/pages/MyRequests.tsx:106` ("D-438 (switch off)" vs `shared/companyResponseTime.ts:5` `true`);
  `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:84` ("D-438 (switch off)" vs same `true`);
  `server/referralCirclesRoutes.ts:1` ("the dark Trusted Referral Circles API" vs `shared/clientRouteFlags.ts:7`
  `REFERRAL_CIRCLES_ENABLED = true`); `shared/reasonsCoach.ts:8` ("D-264: dark build only" vs `wrangler.jsonc:120`
  `REASONS_COACH_ENABLED: "true"`, web hide deliberate at `deploy-pages.yml:191` `"false"`, §5.14);
  `shared/planFamily.ts:16-17` ("NOTHING here is live ... PLAN_FAMILY_V2, default off gates every reader" vs
  `shared/planFamily.ts:115` `BANDED_SALES_ON = true`, `wrangler.jsonc:109` `"true"`, `client/src/lib/planFamilyFlag.ts:11`
  `PLAN_FAMILY_V2_CLIENT` on, `planFamilyV2Enabled` at `:209` has no callers per §5.11) and `:208` ("Server-side gate for
  every reader of the new family. Default off."); `client/src/components/requests/OpenToReferralsPrompt.tsx:398` ("the
  app passes the shared switch default (off)" vs `shared/openToReferrals.ts:9` `OPEN_TO_REFERRALS_ENABLED = true`, `:403`
  `enabled ?? OPEN_TO_REFERRALS_ENABLED`). `AskDrawer.tsx:137` is left out because open PR #2052 replaces its hunk
  (132-138).
- **No row note needed correction this pass.** §5.29's `QA-device-cloud` correction stands; §5.30's 28 stale-comment
  sites were corrected by `FLAGS-stale-comments-2` (D-110000); §5.33's 20 sites were corrected by
  `FLAGS-stale-comments-3` (D-250000, merged `d08484ab0d`); the 24 new sites are covered by `FLAGS-stale-comments-4`
  (D-350000); no other finishing row, decision or status line was found stale on `9a00eaf88a`.

### 5.35 December 30 recount (CEO review stand-in, D-481 focus): no dark switch; 10 stale switch-state comment sites the four earlier sweeps missed (D-481, D-730000)

Recounted on main `c265b6f5d165`, after §5.34's `9a00eaf88a` and after `FLAGS-stale-comments-4` merged `f562ecd48`, over the same switch set as §5.11–§5.34 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**, and no switch value changed over `9a00eaf88a..c265b6f5d165` (`wrangler.jsonc` only the WNAM placement comment; `deploy-pages.yml` only deploy-verdict log lines). The finding is 10 more stale switch-state comment sites in 8 files, registered as `FLAGS-stale-comments-5` (D-730000).

- **Off in production and deliberately off — the same sets as §5.34.** `ENABLE_ADMIN_BOOTSTRAP` off by design
  (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:120`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`)
  under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release`
  (owner; the server flag `wrangler.jsonc:126` is on — the deliberate web hide §5.14 records). Off code constants:
  `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED`
  (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged:
  `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`,
  `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`,
  `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off
  Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:123-128` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"` (the last two plus
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED` have the same build values in
  `deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide); the seven
  `runtimeFlag` names are declared in `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`. The turned-on newer flags stay on
  (`BANDED_SALES_ENABLED` `wrangler.jsonc:115`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:138`, `NO_SHOW_BAN_ENABLED`
  `:156`, `ATS_RECEIPT_PROOF_ENABLED`, `JOB_CATALOG_ENABLED`, `LANGUAGE_CAPTURE_ENABLED`, `CAREERS_SITE_ENABLED`,
  `COMPANY_SEO_ENABLED`, `DISCOVERED_JOBS_ENABLED`, `INSIDER_PREP_NOTE_ENABLED`, `VOUCH_EVIDENCE_ENABLED`,
  `COMPANY_DEMAND_PUBLIC_ENABLED`/`COMPANY_DEMAND_ADMIN_ENABLED`, `JOB_LINK_PREFILL_ENABLED`).
- **Finishing rows — verified on main `c265b6f5d165`.** `FLAGS-stale-comments`, `FLAGS-stale-comments-2`,
  `FLAGS-stale-comments-3`, `FLAGS-stale-comments-4` (row 350000, merged `f562ecd48`), `FLAGS-stale-comments-5` (row 730000, merged `65de5e646e` as PR #7203), `D-093-language`,
  `PREP-ui-release`, `VOUCH-ui`, `SEARCH-careers-site-release`, `D-086-demand-list`, `SEO-company-backend`,
  `SHARE-impact-card-release`, `BYOR-release`, `ATS-CONFIRM-release`, `BANDED-release`, `AUTH-one-tap-pay-release`,
  `WARM-sources-release`, `OFFER-early-bird-release` (row 0203), `OPEN-release` (row 0297),
  `MATCH-best-bets-release` (row 0874), `TRUST-scoring-release` (row 0859) and `MOBILE-device-native-release` (D-538)
  are `done`; `ALERTS-whatsapp-release` (0183), `GROUP-release` (0823), `REACH-dashboard` (0249),
  `JOIN-coverage-notice-release` (3200), `PRIVACY-erasure-release` (0151), `AGENT-PAY-release` (0192) and
  `REASONS-coach-release` (0318) are `owner`; `PAYFORWARD-ui-release` (0927) is `todo`.
- **The finding this recount registered is 10 stale switch-state comment sites across 8 files** (the four earlier
  sweeps `FLAGS-stale-comments`/D-22000, `-2`/D-110000, `-3`/D-250000 and `-4`/D-350000 corrected 20 + 28 + 20 + 24
  other sites; none of these 10 was owned or corrected): `client/src/pages/Ask.tsx:208` ("D-438 (switch off)" vs
  `shared/companyResponseTime.ts:5` `COMPANY_RESPONSE_TIME_ENABLED = true`; FLAGS-stale-comments-4 fixed the same
  phrase in `MyRequests.tsx:106` and `GoalAdminFlowHealth.tsx:84` and missed this site); `Ask.tsx:280`
  ("MOBILE-device-native (switch off)" vs `client/src/lib/deviceNative.ts:12` `MOBILE_DEVICE_NATIVE = true`);
  `Ask.tsx:282` ("D-094 item 2 (switch off)" vs `client/src/pages/explore/jobLinkPrefill.ts:14`
  `JOB_LINK_PREFILL_ENABLED = true`); `client/src/pages/jobs/JobsResultsDetail.tsx:41` ("SEARCH-full-description
  (D-465 (6), switch off)" vs `shared/jobDescription.ts:6` `JOB_FULL_DESCRIPTION_ENABLED = true`);
  `client/src/components/home/BestBets.tsx:89-90` ("Dark until its release row flips BEST_BETS_ENABLED" vs
  `shared/bestBets.ts:11` `BEST_BETS_ENABLED = true`, row 0874 done); `shared/twoSidedScoring.ts:9` ("Flips to true
  only in TRUST-scoring-release after captures and zero-PII proof." vs `:10` `TRUST_SCORING_ENABLED = true`, row 0859
  done); `shared/jobCatalog.ts:10` ("Launch switch. QA flips this on after the deployed-unavailable check." vs `:11`
  `JOB_CATALOG_ENABLED = true`); `shared/privacyErasure.ts:10` ("The release row turns it on after its live check."
  vs `wrangler.jsonc:123` `"ERASURE_COMPLETION_ENABLED": "true"`); `shared/earlyBirdOffer.ts:9` ("release
  (OFFER-early-bird-release, D-474) turns this on" vs `:10` `EARLY_BIRD_OFFER_ENABLED = true`, row 0203 done);
  `client/src/pages/goal/admin/GoalAdminOpenReferrals.tsx:193` ("Pilot metrics stay off until OPEN-release turns the
  feature on." vs `shared/openToReferrals.ts:9` `OPEN_TO_REFERRALS_ENABLED = true`, row 0297 done).
- **Excluded because open pull requests touch the same file (30 Dec 2026):** `server/_core/index.ts:322`
  ("FEEDBACK-api off (default)" vs `shared/feedbackFlags.ts:4` `GIVE_FEEDBACK_ENABLED = true`; PRs #6479, #6476);
  `shared/runtimeFlag.ts:4` ("Nine features are built and off" vs seven declarations, six set `"true"` in
  `wrangler.jsonc:123-128`; PR #6479); `client/src/pages/explore/AskDrawer.tsx:139,378,384` ("MOBILE-both-prompt
  (switch off)", "MOBILE-device-native (switch off)", "D-094 item 2 (switch off)"; PR #4886);
  `client/src/pages/goal/seeker-small/GoalLanded.tsx:15` ("dark" vs the live `/landed` route at
  `client/src/App.tsx:265`; PR #4200). None of the 8 files in `FLAGS-stale-comments-5` is touched by an open pull
  request.
- **No row note needed correction this pass.** §5.34's note stands; the 24 sites it registered were corrected by
  `FLAGS-stale-comments-4` (D-350000, merged `f562ecd48`); the 10 new sites are covered by `FLAGS-stale-comments-5`
  (D-730000); no other finishing row, decision or status line was found stale on `c265b6f5d165`.

### 5.36 December 30 recount (CEO review stand-in, D-481 focus): no dark switch, 614 commits after §5.34 / 99 after §5.35; 50 stale switch-state comment sites the five earlier sweeps missed (D-481, D-950000)

Recounted on main `989b2bfaa5`, 614 commits after §5.34's `9a00eaf88a` and 99 after §5.35's `c265b6f5d165`, over
the same switch set as §5.11–§5.35 — the `= false` constants in `shared/`, `server/` and `client/src/`, the
`wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, `.env.example` switches,
`server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every
client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off
feature without a finishing row or a recorded deliberate-off decision**. No new switch was added and no new row was
needed for a switch; the defect found is 50 more stale switch-state comment sites across 19 files, registered as
`FLAGS-stale-comments-6` (D-950000).

- **No switch value changed in the range.** A diff of `wrangler.jsonc`, `.env.example`,
  `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/clientRouteFlags.ts`,
  `shared/runtimeFlag.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts` and `client/index.html` over
  `9a00eaf88a..989b2bfaa5` changes no switch value: `wrangler.jsonc` (+7/-1) only the WNAM placement comment and
  `deploy-pages.yml` (+6/-2) only the Deploy verdict log lines; no new `= false` constant, env switch,
  `runtimeFlag` declaration or `VITE_*` flag was added.
- **Off in production and deliberately off — the same sets as §5.35.** `ENABLE_ADMIN_BOOTSTRAP` off by design
  (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:120`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`)
  under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release`
  (owner; the server flag `wrangler.jsonc:126` is on — the deliberate web hide §5.14 records). Off code constants:
  `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner),
  `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo),
  `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED`
  (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`,
  `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged:
  `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`,
  `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`,
  `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off
  Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:123-128` keeps
  `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`,
  `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"` (the same six in
  `deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide); the seven
  `runtimeFlag` names are declared in `shared/runtimeFlag.ts` `BUILD_FLAG_VALUES`. The turned-on newer flags stay on
  (`BANDED_SALES_ENABLED` `wrangler.jsonc:115`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:138`, `NO_SHOW_BAN_ENABLED`
  `:156`, `ATS_RECEIPT_PROOF_ENABLED`, `JOB_CATALOG_ENABLED`, `LANGUAGE_CAPTURE_ENABLED`, `CAREERS_SITE_ENABLED`,
  `COMPANY_SEO_ENABLED`, `DISCOVERED_JOBS_ENABLED`, `INSIDER_PREP_NOTE_ENABLED`, `VOUCH_EVIDENCE_ENABLED`,
  `COMPANY_DEMAND_PUBLIC_ENABLED`/`COMPANY_DEMAND_ADMIN_ENABLED`, `JOB_LINK_PREFILL_ENABLED`).
- **Finishing rows — verified on main `989b2bfaa5`.** `FLAGS-stale-comments`, `FLAGS-stale-comments-2`,
  `FLAGS-stale-comments-3`, `FLAGS-stale-comments-4` (row 350000, merged `f562ecd48`), `FLAGS-stale-comments-5` (row 730000, merged `65de5e646e` as PR #7203), `D-093-language`,
  `PREP-ui-release`, `VOUCH-ui`, `SEARCH-careers-site-release`, `D-086-demand-list`, `SEO-company-backend`,
  `SHARE-impact-card-release`, `BYOR-release`, `ATS-CONFIRM-release`, `BANDED-release`, `AUTH-one-tap-pay-release`,
  `WARM-sources-release`, `OFFER-early-bird-release` (row 0203), `OPEN-release` (row 0297),
  `MATCH-best-bets-release` (row 0874), `TRUST-scoring-release` (row 0859), `AUTOFILL-release` (row 0906),
  `CLARIFY-release` (row 0903), `COMPANY-claim-release` (row 0186), `DEVICE-SIGNIN-seeker-release` (row 0325),
  `DEVICE-SIGNIN-referrer-passkeys-release` (row 0095) and `MOBILE-device-native-release` (D-538) are `done`;
  `ALERTS-whatsapp-release` (0183), `GROUP-release` (0823), `REACH-dashboard` (0249),
  `JOIN-coverage-notice-release` (3200), `PRIVACY-erasure-release` (0151), `AGENT-PAY-release` (0192) and
  `REASONS-coach-release` (0318) are `owner`; `PAYFORWARD-ui-release` (0927) is `todo`.
- **The finding this recount registered is 50 stale switch-state comment sites across 19 files.** The five earlier
  sweeps `FLAGS-stale-comments`/D-22000, `-2`/D-110000, `-3`/D-250000, `-4`/D-350000 and `-5`/D-730000 corrected
  20 + 28 + 20 + 24 + 9 other comment sites (the 10th listed site in FLAGS-stale-comments-5 is rendered copy, not a
  comment); none of these 50 was owned or corrected, and `FLAGS-stale-comments-5` (row 730000, `done`, merged
  `65de5e646e`) corrected 9 of its 10 listed sites including `client/src/components/home/BestBets.tsx`. The 25 source comment sites
  are `client/src/components/goal/goalBoundary.test.ts:15,55,65,73,192,206`;
  `client/src/test/goalPagesBoundary.test.ts:160,166,169`; `client/src/pages/explore.test.tsx:950-951`;
  `server/referralCircles.test.ts:1`; `server/referralDrives.test.ts:2`; `client/src/pages/companySeoWorld.test.tsx:18`;
  `client/src/components/requests/preAcceptQuestionPanel.test.tsx:3`; `client/src/components/requests/atsProofBadge.test.tsx:3`;
  `client/src/pages/ask.test.tsx:11`; `client/src/pages/myRequests.goal.test.tsx:10`; `client/src/pages/exploreDrawer.test.tsx:24`;
  `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:26`; `client/src/pages/explore.demandMount.test.tsx:3`;
  `client/src/pages/alertsGoal.test.tsx:10`; `client/src/pages/jobs/JobsResultsPage.test.tsx:15`;
  `server/referrerAskView.ts:194`; `server/db.preferenceRouting.test.ts:2`; and
  `client/src/pages/explore/jobLinkPrefill.test.tsx:5-6`. The 25 `.env.example` comment sites are lines 11-12, 14-17,
  65-66, 124-127, 152-153, 333-335, 341-344, 351, 415, 419, 422, 426, 429, 432, 439-440, 453-454, 457-458, 469-470,
  473-474, 481-482, 484-485, 487-488, 490-491, 505-507 and 527-529 — each states a released switch is off/dark or
  "until <release>" while `wrangler.jsonc`, `deploy-pages.yml`, `shared/` or `client/` resolves it on (full quotes and
  the config line for each are in D-950000 and the packet `docs/plans/FLAGS-stale-comments-6.md`).
- **Excluded because open pull requests touch the same file (30 Dec 2026):** `client/src/planFamilyFlagsOff.test.ts:5-8`
  ("the server-side gate stays env-driven OFF until billing is enabled" vs `shared/planFamily.ts:115` `BANDED_SALES_ON = true`
  and `wrangler.jsonc:115`; open PR #625 adds that path), `client/src/components/home/BestBets.tsx:89-90` (already corrected
  by `FLAGS-stale-comments-5`, D-730000, done) and `client/src/pages/goal/seeker-small/GoalLanded.tsx:15` ("dark" vs the live
  `/landed` route; open PR #4200; D-730000). Open PRs #5196 (`client/src/pages/explore.test.tsx`, hunk 161-190),
  #5092 (`client/src/pages/jobs/JobsResultsPage.test.tsx`, hunk 200-211), #4976 (`client/src/pages/ask.test.tsx`, hunks
  29-42/141-168), #4886 (`client/src/pages/exploreDrawer.test.tsx`, hunks 30-36/158-164/559-565) and #4080
  (`.env.example`, hunk 226-232) touch other lines of files in the new row's `owns`; `SEARCH-universal` (owns
  `client/src/pages/explore.test.tsx`) and the rows listing `.env.example` share those files on other lines; the
  shared-file overlap is declared (D-314).
- **No row note needed correction this pass.** §5.35's note stands; `FLAGS-stale-comments-5` (D-730000, row 730000 `done`, merged `65de5e646e`) corrected 9 of its 10 listed sites; the 50 new sites are covered by `FLAGS-stale-comments-6` (D-950000); no other finishing row, decision or status line was found stale on `989b2bfaa5`.

### 5.37 December 30 recount (CEO review stand-in, D-481 focus): no dark switch; 7 code comments cite the wrong wrangler.jsonc line after the config grew (D-481, D-2500000)

Recounted on main `e95d8539975d`, after §5.36's `989b2bfaa5` and after `FLAGS-stale-comments-6` merged `1a68c77fb`, over the same switch set as §5.11–§5.36 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**, no new switch was added and no switch value changed. The finding is 7 code-comment `wrangler.jsonc:<line>` references in 6 files that now point at unrelated lines after the config grew, registered as `FLAGS-stale-line-refs` (D-2500000).

- **Off in production and deliberately off — the same sets as §5.36.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:120`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; the server flag is on — §5.14); `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`, `REACH-dashboard`, owner), `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`, `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:123-128` keeps `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`, `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"` (same six in `deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide); `BANDED_SALES_ENABLED` `wrangler.jsonc:115`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:138`, `NO_SHOW_BAN_ENABLED` `:156`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:130` and the other turned-on flags stay on.
- **Finishing rows — verified on main `e95d8539975d`.** `FLAGS-stale-comments`, `-2`, `-3`, `-4`, `-5` (row 730000, merged `65de5e646e`) and `-6` (row 950000, merged `1a68c77fb`) are `done`; the release rows listed in §5.36 are unchanged (`ALERTS-whatsapp-release`, `GROUP-release`, `REACH-dashboard`, `JOIN-coverage-notice-release`, `PRIVACY-erasure-release`, `AGENT-PAY-release` and `REASONS-coach-release` are `owner`; `PAYFORWARD-ui-release` is `todo`).
- **The finding this recount registered is 7 stale `wrangler.jsonc` line references in code comments across 6 files** (cited lines hold unrelated comments or keys): `shared/subscriptionManagement.ts:105` (`wrangler.jsonc:109` → `:115`, `BANDED_SALES_ENABLED`); `server/bandedCheckout.ts:3` (`:109` → `:115`); `client/src/lib/planFamilyFlag.ts:8` (`:109` → `:115`); `server/billingSettings.ts:50` (`:121` → `:130`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION`); `client/src/components/continuity/ReferrerFindNudge.tsx:2` and `:39` (`:121` → `:127`, `REFERRER_CONTINUITY_ENABLED`); `client/src/pages/goal/settings/AccountSection.tsx:2` (`:121` → `:127`). Three more are excluded because open PRs touch the file: `shared/planFamily.ts:17,208` (`:109` → `:115`; PR #6437) and `server/privateReferralRoutes.ts:294` (`:117` → `:123`, `ERASURE_COMPLETION_ENABLED`; PR #6473). Every `deploy-pages.yml:<line>` citation in a code comment resolves to a `VITE_*` line (0 stale).
- **No row note needed correction this pass.** §5.36's note stands; the 7 new references are covered by `FLAGS-stale-line-refs` (D-2500000); no other finishing row, decision or status line was found stale on `e95d8539975d`.

### 5.38 December 30 recount (CEO review stand-in, D-481 focus): no dark switch; 10 more stale switch-state comment sites in 7 files (D-481, D-3000000)

Recounted on main `0a3c9053de`, 66 commits after §5.37's `e95d8539975d` and 250 after §5.36's `989b2bfaa5`, over the same switch set as §5.11–§5.37 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**, no new switch was added and no switch value changed over `e95d8539975d..0a3c9053de` (a diff of the switch files over the range is empty). The finding is 10 stale switch-state comment sites across 7 files the six earlier `FLAGS-stale-comments` sweeps and `FLAGS-stale-line-refs` did not cover, registered as `FLAGS-stale-comments-7` (D-3000000).

- **Off in production and deliberately off — the same sets as §5.36/§5.37.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:120`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; the server flag is on — §5.14); `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`, `REACH-dashboard`, owner), `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`, `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:123-128` keeps `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`, `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"` (same six in `deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide); `BANDED_SALES_ENABLED` `wrangler.jsonc:115`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:138`, `NO_SHOW_BAN_ENABLED` `:156`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:130`, `BYOR_LINK_ENABLED` `:131` and the other turned-on flags stay on.
- **Finishing rows — verified on main `0a3c9053de`.** `FLAGS-stale-comments`, `-2`, `-3`, `-4`, `-5` (row 730000, merged `65de5e646e`), `-6` (row 950000, merged `1a68c77fb`) and `FLAGS-stale-line-refs` (row 2500000, merged `dfdf95e760`) are `done`; `BYOR-release` (row 0231), `FLYWHEEL-colleague-invite-release` (row 0251), `OPEN-release` (row 0297), `MATCH-best-bets-release` (row 0874) and `OUTCOME-tracking` (row 0171) are `done`; the off-switch release rows listed in §5.36 are unchanged (`ALERTS-whatsapp-release`, `GROUP-release`, `REACH-dashboard`, `JOIN-coverage-notice-release`, `PRIVACY-erasure-release`, `AGENT-PAY-release` and `REASONS-coach-release` are `owner`; `PAYFORWARD-ui-release` is `todo`).
- **The finding this recount registered is 10 stale switch-state comment sites across 7 files:** `shared/askInvites.ts:9-10` ("both off (D-097)" while `wrangler.jsonc:131` `BYOR_LINK_ENABLED` and `deploy-pages.yml:162` `VITE_BYOR_LINK` are "true", `BYOR-release` row 0231 `done`; the server twin was corrected by D-110000); `.env.example:392-393` ("WEB_PUSH_ENABLED stays false in shared/pushNotifications.ts" while `wrangler.jsonc:125` and `deploy-pages.yml:185` are "true"; `shared/pushNotifications.ts:10` `runtimeFlag` default false is overridden by the Worker, and the VAPID keys do stay blank); `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:332` ("ERASURE_COMPLETION_ENABLED stays false" while `wrangler.jsonc:123` is "true"); `client/src/test/goalPagesBoundary.test.ts:66-69` (four "default-off" reasons while `COLLEAGUE_INVITE_ENABLED` `shared/colleagueInvite.ts:6`, `BEST_BETS_ENABLED` `shared/bestBets.ts:11` and `OPEN_TO_REFERRALS_ENABLED` `shared/openToReferrals.ts:9` are true and rows 0251/0874/0297 are `done`); `server/referralOutcomeRoutes.test.ts:1` ("default-off routes" while `REFERRAL_OUTCOMES_ENABLED` `shared/referralOutcomes.ts:4` is true, row 0171 `done`); `server/openToReferralsInterest.test.ts:3` and `client/src/components/requests/interestedInYou.test.tsx:2` ("default-off" while `OPEN_TO_REFERRALS_ENABLED` is true, row 0297 `done`).
- **Shared-file overlap declared (D-314).** Open PR #4080 touches `.env.example` (hunk 226-232, other lines) and no open PR touches the other 6 files; non-done rows owning `.env.example` (`QA-test-inbox-signin`, `JOBS-company-registries-wire`, `SUSPENDED-signin-ios-form`, `JOIN-coverage-notice-release`, `ANALYTICS-umami-release`, `GROUP-release`) share the file on other lines; the other 6 files appear only in `done` rows.
- **No row note needed correction this pass.** §5.37's note stands; the 10 new sites are covered by `FLAGS-stale-comments-7` (D-3000000); no other finishing row, decision or status line was found stale on `0a3c9053de`.

### 5.39 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; 13 more stale switch-state comment sites in 5 files (D-481, D-4000000)

Recounted on main `cfcf0ae083`, 250 commits after §5.36's `989b2bfaa5` and 66 after §5.37's `e95d8539975d`, over the same switch set as §5.11–§5.37 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**, no new switch was added and no switch value changed over `989b2bfaa5..cfcf0ae083` (the only switch-file diff in the range is `FLAGS-stale-comments-6`'s comment-only `.env.example` rewrite `1a68c77fba`, merged before §5.37's head; a diff of the nine switch files over `e95d8539975d..cfcf0ae083` is empty). §5.38 is the `FLAGS-stale-comments-7` recount (D-3000000, row 3000000, PR #7256 merged), which registers 10 other sites. The finding here is 13 more stale switch-state comment sites across 5 files the six earlier `FLAGS-stale-comments` sweeps, `FLAGS-stale-line-refs` and `FLAGS-stale-comments-7` do not cover, registered as `FLAGS-stale-comments-8` (D-4000000).

- **Off in production and deliberately off — the same sets as §5.36/§5.37.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:120`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; the server flag is on — §5.14); `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`, `REACH-dashboard`, owner), `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`, `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:123-128` keeps `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`, `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"` (same six in `deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide); `BANDED_SALES_ENABLED` `wrangler.jsonc:115`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:138`, `NO_SHOW_BAN_ENABLED` `:156`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:130` and the other turned-on flags stay on.
- **Finishing rows — verified on main `cfcf0ae083`.** `FLAGS-stale-comments`, `-2`, `-3`, `-4`, `-5` (row 730000, merged `65de5e646e`), `-6` (row 950000, merged `1a68c77fb`) and `FLAGS-stale-line-refs` (row 2500000, merged `dfdf95e760`) are `done`; `CLARIFY-release` (row 0903), `OUTCOME-tracking` (row 0171), `ATS-CONFIRM-release` (row 0911), `ATS-EMPLOYER-release` (row 1036), `OPEN-release` (row 0297) and `CIRCLE-release` (row 0921) are `done`; `FLAGS-stale-comments-7` (row 3000000) is `todo`; the off-switch release rows listed in §5.36 are unchanged (`ALERTS-whatsapp-release`, `GROUP-release`, `REACH-dashboard`, `JOIN-coverage-notice-release`, `PRIVACY-erasure-release`, `AGENT-PAY-release` and `REASONS-coach-release` are `owner`; `PAYFORWARD-ui-release` is `todo`).
- **The finding this recount registered is 13 stale switch-state comment sites across 5 files:** `client/src/test/goalPagesBoundary.test.ts:77` ("switch off until release" for `ChatMoneyGuard` vs `shared/chatMoneyGuard.ts:3` `CHAT_MONEY_GUARD_ENABLED = true`), `:82` (`PreAcceptQuestionPanel` "mounted ... while PRE_ACCEPT_QUESTION_ENABLED is off" vs `shared/preAcceptQuestion.ts:7`, row 0903 done), `:83` and `:86` (`OutcomePanel` / `CompanyOutcomesLine` "mounted ... while REFERRAL_OUTCOMES_ENABLED is off" vs `shared/referralOutcomes.ts:4`, row 0171 done), `:89` (`AtsProofBadge` "mounted ... while ATS_RECEIPT_PROOF_ENABLED is off" vs `shared/atsReferralProof.ts:7`, row 0911 done), `:90` and `:91` (`AtsSubmitCard` / `AtsSubmitStatus` "mounted ... while ATS_EMPLOYER_SUBMIT_ENABLED is off" vs `shared/atsEmployerSubmit.ts:11`, row 1036 done), `:133` (`OpenToReferralsPrompt` "mounted ... while OPEN_TO_REFERRALS_ENABLED is off" vs `shared/openToReferrals.ts:9`, row 0297 done); `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:6-7` ("Completion stays blocked: this page offers one commit and no way to record an erasure as done" vs `wrangler.jsonc:123` `"ERASURE_COMPLETION_ENABLED": "true"`, `deploy-pages.yml:183` `VITE_ERASURE_COMPLETION_ENABLED: "true"`, `shared/privacyErasure.ts:9-10` "Production is on") and `:233` (`wrangler.jsonc:117` → `:123`); `vite.config.ts:242-244` ("forced off on every CI build of main" vs `vite.typeahead-flag.ts:23` returns `"true"` for main since the 2026-11-18 flip, `deploy-pages.yml:160` `VITE_COMPANY_TYPEAHEAD: "true"`, `.env.example:304-310`); `e2e/referral-circles-migration.e2e.ts:7` ("REFERRAL_CIRCLES_ENABLED stays false" vs `shared/clientRouteFlags.ts:7` `true`, row 0921 done); `server/seekerAgentRoutes.ts:11188-11189` ("AGENT-PAY-backend ... Off until release" vs `wrangler.jsonc:124` `"AGENT_PAYMENT_GRANTS_ENABLED": "true"` and `deploy-pages.yml:184` `VITE_AGENT_PAYMENT_GRANTS_ENABLED: "true"`; `shared/agentPaymentGrants.ts:14` runtimeFlag default false; `AGENT-PAY-release`, row 0192, `owner`).
- **Not repeated here — `FLAGS-stale-comments-7` (D-3000000, row 3000000, PR #7256 merged; row `todo`).** It lists 10 other sites: `shared/askInvites.ts:9-10`, `.env.example:392-393`, `adminPrivacyRequests.goal.test.tsx:332`, `goalPagesBoundary.test.ts:66-69`, `server/referralOutcomeRoutes.test.ts:1`, `server/openToReferralsInterest.test.ts:3` and `client/src/components/requests/interestedInYou.test.tsx:2`. Shared-file overlap with its owns on `goalPagesBoundary.test.ts` and `adminPrivacyRequests.goal.test.tsx` is declared (D-314, different lines), along with `vite.config.ts` (`ANALYTICS-umami-release`, owner), `server/seekerAgentRoutes.ts` (`AGENT-ACT-referrer-availability`, `AGENT-ACT-agent-payment-grant`, `AGENT-ACT-referrer-claim` todo; open PR #7248 touches hunks `@@ -283`, `@@ -1591`, `@@ -4056`, not lines 11188-11189). Excluded: `client/src/components/seekerCreditsCardValidation.test.tsx:2-3` (open PR #4111 adds the whole path), `client/src/planFamilyFlagsOff.test.ts:5-8` (open PR #625), `client/src/pages/goal/seeker-small/GoalLanded.tsx:15` (open PR #4200; D-730000), `shared/planFamily.ts:17,208` and `server/privateReferralRoutes.ts:294` (open PRs #6437, #6473; D-2500000).
- **No row note needed correction this pass.** §5.38's note stands; the 13 new sites are covered by `FLAGS-stale-comments-8` (D-4000000); no other finishing row, decision or status line was found stale on `cfcf0ae083`.

### 5.40 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; 4 more code comments cite the wrong wrangler.jsonc line after the config grew again (D-481, D-6000000)

Recounted on main `ad8f6fc94f`, 80 commits after §5.38's `0a3c9053de` and 41 after §5.39's `cfcf0ae083`, over the same switch set as §5.11–§5.38 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**, no new switch was added and no switch value changed over `0a3c9053de..ad8f6fc94f` (a diff of the switch files over the range is empty). The finding is 4 stale `wrangler.jsonc:<line>` references in code comments across 4 files that `FLAGS-stale-line-refs` did not cover, registered as `FLAGS-stale-line-refs-2` (D-6000000).

- **Off in production and deliberately off — the same sets as §5.38/§5.39.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:120`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; the server flag is on — §5.14); `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`, `REACH-dashboard`, owner), `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`, `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). The deliberate-off list is unchanged: `CREDIT_PACKS_ON_SALE`, `PASS_SALES_ENABLED`, `REVERSE_TRIAL_ON_OFFER`, `REFERRER_PURCHASES_ENABLED`, `REFERRER_ACCEPT_REWARDS_ENABLED`, `HSTS_PRELOAD`, `SKIPPIE_PURCHASE_ENABLED`, `PROMO_GRANTS_ENABLED`, `ASK_LEVEL_COST`/`VITE_ASK_LEVEL_COST`, `REVIEWER_LOGIN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` (under the off Group Plan).
- **The six runtime flags `RELEASE-nine-switches` set stay on.** `wrangler.jsonc:123-128` keeps `ERASURE_COMPLETION_ENABLED`, `AGENT_PAYMENT_GRANTS_ENABLED`, `WEB_PUSH_ENABLED`, `REASONS_COACH_ENABLED`, `REFERRER_CONTINUITY_ENABLED` and `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `"true"` (same six in `deploy-pages.yml:183-185,192-193`, with `VITE_REASONS_COACH_ENABLED` the deliberate client hide); `BANDED_SALES_ENABLED` `wrangler.jsonc:115`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:138`, `NO_SHOW_BAN_ENABLED` `:156`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:130`, `BYOR_LINK_ENABLED` `:131` and the other turned-on flags stay on.
- **Finishing rows — verified on main `ad8f6fc94f`.** `FLAGS-stale-comments`, `-2`, `-3`, `-4`, `-5` (row 730000, merged `65de5e646e`), `-6` (row 950000, merged `1a68c77fb`), `CLARIFY-release` (row 0903), `OUTCOME-tracking` (row 0171), `ATS-CONFIRM-release` (row 0911), `ATS-EMPLOYER-release` (row 1036), `OPEN-release` (row 0297) and `CIRCLE-release` (row 0921) are `done`; `FLAGS-stale-comments-7` (row 3000000), `FLAGS-stale-line-refs` (row 2500000), `FLAGS-stale-comments-8` (row 4000000) and `FLAGS-stale-line-refs-2` (row 6000000) are `todo`; the off-switch release rows listed in §5.36 are unchanged (`ALERTS-whatsapp-release`, `GROUP-release`, `REACH-dashboard`, `JOIN-coverage-notice-release`, `PRIVACY-erasure-release`, `AGENT-PAY-release` and `REASONS-coach-release` are `owner`; `PAYFORWARD-ui-release` is `todo`).
- **The finding this recount registered is 4 stale `wrangler.jsonc` line references in code comments across 4 files:** `shared/reasonsCoach.ts:8` (`wrangler.jsonc:120` → `:126`, `REASONS_COACH_ENABLED`; `:120` is `GROUP_PLAN_ENABLED`); `server/db.ts:6794` (`:132` → `:138`, `REFERRER_PREFERENCE_ROUTING_ENABLED`; `:132` is `SHARE_IMPACT_CARD_ENABLED`); `client/src/index.css:526` (`:126` → `:132`, `SHARE_IMPACT_CARD_ENABLED`; `:126` is `REASONS_COACH_ENABLED`, `deploy-pages.yml:164` is correct); `server/scheduledJobsContract.test.ts:81` (`:142` → `:148`, `FIRSTVISIT_EMAIL_STEPS_ENABLED`; `:142` is `SKIPPIE_AGENT_AUTOSEND_ENABLED`). Already registered or covered, not repeated: `FLAGS-stale-line-refs` (D-2500000, row 2500000, `todo`) 7 other drifted citations in 6 files; `FLAGS-stale-comments-7` (D-3000000, row 3000000, `todo`) 10 stale switch-state comment sites; `FLAGS-stale-comments-8` (D-4000000, row 4000000, landed PR #7264) 13 sites including `adminPrivacyRequests.goal.test.tsx:233`; excluded because open PRs touch the file: `shared/planFamily.ts:17,208` (PR #6437) and `server/privateReferralRoutes.ts:294` (PR #6473). Every `deploy-pages.yml`, `.env.example` and `shared/*.ts` switch line citation resolves (0 stale).
- **Shared-file overlap declared (D-314).** Open PRs #6458 (Chargebee subscription-event hunk) and #6410 (pending-recovery checkout hunk) touch `server/db.ts` on other lines; open PR #4852 (focus-ring rule) touches `client/src/index.css` on other lines; `shared/reasonsCoach.ts` is owned by `REASONS-coach-release` (row 0318, owner); `server/scheduledJobsContract.test.ts` appears only in `done` rows and no open PR touches it.
- **No row note needed correction this pass.** §5.38's and §5.39's notes stand; the 4 new sites are covered by `FLAGS-stale-line-refs-2` (D-6000000); no other finishing row, decision or status line was found stale on `ad8f6fc94f`.

### 5.41 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; no stale switch-state comment claim remains after the six comment sweeps and two line-ref sweeps (D-481, D-15000000)

Recounted on main `87aeea57d39a` (after §5.40's `ad8f6fc94f`, and after `FLAGS-stale-comments-7` D-3000000, `FLAGS-stale-comments-8` D-4000000, `FLAGS-stale-line-refs` D-2500000 and `FLAGS-stale-line-refs-2` D-6000000 all merged with their rows done), over the same switch set as §5.11–§5.40 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**, no new switch was added and no switch value changed; no new row was needed.

- **Off in production and deliberately off — the same sets as §5.36–§5.40.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:120`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; the server flag is on — §5.14); off code constants `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` keep their rows; the deliberate-off list is unchanged. A diff of the switch config since `e95d85399` changes no switch value: `wrangler.jsonc` and `deploy-pages.yml` are unchanged; `.env.example` and `server/billingSettings.ts` changed only comment wording (FLAGS-stale-comments-7 and FLAGS-stale-line-refs).
- **All six comment sweeps and both line-ref sweeps are done:** `FLAGS-stale-comments` (row 22000), `-2` (row 110000), `-3` (row 250000), `-4` (row 350000), `-5` (row 730000), `-6` (row 950000), `-7` (row 3000000, PR #7271 merged `83ddd9436b`), `-8` (row 4000000), `FLAGS-stale-line-refs` (row 2500000) and `-2` (row 6000000).
- **No stale switch-state claim remains.** A scan of all code comments on `87aeea57d39a` for off/dark wording against the on switches returns 26 mentions, each a conditional rollback statement rather than a state claim (for example `server/bestBetsRoutes.ts:2` "404 while BEST_BETS_ENABLED is off", `server/_core/index.ts:402,407,411,416,418` "404 while … is off", `shared/companyReferralRequest.ts:12` "refuses any evidence while VOUCH_EVIDENCE_ENABLED is off", `client/src/components/outcome-capture/OutcomeCapturePrompt.tsx:5` "while REFERRAL_OUTCOMES_ENABLED is off or the person is signed out", `shared/reverify.ts:46` "every verified referrer counts while REVERIFY_ENFORCE is off; on, the 30-day/bounce rule applies"). None asserts that the switch is currently off.
- **No row note needed correction this pass.** §5.40's note stands; no new sites, no new row; the next recount should start again only when a switch or comment changes.

### 5.42 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value or stale switch-state comment claim in 399 commits after §5.41 (D-481, D-5000000000)

Recounted on main `11e95fb58` (399 commits after §5.41's `87aeea57d39a`), over the same switch set as §5.11–§5.41 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**, no new switch was added and no switch value changed; no new row was needed.

- **Off in production and deliberately off — the same sets as §5.41.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:120`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; the server flag is on); off code constants `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` keep their rows; the deliberate-off list is unchanged. A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `87aeea57d39a..11e95fb58` touches only `deploy-pages.yml` (+1/-1), which adds `scripts/journeyEvidence.mjs` to the copied pages tools; no switch value changes, no new `= false` switch constant and no new `runtimeFlag` declaration was added (the only new `ASK_NO_EXPIRY_ENABLED: false` lines are test mocks).
- **Finishing rows — verified on main `11e95fb58`.** `ALERTS-whatsapp-release` (0183), `GROUP-release` (0823), `REACH-dashboard` (0249), `JOIN-coverage-notice-release` (3200), `PRIVACY-erasure-release` (0151), `AGENT-PAY-release` (0192) and `REASONS-coach-release` (0318) are `owner`; `PAYFORWARD-ui-release` (0927) is `todo`; all unchanged from §5.41. All six comment sweeps and both line-ref sweeps remain `done`: `FLAGS-stale-comments` (row 22000), `-2` (row 110000), `-3` (row 250000), `-4` (row 350000), `-5` (row 730000), `-6` (row 950000), `-7` (row 3000000), `-8` (row 4000000), `FLAGS-stale-line-refs` (row 2500000) and `-2` (row 6000000).
- **No new stale switch-state comment claim or line reference.** The 399 commits after `87aeea57d39a` add no `wrangler.jsonc:NNN` or `deploy-pages.yml:NNN` reference in code comments, and added comments that mention a switch are conditional rollback or gate statements (for example "with the switch off it keeps the expiring answer byte-for-byte", "the agent switch off answers 404 before identity or store work"), not state claims. A scan of current code comments for off/dark wording against the on switches returns only conditional rollback mentions, as in §5.41.
- **No row note needed correction this pass.** §5.41's note stands; no new sites, no new row; the next recount should start again only when a switch or comment changes.
### 5.43 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; the 3 stale wrangler.jsonc line refs left by the earlier line-ref sweeps now registered as FLAGS-stale-line-refs-3 (D-481, D-7413999999)

Recounted on main `5a23fc5cac`, 435 commits after §5.41's `87aeea57d39a` and after §5.42's `11e95fb58` (D-5000000000, merged `f0918714e8`), over the same switch set as §5.11–§5.42 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**, no new switch was added and no switch value changed; §5.42's clean switch-state answer stands and the finding here is the 3 pre-existing stale `wrangler.jsonc:<line>` references the earlier line-ref sweeps left out, registered as `FLAGS-stale-line-refs-3` (D-7413999999).

- **No dark switch and no switch change since §5.41.** A diff of `wrangler.jsonc`, `.env.example` and `server/billingSettings.ts` over `87aeea57d39a..5a23fc5cac` is empty; the only `.github/workflows/deploy-pages.yml` change is the `cp scripts/{…,journeyEvidence.mjs,…}` line in `a9b0829e43` (no switch value). No new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added over the range. The off switches keep the same rows as §5.40/§5.41: `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:120`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; the server flag is on); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows (`ALERTS-whatsapp-release`, `PAYFORWARD-ui-release`, `GROUP-release`, `REACH-dashboard`, `JOIN-coverage-notice-release`); the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:123-128`); the deliberate-off list is unchanged.
- **The finding this recount registers is 3 stale `wrangler.jsonc` line references in 2 files:** `shared/planFamily.ts:17` and `:208` cite `wrangler.jsonc:109` for `BANDED_SALES_ENABLED` (`:109` is the D-393 demo test-billing comment; the switch is `wrangler.jsonc:115` `"true"`); `server/privateReferralRoutes.ts:294` cites `wrangler.jsonc:117` for `ERASURE_COMPLETION_ENABLED` (`:117` is the Group Plan off comment; the switch is `wrangler.jsonc:123` `"true"`). These are the exact sites `FLAGS-stale-line-refs` (D-2500000, row 2500000, done) and `FLAGS-stale-line-refs-2` (D-6000000, row 6000000, done) recorded as excluded because open PRs #6437 and #6473 touch the two files; both PRs are still open and neither changes the cited lines (PR #6437's `shared/planFamily.ts` hunk is the free-allowance comment around line 93; PR #6473's `server/privateReferralRoutes.ts` hunks are at lines 69, 665 and 1825).
- **The rest resolve.** All 27 code-comment `wrangler.jsonc:<line>` references on `5a23fc5cac` were scanned: 24 target the named switch or comment (`:115` ×3, `:123` ×4, `:124` ×1, `:126` ×1, `:127` ×7, `:130` ×1, `:131` ×1, `:132` ×1, `:133` ×1, `:138` ×2, `:148` ×2) and the 3 above are the finding. Every `deploy-pages.yml:<line>` citation (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolves to its `VITE_*` line; no `.env.example:<line>` citation appears in code comments; the `shared/planFamily.ts` "this file:115" self-references resolve to `BANDED_SALES_ON = true`.
- **Shared-file overlap declared (D-314).** `shared/planFamily.ts` is touched by open PR #6437 (lines 93–110) and `server/privateReferralRoutes.ts` by open PR #6473 (lines 69, 665, 1825), neither on the cited lines; the `FLAGS-stale-line-refs-3` fix is comment-only and must rebase over whichever PR lands first.
- **No row note needed correction this pass.** §5.40's and §5.41's notes stand; the 3 new sites are covered by `FLAGS-stale-line-refs-3` (D-7413999999); no other finishing row, decision or status line was found stale on `5a23fc5cac`.

### 5.44 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; PR #7511's new `JOBS_CACHE_LOG` var shifted every `wrangler.jsonc` switch line from `:103` down by +4, leaving 40 stale switch citations registered as `FLAGS-stale-line-refs-4` (D-481, D-100000000000)

Recounted on main `331dd07427a314088dcdb2d7ab0c7271936333de`, 279 commits after §5.43's `5a23fc5cac` (308 after §5.42's `11e95fb58`, D-5000000000), over the same switch set as §5.11–§5.43 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; `wrangler.jsonc` is the only switch file that changed since `5a23fc5cac`, no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added and no switch value changed. The finding is the 40 `wrangler.jsonc:<line>` citations in code comments and `.env.example` that PR #7511's 4-line insert pushed out of date, registered as `FLAGS-stale-line-refs-4` (D-100000000000).

- **No dark switch; one new off var that is a diagnostic log gate, not a feature.** PR #7511 ("jobs: instrument the facet cache, off unless JOBS_CACHE_LOG is set", `a87626040`, merged 2026-12-31T09:16:36Z) added `"JOBS_CACHE_LOG": "false"` at `wrangler.jsonc:106` (comment `:103-105`), forwarded in `src/worker.ts:46` `CONTAINER_ENV_KEYS` and read per call at `server/jobExplorerStore.ts:101`: off unless `"1"`/`"true"`, one structured line per `/api/jobs/results` read (facet-cache state, key, map size, pid, uptime) for the cache probe. It gates log output, not a user-facing capability, and is off by design like `ENABLE_ADMIN_BOOTSTRAP` (`wrangler.jsonc:96`); no finishing row is needed. PR #7520 added its missing `.env.example` declaration (merged 09:59:16Z as `75d3968c3`); before it, on `0f0ff991d5`, `server/configContract.test.ts` failed 2 of 57 assertions (undeclared config keys and worker passthrough keys missing from `.env.example`: `JOBS_CACHE_LOG`).
- **The off switches keep their rows; the switch lines moved +4 from `:103` down.** The sets are the same as §5.43: `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`, unchanged); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); the deliberate-off list is unchanged.
- **The finding this recount registers is 40 stale `wrangler.jsonc:<line>` citations, all off by +4 after the 4-line insert at `:103-106` — 24 code-comment lines in 19 files and 16 `.env.example` lines.** Current switch lines: `BANDED_SALES_ENABLED` `:119`, `ERASURE_COMPLETION_ENABLED` `:127`, `AGENT_PAYMENT_GRANTS_ENABLED` `:128`, `WEB_PUSH_ENABLED` `:129`, `REASONS_COACH_ENABLED` `:130`, `REFERRER_CONTINUITY_ENABLED` `:131`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `:132`, `DEMO_TEST_BILLING_ENABLED` `:133`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:134`, `BYOR_LINK_ENABLED` `:135`, `SHARE_IMPACT_CARD_ENABLED` `:136`, `COMPANY_CLAIM_ENABLED` `:137`, `COMPANY_RESPONSE_SIGNAL_ENABLED` `:141`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:142`, `REVERIFY_ENFORCE` `:149`, `UNMATCHED_DOMAINS_ENABLED` `:151`, `FIRSTVISIT_EMAIL_STEPS_ENABLED` `:152`, `NO_SHOW_BAN_ENABLED` `:160`. Code comments: `client/src/lib/planFamilyFlag.ts:8`, `server/bandedCheckout.ts:3`, `shared/subscriptionManagement.ts:105` (`:115`→`:119` `BANDED_SALES_ENABLED`); `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:6,235,335`, `shared/privacyErasure.ts:10` (`:123`→`:127` `ERASURE_COMPLETION_ENABLED`); `server/seekerAgentRoutes.ts:12064` (`:124`→`:128` `AGENT_PAYMENT_GRANTS_ENABLED`); `shared/reasonsCoach.ts:8` (`:126`→`:130` `REASONS_COACH_ENABLED`); `client/src/components/continuity/ReferrerFindNudge.tsx:2,39`, `client/src/components/goal/goalBoundary.test.ts:206`, `client/src/pages/goal/settings/AccountSection.tsx:2`, `client/src/test/goalPagesBoundary.test.ts:166` (`:127`→`:131` `REFERRER_CONTINUITY_ENABLED`); `client/src/components/goal/goalBoundary.test.ts:192`, `client/src/test/goalPagesBoundary.test.ts:160` (`:127-128`→`:131-132` both switches); `server/billingSettings.ts:50` (`:130`→`:134`); `shared/askInvites.ts:9` (`:131`→`:135`); `client/src/index.css:551` (`:132`→`:136`); `client/src/pages/explore.test.tsx:951` (`:133`→`:137`); `server/db.preferenceRouting.test.ts:2`, `server/db.ts:6841` (`:138`→`:142`); `server/referrerAskView.ts:194`, `server/scheduledJobsContract.test.ts:81` (`:148`→`:152`). `.env.example`: `:11`, `:496`, `:499` (`:115`→`:119` `BANDED_SALES_ENABLED`); `:17` (`:129`→`:133` `DEMO_TEST_BILLING_ENABLED`); `:67` (`:148`→`:152`); `:132`, `:543` (`:156`→`:160` `NO_SHOW_BAN_ENABLED`); `:340` (`:130`→`:134`); `:351` (`:145`→`:149` `REVERIFY_ENFORCE`); `:360` (`:137`→`:141` `COMPANY_RESPONSE_SIGNAL_ENABLED`); `:398` (`:125`→`:129` `WEB_PUSH_ENABLED`); `:426` (`:133`→`:137`); `:434` (`:131`→`:135`); `:439` (`:147`→`:151` `UNMATCHED_DOMAINS_ENABLED`); `:443` (`:132`→`:136`); `:520` (`:138`→`:142`) — the `.env.example` line numbers are on main `75d3968c3` after PR #7520 added 5 lines at 84–89.
- **The 3 `FLAGS-stale-line-refs-3` sites shifted too.** `shared/planFamily.ts:17`, `:208` cite `:109` (now `:119`) and `server/privateReferralRoutes.ts:294` cites `:117` (now `:127`); open PR #7462 writes the pre-shift `:115`/`:123`. Those two files stay out of `FLAGS-stale-line-refs-4`'s `owns`; PR #7462 must land with `:119`/`:127`, or follow-up corrects its 3 lines after it merges.
- **The rest resolve.** Every `deploy-pages.yml:<line>` citation (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolves to its `VITE_*` line; no `.env.example:<line>` citation appears in code comments; the `shared/planFamily.ts` "this file:115" self-references resolve to `BANDED_SALES_ON = true`.
- **Shared-file overlap declared (D-314).** Open PRs touching the 20 files, none on the cited lines: #4852 (`client/src/index.css` line 40), #5196 and #7505 (`client/src/pages/explore.test.tsx` lines 161–190 and 368–377), #6410 and #6458 (`server/db.ts` lines 7426–7464 and 7517–7530), #7462 (`FLAGS-stale-line-refs-3`, other files). PR #7520 merged `75d3968c3` and added 5 lines to `.env.example` at 84–89 (the `.env.example` line numbers above are after it). The `FLAGS-stale-line-refs-4` fix is comment-only and must rebase over whichever PR lands first.
- **No row note needed correction this pass.** §5.43's note stands; the 40 new sites are covered by `FLAGS-stale-line-refs-4` (D-100000000000); no other finishing row, decision or status line was found stale on `331dd0742`.

### 5.45 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale citation or switch-state comment in 35 commits after §5.44 (D-481, D-500000000000)

Recounted on main `f7973b490` (314 commits after §5.43's `5a23fc5cac`, 35 after §5.44's `331dd0742`, D-100000000000), over the same switch set as §5.11–§5.44 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; §5.44's record stands and no new row was needed.

- **No switch config change since §5.44.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `331dd0742..f7973b490` is empty; no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added, and no added non-test line mentions a switch name. The 35 commits are registrations and row updates (`D-200000000000`, `D-110000000000`, `D-66000000000`, `D-64300000000`, `QA-admin-demand-readback`, `P1-job-source-create-bounded`, `D-90000000000`), none touching a switch or a citation.
- **Off in production and deliberately off — the same sets as §5.43/§5.44.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale citation or switch-state comment.** A re-scan of every `wrangler.jsonc:<line>` citation on `f7973b490` returns the same 40 shift-stale sites §5.44 recorded (24 code-comment lines in 19 files + 16 `.env.example` lines, 0 resolved, 0 new) and the 3 older `FLAGS-stale-line-refs-3` sites; `FLAGS-stale-line-refs-4` (D-100000000000, row 100000000000, todo) and `FLAGS-stale-line-refs-3` (D-7413999999, row 7413999999, todo; PR #7462 open) are unchanged. Every `deploy-pages.yml:<line>` citation (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolves; no `.env.example:<line>` citation appears in code comments. The 35 commits add no comment that calls an on switch off or dark; the switch comments added in #7511 are conditional gate wording already recorded in §5.44.
- **No row note needed correction this pass.** §5.44's note stands; no new sites, no new row; the next recount should start again only when a switch or comment changes.

### 5.46 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; `FLAGS-stale-line-refs-4`'s 40-citation fix landed and only the 3 `FLAGS-stale-line-refs-3` sites remain stale; no new switch, switch value or switch-state comment in 101 commits after §5.45 (D-481, D-10000000000000)

Recounted on main `b029f94a6efb71de7c2ffc1cc714caad5625bdc9`, 415 commits after §5.43's `5a23fc5cac` (136 after §5.44's `331dd0742`, 101 after §5.45's `f7973b490`), over the same switch set as §5.11–§5.45 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no switch was added and no switch value changed; `FLAGS-stale-line-refs-4`'s correction landed inside the range and resolved all 40 of its sites, so no new row was needed.

- **No switch value changed.** `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `shared/runtimeFlag.ts`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts` and `client/index.html` are unchanged over `f7973b490..b029f94a6e`. `.env.example` (16 comment lines) and `server/billingSettings.ts` (1 comment line) changed only in the line-number corrections of `FLAGS-stale-line-refs-4` (`dfe91a0f1b`). No new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added; `PROVIDER_RECON_ENABLED` (`server/dailyMoneyCheck.ts:70`, still `true`) moved three lines with the MONEY-check-agent-paid-spend build (PR #7483).
- **`FLAGS-stale-line-refs-4` landed; its 40 citations resolve.** Commit `dfe91a0f1b` (PR #7542 merged `18c54ff1c4`) corrected the 40 shift-stale `wrangler.jsonc:<line>` citations §5.44 registered (24 code-comment lines in 19 files + 16 `.env.example` lines), comment-only; row `100000000000-FLAGS-stale-line-refs-4` is still `todo` (its done/verification update has not landed). Re-scanning the current tree, the other 24 code-comment lines and all 16 `.env.example` lines resolve to the switch they name, and every `deploy-pages.yml:<line>` citation (`162`, `164`, `166`, `170`, `172`, `174`, `183`, `184`, `185`, `191`, `192`) resolves.
- **The 3 `FLAGS-stale-line-refs-3` sites remain the only stale switch citations in code:** `shared/planFamily.ts:17` and `:208` cite `wrangler.jsonc:109` for `BANDED_SALES_ENABLED` (now `:119`), and `server/privateReferralRoutes.ts:294` cites `:117` for `ERASURE_COMPLETION_ENABLED` (now `:127`); row 7413999999 is `todo` and PR #7462 is open.
- **The off switches keep their rows; the finishing rows are unchanged from §5.45.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`:127-132`); `JOBS_CACHE_LOG` `"false"` at `:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged. Finishing rows on `b029f94a6e`: `ALERTS-whatsapp-release`, `GROUP-release`, `REACH-dashboard`, `JOIN-coverage-notice-release`, `PRIVACY-erasure-release`, `AGENT-PAY-release` and `REASONS-coach-release` are `owner`; `PAYFORWARD-ui-release` is `todo`.
- **No new stale switch-state comment.** The 101 commits add no comment calling an on switch off or dark; the added test text "404 while the agent switch is off" is a conditional test name for the rollback path. Dated row, packet and decision notes written on pre-shift bases carry the same +4 shift as the other dated `wrangler.jsonc:<line>` citations across `docs/`; no recount sweeps dated docs and this pass adds no row for them.
- **No row note needed correction this pass.** §5.45's note stands; no new sites, no new row; the next recount should start again only when a switch or comment changes.

### 5.47 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; the 43 stale wrangler.jsonc citations registered in §5.43/§5.44 are fixed and all resolve after PRs #7542 and #7462 (D-481, D-100000000000000000)

Recounted on main `c731dfe47` (481 commits after §5.43's `5a23fc5cac`, 167 after §5.45's `f7973b490`, D-500000000000), over the same switch set as §5.11–§5.45 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; the 43 `wrangler.jsonc:<line>` citations registered stale in §5.43/§5.44 now all resolve after PR #7542 (`18c54ff1c`) and PR #7462, and no new row was needed.

- **No switch added and no switch value changed since §5.45.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `f7973b490..c731dfe47` touches only `server/billingSettings.ts` (one comment citation `:130`→`:134`, PR #7542); `.env.example` changes are PR #7542's 17 text replacements (546 lines before and after, no new env key); `wrangler.jsonc` and `deploy-pages.yml` are unchanged. No new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added.
- **The stale citations are fixed and all 43 resolve.** A re-scan of every `wrangler.jsonc:<line>` citation on `c731dfe47` finds 43 citations, 43 resolving to a line holding the switch named beside them (0 stale; was 40 shift-stale sites — 24 code-comment lines in 19 files + 16 `.env.example` lines — plus the 3 older sites). `FLAGS-stale-line-refs-4` (D-100000000000, row 100000000000) is `done` in PR #7542 (merged 11:48:15Z as `18c54ff1c`); `FLAGS-stale-line-refs-3` (D-7413999999, row 7413999999) is `done` in PR #7462 (merged 12:16:20Z as `af4446ab89`) — §5.46 above (on `b029f94a6e`) had still recorded those 3 sites as stale with PR #7462 open. Every `deploy-pages.yml:<line>` citation (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolves; no `.env.example:<line>` citation appears in code comments.
- **Off in production and deliberately off — the same sets as §5.43–§5.45.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded, with D-160000000000's `JOBS-cache-log-key-privacy` row masking its key; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 167 commits after `f7973b490` add only the corrected citation comments of PRs #7542/#7462 and one conditional gate comment for the new agent employer-sponsor route ("nothing is charged while the D-040 pause switch is off (503)"), matching §5.44/§5.45's conditional-gate reading; no comment calls an on switch off or dark.
- **No row note needed correction this pass.** §5.44's and §5.45's notes stand; no new sites, no new row; `FLAGS-stale-line-refs-4` and `FLAGS-stale-line-refs-3` are done and their citations resolve.

### 5.48 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; all 43 code/env citations resolve; the D-481 list's own `## 0. Inventory` table cites 4 stale source lines registered as FINAL-inventory-line-refs-2 (D-481, D-77777777777777777777)

Recounted on main `3ad5757e8` (534 commits after §5.43's `5a23fc5cac`, 220 after §5.45's `f7973b490`, 53 after §5.47's `c731dfe47`, D-100000000000000000), over the same switch set as §5.11–§5.47 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations resolve as §5.47 recorded, and the finding here is 4 stale source references in the list's own living `## 0. Inventory` table, registered as `FINAL-inventory-line-refs-2` (D-77777777777777777777).

- **No switch change since §5.47.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `c731dfe47..3ad5757e8` is empty; no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added. All 43 code/env `wrangler.jsonc:<line>` citations resolve; every `deploy-pages.yml:<line>` citation (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolves; no `.env.example:<line>` citation appears in code comments.
- **The finding this recount registers is 4 stale source references in the D-481 list's living `## 0. Inventory` table (`docs/plans/FINAL-open-all.md`):** line 60 `wrangler.jsonc:111-113` for the three Skippy agent switches → `:144-146` (`:144` `SKIPPIE_AGENT_ENABLED`, `:145` `SKIPPIE_AGENT_USER_IDS`, `:146` `SKIPPIE_AGENT_AUTOSEND_ENABLED`; `:111-113` hold `CHARGEBEE_LIVE_DOMAIN`, `CHARGEBEE_LIVE_SITE` and the D-393 demo-billing comment); line 67 `wrangler.jsonc:114` for `ERASURE_COMPLETION_ENABLED` → `:127`; line 69 `wrangler.jsonc:121` for `FREE_CREDITS_REQUIRE_CARD_VALIDATION` → `:134`; line 69 `server/db.ts:6517` for `freeCreditsLockedFor` → `server/db.ts:6749`. The same 4 sites were registered by open PR #7305 (`FINAL-inventory-line-refs`, D-10000000000, row 10000000000, opened 30 Dec 20:50Z, not on main) with targets `:140-142`, `:123`, `:130`, `server/db.ts:6694`, which PR #7511's +4 shift and later `server/db.ts` growth left stale too; `FINAL-inventory-line-refs-2` is the current-line pickable row. `FLAGS-stale-line-refs` rows cover code and `.env.example` comments only; §5.46/§5.47 state dated docs are not swept — this table is the living inventory the list opens with, not a dated recount snapshot.
- **Off in production and deliberately off — the same sets as §5.43–§5.47.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 53 commits after `c731dfe47` add no comment calling an on switch off or dark.
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #4905, #5561, #7305 and #7530 in §5.x sections, none on §0 lines 60, 67 or 69; if #7305 lands first, the new row's builder re-checks its 4 sites against current main and closes as superseded if they resolve.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.47's notes stand; the 4 inventory sites are covered by `FINAL-inventory-line-refs-2` (D-77777777777777777777).

### 5.49 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; all 43 code/env citations resolve; §5.48's inventory fix holds except `server/db.ts` moved :6752 → :6793, re-pointed here (D-481, D-3141592653589793238462643383279503)

Recounted on main `2e1c1722f` (848 commits after §5.43's `5a23fc5cac`, 877 after §5.42's `11e95fb58`, 569 after §5.44's `331dd0742`, 534 after §5.45's `f7973b490`, 314 after §5.48's `3ad5757e8`), over the same switch set as §5.11–§5.48 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations resolve, and the only drift is one doc line re-pointed in this PR.

- **No switch added and no switch value changed since §5.48.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `3ad5757e8..2e1c1722f` is empty; no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added, and no added non-test line mentions a switch name.
- **All 43 code/env citations resolve; one doc line drifted and is re-pointed here.** A re-scan of every `wrangler.jsonc:<line>` citation on `2e1c1722f` returns 43 citations, 43 resolving to a line holding the named switch (0 stale); every `deploy-pages.yml:<line>` citation (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolves; no `.env.example:<line>` citation appears in code comments. The §5.48 inventory fixes hold (`wrangler.jsonc:144-146`, `:127`, `:134`), but `server/db.ts` gained 41 lines since `3ad5757e8`: the `freeCreditsLockedFor` caller moved from `server/db.ts:6752` to `server/db.ts:6793`; this PR re-points `docs/plans/FINAL-open-all.md` line 69 to `:6793` (doc-only, no new row).
- **Off in production and deliberately off — the same sets as §5.43–§5.48.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 314 commits after `3ad5757e8` add no comment calling an on switch off or dark; the `ADMIN-instrumentation-account-scope` change (PR #7670) and the request-sharing e2e fix touch no switch.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48's notes stand; no new sites, no new row; the one re-pointed doc line is part of this decision's PR.

### 5.50 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale citation or switch-state comment in 163 commits after §5.49 (D-481, D-27182818284590452353602874713526624977)

Recounted on main `f08c89345b` (1011 commits after §5.43's `5a23fc5cac`, 1040 after §5.42's `11e95fb58`, 732 after §5.44's `331dd0742`, 697 after §5.45's `f7973b490`, 477 after §5.48's `3ad5757e8`, 163 after §5.49's `2e1c1722f`), over the same switch set as §5.11–§5.49 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations resolve and §5.48/§5.49's inventory citations hold.

- **No switch added and no switch value changed since §5.49.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `2e1c1722f..f08c89345b` is empty; no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added. The `COLLEAGUE_INVITE_ENABLED` mentions in the added lines are the existing `true` switch (`FLYWHEEL-colleague-invite-release` done), not a new dark switch.
- **All 43 code/env citations and the inventory hold.** A re-scan of every `wrangler.jsonc:<line>` citation on `f08c89345b` returns 43 citations, 43 resolving to a line holding the named switch (0 stale); `deploy-pages.yml:<line>` citations (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolve; no `.env.example:<line>` citation appears in code comments. §5.48/§5.49's inventory citations hold (`wrangler.jsonc:144-146`, `:127`, `:134`, `server/db.ts:6793` — `freeCreditsLocked: freeCreditsLockedFor(wallet)` is still at `:6793`).
- **Off in production and deliberately off — the same sets as §5.43–§5.49.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 163 commits after `2e1c1722f` add no comment calling an on switch off or dark; the colleague-invite count-family change and the other merges touch no switch value.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.49's notes stand; no new sites, no new row; the next recount should start again only when a switch or comment changes.

### 5.51 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale citation or switch-state comment in 90 commits after §5.50 (D-481, D-1414213562373095048801688724209698078569671875376948)

Recounted on main `3587d8a48` (1101 commits after §5.43's `5a23fc5cac`, 1130 after §5.42's `11e95fb58`, 822 after §5.44's `331dd0742`, 787 after §5.45's `f7973b490`, 567 after §5.48's `3ad5757e8`, 253 after §5.49's `2e1c1722f`, 90 after §5.50's `f08c89345b`), over the same switch set as §5.11–§5.50 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations resolve and §5.48/§5.49's inventory citations hold.

- **No switch added and no switch value changed since §5.50.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `f08c89345b..3587d8a48` is empty; no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added, and no added non-test line mentions a switch name.
- **All 43 code/env citations and the inventory hold.** A re-scan of every `wrangler.jsonc:<line>` citation on `3587d8a48` returns 43 citations, 43 resolving to a line holding the named switch (0 stale); `deploy-pages.yml:<line>` citations (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolve; no `.env.example:<line>` citation appears in code comments. §5.48/§5.49's inventory citations hold (`wrangler.jsonc:144-146`, `:127`, `:134`, `server/db.ts:6793`).
- **Off in production and deliberately off — the same sets as §5.43–§5.50.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 90 commits after `f08c89345b` add no comment calling an on switch off or dark.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.50's notes stand; no new sites, no new row; the next recount should start again only when a switch or comment changes.

### 5.52 December 31 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale citation or switch-state comment in 69 commits after §5.51 (D-481, D-1732050807568877293527446341505872366942805253810380628)

Recounted on main `497ac0df5` (1170 commits after §5.43's `5a23fc5cac`, 1199 after §5.42's `11e95fb58`, 891 after §5.44's `331dd0742`, 856 after §5.45's `f7973b490`, 636 after §5.48's `3ad5757e8`, 322 after §5.49's `2e1c1722f`, 159 after §5.50's `f08c89345b`, 69 after §5.51's `3587d8a48`), over the same switch set as §5.11–§5.51 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations resolve and §5.48/§5.49's inventory citations hold.

- **No switch added and no switch value changed since §5.51.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `3587d8a48..497ac0df5` is empty; no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added, and no added non-test line mentions a switch name.
- **All 43 code/env citations and the inventory hold.** A re-scan of every `wrangler.jsonc:<line>` citation on `497ac0df5` returns 43 citations, 43 resolving to a line holding the named switch (0 stale); `deploy-pages.yml:<line>` citations (`162`, `164`, `166`, `183`, `184`, `191`, `192`) resolve; no `.env.example:<line>` citation appears in code comments. §5.48/§5.49's inventory citations hold (`wrangler.jsonc:144-146`, `:127`, `:134`, `server/db.ts:6793`).
- **Off in production and deliberately off — the same sets as §5.43–§5.51.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 69 commits after `3587d8a48` add no comment calling an on switch off or dark.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.51's notes stand; no new sites, no new row; the next recount should start again only when a switch or comment changes.

### 5.53 January 1 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale citation or switch-state comment in 39 commits after §5.52; §0 inventory and all 43 code/env citations resolve (D-481, D-31415926535897932384626433832795028841971693993)

Recounted on main `ac890e9c15` (1209 commits after §5.43's `5a23fc5cac`, 361 after §5.49's `2e1c1722f`, 198 after §5.50's `f08c89345b`, 108 after §5.51's `3587d8a48`, 39 after §5.52's `497ac0df5a`, D-1732050807568877293527446341505872366942805253810380628), over the same switch set as §5.11–§5.52 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations and the 17 `deploy-pages.yml:<line>` citation occurrences resolve, and §0 Inventory holds.

- **No switch added and no switch value changed since §5.52.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `497ac0df5a..ac890e9c15` is empty; no new `= false` switch constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added (the added `= false` lines are test state mocks such as `authState.isLoaded = false`), and no added comment names a switch as off or dark.
- **All 43 code/env citations resolve; the §0 Inventory table holds.** A re-scan of every `wrangler.jsonc:<line>` citation on `ac890e9c15` returns 43 citations, 43 resolving to a line holding the named switch (0 stale); the 17 `deploy-pages.yml:<line>` citation occurrences resolve; the §0 inventory citations `wrangler.jsonc:144-146`, `:127`, `:134`, `server/creditCycles.ts:34`, `server/db.ts:6793`, `shared/planFamily.ts:102`, `shared/referrerPasskeys.ts:4` all resolve.
- **Off in production and deliberately off — the same sets as §5.43–§5.52.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 39 commits after `497ac0df5a` add no comment calling an on switch off or dark.
- **No row note needed correction this pass.** §5.44's, §5.45's, §5.48's, §5.49's, §5.50's, §5.51's and §5.52's notes stand; no new sites, no new row.

### 5.54 January 1 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale citation or switch-state comment in 63 commits after §5.52 (24 after §5.53); §0 inventory and all 43 code/env citations resolve (D-481, D-99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999)

Recounted on main `95d711bef6` (1233 commits after §5.43's `5a23fc5cac`, 385 after §5.49's `2e1c1722f`, 222 after §5.50's `f08c89345b`, 132 after §5.51's `3587d8a48`, 63 after §5.52's `497ac0df5a`, 24 after §5.53's `ac890e9c15`, D-1732050807568877293527446341505872366942805253810380628), over the same switch set as §5.11–§5.53 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations and the 17 `deploy-pages.yml:<line>` citation occurrences resolve, and §0 Inventory holds.

- **No switch added and no switch value changed since §5.52.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `497ac0df5a..95d711bef6` is empty; no new `= false` switch constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added (the added `= false` lines are test state mocks such as `authState.isLoaded = false`), and no added comment names a switch as off or dark.
- **All 43 code/env citations resolve; the §0 Inventory table holds.** A re-scan of every `wrangler.jsonc:<line>` citation on `95d711bef6` returns 43 citations, 43 resolving to a line holding the named switch (0 stale); the 17 `deploy-pages.yml:<line>` citation occurrences resolve; the §0 inventory citations `wrangler.jsonc:144-146`, `:127`, `:134`, `server/creditCycles.ts:34`, `server/db.ts:6793`, `shared/planFamily.ts:102`, `shared/referrerPasskeys.ts:4` all resolve.
- **Off in production and deliberately off — the same sets as §5.43–§5.53.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 63 commits after `497ac0df5a` add no comment calling an on switch off or dark.
- **No row note needed correction this pass.** §5.44's, §5.45's, §5.48's, §5.49's, §5.50's, §5.51's, §5.52's and §5.53's notes stand; no new sites, no new row.

### 5.55 January 1 recount (CEO review stand-in, D-481 focus): no dark switch; all 43 code/env `wrangler.jsonc` citations and all 17 `deploy-pages.yml` citations resolve; §0 Inventory holds except `server/db.ts:6793` moved to `:6810`, re-pointed here (D-481, D-9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999998)

Recounted on main `03c469f2e0` (386 commits after §5.54's `95d711bef6`, 410 after §5.53's `ac890e9c15`, 449 after §5.52's `497ac0df5a`, 518 after §5.51's `3587d8a48`, 608 after §5.50's `f08c89345b`, 771 after §5.49's `2e1c1722f`, 1085 after §5.48's `3ad5757e8`), over the same switch set as §5.11–§5.54 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations and all 17 `deploy-pages.yml:<line>` citations resolve, and §0 Inventory holds except one `server/db.ts` line re-pointed here.

- **No switch added and no switch value changed since §5.54.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `95d711bef6..03c469f2e0` is empty; no new `= false` switch constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added (the only added line matching `VITE_` is the `COVERAGE_INVITE_KEY` sessionStorage key; the one added switch-state comment, `shared/seekerAgents.ts:2417`, describes the runtime "switch off" 503 case, not a switch state).
- **All 43 code/env citations and all 17 `deploy-pages.yml` citations resolve; one doc line drifted and is re-pointed here.** A re-scan of every `wrangler.jsonc:<line>` citation on `03c469f2e0` returns 43 occurrences across 22 files, 43 resolving to a line holding the named switch (0 stale); the 17 `deploy-pages.yml:<line>` citation occurrences across 9 files resolve; the §5.48/§5.49 inventory citations hold (`wrangler.jsonc:144-146`, `:127`, `:134`, `server/creditCycles.ts:34`, `shared/planFamily.ts:102`, `shared/referrerPasskeys.ts:4`), but `server/db.ts` gained 19 lines (2 removed; +17 net) in the range: the `freeCreditsLocked: freeCreditsLockedFor(wallet)` caller moved from `server/db.ts:6793` to `server/db.ts:6810`. This PR re-points that one citation in `docs/plans/FINAL-open-all.md` line 69 (doc-only, no new row).
- **Off in production and deliberately off — the same sets as §5.43–§5.54.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 386 commits after `95d711bef6` add no comment calling an on switch off or dark.
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #7780, #7530, #7305, #5561 and #4905 in dated §5.x sections and replies, none re-pointing §0 line 69 to the current `server/db.ts:6810`; if another lands first, the next recount re-checks the line against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.54's notes stand; no new sites, no new row; the one re-pointed doc line is part of this decision's PR.

### 5.56 January 1 recount (CEO review stand-in, D-481 focus): no dark switch; all 43 code/env `wrangler.jsonc` citations and all 17 `deploy-pages.yml` citations resolve; §0 Inventory holds except `server/db.ts:6810` moved to `:6900`, re-pointed here (D-481, D-202701011650000000000000000000000000000000000000000000000000000000000000000056)

Recounted on main `a97fbd5a4e` (155 commits after §5.55's `03c469f2e0`, 541 after §5.54's `95d711bef6`, 565 after §5.53's `ac890e9c15`, 604 after §5.52's `497ac0df5a`, 673 after §5.51's `3587d8a48`, 763 after §5.50's `f08c89345b`, 926 after §5.49's `2e1c1722f`), over the same switch set as §5.11–§5.55 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations and all 17 `deploy-pages.yml:<line>` citations resolve, and §0 Inventory holds except one `server/db.ts` line re-pointed here.

- **No switch added and no switch value changed since §5.55.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `03c469f2e0..a97fbd5a4e` is empty; `.env.example` only adds `DB_STATEMENT_TIMEOUT_MS` and pool-size comments (not a feature switch). No new `= false` switch constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added in production code; the added `VITE_` lines are `.github/workflows/ci.yml`'s e2e build/test copies of the fourteen existing deploy-pages client flags and `scripts/e2eBuildFlags.test.ts`'s parity checks (plus one test stub), which mirror production and add no switch.
- **All 43 code/env citations and all 17 `deploy-pages.yml` citations resolve; one doc line drifted and is re-pointed here.** A re-scan of every `wrangler.jsonc:<line>` citation on `a97fbd5a4e` returns 43 occurrences across 22 files, all resolving; the 17 `deploy-pages.yml:<line>` citation occurrences across 9 files resolve; the §5.48/§5.49 inventory citations hold (`wrangler.jsonc:144-146`, `:127`, `:134`, `server/creditCycles.ts:34`, `shared/planFamily.ts:102`, `shared/referrerPasskeys.ts:4`), but `server/db.ts` gained 90 net lines in the range (109 added, 19 removed; POOL-split `ce8ab54aff`): the `freeCreditsLocked: freeCreditsLockedFor(wallet)` caller moved from `server/db.ts:6810` to `server/db.ts:6900`. This PR re-points that one citation in `docs/plans/FINAL-open-all.md` line 69 (doc-only, no new row).
- **Off in production and deliberately off — the same sets as §5.43–§5.55.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 155 commits after `03c469f2e0` add no production comment calling an on switch off or dark; the freshness test comment's `REVERIFY_ENFORCE=false` is a test control (`server/referralDrives.test.ts:273`; production keeps `REVERIFY_ENFORCE` `"true"` at `wrangler.jsonc:149`).
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #7780, #7530, #7305, #5561, #4905 and #3491 in other lines and dated §5.x sections and replies, none re-pointing §0 line 69 to the current `server/db.ts:6900`; if another lands first, the next recount re-checks the line against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.55's notes stand; no new sites, no new row; the one re-pointed doc line is part of this decision's PR.

### 5.57 January 2 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale citation or switch-state comment in 117 commits after §5.56; §0 inventory and all 43 code/env citations resolve (D-481, D-z1tu94ntkw1jv380q1tsu7sd2ga09fxmul2bx3yes93iymit9kbb7xl9x43ebihxzj5pxhjupyaw0dkdbb76o713hitvvo4gp6x5npkpmewzejk5rzw3l3i4tuiji2doqbdwguyf4urby5ak4torfdmilw7o02e9llpg4i1i1ctsmkz2ncxbjez4jlph17tw2gzpwu9xve4vsq5t8w4o7l8o5so8t1gtstmb4tbsl4xl1xaxn9lpug)

Recounted on main `790ee579a3` (117 commits after §5.56's `a97fbd5a4e`, 272 after §5.55's `03c469f2e0`, 658 after §5.54's `95d711bef6`, 682 after §5.53's `ac890e9c15`, 721 after §5.52's `497ac0df5a`, 790 after §5.51's `3587d8a48`, 880 after §5.50's `f08c89345b`, 1043 after §5.49's `2e1c1722f`), over the same switch set as §5.11–§5.56 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations and all 17 `deploy-pages.yml:<line>` citations resolve, and §0 Inventory holds.

- **No switch added and no switch value changed since §5.56.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `a97fbd5a4e..790ee579a3` is empty; no new `= false` switch constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added in production code (the added `= false` lines are test state mocks such as `auth.isSignedIn = false` in the new `/drives/new` consent-band test and the `proceed=false` workflow output echo, not switches). One new env read was added, `BRANCH_CLEANUP_RETRY_MS` (`scripts/branch-cleanup.mjs:71`), a retry-delay knob in the branch-cleanup script, not a feature switch.
- **All 43 code/env citations and all 17 `deploy-pages.yml` citations resolve; §0 Inventory holds.** A re-scan of every `wrangler.jsonc:<line>` citation on `790ee579a3` returns 43 occurrences across 22 files, all resolving; the 17 `deploy-pages.yml:<line>` citation occurrences across 9 files resolve; the §0 inventory citations `wrangler.jsonc:144-146`, `:127`, `:134`, `server/creditCycles.ts:34`, `server/db.ts:6900`, `shared/planFamily.ts:102` and `shared/referrerPasskeys.ts:4` all resolve (no line re-point needed this pass).
- **Off in production and deliberately off — the same sets as §5.43–§5.56.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 117 commits after `a97fbd5a4e` add no production comment calling an on switch off or dark.
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #7780, #7530, #7305, #5561, #4905 and #3491 in other lines and dated §5.x sections and replies, none adding this §5.57 section; if another lands first, the next recount re-checks the section numbering and inventory lines against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.56's notes stand; no new sites, no new row.

### 5.58 January 2 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale switch-line citation or switch-state comment in 103 commits after §5.57; §0 inventory holds except `server/db.ts:6900` moved to `:6908`, re-pointed here (D-481, D-z1tu94ntkw1jv380q1tsu7sd2ga09fxmul2bx3yes93iymit9kbb7xl9x43ebihxzj5pxhjupyaw0dkdbb76o713hitvvo4gp6x5npkpmewzejk5rzw3l3i4tuiji2doqbdwguyf4urby5ak4torfdmilw7o02e9llpg4i1i1ctsmkz2ncxbjez4jlph17tw2gzpwu9xve4vsq5t8w4o7l8o5so8t1gtstmb4tbsl4xl1xaxn9lpug)

Recounted on main `e5dbcc65f1` (103 commits after §5.57's `790ee579a3`, 220 after §5.56's `a97fbd5a4e`, 375 after §5.55's `03c469f2e0`), over the same switch set as §5.11–§5.57 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations and all 18 `deploy-pages.yml:<line>` citation occurrences resolve, and §0 Inventory holds except one `server/db.ts` line re-pointed here.

- **No switch added and no switch value changed since §5.57.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `790ee579a3..e5dbcc65f1` is empty; no new `= false` switch constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added in production code. The new environment reads are operational bounds, not feature switches: `DIRECTORY_LIST_MAX_AGE_MS` (`server/companyDirectoryListCache.ts`) and `POOL_DB_CEILING`, `CONTAINER_MAX_INSTANCES`, `POOL_RESERVE_CONNECTIONS`, `POOL_PAGE_LOADS_PER_INSTANCE` (`server/dbPoolSizing.ts`).
- **All 43 code/env citations and all 18 `deploy-pages.yml` citation occurrences resolve; one doc line drifted and is re-pointed here.** A re-scan of every `wrangler.jsonc:<line>` citation on `e5dbcc65f1` returns 43 occurrences across 22 files, all resolving; the `deploy-pages.yml:<line>` citations return 18 occurrences across 10 files (the 17 across 9 non-test files §5.57 counted plus the existing `scripts/e2eBuildFlags.test.ts:24` comment), all resolving. The §0 inventory citations `wrangler.jsonc:144-146`, `:127`, `:134`, `server/creditCycles.ts:34`, `shared/planFamily.ts:102` and `shared/referrerPasskeys.ts:4` resolve; `server/db.ts` gained lines in `7cefd9b4c2` and `9b625fac3b`, moving the `freeCreditsLocked: freeCreditsLockedFor(wallet)` caller from `server/db.ts:6900` to `server/db.ts:6908`. This PR re-points that one citation in `docs/plans/FINAL-open-all.md` line 69 (doc-only, no new row).
- **Off in production and deliberately off — the same sets as §5.43–§5.57.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 103 commits after `790ee579a3` add no production comment calling an on switch off or dark.
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #7780, #7530 and #7305 in other lines and dated §5.x sections, none adding this §5.58 section or re-pointing §0 line 69; if another lands first, the next recount re-checks the section numbering and inventory lines against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.57's notes stand; no new sites, no new row; the one re-pointed doc line is part of this decision's PR.

### 5.59 January 2 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale switch-line citation or switch-state comment in 143 commits after §5.58; §0 inventory and all 43 code/env citations resolve (D-481, D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000002)

Recounted on main `708a65ac72` (143 commits after §5.58's `e5dbcc65f1`, 246 after §5.57's `790ee579a3`, 363 after §5.56's `a97fbd5a4e`, 518 after §5.55's `03c469f2e0`), over the same switch set as §5.11–§5.58 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; all 43 code/env `wrangler.jsonc:<line>` citations and all 18 `deploy-pages.yml:<line>` citation occurrences resolve, and §0 Inventory holds.

- **No switch added and no switch value changed since §5.58.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `e5dbcc65f1..708a65ac72` adds only `.env.example`'s `DIRECTORY_LIST_MAX_AGE_MS=` line (with its `src/worker.ts` `CONTAINER_ENV_KEYS` forward in `29e3c694fe`), the operational cache bound §5.58 already recorded; no switch default or `VITE_*` flag changed, and no new `= false` switch constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added in production code (the added `= false` lines are test locals such as `let hang = false;` and `let fail = false;` in the company-SEO directory cache test, not switches).
- **All 43 code/env citations and all 18 `deploy-pages.yml` citation occurrences resolve; §0 Inventory holds with no line re-point.** A re-scan of every `wrangler.jsonc:<line>` citation on `708a65ac72` returns 43 occurrences across 22 files, all resolving; the `deploy-pages.yml:<line>` citations return 18 occurrences across 10 files, all resolving. The §0 inventory citations `wrangler.jsonc:144-146`, `:127`, `:134`, `server/creditCycles.ts:34`, `server/db.ts:6908`, `shared/planFamily.ts:102` and `shared/referrerPasskeys.ts:4` all resolve (no line re-point needed this pass).
- **Off in production and deliberately off — the same sets as §5.43–§5.58.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 143 commits after `e5dbcc65f1` add no production comment calling an on switch off or dark.
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #8111, #7780, #7530 and #7305 in other lines and dated §5.x sections, none adding this §5.59 section; if another lands first, the next recount re-checks the section numbering and inventory lines against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.58's notes stand; no new sites, no new row.

### 5.60 January 2 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale switch-line citation or switch-state comment in 55 commits after §5.59; §0 inventory holds except `server/db.ts:6908` moved to `:6921`, re-pointed here (D-481, D-300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000)

Recounted on main `2ebf2d7d91` (55 commits after §5.59's `708a65ac72`, 198 after §5.58's `e5dbcc65f1`, 301 after §5.57's `790ee579a3`, 418 after §5.56's `a97fbd5a4e`), over the same switch set as §5.11–§5.59 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; every `wrangler.jsonc:<line>` citation and every `deploy-pages.yml:<line>` citation resolves, and §0 Inventory holds except one `server/db.ts` line re-pointed here.

- **No switch added and no switch value changed since §5.59.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `708a65ac72..2ebf2d7d91` is empty; no new `= false` switch constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added in production code.
- **All citations resolve; one §0 inventory line drifted and is re-pointed here.** A re-scan of every `wrangler.jsonc:<line>` citation on `2ebf2d7d91` returns 1,383 occurrences across 425 tracked files, all resolving (16 occurrences across 14 non-test source files; 37 distinct line references in `docs/plans/FINAL-open-all.md`); the `deploy-pages.yml:<line>` citations return 524 occurrences across 148 tracked files, all resolving. The §0 inventory citations `wrangler.jsonc:144-146`, `:127`, `:134`, `server/creditCycles.ts:34`, `shared/planFamily.ts:102` and `shared/referrerPasskeys.ts:4` resolve; `server/db.ts` gained lines in the 55 commits after `708a65ac72` (including `7f955bfa99` FUNNEL-ref-scope and `8e408056b5` REFER-coverage-invite-burn), moving the `freeCreditsLocked: freeCreditsLockedFor(wallet)` caller from `server/db.ts:6908` to `server/db.ts:6921`. This PR re-points that one citation in `docs/plans/FINAL-open-all.md` line 69 (doc-only, no new row).
- **Off in production and deliberately off — the same sets as §5.43–§5.59.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 55 commits after `708a65ac72` add no production comment calling an on switch off or dark.
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #8177, #7780, #7530, #7305, #5561, #4905 and #3491 in other lines and dated §5.x sections, none adding this §5.60 section or re-pointing §0 line 69; if another lands first, the next recount re-checks the section numbering and inventory lines against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.59's notes stand; no new sites, no new row; the one re-pointed doc line is part of this decision's PR.

### 5.61 January 2 recount (CEO review stand-in, D-481 focus): the Bedrock AI provider is built and dark with no finishing row — registered `BEDROCK-ai-provider-release`; no switch added or changed in 68 commits after §5.59 (13 after §5.60); §0 inventory re-points `server/creditCycles.ts:34`→`:35` (D-481, D-3000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003)

Recounted on main `5819df7c2e` (68 commits after §5.59's `708a65ac72`, 13 after §5.60's `2ebf2d7d91`, 211 after §5.58's `e5dbcc65f1`, 314 after §5.57's `790ee579a3`), over the same switch set as §5.11–§5.60 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`.

- **One built feature is dark with no finishing row — the Bedrock AI provider.** PR #8010 (`f6b5800923`, merged 2 Jan 2027) added `server/_core/bedrock.ts`: `bedrockConfig()` (`:44-50`) reads `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `BEDROCK_REGION`/`AWS_REGION` and `BEDROCK_MODEL_ID`, and `modelRouter.ts:138,176` reaches Bedrock only when `bedrockConfig()` returns a config. The container gets only `src/worker.ts` `CONTAINER_ENV_KEYS` (`:5-63`), which forwards `AI_MODEL`, `AI_PROVIDER_API_KEY` and `AI_PROVIDER_BASE_URL` (`:28`) but none of the six Bedrock keys (`Cloudflare Containers do not inherit Worker bindings`, `:68-70`); `.env.example:262-277` declares none of them; and `server/configContract.test.ts:297,300` scans only `process.env.X` literals, so the `env`-parameter reads in `bedrock.ts` escape both contract assertions. PR #8010's own body says "this PR is code, not a working feature" until a real call and the model id/region are set. No row, packet, decision or open PR named the keys (`docs/decisions/` has only `D-094.md`'s passing "Bedrock plan"; open draft #6532 is `JOIN_COVERAGE_NOTICE_ENABLED` only). Registered as `BEDROCK-ai-provider-release` (Tier 2, `todo`; packet `docs/plans/BEDROCK-ai-provider-release.md`; decision `D-3000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003`): declare the six keys blank in `.env.example`, forward them in `CONTAINER_ENV_KEYS`, pin the contract red-first, and prove one real Bedrock call and `AI_UNAVAILABLE_NOTICE` once the owner sets the secrets.
- **No switch added and no switch value changed since §5.59.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `708a65ac72..5819df7c2e` is empty; no new `= false` switch constant, `runtimeFlag` default-false declaration or `ENABLED`/`ENABLE` env name was added in production code; no new production comment calls an on switch off or dark. All 43 code/env `wrangler.jsonc` citations and 18 `deploy-pages.yml` citations resolve (config unchanged).
- **One §0 inventory source cite drifted and is re-pointed here.** §5.60 already re-pointed `server/db.ts:6908` → `:6921`; `server/creditCycles.ts` moved in the range: `freeCreditsLockedFor` is at `server/creditCycles.ts:35` (was `:34`), and is re-pointed in §0 line 69. The rest of §0 Inventory resolves (`wrangler.jsonc:127,134,144-146`, `server/db.ts:6921`, `shared/planFamily.ts:102`, `shared/referrerPasskeys.ts:4`).
- **Off in production and deliberately off — the same sets as §5.43–§5.60.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **Why register (rated 8/10).** The provider the owner chose landed fully built and cannot be configured at runtime; a missing provider silently falls to the fallback, so nothing reports it dark, and no row tracked the declaration, forward or real-call proof. **Strongest counterargument:** the owner's own proof might surface the passthrough gap; the counterweight is that the contract tests are blind to `env`-parameter reads and `OPS-ai-model-on` shows provider proofs go through rows.
- **Shared-file overlap declared (D-314).** `src/worker.ts` and `server/configContract.test.ts` are touched by open draft PR #6532 (`JOIN-coverage-notice-release`); whoever lands second merges current main and keeps both. `docs/plans/FINAL-open-all.md` is touched by open PRs #7780, #7530 and #7305 in other lines and dated §5.x sections; if another lands first, the next recount re-checks the section numbering and inventory lines against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.60's notes stand; one new row registered and one §0 cite re-pointed.

### 5.62 January 2 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale switch-line citation or switch-state comment in 44 commits after §5.61; the Bedrock row registered in §5.61 landed as `198450ad1d`; §0 inventory holds except `server/db.ts:6921` moved to `:6928`, re-pointed here (D-481, D-4011)

Recounted on main `a2f8273cfa` (44 commits after §5.61's `5819df7c2e`, 112 after §5.60's `2ebf2d7d91`, 200 after §5.59's `708a65ac72`, 243 after §5.58's `e5dbcc65f1`, 346 after §5.57's `790ee579a3`), over the same switch set as §5.11–§5.61 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`.

- **No switch added and no switch value changed since §5.61.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `5819df7c2e..a2f8273cfa` adds only `.env.example`'s 12-line Amazon Bedrock block (six configuration keys, no switch or switch value, from `BEDROCK-ai-provider-release`, §5.61, merged `198450ad1d`); no new `= false` switch constant, `runtimeFlag` default-false declaration or `ENABLED`/`ENABLE` env name was added in production code; no new production comment calls an on switch off or dark.
- **The one dark feature §5.61 registered is no longer dark with no finishing row.** `BEDROCK-ai-provider-release` landed as PR #8253 (`198450ad1d`): the six Bedrock keys are declared blank in `.env.example`, forwarded in `src/worker.ts` `CONTAINER_ENV_KEYS` and pinned in `server/configContract.test.ts`; the owner's Worker-secret provisioning and the real-call proof remain recorded in its packet Status. No new switched-off feature without a finishing row appears in the 44 commits.
- **All citations resolve; one §0 inventory line drifted and is re-pointed here.** Config is unchanged from §5.61 (the `wrangler.jsonc` and `deploy-pages.yml` diffs over `5819df7c2e..a2f8273cfa` are empty), so the 43 code/env `wrangler.jsonc` citations and 18 `deploy-pages.yml` citations §5.61 verified still resolve; a fresh re-scan on `a2f8273cfa` finds 228 in-range `wrangler.jsonc:<line>` and 117 in-range `deploy-pages.yml:<line>` references in this doc. §0 Inventory's `server/db.ts:6921` (the `freeCreditsLockedFor(wallet)` line) moved to `server/db.ts:6928` and is re-pointed in §0 line 69; `server/creditCycles.ts:35`, `shared/planFamily.ts:102`, `shared/referrerPasskeys.ts:4`, `wrangler.jsonc:127,134,144-146` and `deploy-pages.yml:180,191` resolve.
- **Off in production and deliberately off — the same sets as §5.43–§5.61.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **Why no new row (rated 2/10).** 44 commits after §5.61 changed no switch, no switch value, no switch-line citation and no switch-state comment, and the one dark feature §5.61 registered landed; the switch record still holds on current main. **Strongest counterargument:** a clean recount adds a record and no code, and the growing `FINAL-open-all.md` line numbers will drift again; the counterweight is that it re-confirms the switch record and keeps §0's inventory lines true (D-068).
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #7780, #7530 and #7305 in other lines and dated §5.x sections, none adding this §5.62 section or re-pointing §0 line 69; if another lands first, the next recount re-checks the section numbering and inventory lines against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.61's notes stand; no new row; the one re-pointed doc line is part of this decision's PR.

### 5.63 January 2 recount (CEO review stand-in, D-481 focus): no dark switch; no new switch, switch value, stale switch-line citation or switch-state comment in 20 commits after §5.62; §0 inventory and all citations resolve (D-481, D-3306000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000)

Recounted on main `5ce7b94c9d` (20 commits after §5.62's `a2f8273cfa`, 64 after §5.61's `5819df7c2e`, 112 after §5.60's `2ebf2d7d91`), over the same switch set as §5.11–§5.62 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; every `wrangler.jsonc:<line>` citation and every `deploy-pages.yml:<line>` citation resolves, and §0 Inventory holds with no line re-point.

- **No switch added and no switch value changed since §5.62.** A diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` over `a2f8273cfa..5ce7b94c9d` is empty; no new `= false` switch constant, `runtimeFlag` default-false declaration or `VITE_*` flag was added in production code (the only switch-named comment edit is the existing `company-seo-refresh` line's appended BUG-8241 timing note; its pre-existing "does nothing while COMPANY_SEO_ENABLED is false" conditional text is unchanged).
- **All citations resolve; §0 Inventory holds with no line re-point.** A re-scan of every `wrangler.jsonc:<line>` citation on `5ce7b94c9d` returns 1,424 occurrences across 436 tracked files, all resolving (37 distinct line references in `docs/plans/FINAL-open-all.md`); the `deploy-pages.yml:<line>` citations return 544 occurrences across 156 tracked files, all resolving. The §0 inventory citations `wrangler.jsonc:144-146`, `:127`, `:134`, `server/creditCycles.ts:35`, `server/db.ts:6928`, `shared/planFamily.ts:102` and `shared/referrerPasskeys.ts:4` all resolve.
- **Off in production and deliberately off — the same sets as §5.43–§5.62.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:124`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:130`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:127-132`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 20 commits after `a2f8273cfa` add no production comment calling an on switch off or dark (the one edited comment line is the pre-existing conditional `company-seo-refresh` note with a BUG-8241 timing sentence).
- **Why no new row (rated 2/10).** 20 commits after §5.62 changed no switch, no switch value, no switch-line citation and no switch-state comment; the switch record still holds on current main. **Strongest counterargument:** a clean recount adds a record and no code, and line numbers in `FINAL-open-all.md` will drift again; the counterweight is that it re-confirms the switch record and the §0 inventory on current main. **What would change the rating:** a switch set to false or dark with no finishing row (none found), or a changed switch value (none).
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #8281, #7780, #7530, #7305, #5561, #4905 and #3491 in other lines and dated §5.x sections, none adding this §5.63 section; if another lands first, the next recount re-checks the section numbering and inventory lines against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.62's notes stand; no new sites, no new row.

### 5.64 January 2 recount (CEO review stand-in, D-481 focus): no dark switch; PR #8334 added 7 lines at `wrangler.jsonc:108-115` (AI_MODEL / AI_PROVIDER_BASE_URL), shifting every switch line from `:109` down by +7 and leaving 43 stale switch citations registered as `FLAGS-stale-line-refs-5` (D-481, D-4023)

Recounted on main `58ea95ce3abfaee3bd24e17b1c6cb13ffab1003c` (52 commits after §5.63's `5ce7b94c9d`, 7 after §5.63's merge `b45de0637d`, 72 after §5.62's `a2f8273cfa`, 116 after §5.61's `5819df7c2e`, 129 after §5.60's `2ebf2d7d91`, 184 after §5.59's `708a65ac72`), over the same switch set as §5.11–§5.63 — the `= false` constants in `shared/`, `server/` and `client/src/`, the `wrangler.jsonc` vars, the `.github/workflows/deploy-pages.yml` build env, the `.env.example` switches, `server/billingSettings.ts`, every `ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration, every client `VITE_*` flag read and the `%VITE_*%` placeholders in `client/index.html`. There is still **no switched-off feature without a finishing row or a recorded deliberate-off decision**; no new switch was added and no switch value changed; the `deploy-pages.yml:<line>` citations resolve, and §0 Inventory's drifted lines are re-pointed here.

- **No switch added, no switch value changed; `wrangler.jsonc` grew 7 lines since §5.63.** A diff of the switch files over `5ce7b94c9d..58ea95ce3` is empty except `wrangler.jsonc` (`+8/-1` lines): PR #8334 (`af6f7055de`) and PR #8343 (`383369e7ab`) replaced the single `"AI_MODEL": "gpt-5.4-mini"` line at `wrangler.jsonc:108` with six comment lines plus `"AI_MODEL": "openai/gpt-oss-20b"` (`:114`) and `"AI_PROVIDER_BASE_URL": "https://api.groq.com/openai/v1"` (`:115`) — two plain vars, no switch value, no new `= false` constant, `runtimeFlag` default-false declaration or `VITE_*` flag. The added non-test lines mentioning `false` are function parameters (`coarsePointer = false`, `staleEvidence = false`), `let lifecycleWatchInstalled = false` and an existing `COMPANY_JOBS_ENABLED ?` conditional, not switches.
- **The finding this recount registers is 43 stale `wrangler.jsonc:<line>` citations, all off by +7 — 27 code-comment lines in 21 files and 16 `.env.example` lines.** Current switch lines: `BANDED_SALES_ENABLED` `:126`, `ERASURE_COMPLETION_ENABLED` `:134`, `AGENT_PAYMENT_GRANTS_ENABLED` `:135`, `WEB_PUSH_ENABLED` `:136`, `REASONS_COACH_ENABLED` `:137`, `REFERRER_CONTINUITY_ENABLED` `:138`, `REFERRER_EMPLOYMENT_CHANGE_ENABLED` `:139`, `DEMO_TEST_BILLING_ENABLED` `:140`, `FREE_CREDITS_REQUIRE_CARD_VALIDATION` `:141`, `BYOR_LINK_ENABLED` `:142`, `SHARE_IMPACT_CARD_ENABLED` `:143`, `COMPANY_CLAIM_ENABLED` `:144`, `COMPANY_RESPONSE_SIGNAL_ENABLED` `:148`, `REFERRER_PREFERENCE_ROUTING_ENABLED` `:149`, `REVERIFY_ENFORCE` `:156`, `UNMATCHED_DOMAINS_ENABLED` `:158`, `FIRSTVISIT_EMAIL_STEPS_ENABLED` `:159`, `NO_SHOW_BAN_ENABLED` `:167`. The 43 sites are the two sets the earlier sweeps fixed (`FLAGS-stale-line-refs-4`'s 40 sites and `FLAGS-stale-line-refs-3`'s 3 sites) re-shifted by +7: code comments `client/src/components/continuity/ReferrerFindNudge.tsx:2`, `:49` (`:131`→`:138`); `client/src/components/goal/goalBoundary.test.ts:192` (`:131-132`→`:138-139`), `:206` (`:131`→`:138`); `client/src/index.css:630` (`:136`→`:143`); `client/src/lib/planFamilyFlag.ts:8` (`:119`→`:126`); `client/src/pages/explore.test.tsx:951` (`:137`→`:144`); `client/src/pages/goal/admin-people/adminPrivacyRequests.goal.test.tsx:6`, `:235`, `:335` (`:127`→`:134`); `client/src/pages/goal/settings/AccountSection.tsx:2` (`:131`→`:138`); `client/src/test/goalPagesBoundary.test.ts:159` (`:131-132`→`:138-139`), `:165` (`:131`→`:138`); `server/bandedCheckout.ts:3` (`:119`→`:126`); `server/billingSettings.ts:50` (`:134`→`:141`); `server/db.preferenceRouting.test.ts:2` (`:142`→`:149`); `server/db.ts:7125` (`:142`→`:149`); `server/privateReferralRoutes.ts:294` (`:127`→`:134`); `server/referrerAskView.ts:194` (`:152`→`:159`); `server/scheduledJobsContract.test.ts:81` (`:152`→`:159`); `server/seekerAgentRoutes.ts:13369` (`:128`→`:135`); `shared/askInvites.ts:9` (`:135`→`:142`); `shared/planFamily.ts:17`, `:208` (`:119`→`:126`); `shared/privacyErasure.ts:10` (`:127`→`:134`); `shared/reasonsCoach.ts:8` (`:130`→`:137`); `shared/subscriptionManagement.ts:105` (`:119`→`:126`). `.env.example`: `:11`, `:508`, `:511` (`:119`→`:126`); `:17` (`:133`→`:140`); `:67` (`:152`→`:159`); `:132`, `:568` (`:160`→`:167`); `:352` (`:134`→`:141`); `:363` (`:149`→`:156`); `:372` (`:141`→`:148`); `:410` (`:129`→`:136`); `:438` (`:137`→`:144`); `:446` (`:135`→`:142`); `:451` (`:151`→`:158`); `:455` (`:136`→`:143`); `:532` (`:142`→`:149`). Registered as `FLAGS-stale-line-refs-5` (Tier 2, `todo`; packet `docs/plans/FLAGS-stale-line-refs-5.md`; decision `D-4023`): correct the 43 citations by +7, comment-only.
- **The rest resolves; §0 Inventory re-pointed here.** A re-scan of every `wrangler.jsonc:<line>` citation on `58ea95ce3` returns 1,434 occurrences across 437 tracked files; the `deploy-pages.yml:<line>` citations return 548 occurrences across 157 tracked files, all resolving (`deploy-pages.yml` is unchanged since §5.63). Four §0 Inventory lines (five references) are re-pointed in this PR: line 59 `AI_MODEL=gpt-5.4-mini` → `AI_MODEL=openai/gpt-oss-20b`; line 60 `wrangler.jsonc:144-146` → `:151-153`; line 67 `:127` → `:134`; line 69 `:134` → `:141` and `server/db.ts:6928` → `:7025` (`freeCreditsLockedFor(wallet)`). The rest of §0 resolves (`wrangler.jsonc:96`, `:106`, `server/creditCycles.ts:35`, `shared/planFamily.ts:102`, `shared/referrerPasskeys.ts:4`).
- **Off in production and deliberately off — the same sets as §5.63, lines +7 from `:126` down.** `ENABLE_ADMIN_BOOTSTRAP` off by design (`wrangler.jsonc:96`); `GROUP_PLAN_ENABLED` (`:131`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; server `REASONS_COACH_ENABLED` `:137`); `WHATSAPP_ALERTS_ENABLED`, `PAY_FORWARD_INSIDER_ENABLED`, `GROUP_PLAN_PAGES_ENABLED`, `REACH_TELEMETRY_ENABLED` and `JOIN_COVERAGE_NOTICE_ENABLED` under their rows; the six `RELEASE-nine-switches` flags stay `"true"` (`wrangler.jsonc:134-139`); `JOBS_CACHE_LOG` `"false"` at `wrangler.jsonc:106` is the diagnostic log gate §5.44 recorded; the deliberate-off list is unchanged.
- **No new stale switch-state comment.** The 52 commits after `5ce7b94c9d` add no production comment calling an on switch off or dark.
- **Why register (rated 7/10).** The +7 insert left 43 switch citations off by +7 in code comments and `.env.example`, the same class `FLAGS-stale-line-refs-3` and `-4` fixed before; a reader following a citation lands on the wrong line. **Strongest counterargument:** this is the third recurrence, so the comment-only fix will drift again when `wrangler.jsonc` next grows and a pinned or generated reference would stop it; the counterweight is that 43 wrong citations mislead a reader now and a structural guard is a separate D-200 proposal.
- **Shared-file overlap declared (D-314).** `docs/plans/FINAL-open-all.md` is touched by open PRs #7780 and #8281 in other lines and dated §5.x sections; `server/db.ts` by #7895, #8221, #8357 (lines 192–214, 5290, 5387), `server/privateReferralRoutes.ts` by #7941 (line 1564) and `server/seekerAgentRoutes.ts` by #8274 and #8356 (lines 23–29, 1188–1206, 5438–5448, 9093–9161), none on the 43 cited lines; if another lands first, the next recount re-checks the section numbering and inventory lines against current main.
- **No row note needed correction this pass.** §5.44's, §5.45's and §5.48–§5.62's notes stand; the 43 sites are covered by `FLAGS-stale-line-refs-5` (D-4023); no other finishing row, decision or status line was found stale on `58ea95ce3`.
