# REFER-queue-email-promise: the referrer queue's empty state never promises the email the settings page offers and the server sends

| Field | Value |
|---|---|
| Task / tier | `REFER-queue-email-promise` / Tier 2 |
| Lane / branch | `refer-queue-email-promise` / `agent/queue/refer-queue-email-promise` |
| Depends on | none (shares `client/src/pages/MyCompanyInbox.tsx` with no open row, D-824) |
| Tracked issue | none (measured live on 20 Dec 2026; D-153, D-060, D-481) |
| Checked | main `31782c69a` (live read 2026-12-20), D-824 |

## Why

D-153 (frozen writing rule): names, CTAs and benefit wording state the actual action and promise
only what works today. The referrer settings page offers "Email when a new referral request
arrives" (`client/src/pages/goal/settings/NotificationsSection.tsx:30-31`, hint "Off means no
review emails while you stay verified."), and the server sends that review email on request
creation (`server/referralReviewDispatch.ts:35-40` → `server/referrerReviewEmail.ts` →
`createTransactionalEmailSender`; `server/db.ts:3335-3365` `prepareReferrerReviewEmailNotifications`
respects `notifyNewAsk !== false`; the `review-delivery-retry` job is `ok` on live
`GET /api/health/jobs`). Yet the referrer queue's empty state never promises it, because
`client/src/pages/MyCompanyInbox.tsx:83-85` still carries a stale gate:

```ts
/** Prod has no Resend key yet, so ask emails are not reliably sent. Do not promise
    email in copy until the key is live; then the promise also respects notifyNewAsk. */
const EMAIL_DELIVERY_LIVE = false;
```

The provider is ZeptoMail (the live sign-in codes use it), not Resend, and the review email is
live; the gate is a switched-off constant with an untrue reason and no finishing row.

Live on 20 Dec 2026 (main `31782c69a`, live web `e2f7ca72c`):

| Read | Answer |
|---|---|
| Live `assets/MyCompanyInbox-kVgEsjLp.js` | carries `Enjoy the quiet` and `New requests show up here` — no email promise |
| Live `assets/GoalSettings-bLSB7Mb9.js` | carries `Email when a new referral request arrives` (2×) and `Off means no review emails while you stay verified` |
| Live `GET https://skipwait.me/api/health/jobs` | `review-delivery-retry` ok |

Source on main `31782c69a`:

- `client/src/pages/MyCompanyInbox.tsx:83-85` — the stale `EMAIL_DELIVERY_LIVE = false` gate and
  its "Prod has no Resend key yet" comment.
- `client/src/pages/MyCompanyInbox.tsx:344` — the empty state body:
  `EMAIL_DELIVERY_LIVE && notifyNewAsk ? "Enjoy the quiet. We'll email you when a private request for your company arrives." : "Enjoy the quiet. New requests show up here."`
- `client/src/pages/myCompanyInbox.pendingStates.test.tsx:171-176` — pins the old behaviour
  ("No email promise until the Resend key is live in prod (designer copy-truth rule)" and
  `expect(screen.queryByText(/email you/)).toBeNull()`).
- `client/src/pages/goal/settings/NotificationsSection.tsx:30-31` — the live "Email when a new
  referral request arrives" switch.
- `server/referralReviewDispatch.ts:35-40`, `server/referrerReviewEmail.ts:15-28`,
  `server/db.ts:3335-3365` — the review email is sent and respects `notifyNewAsk`.

No open row or pull request covers this: `REFER-queue-signin-intent` (D-708) and
`REFER-inbox-conversation-signin` (D-716) are the signed-out sign-in intent; `REFER-surface-signin-intent`
(D-721) is the AppShell sign-in link; `FIRSTVISIT-email-steps-release` (D-619) flipped
`FIRSTVISIT_EMAIL_STEPS_ENABLED` (the seeker Referred email, digest and review summary), not this
queue copy gate.

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`**: remove the stale `EMAIL_DELIVERY_LIVE` gate (or set it
  true with the comment corrected to the live ZeptoMail review email and `notifyNewAsk`), so the
  active-routing empty state says "Enjoy the quiet. We'll email you when a private request for your
  company arrives." when `notifyNewAsk` is on and "Enjoy the quiet. New requests show up here." when
  the referrer turned the email off; keep the paused and at-capacity states, the open-capacity
  button and every other queue state unchanged.
- **`client/src/pages/myCompanyInbox.pendingStates.test.tsx`** (red first): the active empty state
  with `notifyNewAsk` on shows the email promise; with `notifyNewAsk: false` it shows "New requests
  show up here." and no email promise; the stale "No email promise until the Resend key is live"
  assertion is replaced.
- **`docs/plans/REFER-queue-email-promise.md`** and **`docs/plans/assignments.json`**: this packet
  and the row.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any verified referrer** with the email setting on sees the queue's empty state promise the
  review email the settings page offers and the server sends; a referrer who turned the email off
  sees the plain "New requests show up here." line.
- **Truth:** the copy matches the live review email and the `notifyNewAsk` preference; no page says
  the email is missing.
- **First page and other inputs unchanged:** the paused and at-capacity states, the open-capacity
  button, the queue list and every other queue state stay as today.
- **Failure stays honest:** a failed preferences read keeps the existing fallback (no promise when
  `notifyNewAsk` is unknown).
- **No new cost or risk:** one copy gate and one test; no provider, dependency, table, key or paid
  service.

## Acceptance

- Red-first `client/src/pages/myCompanyInbox.pendingStates.test.tsx`; affected queue suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, the live `MyCompanyInbox` chunk carries "We'll email you when a private request for
  your company arrives." and no "New requests show up here." only path when `notifyNewAsk` is on.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `31782c69a`, live web `e2f7ca72c`): `assets/MyCompanyInbox-kVgEsjLp.js`,
  `assets/GoalSettings-bLSB7Mb9.js`, `GET https://skipwait.me/api/health/jobs`.
- `client/src/pages/MyCompanyInbox.tsx:83-85,344`;
  `client/src/pages/myCompanyInbox.pendingStates.test.tsx:171-176`;
  `client/src/pages/goal/settings/NotificationsSection.tsx:30-31`;
  `server/referralReviewDispatch.ts:35-40`; `server/referrerReviewEmail.ts:15-28`;
  `server/db.ts:3335-3365`.
- D-153, D-060, D-481, D-437, D-434, D-200, D-085.

## Status

- REFER-queue-email-promise: in progress — DeepSeek V4.1 Flash 1214 · c424 — 2026-12-20 — branch agent/queue/refer-queue-email-promise
- REFER-queue-email-promise: done — 266dccaab — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `882ab4fe5` — [PR #3869](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3869) (head `ef4778efd`, merged 2026-12-20T04:46:23Z) is merged as `266dccaab`, an ancestor of main. On main `client/src/pages/MyCompanyInbox.tsx` line 389 renders `notifyNewAsk ? "Enjoy the quiet. We'll email you when a private request for your company arrives." : "Enjoy the quiet. New requests show up here."` with the stale `EMAIL_DELIVERY_LIVE` gate removed. Focused `client/src/pages/myCompanyInbox.pendingStates.test.tsx` passes 26/26 on main, including the email-on promise, the email-off plain line and the unknown-preference fallback. Live: web `21e3717c3` serves `assets/MyCompanyInbox-hIIhuvpc.js` with both strings in the `notifyNewAsk` ternary ("Enjoy the quiet. We'll email you when a private request for your company arrives." and "Enjoy the quiet. New requests show up here.") and no `EMAIL_DELIVERY_LIVE` or Resend gate; `GET /api/health/jobs` reports `review-delivery-retry` not overdue. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
