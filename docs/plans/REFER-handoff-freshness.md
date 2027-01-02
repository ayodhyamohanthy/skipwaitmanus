# REFER-handoff-freshness: the referrer hand-off can transfer a held request to a stale or bounced colleague

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-21000000000.md) · `agent/queue/refer-handoff-freshness` · no dependencies. Implementation needs a separate assignment.

**Human:** a holder of a pending referral request hands it to a colleague, and the recipient gate checks only "verified employee ever" (no 30-day window, no bounce column). A colleague whose work email is older than 30 days or bounced becomes the referrer and receives the request — though D-494 says a stale work email is not a verified referrer and nothing is routed to them, and every other referrer surface refuses them.

## Evidence (31 Dec 2026; origin/main `120c3ac15d0e950c1f9885a2ae61acca40724eb9`; code and tests read)

- **The live freshness rule.** D-494 (3): the work email is verified within 30 days; past 30 days referrer surfaces show one confirm step and nothing is routed to them; a bounced work email is stale at once. `shared/reverify.ts:4` `REVERIFY_DAYS = 30`, `:35-43` `isReferrerWorkEmailFresh`, `:47-53` `isReferrerReverifyCurrent` (applies while `REVERIFY_ENFORCE` is on); production sets `"REVERIFY_ENFORCE": "true"` (`wrangler.jsonc:145`, forwarded by `src/worker.ts:44`, pinned in `server/configContract.test.ts:582-583`).
- **Siblings enforce it.** `server/referrerAvailability.ts:81-86` `isOpenReferrer`; `server/companyDirectory.ts:40-43` `isJoinedReferrer`; `server/referrerSearch.ts` `loadReferrerViewer` (D-173000000) and weekly note (D-2340000000); `server/companyReferralDemandJoin.ts:95`; `server/seekerJobAlertsSweep.ts:352`; `server/db.ts:3444`; OPEN flow (D-6000000000).
- **Hand-off is live and shared.** `shared/referHandoff.ts:17` `REFER_HANDOFF_ENABLED = true`; person route `POST /api/referrer/handoff` (`server/referHandoffRoutes.ts:225`, session gate at `:233`); agent route `POST /api/agent/v1/requests/:requestId/handoff` (`server/seekerAgentRoutes.ts:2500`) calls the same `ReferHandoffStore.handoff` transaction via `server/seekerAgentDeps.ts:747-758` (`createReferHandoffStore`, `server/referHandoffRoutes.ts:62-198`).
- **The recipient gate has no freshness.** `server/referHandoffRoutes.ts:32` `type ProfileRow = { accountType: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null }`; the profile select at `:133-135` reads no `workEmailBouncedAt` (none in the file); the gate at `:147-149` checks `isVerifiedEmployeeOfCompany` for sender and colleague and `referrerEmploymentAllowsDomains` for the colleague only. `referrerEmploymentAllowsDomains` / `readReferrerCallerEmploymentTx` (`server/db.ts:215-238`, `:193-204`) verify the managed current company, not the 30-day/bounce rule. `isVerifiedEmployeeOfCompany` (`server/referrerAvailability.ts:69-74`) checks account type, non-null `workEmailVerifiedAt` and domain only.
- **What the hand-off does.** On success it sets `referrerId: colleagueId` (`server/referHandoffRoutes.ts:166`), writes the recipient's `claim` transition event (`:174`) and the recipient's private notice (`:186-190`). The colleague needs no session: only the sender calls the route, and the colleague is resolved by a verified login alias (`:75-82`) plus the profile check above.
- **Tests today.** `server/referHandoffRoutes.test.ts:46-55` uses `OLD = 2026-12-17` and `profile()` with `workEmailVerifiedAt: new Date("2026-12-01T00:00:00Z")` on the real clock (no fake timers); refusal cases at `:195-197` cover a non-referrer profile, `workEmailVerifiedAt: null` and another company's employee — no `workEmailBouncedAt` field and no >30-day case. `server/seekerAgentReferrerHandoff.test.ts` mocks the store boundary.
- **Not covered** (31 Dec 2026, origin/main `120c3ac15d0e950c1f9885a2ae61acca40724eb9`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): no row, packet or decision names freshness or bounce for the hand-off recipient gate. `REFER-handoff` (row 1042; D-556, D-577), `AGENT-ACT-referrer-handoff` (D-3100000) and `REFER-remaining-action-stepup` (row 1638) built the flow and gate; `RSEARCH-viewer-freshness` (D-173000000), `RSEARCH-weekly-note-freshness` (D-2340000000), `ALERTS-insider-freshness` (D-90000000) and `OPEN-referrer-freshness` (D-6000000000) are distinct surfaces. No open pull request touches `server/referHandoffRoutes.ts`.

