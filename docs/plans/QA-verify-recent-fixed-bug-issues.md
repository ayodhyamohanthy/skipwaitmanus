# QA-verify-recent-fixed-bug-issues: verify and close the ten 22-25 Dec open bug issues already fixed on main

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1373.md) · `agent/queue/qa-verify-recent-fixed-bug-issues` · no dependencies. Implementation needs a separate assignment.

| Field | Value |
|---|---|
| Task / tier | `QA-verify-recent-fixed-bug-issues` / Tier 2 |
| Lane / branch | `qa-verify-recent-fixed-bug-issues` / `agent/queue/qa-verify-recent-fixed-bug-issues` |
| Depends on | none |
| Tracked issues | #5478, #5476, #5415, #5290, #5265, #5249, #5226, #4968, #4939, #4737 |
| Checked | main `e801825d6`, D-1373 |

## Why

The stand-in focus "open GitHub issues labelled bug or incident that no queue row covers yet" found ten open
`bug` issues from 22-25 Dec 2026 whose fix is already merged on `main` (all twelve fix merge commits are
ancestors of `e801825d6`), but which nobody verified on the live canonical release and closed. None of the
ten appears in `docs/plans/rows/`, and the four earlier verification rows (`QA-verify-fixed-bug-issues` 1113,
`QA-verify-newer-fixed-bug-issues` 1125, `QA-verify-orphaned-fixed-bug-issues` 1256,
`QA-verify-unmarked-fixed-bug-issues` 1257) track other lists, so the issues stay open and the bug list
cannot tell a fixed-but-unclosed issue from a live regression (D-591).

Evidence checked on main `e801825d6`, 27-28 Dec 2026 (all ten issues are OPEN with no verification comment):

| Issue | Open bug | Fix merged on main | Evidence on main |
|---|---|---|---|
| #5478 | Job sources: a failed read leaves no reason, the admin list hides rows, and `?status=` is ignored | PR #5479, `11493c158` (25 Dec 01:24Z) | `server/jobSources/catalogSyncStore.ts:777,787` writes `lastFailure`; `server/jobCatalogRoutes.ts:422` reads the total; `server/jobCatalogRoutes.test.ts:1202-1210` pins `?status=` filters |
| #5476 | ASK: a typed job link can be gone by the time Send is tapped | PR #5477, `d507d0ca4` mount probe (25 Dec 00:43Z); PR #5522, `512acc834` (`ASK-link-typed-words`, D-1230; 25 Dec 06:55Z) | `client/src/components/install/installSupport.ts:201-204` queues the input watcher's refresh on the next task; `e2e/typed-field-pending-work.e2e.ts`; probe remains at `useAskComposer.tsx:345-352` |
| #5415 | Send looks ready while the form is not: a tap returns before any request and only an inline error | PR #5417, `b5bebda33` (24 Dec 16:08Z) | `client/src/pages/explore/sendProblemField.ts:15`, `sendProblemField.test.tsx`; `AskDrawer.tsx:165` reads `sendProblemField` |
| #5290 | Referrer-prefs Live QA: home judged during the second wave of panel loads | PR #5302, `a0e783b61` (24 Dec 08:51Z) | `scripts/live-qa-referrer-prefs.mjs:94-114` requires the quiet state to hold for a quiet window |
| #5265 | Live QA referrer-prefs: captures fail as "still loading" with no record of what was pending | PR #5270, `ef03eeb61` (24 Dec 07:34Z) | `scripts/live-qa-referrer-prefs.mjs:168-188` records `facts.pending` from `pendingApiRequests` |
| #5249 | Device Live QA: iOS /explore LCP counts the journey's own taps | PR #5255, `80e9783cc` (24 Dec 07:07Z) | `e2e/devices/measure.ts:27-81` records `__firstInputAt` on pointerdown/mousedown/touchstart/keydown |
| #5226 | Live QA real devices: the Android leg leaves its demo referral request pending | PR #5234, `8854cf0e4` (24 Dec 06:28Z); PR #5239, `7539e7af0` (24 Dec 06:38Z) | `e2e/devices/journeys.ts:23,449,811-812` sweeps the run's own request and older leftovers through `scripts/deviceJourneyCleanup.mjs` |
| #4968 | Settings still offers WhatsApp verification and promises delivery after the switch is off | PR #4997, `cb99f08d4` (23 Dec 10:20Z) | `client/src/pages/goal/settings/alertChannels.tsx:99-120` gates the WhatsApp choice on `flags.whatsapp`; `alertChannels.test.tsx` |
| #4939 | P0: a cold API container makes /plans show a failure a retry would have hidden | PR #4984, `94153ea46` (23 Dec 09:30Z) | `client/src/components/plans/bandedSales.ts:109-111` retries only the offer read once on 503 inside the deadline |
| #4737 | Group Plan draft cancellation returns 409 and leaves the owned draft unchanged | PR #4778, `8990746e8` (23 Dec 04:12Z) | `server/groupPlanOrders.ts:183` `cancelDraft` |

- **Not covered.** Incident #6133 (`Release not verified: a620b21f`) belongs to the release-verify catch-up path
  (`.github/workflows/release-verify.yml:122-136`) and is not part of this row. The mount probe left by
  PR #5477 (`useAskComposer.tsx:345-352`) is diagnostic only and is not part of this row.
- **Board and pull requests checked 27 Dec 2026:** `docs/plans/rows/` has no row naming any of the ten issues;
  109 open pull requests name none of them.

## What to do (`owns`)

- **For each of the ten issues**: run the exact check on the live canonical release (skipwait.me and its live
  API), record the URL/command, measured result, deployed release SHA, date and the fixing PR/commit in
  `docs/qa/fixed-bug-issues-verification-5.md`.
- Close each verified-fixed issue with one evidence comment naming the live release SHA and the check.
- Leave any issue that still reproduces open with the exact failing check and report `blocked` so a fix row
  can be registered; do not close an issue on code reading alone.
- **`docs/plans/QA-verify-recent-fixed-bug-issues.md`** and its row file
  **`docs/plans/rows/1630-QA-verify-recent-fixed-bug-issues.json`** — Status line and row state only.

No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity,
privacy or legal-text change. Docs-only; focused script tests and required CI.

## 10/10 precheck (D-437)

- Any maintainer reading the bug list can trust that every open `bug` issue is either a live defect or awaiting
  evidence; no fixed-but-unclosed noise from 22-25 Dec remains.
- Truth: a close comment carries the live release SHA, the measured check and the fixing commit; a fix that is
  not live is never called fixed live.
- Privacy: no personal data, account id, token or employer secret in the verification record or comments.
- Failure stays honest: an unverifiable check keeps the issue open and reports the exact gap.

## Acceptance

- `docs/qa/fixed-bug-issues-verification-5.md` has one row per issue with the live check, result, release SHA,
  date and fixing PR/commit; each verified issue is closed with its evidence comment; any still-reproducing
  issue is left open with its failing check and a reported block. Required CI green on the exact head;
  docs-only.

## Status

- QA-verify-recent-fixed-bug-issues: done — DeepSeek V4.1 Flash · 6211 — 2026-12-28 — branch agent/queue/qa-verify-recent-fixed-bug-issues: live verification recorded in `docs/qa/fixed-bug-issues-verification-5.md` (live web/API `2af99eadf`, checked 27 Dec 19:25–19:55 UTC); 9 of the 10 issues verified fixed on live and closed with evidence (#5478, #5415, #5290, #5265, #5249, #5226, #4968, #4939, #4737); #5476 left open — D-1374 registers `ASK-composer-remount-link-loss` to find the composer-link-loss writer (probe live, no fix yet).
