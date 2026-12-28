# REFER-queue-decline-race-copy: the /queue decline path shows the accept-race message when a pass is refused

| Field | Value |
|---|---|
| Task / tier | `REFER-queue-decline-race-copy` / Tier 2 |
| Lane / branch | `refer-queue-decline-race-copy` / `agent/queue/refer-queue-decline-race-copy` |
| Packet | `docs/plans/REFER-queue-decline-race-copy.md` |
| Checked | main `7e731b89c`, D-1013 |
| Depends on | none |

## Why

`MyCompanyInbox` (`/queue`) maps any one-click-review error whose message contains "no longer
available" to the accept-race sentence, whatever the referrer clicked
(`client/src/pages/MyCompanyInbox.tsx:235`):

```ts
const message = reason instanceof Error ? reason.message : "This private request can no longer be reviewed";
setError(message.includes("no longer available")
  ? "Accept failed - Another employee accepted this request a moment earlier. Nothing was charged to you."
  : message);
```

`review()` (`:205-238`) is the one handler for both decisions: accept (`:427`
`review(selected.id, "approved")`), pass with a reason (`:428`
`review(selected.id, "declined", reason)`) and a rules decline (`:429`
`review(selected.id, "declined", undefined, index)`). The server answers `409 {"error":"This
referral request is no longer available"}` when another employee accepted the request first
(`server/db.ts:3598-3606`), for a decline exactly as for an accept.

So a referrer who clicks **Pass privately** and picks a reason on a request another employee just
accepted sees:

> Accept failed - Another employee accepted this request a moment earlier. Nothing was charged to you.

That is wrong twice on a referrer surface:

- **Wrong action:** they clicked Pass, not Accept; the alert says their accept failed.
- **Money term on a referrer surface:** referrers are never charged (D-055) and the same page's
  footer says "Referrers are never charged." (`:396`); D-180 keeps user-facing copy in referral
  words. The sentence tells a referrer they were not charged, implying they could be.

The tests miss it: `client/src/pages/myCompanyInbox.postRules.test.tsx:162-169` ("shows an inline
error and keeps the request when the decline is refused") only asserts that an alert exists and
never checks its words, while `client/src/pages/myCompanyInbox.pendingStates.test.tsx:107-125`
pins the accept-path sentence for an approved attempt.

`REFER-queue-race-credit-copy` (D-638) replaced "Nothing was charged to your credits" with
"Nothing was charged to you." on the accept path and kept the "Accept failed" prefix; it did not
split the decline path.

No open row or pull request covers the decline path (board and open PRs checked 21 Dec 2026):
`REFER-queue-routing-unknown` (D-996) is the empty-queue routing read; `REFER-copy-failure-message`
(D-998) is the clipboard copy buttons; `REFER-queue-race-credit-copy` is done.

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`**: make the "no longer available" race mapping depend on
  the decision. For `decision === "approved"` keep the existing pinned sentence exactly:
  "Accept failed - Another employee accepted this request a moment earlier. Nothing was charged to
  you." For `decision === "declined"` set a pass-true sentence with no money term, for example:
  "Pass failed - Another employee accepted this request a moment earlier. Nothing changed for you."
  Keep the queue-in-view behaviour, the `setPassOpen(false)` close on a declined attempt and every
  other error message unchanged.
- **`client/src/pages/myCompanyInbox.postRules.test.tsx`** (red first): in "shows an inline error
  and keeps the request when the decline is refused", assert the alert names the pass (not
  "Accept failed") and contains no "charged" word; keep the request and the Accept & connect
  button in view.
- **`client/src/pages/myCompanyInbox.pendingStates.test.tsx`**: keep the accept-path race sentence
  pinned for an approved attempt; add a declined-attempt case if it reads clearer beside the
  existing one.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1339-REFER-queue-decline-race-copy.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone:** a pass refused because another employee accepted the
  request first says the pass failed and nothing changed, never that an accept failed or that
  anything was charged.
- **Truth:** the sentence names the action the referrer took (pass) and the real outcome (another
  employee accepted it first; nothing changed for them).
- **Known copy unchanged:** the approved-attempt race sentence stays exactly as pinned; every other
  error message is unchanged.
- **Failure stays honest:** the alert is still a `role="alert"` beside the request, the queue stays
  in view and the referrer can pick the next request.
- **No new cost or risk:** one decision-aware branch and two test assertions.

## Acceptance

- Red-first `client/src/pages/myCompanyInbox.postRules.test.tsx` fails on the old sentence and
  passes after; `client/src/pages/myCompanyInbox.pendingStates.test.tsx` stays green; affected
  queue suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, a referrer on `/queue` whose pass is refused with "This referral request is no
  longer available" sees the pass-true sentence with no "Accept failed" and no "charged" word.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `7e731b89c`): `client/src/pages/MyCompanyInbox.tsx:205-238,234-235,396,427-429`;
  `server/db.ts:3598-3606`; `client/src/pages/myCompanyInbox.postRules.test.tsx:162-169`;
  `client/src/pages/myCompanyInbox.pendingStates.test.tsx:107-125`.
- D-055, D-153, D-180, D-437, D-434, D-200, D-085; D-638 (`REFER-queue-race-credit-copy`).

## Status

- REFER-queue-decline-race-copy: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-21 — branch agent/queue/refer-queue-decline-race-copy — built: `client/src/pages/MyCompanyInbox.tsx` now maps the "no longer available" race by decision — approved keeps the pinned "Accept failed - Another employee accepted this request a moment earlier. Nothing was charged to you."; declined answers "Pass failed - Another employee accepted this request a moment earlier. Nothing changed for you." (no money term); red-first tests: `client/src/pages/myCompanyInbox.postRules.test.tsx` (decline refused asserts Pass failed, no "Accept failed", no "charged", keeps the request and Accept & connect) and `client/src/pages/myCompanyInbox.pendingStates.test.tsx` (new pass-race case beside the pinned accept-race case); 10 myCompanyInbox suites 81 tests pass, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass.
