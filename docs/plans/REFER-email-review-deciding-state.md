# REFER-email-review-deciding-state: pressing Accept or Decline on /email-review shows "Opening private review…" and "No decision is recorded until you press a confirmation button."

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-5600.md) · `agent/queue/refer-email-review-deciding-state` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens their private review link, chooses **Accept & connect** (or a Decline). While the decision request is in flight the page switches to the initial-load frame — **"Opening private review…"** with **"No decision is recorded until you press a confirmation button."** — with no busy label and no buttons. On a slow connection the referrer is told the opposite of what they just did, and cannot tell whether the press registered.

## Evidence (28 Dec 2026, origin/main `df4d026a4`; code read and a vitest probe on the real `GoalEmailReviewAction`)

- **The handler.** `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:251-254`: `const decide = async (...) => { if (!params?.linkToken) return; if (decision === "approved" && !vouchBasis) return; setState("loading"); ...` — every decision path (`Accept & connect`, `Decline - role not a fit`, `Decline - can’t support`, `Decline - not now`, and the rule-specific decline choices) calls `decide`, which immediately switches the page to `loading` before the POST starts.
- **What that state renders.** `:352-358`: `if (state === "loading") return (<GoalFrame><h1 className="text-g-display">Opening private review…</h1><p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">No decision is recorded until you press a confirmation button.</p></GoalFrame>);` — the same frame as the auth-loading gate (`:310-317`) and the initial link load; it carries no busy indicator and no buttons.
- **The probe.** A vitest probe on the real `EmailReviewAction` with `GET /api/referrer-review-links/tok-1` returning `{ review: { ready: true, requestId: 42 } }` and the `/decision` POST left pending: after choosing "I know their work", ticking the ethics box and clicking "Accept & connect", the rendered page is `h1` "Opening private review…", body "Opening private review… No decision is recorded until you press a confirmation button." and 0 buttons (jsdom probe, 28 Dec 2026).
- **Why it matters.** The sentence is true while the link loads and false the moment a confirmation was pressed: the referrer just pressed it and the decision POST may already be recording it. On a slow or stalled connection the referrer cannot tell whether their press registered (D-153: plain words about what actually happens; D-437: defensive UI states). The sibling queue action already uses a "Recording decision…" busy label (`ClaimedReview.tsx:99`), and the email-review error state names a failed decision since D-3101.
- **Not covered** (28 Dec 2026, origin/main `df4d026a4`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): `REFER-email-review-decision-error-title` (D-3101) covers the failed-decision heading; `REFER-review-link-dead-end` (D-952) covers the invalid-link route and inbox note; `REFER-email-review-no-show` (D-1344), `REFER-email-review-rules` (D-893), `REFER-email-review-evidence` (D-908) and `REFER-email-review-post-accept` cover other parts; `goalEmailReview.test.tsx:86` pins "Opening private review…" only for the auth-loading frame; no row, packet, decision or open PR names the decision-in-flight state or the loading copy during a decision.

## What to build (`owns`)

`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`, `client/src/pages/goal/email-review/goalEmailReview.test.tsx`, this packet and its row file.

- In `GoalEmailReviewAction.tsx`, give the in-flight decision its own visible state (for example a `deciding` state set by `decide` instead of `loading`) with a truthful busy heading (for example "Recording your decision…") and copy that says the choice has been sent and no second press is needed; keep "Opening private review…" with "No decision is recorded until you press a confirmation button." for the auth-loading and initial link-load frames (`:310-317`, `:352-358`), and keep the approved, passed and error states (including the D-3101 heading) unchanged.
- Red-first test in `goalEmailReview.test.tsx`: a pending `/decision` POST after clicking "Accept & connect" shows the recording state (not "Opening private review…" and not the "No decision is recorded until you press a confirmation button." sentence); it fails before (the loading frame shows) and passes after; the existing loading-frame, acceptance, decline, error and retry pins stay green.
- **Not in scope:** no change to the API, server, copy outside this state, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the in-flight decision says the decision is being recorded and no second press is needed; the initial load keeps "Opening private review…" and "No decision is recorded until you press a confirmation button."; success and failure states are unchanged.
- **Any referrer, any device:** 390, 320 and 1280 on `/email-review/:linkToken` with a pending decision POST; the frame wraps in the existing layout and adds no control.
- **Accessibility and phone rules:** one `h1` stays; the recording state is a live status line (for example `role="status"`); the alert, note and buttons keep their existing roles and phone boxes.
- **Empty, error, offline:** the pending, error and success states stay distinct; the offline message and retry path are unchanged.

## Acceptance

- Red-first pin in `client/src/pages/goal/email-review/goalEmailReview.test.tsx`: fails before (the page shows "Opening private review…" during a pending decision POST) and passes after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/email-review/goalEmailReview.test.tsx` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/email-review/tok` with a pending decision POST: the recording state shows, no "Opening private review…" or "No decision is recorded until you press a confirmation button." appears during it, and the success/failure states still render as before.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `df4d026a4`: `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:251-254,310-317,352-358`; `client/src/components/referrer/ClaimedReview.tsx:99`; `client/src/pages/goal/email-review/goalEmailReview.test.tsx:86`.
- Local probe: vitest on the real `EmailReviewAction`, pending `/decision` POST, 28 Dec 2026.
- Related rows and decisions: D-3101, D-952, D-1344, D-893, D-908, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-email-review-deciding-state: registered — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0af4 — 2026-12-28 — branch docs/ceo-review-email-review-deciding-state-20261228
- REFER-email-review-deciding-state: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · f0a0 — 2026-12-28 — branch agent/queue/refer-email-review-deciding-state
- REFER-email-review-deciding-state: done — ce152d516 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · f0a0 — 2026-12-28 — branch agent/queue/refer-email-review-deciding-state; `GoalEmailReviewAction.tsx` has a `deciding` state set by `decide` (instead of `loading`) that renders one `h1` "Recording your decision…" and a `role="status"` line "Your choice has been sent. No second press is needed.", keeping "Opening private review…" and "No decision is recorded until you press a confirmation button." for the auth-loading and initial-link-load frames and keeping the approved/passed/error (D-3101) states unchanged; red-first `goalEmailReview.test.tsx` failed on "Opening private review…" then 20/20 pass; `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` pass on the branch merged with `origin/main`; Playwright readback of the built bundle at 1280x900, 390x844 and 320x568: pending decision POST shows "Recording your decision…" with the status line and neither initial-load sentence, success still "Request accepted.", failure still "We could not record your decision", link load failure still "Review link unavailable", 0 overflow.
