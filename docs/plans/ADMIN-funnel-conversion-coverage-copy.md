# ADMIN-funnel-conversion-coverage-copy: the Request conversion note still cites the removed 5,000-row auth-event cap

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1551.md) · `agent/queue/admin-funnel-conversion-coverage-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder reads the activation funnel's Request conversion paragraph: "We count each linked seeker account once. A request must come at or after its first observed sign-in. Coverage may be partial: we use the newest 5,000 successful auth events before filtering for seekers." Since D-1483 the server pages every in-window sign-in event with no 5,000 cap, so the sentence states a limit that no longer exists and hides the two real limits (the 30-day window, and sign-in events without an account id).

## Evidence (28 Dec 2026; main `3deef9155`)

- **The sentence.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:45` inside `RequestConversion` (`:35-46`): `We count each linked seeker account once. A request must come at or after its first observed sign-in. Coverage may be partial: we use the newest 5,000 successful auth events before filtering for seekers.`
- **The read is uncapped.** `server/db.ts:4927` calls `readActivationAuthEventsSince(db, activationSince)` (D-1420/D-1483, PR #6294 merge `db6c2b092`); `server/activationFunnelReads.ts` reads `ACTIVATION_SIGN_IN_ACTIONS` success rows with `createdAt >= since` in ascending-id keyset pages until a short page — no 5,000-row cap.
- **Real limits.** `shared/activationFunnel.ts:240-245,262`: window `since = nowMs - windowDays * DAY_MS`, auth events filtered `at >= since` — sign-ins outside 30 days are not observed. `shared/activationFunnel.ts:267,281-295,389`: `firstSignInByAccount` is built only from `event.actorUserId`; D-1154 (`:290`) means email-keyed/anonymous events count in `Signed in` but cannot establish an account match.
- **Test pin.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:640-643` asserts the summary matches the newest-5,000, "successful auth events", "before filtering" and partial wording.
- **Not covered.** Board rows (`docs/plans/rows/`, main `3deef9155`) and open pull requests checked 28 Dec 2026 name the sentence nowhere; `ADMIN-activation-funnel-window-caps` (D-1483) left panel copy unchanged; `ADMIN-funnel-drafted-share-copy` (D-1423) is the footnote; `ADMIN-signin-code-funnel-window` (D-1420) is the other read.

## What to build (`owns`)

- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — replace the sentence at `:45` with the truthful remaining limits in plain words: coverage may be partial because only sign-ins inside the last 30 days are observed, and a sign-in event without an account id (email-only or anonymous) counts in Signed in but cannot be matched to a request. Keep "We count each linked seeker account once. A request must come at or after its first observed sign-in." and the rest of `RequestConversion` unchanged; drop the "newest 5,000" claim.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** (red first) — replace the `:640-643` pins with assertions for the new caveat (30-day window; account-id-less/email-only/anonymous event counts in Signed in but cannot be matched; `partial`/`may miss` wording) and that the summary no longer says "newest 5,000" or "before filtering for seekers"; keep `:625-639` and the table-percentage assertions green.
- **`docs/plans/ADMIN-funnel-conversion-coverage-copy.md`** and **`docs/plans/rows/1721-ADMIN-funnel-conversion-coverage-copy.json`** — row state only.

**Not in scope:** no change to `server/activationFunnelReads.ts`, `server/db.ts`, `shared/activationFunnel.ts`, the builder, the counts, the API shape, the rest of the panel, or any server route, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the note describes the limits the code applies today; no stale cap is claimed.
- **Any admin reader, desktop and phone:** one paragraph inside the existing panel; no layout change.
- **Empty, error, offline:** the panel's existing states are unchanged.
- **Privacy:** no data change.

## Acceptance

- Red-first `flowHealth.goal.test.tsx` fails before the edit (the old 5,000 pin and sentence remain) and passes after; existing `flowHealth.goal.test.tsx` cases stay green; `client/src/pages/adminFlowHealth.test.tsx` stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `pnpm vitest run client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release unverified.

## Sources

- Code on main `3deef9155`: `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:35-45`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:625-646`; `server/db.ts:4927`; `server/activationFunnelReads.ts`; `shared/activationFunnel.ts:240-245,262,267,281-295,389`.
- Decisions and packets: D-1551, D-1483, D-1423, D-1420, D-1154, D-054, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-funnel-conversion-coverage-copy: done — a443014c4 — DeepSeek V4.1 Flash · ede6 — 2026-12-28 — branch agent/queue/admin-funnel-conversion-coverage-copy. Built: the Request conversion note in `GoalAdminFlowHealth.tsx` now names the real limits — only sign-ins inside the last 30 days are observed, and a sign-in event without an account id (email-only or anonymous) counts in Signed in but cannot be matched to a request; the removed newest-5,000 cap is gone, and the first two sentences plus the rest of `RequestConversion` are unchanged. Evidence: red-first `flowHealth.goal.test.tsx` 3 failed before / 59 pass after; `adminFlowHealth.test.tsx` 6/6; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass. Live readback after release unverified.
