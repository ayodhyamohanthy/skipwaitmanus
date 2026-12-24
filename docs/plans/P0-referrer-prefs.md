# P0: saved referral preferences are asked for again (D-492)

**Owner report, Dec 9 2026:** "referral preferences are already saved but it is not saved. it is again asking user". The screenshot shows the referrer home for a referrer verified at a company. It has a "Your next step" block saying "Set your roles and monthly capacity so people can find the right referrer" with a black **Set referral preferences** button, and the figures 0 waiting, 0 expiring and **8 / 8** monthly capacity.

## Original cause — baseline before repair

- **The save works.** "8 / 8" is the saved `profiles.referralCapacity`; the default would be 3 (`server/db.ts:6615`). GET and PUT `/api/referrer-preferences` read and write the same `profiles` row by `identity.account.id` (`server/profileRoutes.ts:118,144`, `server/db.ts:423-467`), and the wizard refreshes `["referrer-home"]` and `["referrer-setup"]` after saving (`GoalReferrerSetup.tsx:219`).
- **The home never checks for saved preferences.** `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:207-213` picks the next step in this order:
  1. at capacity: "Review open referrals"
  2. any waiting: "Open referral queue"
  3. paused: "Review referral settings"
  4. otherwise: "Set referral preferences"

  Step 4 is the fallback. So every verified referrer with nothing waiting is told to set preferences, whether or not they have. The screenshot is that case.
- **The setup page always starts over.** Referrer sign-in lands on `/referrer-setup` by default (`client/src/lib/referrerSignIn.ts:7`). `GoalReferrerSetup.tsx:81,205-220` opens the four-step wizard at step 1, "Which roles can you judge?", for every verified referrer. The fields are pre-filled, but a returning referrer is still walked through setup on every sign-in.
- **`/verify` always ends with "Set up referring"** (`client/src/pages/goal/verify/GoalVerify.tsx:254`), even though it already loads the preferences (:87).

## Row: `P0-referrer-prefs-prompt` (Tier 2, P0)

**Owns:**
- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`
- `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`
- `client/src/components/referrer-home/referrerData.ts`
- `client/src/pages/goal/verify/GoalVerify.tsx` (the finish step only)
- `client/src/pages/referrerHomeGoal.test.tsx`, `client/src/pages/referrerSetup.test.tsx`, `client/src/pages/verifyGoal.test.tsx` and the existing `/verify` consumer test `client/src/pages/verify.test.tsx`, with focused tests beside the owned pages
- `scripts/live-qa-signed-in.mjs` and `scripts/liveQaSignedIn.test.ts` (bounded existing demo-referrer navigate/capture support)
- this packet

The primary announced the supporting live-QA scope: extend the existing referrer navigate journey from home to the setup summary for 1280/390 captures. A separate worker owns those two runner files. This supports the existing acceptance criteria; it creates no task or policy, and adding a route to the runner is not capture proof.

1. **Reproduce first.** Add a failing page test: a verified referrer with saved areas, nothing waiting, not paused and not at capacity. The baseline above shows "Set referral preferences".
2. **One definition of "set up".** The shared `hasReferrerPreferences` helper in `referrerData.ts` checks for at least one saved area; verification or capacity alone does not mean preferences are saved. `deriveReferrerHome` projects that result as `hasPreferences`; home, setup and `/verify` use the same saved-area definition. Both save paths always write at least one area.
3. **Home.** Show "Set referral preferences" only after a successful read with no saved areas. With saved preferences and no higher-priority capacity, waiting or paused action, confirm that preferences are saved and provide an "Edit referral settings" text link to `/referrer-setup`. Notification wording must match the saved setting and pause state; never promise email when notifications are off or referring is paused. There is still one black commit at most (D-150). When there is nothing to do, the block may have no black button.
4. **Setup page.** With saved preferences, open on a **Ready** summary: roles, levels, monthly capacity, paused or open status and truthful notification information, each as plain text. Include an **Edit** button that starts the pre-filled wizard and a **Go to referrer home** link. A referrer without preferences still gets the wizard at step 1. Do not change the sign-in destination or anything in `referrerSignIn.ts`; the login rule pins stay untouched (D-030).
5. **`/verify` finish.** Saved preferences lead to referrer home; a successful empty read leads to setup. Pending or failed reads show neither completion prompt; an error offers retry instead of suggesting that saved preferences are missing.
6. **Loading and errors.** While preferences load, show neither prompt. If loading fails, show the existing retry state, never "Set referral preferences" (D-153: no untrue sentence). Apply this distinction to home, setup and the `/verify` finish.
7. **Proof:**
   - Focused Vitest for each state: no preferences, saved preferences, paused, waiting, at capacity, loading, and error with retry.
   - `client/src/pages/loginRule.test.tsx` and `signIn.test.tsx` stay green.
   - Captures at 1280 and 390 of the home and the setup summary, signed in as the demo referrer with saved preferences.

No server, schema or money change.

**Human:** A returning referrer wants confirmation that their work was saved, fears losing settings and expects to edit only when needed. Fogg's effort reduction and Hirsh's uncertainty reduction ([psychology sources](../PSYCHOLOGY.md)) support saved-state confirmation and explicit retry rather than repeating setup; loops L4/L6 preserve participation and saved progress.

**10/10 target (D-437):** On the first and every returning visit, any referrer, supported language, device or entry path gets the right saved/empty state, can review and edit without repeating setup, and understands actual notification and pause settings. Keyboard and screen-reader users must complete the same journey; slow, offline, empty and failed reads must preserve trust and offer recovery. Saved-state confirmation within 30 seconds and an effortless return are targets, not measured outcomes. Timings, accessibility journeys and desktop/phone screenshots remain pending.

Gauge target: intent 2 · win 2 · trust 2 · return 2 = 8/8 (recognize saved work, avoid repeating setup, state notification truth, preserve a useful return). Measured timings and visual/journey proof are pending; this is not a verified score.

## Read and integration receipt

Primary receipt, 2026-12-12: main `f8d59f2608` and D-492 through D-513 actually read/current. Prior inherited `be94f444f` was docs-only; official takeover `378beba55`; integration `92b88bcac` pushed on `agent/queue/p0-referrer-prefs-prompt`. No prior task PR. The registry sync to D-513 records that read receipt; it does not complete acceptance.

## Local evidence and remaining proof

Primary-reported local evidence, 2026-12-12; these runs are recorded here, not rerun in this docs/registry step:

| Check | Exact final command | Observed result |
| --- | --- | --- |
| Home and setup | `LANG=en_US.UTF-8 pnpm vitest run client/src/pages/referrerHomeGoal.test.tsx client/src/pages/referrerSetup.test.tsx --maxWorkers=1` | Corrected meaningful filtered reproduction before runtime repair: 4 failed, 7 passed, 35 filtered. Final full run: 49/49 passed. |
| Verify finish | `LANG=en_US.UTF-8 pnpm vitest run client/src/pages/verifyGoal.test.tsx --maxWorkers=1` | Meaningful red before repair: 24 passed, 4 failed. Final: 28/28 passed. |
| Auth and regressions | `LANG=en_US.UTF-8 pnpm vitest run client/src/pages/loginRule.test.tsx client/src/pages/signIn.test.tsx client/src/pages/referrerHome.test.tsx client/src/pages/referrerHomeCapacityTruth.test.tsx --maxWorkers=1` | 42/42 passed: login rule 9, sign-in 10, referrer home 17, capacity truth 6. |

Total: **119 distinct tests across 7 files**. The separate capacity command `LANG=en_US.UTF-8 pnpm vitest run client/src/pages/referrerHomeCapacityTruth.test.tsx --maxWorkers=1` passed 6/6; those are the same six included in the 42/42 run and add no distinct tests.

Observed passing static checks: `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `git diff --check`. Typecheck (`pnpm check`), build (`pnpm build`) and required PR CI remain pending; no outcome is claimed for them.

