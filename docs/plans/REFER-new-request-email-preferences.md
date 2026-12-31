# REFER-new-request-email-preferences: the new-request email ignores the referrer's "Email when a new referral request arrives" off switch and paused state

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000000000.md) · `agent/queue/refer-new-request-email-preferences` · no dependencies. Implementation needs a separate assignment.

**Human:** a verified referrer can switch off "Email when a new referral request arrives" in settings or on the setup wizard, or pause referral requests from the referrer home. Both say plainly that new referral-request emails stop: "Turn this off to stop referral-request emails while you stay verified." (`GoalReferrerSetup.tsx:162`); "When paused, you will not receive new referral-request emails." (`:150`); "Off means no review emails while you stay verified." (`NotificationsSection.tsx:31`). The hourly `referrer-request-email` job (D-1115) still sends "A referral request is waiting for you" for a request delivered from the waiting pool: `server/referrerRequestEmail.ts:97-116` reads only `users` (plus the canonical person's suspension) and hardcodes `paused: false` at `:112`, and never reads `profiles.paused` or `profiles.notifyNewAsk`. The sibling review-email path already honours both (`server/db.ts:3748-3753`). Per D-060 and D-153 the promise the referrer set must hold.

## Evidence (31 Dec 2026; origin/main `5c05d52a10`; live https://skipwait.me `/api/health/jobs` read ~12:45 UTC)

- **The promise.** `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:150` "When paused, you will not receive new referral-request emails."; `:162` "Email when a new referral request arrives — Turn this off to stop referral-request emails while you stay verified."; `:180` "New referral-request emails are off." / "New referral-request emails are paused." / "New referral-request emails are on.". `client/src/pages/goal/settings/NotificationsSection.tsx:31-32` the same switch and hint "Off means no review emails while you stay verified.". `client/src/pages/MyCompanyInbox.tsx:581` repeats it in the queue empty state: `notifyNewAsk ? "Enjoy the quiet. We'll email you when a private referral request for your company arrives." : ...`.
- **Where the preferences live.** `drizzle/schema.ts:376` `profiles.notifyNewAsk` boolean default true, `:378` `profiles.paused` boolean default false; read and saved by `getReferrerPreferences`/`updateReferrerPreferences` (`server/db.ts:760-804`); exposed on `GET/PUT /api/referrer-preferences` (`server/profileRoutes.ts:149-151`).
- **The job ignores both.** `server/referrerRequestEmail.ts:88-102` selects the request and the account (`users.id, email, suspended, canonicalPersonId`, plus `canonicalPeople.suspended`) and calls `decideReferrerRequestEmail` at `:104-116` with `paused: false` (`:112`). No join to `profiles`, no read of `paused` or `notifyNewAsk`. The shared state schema has `paused` (`shared/referrerRequestEmail.ts:100`) and the decision skips it (`:125`, pinned by `shared/referrerRequestEmail.test.ts:35`) but has no `notifyNewAsk` input. `server/referrerRequestEmail.test.ts:16-22` seeds no `profiles` rows, so no test sees the gap.
- **How an opted-out referrer gets the row.** The outbox row is inserted in `deliverWaitingAskTx` (`server/db.ts:4834`, unique `requestId`, the only insert site). Waiting-pool delivery candidates are chosen by `selectDeliveryCandidatesTx` (`server/db.ts:4676-4690`), which filters `paused` and capacity but not `notifyNewAsk`; `isOpenReferrer` (`server/referrerAvailability.ts:81-86`) exempts `paused` and not `notifyNewAsk`. This is correct for delivery — "while you stay verified" — so a referrer with `notifyNewAsk = false` still receives requests and the sweep sends anyway. A referrer who pauses after delivery and before the hourly sweep (or between an attempt and its retry) is in the same position.
- **The sibling path already complies.** `prepareReferrerReviewEmailNotifications` (`server/db.ts:3748-3753`) selects `profiles.paused, profiles.notifyNewAsk` and keeps only `!recipient.paused && recipient.notifyNewAsk !== false`; `pool-review-email` sends only what prepare returns (`server/poolReviewEmail.ts:76`). The two new-request email paths disagree today.
- **Live.** `GET https://skipwait.me/api/health/jobs` lists `referrer-request-email` (`"overdue": false`), `pool-review-email` (`"overdue": false`) and `review-delivery-retry` (`"overdue": false`). The send effect against a real opted-out referrer was not reproduced (needs a live referrer account and a preference change, which agents do not hold); the code path is deterministic.
- **Not covered** (31 Dec 2026; origin/main `5c05d52a10`; rows, decisions, packets and open PR files/titles/bodies checked): only `AGENT-ACT-referrer-preferences` (D-200000, agent settings route) and `REFER-queue-email-promise` (D-824, done, stale queue copy) name `notifyNewAsk`; D-1115 registers the outbox and never mentions preferences; no row, decision or open PR names the `referrer-request-email` job's preference handling or `paused: false`.

## What to build (`owns`)

`server/referrerRequestEmail.ts`, `shared/referrerRequestEmail.ts`, `server/referrerRequestEmail.test.ts`, `shared/referrerRequestEmail.test.ts`, this packet and its row file.

- **Re-read the recipient's preferences.** In `server/referrerRequestEmail.ts` load `profiles.paused` and `profiles.notifyNewAsk` for `candidate.recipientUserId` on every sweep row (join or a bounded second read) and pass them to `decideReferrerRequestEmail` instead of `paused: false`: `paused: profile?.paused === true` and the opt-out value. A missing profile keeps today's defaults (`paused false`, `notifyNewAsk true`). Suspended, canonical-person, erased, withdrawn, closed, already-sent, not-waiting and no-email rules stay as they are.
- **Carry the opt-out in the shared decision.** Add the new preference input to `referrerRequestEmailStateSchema` (`shared/referrerRequestEmail.ts:93-104`) and a skip branch in `decideReferrerRequestEmail` (`:118-128`). A skip writes `status: "skipped"` with its reason in the existing `failureCode` varchar(80) (`drizzle/schema.ts:1642`), so no schema change or migration is needed.
- **Red-first tests.** `shared/referrerRequestEmail.test.ts`: `notifyNewAsk: false` → skip, `paused: true` → skip, defaults send. `server/referrerRequestEmail.test.ts`: seed `profiles` rows and prove an opted-out referrer and a paused referrer are skipped with zero emails sent, while a default profile still sends; keep the existing cases green.
- **Live target and acceptance.** After deploy, `GET https://skipwait.me/api/health/jobs` shows `referrer-request-email` ok and the code and tests prove the paused/opted-out skip; a live signed-in run recording a referrer with `notifyNewAsk = false` or paused receiving no new-request email is the final live proof, and is reported as unverified until it is recorded. Required CI on the exact head and `pnpm check` pass.

**Not in scope:** `pool-review-email`, `referralReviewDispatch`, `prepareReferrerReviewEmailNotifications`, delivery/allocation/capacity, `isOpenReferrer`, the agent preferences route, UI copy, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer, any preference:** a fresh profile sends exactly as today; an opted-out profile and a paused profile receive no new-request email while keeping the request in their queue and in-app notices.
- **Truth (D-153):** the settings copy, the setup wizard copy and the queue empty-state promise stop being contradicted by the email.
- **Privacy and fairness:** unchanged; the email copy, fields and link are unchanged and no person's data is added to logs.
- **No new cost or risk:** no new provider, dependency, schema, migration, switch or spend; one bounded profile read per outbox row.

## Acceptance

- Red-first pins fail before the change and pass after; `shared/referrerRequestEmail.test.ts`, `server/referrerRequestEmail.test.ts`, the job's callers and `server/scheduledJobRegistry.test.ts` stay green; `pnpm check` and required CI on the exact head pass (D-082).
- The sweep skips a recipient whose current profile has `paused = true` or `notifyNewAsk = false` with zero sends; the same recipient with default preferences still receives the one email; no duplicate email on retry.
- No change to delivery, allocation, capacity, `isOpenReferrer`, the sibling review-email path, the agent preferences route, UI copy, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `5c05d52a10`: `server/referrerRequestEmail.ts:88-116`; `shared/referrerRequestEmail.ts:93-128`; `server/db.ts:760-804,3748-3753,4676-4690,4834`; `server/referrerAvailability.ts:81-86`; `server/profileRoutes.ts:149-151`; `server/scheduledJobRegistry.ts:346-353`; `shared/scheduledJobs.ts:11`; `drizzle/schema.ts:376,378,1642`; `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:150,162,180`; `client/src/pages/goal/settings/NotificationsSection.tsx:31-32`; `client/src/pages/MyCompanyInbox.tsx:581`; `server/referrerRequestEmail.test.ts:16-22`; `shared/referrerRequestEmail.test.ts:35`.
- Decisions: D-1000000000000000000, D-1115, D-060, D-9998, D-111, D-153, D-437, D-434, D-200, D-085, D-515.
- Live read at ~12:45 UTC, 31 Dec 2026: `GET https://skipwait.me/api/health/jobs`.

## Status

- REFER-new-request-email-preferences: todo — registered by CEO review (D-085, D-515 stand-in) on origin/main `5c05d52a10`, 31 Dec 2026; packet and row only, no runtime change yet.
- REFER-new-request-email-preferences: in progress — DeepSeek V4.1 Flash 1214 · e254 — 2026-12-31 — branch agent/queue/refer-new-request-email-preferences
