# REFER-queue-verify-return: the queue's unverified gate drops `?request=<n>` on the way to `/verify`

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1396.md) · `agent/queue/refer-queue-verify-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in person without a verified work email (a personal-email account, or a referrer between employers) opens a queue link for one request — `/queue?request=<n>`, from a request-share resolve, a copied link or a bookmark — and taps **Add work email**. The queue sends them to bare `/verify` with no return target, so after the work-email code confirms, the done panel lands on `/referrer-home` or `/referrer-setup` and the request the link named is dropped. The sibling `/referrer?request=<n>` verify gate already carries its request through `/verify` (D-1281), and `referrerPageReturnTo` already accepts `/queue?request=<n>` (D-1356).

## Evidence (28 Dec 2026, main `7919d7503`; code read; existing pins)

- **The queue treats `?request=<n>` as an entry path.** `client/src/pages/MyCompanyInbox.tsx:120-125` reads `requestParam`, `requestedId`, and (D-1356) `requestedGateId` / `gateReturnTo`; the selection effect at `:228-234` opens the requested request once verified (or hands a pending/claimed one to its conversation at `:232`). `/queue?request=<n>` links are produced by `/referrer-home` waiting rows (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:144`) and by a resolved request share (`server/requestShareStore.ts:422` `nextHref: /queue?request=${stored.requestId}`); a bookmark or copied link reaches it too.
- **The signed-out gate keeps the request (D-1356), the signed-in unverified gate does not.** `MyCompanyInbox.tsx:358-368` passes `gateReturnTo` to **Use company email** (`referDoorHref(gateReturnTo)`, `:364`) and the passkey link (`returnTo={gateReturnTo}`, `:366`). The next gate, `if (!verified)` at `:379`: `action={{ label: "Add work email", onClick: () => go("/verify") }}` — no `returnTo`.
- **What `/verify` does with a missing `returnTo`.** `client/src/pages/goal/verify/GoalVerify.tsx:56-59` `readReturnTo()` returns a safe `returnTo` or `""` (`:191` state). `VerifiedResult` (`:133-136`) computes `requestReturnTo = returnTo ? referrerPageReturnTo(returnTo) : "/referrer-setup"`, `targetsRequest = requestReturnTo !== "/referrer-setup"`, `finishHref = targetsRequest ? requestReturnTo : returnTo || (hasPreferences ? "/referrer-home" : "/referrer-setup")`, `finishLabel = targetsRequest ? "Review the request" : hasPreferences ? "Go to referrer home" : "Set up referring"`, linked at `:173`. Without `returnTo` the done panel offers "Go to referrer home" or "Set up referring".
- **The sibling gate already carries the request (D-1281).** `client/src/pages/goal/referrer/GoalReferrer.tsx:332` `verifyReturnTo = referrerPageReturnTo(currentPath)`; passed to `GoalVerifyGate` at `:474`; the gate builds `verifyHref = /verify?returnTo=%2Freferrer%3Frequest%3D<n>` (`:103-113`) and links "Verify your work email" to it (`:113`). After the code, `GoalVerify` shows "Review the request" back to `/referrer?request=<n>`.
- **The helper already accepts `/queue?request=<n>` (D-1356).** `client/src/lib/referrerSignIn.ts:113-118` `referrerPageReturnTo` returns `/queue?request=<n>` for a valid positive safe-integer request on `/queue` (`referrerPage` accepts `/referrer` | `/queue`, `:58-65`), so `GoalVerify.tsx:133-136` already turns `returnTo=/queue?request=<n>` into the primary "Review the request" link to `/queue?request=<n>` and the queue's effect (`:228-234`) opens that request. No change to `GoalVerify.tsx` or the helper is needed.
- **Pins.** `client/src/pages/myCompanyInbox.goalReview.test.tsx:360-367` ("sends a signed-in unverified referrer to /verify from the Add work email action") expects `go("/verify")`; its wouter mock at `:61` is `useSearch: () => ""`. `client/src/pages/verifyGoal.test.tsx:397-417` pins `returnTo=/referrer?request=901` → "Review the request" and the unsafe-`returnTo` fallback. `client/src/lib/referrerSignIn.test.ts:119-132` pins `referrerPageReturnTo("/queue?request=901")`.
- **Nothing covers it.** Board rows under `docs/plans/rows/` on main `7919d7503` and open pull requests checked 28 Dec 2026 name none of the queue's unverified gate's return target. `REFER-request-verify-return` (D-1281) is `/referrer?request=<n>` through `/verify`; `REFER-queue-request-return` (D-1356) is the signed-out `/queue?request=<n>` gate and the helper branch; `REFER-verify-invite-header-return` (D-1362) is the `/verify` header return; `REFER-impact-verify-link` (D-882) and `REFER-verify-link-remaining` (D-919) changed where verify links point, not their return target.

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`** — in the `if (!verified)` gate (`:379`), derive the verify target from the page's own `request` query using the D-1356 `requestedGateId` rule (`:124`): when `requestedGateId !== null`, use `/verify?returnTo=${encodeURIComponent(`/queue?request=${requestedGateId}`)}`; otherwise keep `/verify`. Keep the single action, its label, title and body, and the rest of the gate unchanged; keep the `go(...)` navigation (or an anchor to the same href) so the existing no-request test still sees `/verify`. Do not change the signed-out gate, `gateReturnTo`, the selection effect or `code_required`/`error` states.
- **`client/src/pages/myCompanyInbox.goalReview.test.tsx`** — red-first pins: make the wouter `useSearch` mock settable (`:61`, e.g. a mutable `searchState` like `authState`/`accessState`); add a case with `?request=901` and the unverified access state where **Add work email** calls `go("/verify?returnTo=%2Fqueue%3Frequest%3D901")`; keep the existing no-request pin at `:360-367` on `go("/verify")`; add an invalid-request case (`?request=0`, `?request=abc`) that keeps `go("/verify")`.
- **`client/src/pages/verifyGoal.test.tsx`** — a case at `/verify?returnTo=%2Fqueue%3Frequest%3D901` whose done panel shows the primary "Review the request" link with `href="/queue?request=901"`; keep the `/referrer?request=901` and unsafe-`returnTo` pins green.
- **`docs/plans/REFER-queue-verify-return.md`** and its row file **`docs/plans/rows/1652-REFER-queue-verify-return.json`** — row state only.

**Not in scope:** no change to the login rule, `/verify` itself, `referrerSignIn.ts`, any server route, API, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order; no copy change.

## 10/10 precheck (D-437)

- **Any account and entry path:** a signed-in unverified account opening `/queue?request=<n>` verifies and lands back on that request; `/queue` without a request is unchanged, and a signed-out visitor keeps the D-1356 gate.
- **Truth (D-153):** no copy change; the post-verify primary link says "Review the request" and opens the request the link named.
- **Privacy and safety:** only the page's own positive safe-integer `request` (the existing `referDoorRequestId` rule) is carried; invalid values (`0`, negative, fractions, text) keep bare `/verify`; `safeReturnTo` and `referrerPageReturnTo` stay the guards.
- **Empty, error, offline:** no new state, request or message; the error and code_required branches are untouched.

## Acceptance

- Red-first tests in `client/src/pages/myCompanyInbox.goalReview.test.tsx` and `client/src/pages/verifyGoal.test.tsx` fail before the change and pass after; the existing pins in both files, `client/src/lib/referrerSignIn.test.ts` and `client/src/pages/myCompanyInbox.serverAccess.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the focused `pnpm vitest run` set, `pnpm build` and required CI on the exact head pass (D-082).
- No login rule, API, server, route, copy, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `7919d7503`: `client/src/pages/MyCompanyInbox.tsx:120-125,228-234,358-368,379`; `client/src/pages/goal/verify/GoalVerify.tsx:56-59,133-136,173,191`; `client/src/pages/goal/referrer/GoalReferrer.tsx:103-113,332,474`; `client/src/lib/referrerSignIn.ts:58-65,113-118`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:144`; `server/requestShareStore.ts:422`.
- Tests: `client/src/pages/myCompanyInbox.goalReview.test.tsx:61,360-367`; `client/src/pages/verifyGoal.test.tsx:397-417`; `client/src/lib/referrerSignIn.test.ts:119-132`; `client/src/pages/myCompanyInbox.serverAccess.test.tsx:60,75`.
- D-1281, D-1356, D-1362, D-882, D-919, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-queue-verify-return: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · ed1b — 2026-12-28 — branch `agent/queue/refer-queue-verify-return`: the queue's `!verified` gate now builds `/verify?returnTo=%2Fqueue%3Frequest%3D<n>` from `requestedGateId` (bare `/verify` when absent/invalid); red-first tests in `myCompanyInbox.goalReview.test.tsx` and `verifyGoal.test.tsx`; focused 189/189 green; full gate pending.