**Local visual acceptance: UNVERIFIED.** Existing fixture previews at loopback port 3176 (frozen `92b88bcac`) and 3177 (candidate) are synthetic only. IAB failed twice with `browser guest not attached (webview not ready)`; zero screenshots were obtained. Canonical demo-referrer home/setup captures at 1280/390 remain pending. QA runner support adds the route, but future capture is not present proof.

**Canonical and landing:** Canonical readiness HTTP 200 at `25aa3cf3d7` was observed; it does not prove this repair. Production readiness incident [#2509](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2509) remains open and holds routine landing. Canonical acceptance, captures and exact required CI remain pending.

## Status

- P0-referrer-prefs-prompt: make-green takeover — DeepSeek V4.1 Flash · 59b9 — 2026-12-24 — merged origin/main (`e8f55ff2f`) into agent/queue/p0-referrer-prefs-prompt after the D-1191 fixture limit raise landed (#5220); CI on the merged head running. Next: dispatch the referrer-prefs fixture mode once on main, inspect and link the four 1280/390 saved-state captures with web/API SHAs on PR #4843.
- P0-referrer-prefs-prompt: blocked on demo referrer production state — new-provider-18/deepseekv4.1-flash-1214 · 9753 — 2026-12-23 — PR #4843 head `c5237d83a` CI green (typecheck, unit shards, unit+component+route, e2e journeys, production build, queue gate, CodeQL, Analyze); the runner's `preferenceState` labeling is ready. Remaining acceptance needs 1280/390 captures of the saved-idle home and the Ready summary signed in as the demo referrer with saved areas and no waiting request. Live QA run 51263246067 (06:20 UTC) shows 2 waiting sandbox requests on the demo referrer (one added by the failed network QA run 51254138394) and `/referrer-setup` opens the step-1 wizard (no saved areas). The read-only navigate runner cannot prepare demo data, and no QA mode saves `preferAreas` or sweeps arbitrary sandbox requests. Needs an owner/QA write to save the demo referrer's preferences and clear the waiting requests, or a new row for demo-referrer saved-state preparation. Row stays `todo`; PR #4843 stays a held draft.
- P0-referrer-prefs-prompt: make-green takeover — new-provider-18/deepseekv4.1-flash-1214 · 9753 — 2026-12-23 — merged origin/main into agent/queue/p0-referrer-prefs-prompt (`6650e62da`), which brought PR #4863's alerts boundary-list fix and cleared the red CI on PR #4843 (the failures were main's alerts/goalPagesBoundary tests, not this branch's runner change); CI on `6650e62da` is green (typecheck, unit shards, unit+component+route, e2e journeys, production build, queue gate, CodeQL, Analyze); focused suites 170/170 + 124/124, `pnpm check`, token audit, migration lint, deploy triggers, shared-file drift and build pass; full vitest 31,504 passed with 6 parallel/macOS script flakes that pass alone. PR #4843 stays a held draft (saved-state proof outstanding; row stays `todo`, hold unchanged).
- P0-referrer-prefs-prompt: build-ahead takeover GPT-6.3 Astra (Xingchi 1) · 5aa9, 23 Dec 2026, `adbdabda0`, in progress: distinguish the idle home with saved preferences and the returning referrer’s Ready summary from the queue and wizard in read-only 1280/390 navigation captures. #2536 merged; [run 51195332064](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51195332064) showed a waiting request and the first setup step. Saved-state proof outstanding; row stays `todo`, hold unchanged.
- P0-referrer-prefs-prompt: verification re-sync (D-986) — new-provider-19/deepseekv4.1-flash-1214 · 6be8 — 2026-12-23 — PR #2536 (head `7633d108a`) merged as `7acc7e0f9`, both ancestors of main `fc65794c5`; exact-head CI run 49079109346 success. On current main `fc65794c5`: `hasReferrerPreferences` (saved areas only) at `referrerData.ts:76`, home saved-state confirmation with "Edit referral settings" (`GoalReferrerHome.tsx:266,306`), setup Ready summary with Edit and "Go to referrer home" (`GoalReferrerSetup.tsx:30,164,166`), and `/verify` saved→home / empty→setup / pending-or-error→neither; focused suites `referrerHomeGoal.test.tsx`, `referrerSetup.test.tsx`, `verifyGoal.test.tsx`, `loginRule.test.tsx` and `signIn.test.tsx` 124/124 pass on the branch merged with main (Node 22). Live web `a4f3ebfaa`, API `c5538972f`; live QA (signed in) run 51158238554 (release `a4f3ebfaa`) captured `/referrer-home` and `/referrer-setup` at 1280 and 390 as the demo referrer with status 200 and no failures. Remaining live acceptance NOT met, so the row stays `todo`: the packet's 1280/390 captures of the home saved state and the setup Ready summary with saved preferences still need the demo referrer to have saved areas and no waiting request; the prior verification found the demo referrer has no saved areas and one waiting request, and this run's summary shows no state change (the captures were not re-inspected visually in this session; the prior finding stands).
- P0-referrer-prefs-prompt: verification re-sync (D-986) — DeepSeek V4.1 Flash 1214 · f2bd — 2026-12-22 — PR #2536 merged as `7acc7e0f9` (head `7633d108a`, [CI 49079109346 green](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49079109346); merge CI run 49079762975 green); live web `c30ddde9` includes the merge. Passed: focused suites `referrerHomeGoal.test.tsx`, `referrerSetup.test.tsx`, `verifyGoal.test.tsx`, `loginRule.test.tsx` and `signIn.test.tsx` 124/124; code on main has `hasReferrerPreferences` (saved areas only), home saved-state confirmation with "Edit referral settings", setup Ready summary with Edit and "Go to referrer home", and `/verify` saved→home / empty→setup / pending-or-error→neither; live QA (signed in) run 51030332422 (release `aaec8483a`) captured `/referrer-home` and `/referrer-setup` at 1280 and 390 as the demo referrer with status 200 and no failures. Remaining live acceptance NOT met, so the row stays `todo`: the live QA captures show the demo referrer without saved areas (setup opens the step-1 wizard "Which roles can you judge?", not the Ready summary) and with one waiting request (home shows "Open referral queue", not the saved-preferences confirmation), so the packet's 1280/390 captures of the home saved state and the setup summary with saved preferences are still missing. Confirmed again by live QA run 51033101043 (release `92119ed1c`): `/referrer-home` and `/referrer-setup` answer 200 at 1280 and 390 with no failures, and the captures still show the step-1 wizard "Which roles can you judge?" on setup and the waiting-request prompt on home.
- P0-referrer-prefs-prompt: in progress — GPT-6.1 Sol · 1205 — 2026-12-12 — `/verify` awaits the preference-backed destination; PR #2536 code head `560157d9` CI run 48924892684 passed typecheck, all three unit shards, e2e journeys and production build; local validation blocked by shared dependency `EPERM`; 1280/390 captures and canonical acceptance pending; incident #2509 holds landing.
