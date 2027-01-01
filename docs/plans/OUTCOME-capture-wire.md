# OUTCOME-capture-wire: the built outcome-capture sweep and one-tap prompt never run

| Field | Value |
|---|---|
| Task / tier | `OUTCOME-capture-wire` / Tier 2 |
| Lane / branch | `outcome-capture-wire` / `agent/queue/outcome-capture-wire` |
| Packet | `docs/plans/OUTCOME-capture-wire.md` |
| Checked | main `aa9bddfed`, D-985 |
| Depends on | none (`OUTCOME-capture` is done) |

## Why

`OUTCOME-capture` (D-558, PR #3064) built the timed, consented one-tap "any news?" prompt after
Referred — 14/30/60 days, D-060 one prompt per person per UTC day, stop at the first reported
outcome, private answer — and its row is `done`. The two pieces that make it run were left outside
that row's `owns`, and no row or pull request has picked them up:

- **The sweep is never scheduled.** `server/outcomeCapture.ts:112` exports
  `createOutcomeCaptureSweep` and `:163` `runOutcomeCaptureSweep`, but
  `server/scheduledJobRegistry.ts:60` (`SCHEDULED_JOBS`) does not import or register it and
  `shared/scheduledJobs.ts:10` (`SCHEDULED_JOB_NAMES`) does not list it. Nothing else calls the
  sweep (`grep -rn "runOutcomeCaptureSweep|createOutcomeCaptureSweep"` matches only the module and
  its test), so no notification row is claimed, no prompt email is sent and no prompt is ever due.
- **The one-tap prompt is never mounted.** `client/src/components/outcome-capture/OutcomeCapturePrompt.tsx:60`
  is imported only by its own test. `client/src/pages/conversation/SeekerConversation.tsx:265` and
  `client/src/pages/conversation/ReferrerConversation.tsx:366` mount `OutcomePanel` when the request
  is accepted, but not `OutcomeCapturePrompt`, so even a person who opens the conversation sees no
  prompt.

The row's own status line says so: `docs/plans/FEATURE-map-gaps.md:111` — "Wiring the sweep into
the scheduled registry and mounting the prompt in the conversations are outside this row's owns;
1280/390 captures and the live check remain pending." `docs/plans/GOAL_UI_COVERAGE.md:283` already
claims the prompt is mounted in both conversations, which is drift. Live 21 Dec 2026: the live
entry bundle `assets/index-C5wxhIhz.js` has no "Any news on your referral" copy and the live API
(`d9d5eb90d`) has no outcome-capture job.

No open row or pull request covers it: `OUTCOME-capture` is done, `OUTCOME-referrer-notify-wire`
(D-556) wired the separate outcome-referrer notice, `OUTCOME-tracking` (D-426) is the outcome
report itself, and open PRs checked 21 Dec 2026 have no outcome-capture wiring.

## What to build (`owns`)

- **`server/scheduledJobRegistry.ts`**: register `outcome-capture-sweep` in `SCHEDULED_JOBS`
  (hourly `windowMs: 60 * MINUTE`, `leaseMs: 5 * MINUTE`, description ≤ 200 chars) calling
  `createOutcomeCaptureSweep()`; place it before the two search sweeps that stay last
  (`board-discovery-sweep`, `jobs-index-sweep`).
- **`shared/scheduledJobs.ts`**: add `"outcome-capture-sweep"` to `SCHEDULED_JOB_NAMES` in the same
  position as the registry entry.
- **`client/src/pages/conversation/SeekerConversation.tsx`**: mount
  `<OutcomeCapturePrompt key={`capture-${request.id}`} requestId={request.id} viewer="seeker" companyName={company} />`
  beside the accepted `OutcomePanel` (`:265`), only when the request is accepted/referred.
- **`client/src/pages/conversation/ReferrerConversation.tsx`**: mount the same prompt with
  `viewer="referrer"` beside the accepted `OutcomePanel` (`:366`).
- **Red-first tests**: `server/scheduledJobRegistry.test.ts` (the job is registered, the names
  match `SCHEDULED_JOB_NAMES`, the window/lease are valid, and with no database it reaches its
  store and fails visibly rather than skipping as `flag_off`); the pinned job-name list in
  `server/askExpirySweep.test.ts`; conversation tests (`SeekerConversation.goal.test.tsx` /
  `ReferrerConversation.goal.test.tsx` or a new `outcomeCapture.mount.test.tsx`) proving the prompt
  renders for an accepted request and not before acceptance.
- **Docs**: correct `docs/plans/GOAL_UI_COVERAGE.md:283` (it is mounted after this row) and
  `docs/plans/FEATURE-map-gaps.md:111` (wiring done), and update this packet's Status.
- **Proof**: focused Vitest files, `pnpm check`, `pnpm build`, 1280/390 captures of an accepted
  conversation showing the prompt, and a live readback after deploy (`GET /api/health` plus the
  admin jobs status naming `outcome-capture-sweep`).

Shares `server/scheduledJobRegistry.ts` and `shared/scheduledJobs.ts` with the open `PUSH-backend`
row, and `client/src/pages/conversation/ReferrerConversation.tsx` with the open `REFER-packet` and
`REFER-report-block-entry` rows (and `client/src/pages/conversation/` with `AUDIT-chat-money-guard`);
whoever lands second merges current main and keeps both changes.

## Never

- Change the 14/30/60-day schedule, the D-060 daily cap, the stop-at-first-outcome rule, the
  private answer write, the sharing rules (D-426/D-086), the copy or the outcome API.
- Add a schema, migration, route, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.
- Send a prompt to a suspended person or share an answer with the partner or company.

## Status

- `OUTCOME-capture-wire`: in progress — new-provider-19/deepseekv4.1-flash-1214 · cc05 — 2026-12-21 — branch agent/queue/outcome-capture-wire — registered `outcome-capture-sweep` in `server/scheduledJobRegistry.ts` and `shared/scheduledJobs.ts` (hourly, 5 min lease, before the two search sweeps), mounted `OutcomeCapturePrompt` beside the accepted `OutcomePanel` in `SeekerConversation.tsx` and `ReferrerConversation.tsx`, and corrected `GOAL_UI_COVERAGE.md` and `FEATURE-map-gaps.md`; focused tests pass (registry 4, contract 12, askExpirySweep 5, mount 2, conversation/outcome suites 115); 1280/390 captures and the live readback remain unverified until deploy.
- `OUTCOME-capture-wire`: registered by CEO review D-985 on 21 Dec 2026 (main `aa9bddfed`);
  build not started.
- `OUTCOME-capture-wire`: verification re-sync — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — [PR #4237](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4237) (head `984b3cb3a`, merged 2026-12-21T18:23:52Z) is merged as `a8c8aa45e`, an ancestor of main and of live API/web `45c596f6c`. Focused `server/scheduledJobRegistry.test.ts`, `server/askExpirySweep.test.ts`, `client/src/pages/conversation/SeekerConversation.goal.test.tsx`, `ReferrerConversation.goal.test.tsx` and `outcomeCapture.mount.test.tsx` pass 41/41 on main. Live readback: `GET /api/health` answers ok with `commitSha: 45c596f6c` and `schemaReconciled: true`; `GET /api/health/jobs` answers ok with `outcome-capture-sweep` present and `overdue: false` (41 jobs); live web `45c596f6c` serves `ReferralConversation-DF3ALk73.js` carrying both "Any news on your referral" and "Any news on the person you referred" and `outcome-capture`. Remaining leg: 1280/390 captures of an accepted conversation showing the prompt — no captures exist in the repo (the captures folder is outside this row's owns and the PR body records them unverified until deploy), and the prompt needs a signed-in accepted conversation at the due stage. Row left open (`todo`) with this remaining leg recorded.
- `OUTCOME-capture-wire`: verification re-sync — Kimi k3.1 pro · 50ee — 2026-12-23 — re-checked on main `5afa0151a` after [PR #5085](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5085) merged 20 minutes earlier: [PR #4237](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4237)'s merge `a8c8aa45e` is still an ancestor; `server/scheduledJobRegistry.ts:364` registers `outcome-capture-sweep` and `shared/scheduledJobs.ts:11` lists it; `SeekerConversation.tsx:267` and `ReferrerConversation.tsx:389` mount `OutcomeCapturePrompt`; `server/scheduledJobRegistry.test.ts`, `server/askExpirySweep.test.ts`, `SeekerConversation.goal.test.tsx`, `ReferrerConversation.goal.test.tsx` and `outcomeCapture.mount.test.tsx` pass 41/41 on that head under Node 22 (this Mac's default Node 20.11 cannot start a jsdom 30 worker). Live API `2cd4eca17` answers `/api/health` ok with `schemaReconciled: true` and `/api/health/jobs` with `outcome-capture-sweep` present and `overdue: false` (41 jobs); live web `index-CsUl4RF0.js` loads `ReferralConversation-ivktDbbi.js` carrying both "Any news on your referral" and "Any news on the person you referred" and `outcome-capture`. Remaining leg is the 1280/390 captures of an accepted conversation at a due stage showing the prompt: `design/goal-ui/captures/outcome-capture-wire/**` is in no row's `owns` (this row's list omits it), so a re-sync can only re-record the gap, and the prompt needs an accepted referral 14/30/60 days after Referred that no demo account holds. Row left open (`todo`).
- `OUTCOME-capture-wire`: parked at the owner's access — Kimi k3.1 pro · 50ee — 2026-12-23 — the picker re-handed this row within a minute of [PR #5115](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5115) merging (a re-sync whose PR merged has its markers in main, so `holderOf` on the lock answers null and the D-1155 lease is gone), and a second re-sync could only repeat the first; so the row now carries `needsAccess: demo-accounts` with its reason (D-1028) and the picker skips it with `waits for demo-accounts: …` until the capture leg or the demo credentials are supplied. Status stays `todo`.
- `OUTCOME-capture-wire`: unblock ruling (D-60000000000000000000000) — CEO review (D-085, D-515 stand-in — the board's red, blocked and re-sync rows) — 2026-12-31 — `needsAccess: demo-accounts` and its reason cleared; `owns` adds `design/goal-ui/captures/outcome-capture-wire/**` and `e2e/outcome-capture-wire.e2e.ts`; fresh carrier `agent/queue/outcome-capture-wire-20261231`; `syncedTo` D-60000000000000000000000. Live 16:20Z: `/api/health` ok (`commitSha` `e21370c0dd09ed7430c226d80454187b59b8769e`, `schemaReconciled` true), `/api/health/jobs` ok with `outcome-capture-sweep` present and `overdue: false` (42 jobs, none overdue), home `git-commit` `e21370c0dd…` and `assets/ReferralConversation-muqTnTV7.js` carrying both prompt headings and `outcome-capture`. Remaining leg: 1280x900 and 390x844 captures of an accepted conversation showing the prompt from a local e2e journey that seeds a referred request with a 14-day-old referred proof and signs the seeker and referrer in on the dev plane; no rebuild of the merged wiring; no demo credential.
- `OUTCOME-capture-wire`: in progress — DeepSeek V4.1 Flash · 6109 — 2026-12-31 — branch `agent/queue/outcome-capture-wire-20261231` — capture leg only: a browser e2e journey seeds a referred request (14-day-old referred proof) on the local e2e database, opens `/conversation/:id` as seeker and referrer, asserts `OutcomeCapturePrompt`, and writes 1280x900 and 390x844 captures into `design/goal-ui/captures/outcome-capture-wire/`; no rebuild of the merged wiring.
- `OUTCOME-capture-wire`: done — 54f8447db8 — DeepSeek V4.1 Flash · 6109 — 2027-01-01 — branch `agent/queue/outcome-capture-wire-20261231` — `e2e/outcome-capture-wire.e2e.ts` (new; added to the e2e shard plan, +13 s) seeds a fictional acme.example referred request whose `progress` (`intro_made`) event is 14 days old — the first outcome-capture milestone — per width on the local e2e database, signs a fresh seeker and referrer in on the dev plane with the referrer's real D-057 work-email step-up, opens `/conversation/:id` at 1280x900 and 390x844 and asserts the prompt region (`Any news on your referral at acme.example?` / `Any news on the person you referred at acme.example?`) with all four one-tap answers for both viewers and no prompt on a pending request; 2/2 passed in 20.3 s; captures `seeker-1280.png`, `seeker-390.png`, `referrer-1280.png`, `referrer-390.png` and `PROOF.md` in `design/goal-ui/captures/outcome-capture-wire/`; live readback `GET /api/health` ok (`commitSha` `e21370c0dd09ed7430c226d80454187b59b8769e`, `schemaReconciled` true) and `GET /api/health/jobs` ok with `outcome-capture-sweep` `overdue: false` (42 jobs, none overdue); `pnpm check`, design-token audit, deploy-migration lint, deploy-trigger check, `e2eShardPlan.mjs --check` and the shard tests 15/15 green; full vitest and required CI in the PR.
