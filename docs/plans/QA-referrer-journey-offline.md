# QA-referrer-journey-offline: a live signed-in offline/error step in the referrer-journey Live QA mode

**Registration · 27 Dec 2026 · `todo` · Tier 2.** [D-1292](../decisions/D-1292.md) · `agent/queue/qa-referrer-journey-offline` · no dependencies.

**Who it is for:** `JOURNEY-referrer-10` (D-462, D-1251), the acceptance gate for warm referrer outreach. Its remaining legs are (a) real VoiceOver/TalkBack traversal, (c) a live signed-in offline/error step on the canonical referrer screens, and (d) the founder's work-inbox and real-referral evidence. (b) language is met. This row owns (c).

## Why

`JOURNEY-referrer-10` is `todo` on `agent/queue/journey-referrer-10-acceptance-20261225-20261226` with all five dependencies done. The notes of 25-26 Dec 2026 (D-1251, PR #5601, Buffy · 3127) record (c) as unverified: the component-level error/offline tests pass (7 files / 194 tests) but the live `referrer-journey` mode has no offline/error step, and no open row owns the runner script.

- `scripts/live-qa-referrer-journey.mjs:18` imports only `PHONE, evaluateBudget, throttleSlow4G` from `./liveQaNetwork.mjs`; the runner has no `setOffline` and no offline/error step.
- The seeker mode has the pattern: `scripts/live-qa-seeker-journey.mjs:224-231` runs `offline-draft` (disconnect, press Send, reconnect) and checks `scripts/liveQaNetwork.mjs:25` `offlineProblems`.
- The screens already carry the states the step proves: the app-wide "You're offline." notice (`client/src/components/goal/wrapper/GoalNotice.tsx`), Inbox's "You're offline. Reading still works; new messages load when you're back." and "Try again" (`client/src/pages/goal/inbox/GoalInbox.tsx:186,193,205`) and `GoalErrorState` with a retry on the referrer pages (`client/src/pages/goal/referrer/GoalReferrer.tsx:233,317,473`).
- No open row owned `scripts/live-qa-referrer-journey.mjs`: the 69 open rows checked 27 Dec 2026; only the done rows `QA-referrer-journey-live` and `REFER-honest-vouch` list it.

## What to build (`owns`)

- **`scripts/live-qa-referrer-journey.mjs`**: add a live signed-in offline/error step to the `referrer-journey` mode. On the canonical referrer screens (`/inbox` and `/referrer-home` at 390 and 1280) set the referrer context offline, trigger the read, assert the honest offline/error state — the "You're offline." notice or the screen's `GoalErrorState` with its "Try again" control, no false success, no blank page and no dead end — then reconnect and assert the page recovers to the referrer's real queue or its honest empty state. The step creates no request and no state transition; capture a screenshot and ARIA snapshot per width and let the existing cleanup run.
- **`scripts/liveQaReferrerJourney.mjs`**: the pure helpers for the offline/error assertions (reuse `offlineProblems` from `scripts/liveQaNetwork.mjs` or a referrer-specific equivalent), directly testable.
- **`scripts/liveQaReferrerJourney.test.ts`**: red-first unit tests for the pure contracts: an honest offline notice or error state with a retry passes; a blank page, an invented success or a missing retry fails; recovery after reconnect is required; no write is allowed while offline; the summary stays complete and redacted.
- **`.github/workflows/live-qa.yml`** and **`scripts/liveQaWorkflows.test.ts`** only if the mode needs a workflow change; the `referrer-journey` mode stays manual-dispatch only.
- **`docs/plans/QA-automated-testers.md`**: record the new offline/error step in the referrer journey mode section.
- **`docs/plans/QA-referrer-journey-offline.md`**, **`docs/plans/tasks/1484-QA-referrer-journey-offline.json`**, **`docs/plans/assignments.json`**: this packet, the row file and row state only.

No other files. No new dependency, schema, migration, switch, environment key, price, money, login, identity, privacy or legal-text change. No product copy or page change: if the live step finds a broken state, it is reported and becomes its own fix row ahead of the acceptance (D-462 (3)).

## Acceptance

- Red-first `scripts/liveQaReferrerJourney.test.ts` fails before the step and passes after.
- A manual dispatch of `Live QA (signed in)` with `mode=referrer-journey` on a live release records the offline/error step at 390 and 1280: while the context is offline the signed-in referrer screen shows its honest offline/error state and a retry, no request or transition is created, and after reconnect the screen recovers; cleanup still leaves no run-owned requests.
- `pnpm check`, the focused Vitest files and `pnpm build` pass on the branch merged with current `main`; required CI green on the exact head.
- No new dependency, schema, migration, switch, environment key, price, money, login, identity, privacy or legal-text change.

## Status

- Registered by the `JOURNEY-referrer-10` unblock (D-200/D-378), 27 Dec 2026, main `c07b7d374`; build pending.
- QA-referrer-journey-offline: in progress — DeepSeek V4.1 Flash · 1e95 — 2026-12-27 — branch agent/queue/qa-referrer-journey-offline.