## What to build (`owns`)

`server/referHandoffRoutes.ts`, `server/referHandoffRoutes.test.ts`, this packet and its row file.

- **`server/referHandoffRoutes.ts`** — add `workEmailBouncedAt: Date | null` to `ProfileRow` (`:32`) and select `profiles.workEmailBouncedAt` in the profile read (`:133-135`); at the recipient gate (`:147-149`) require the colleague profile to pass `isReferrerReverifyCurrent(colleague.workEmailVerifiedAt, now.getTime(), colleague.workEmailBouncedAt)` as well as `isVerifiedEmployeeOfCompany`, refusing with the existing `colleague_unavailable` (409). The sender's existing check stays as today, so a stale holder may still hand a held request to a fresh colleague.
- **`server/referHandoffRoutes.test.ts`** — red-first tests with `vi.stubEnv("REVERIFY_ENFORCE", "true")` (the pattern at `server/referrerSearch.test.ts:369`): a colleague whose `workEmailVerifiedAt` is more than 30 days before the test clock is refused `colleague_unavailable`; a colleague with `workEmailBouncedAt` set is refused even with a recent `workEmailVerifiedAt`; a fresh colleague is still handed the request; a stale sender can still hand off to a fresh colleague; existing cases stay green. The suite runs on the real clock with `workEmailVerifiedAt: 2026-12-01`, so set the stale and fresh dates relative to `Date.now()` or use fake timers.
- **This packet** and its row file.

**Not in scope:** the session gate or its alternatives, `getVerifiedWorkEmailAccess`, `isOpenReferrer`, `isVerifiedEmployeeOfCompany`, `shared/reverify.ts`, `shared/referHandoff.ts` copy or schemas, the agent routes and deps (they call the same store), alias matching, blocks, colleague capacity, claim limits, first look, the notice text, schema, migration, switch, environment key, dependency, price, money rule, login, identity, legal text or ranking order.

## Red-first test (fails before the change)

New cases fail on main `120c3ac15d` (with `REVERIFY_ENFORCE=true`, a stale or bounced colleague is handed the request today) and pass after; the existing suite (env unset, dry run, fresh fixture date) stays green.

## 10/10 precheck (D-437)

- **Any holder/colleague:** a stale or bounced colleague gets the existing `colleague_unavailable` answer; a fresh colleague receives the request exactly as today; a stale holder can still hand a held request to a fresh colleague.
- **Truth (D-153):** no request is routed to a work email D-494 marks stale; the refusal is the existing copy, no new message.
- **Privacy:** one freshness predicate on the profile rows the hand-off transaction already loads; no new field or endpoint output.
- **No new cost or risk:** no table, route, switch or dependency; one boolean check plus one selected column.

## Acceptance

- Red-first pins fail before and pass after; `server/referHandoffRoutes.test.ts`, `pnpm check` and required CI on the exact head pass (D-082).
- A >30-day or bounced colleague is refused `colleague_unavailable` on `POST /api/referrer/handoff` and the agent route; a fresh colleague is unchanged; a stale sender can still hand to a fresh colleague; alias matching, blocks, capacity, claim limits, first look, routes and response shapes are unchanged.
- No change to the session gate, `getVerifiedWorkEmailAccess`, `isOpenReferrer`, `isVerifiedEmployeeOfCompany`, `shared/reverify.ts`, `shared/referHandoff.ts`, the agent routes/deps, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `120c3ac15d0e950c1f9885a2ae61acca40724eb9`: `server/referHandoffRoutes.ts:32,62-198,133-135,147-149,166-174,186-190,225-233`; `server/referHandoffRoutes.test.ts:46-55,195-197`; `shared/referHandoff.ts:17,99-101`; `server/seekerAgentRoutes.ts:2500`; `server/seekerAgentDeps.ts:747-758`; `server/referrerAvailability.ts:69-86`; `server/db.ts:193-238,3444`; `shared/reverify.ts:4,35-53`; `wrangler.jsonc:145`.
- D-21000000000, D-494, D-724, D-556, D-577, D-3100000, D-443, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-handoff-freshness: todo — registered by CEO review (D-085, D-515 stand-in — referrer journey and the D-494 work-email freshness rule), 31 Dec 2026, origin/main `120c3ac15d0e950c1f9885a2ae61acca40724eb9`.
