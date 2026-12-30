# REFER-queue-bare-verify-return: bare /queue sends "Add work email" to /verify and drops the queue after the code

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2002.md) · `agent/queue/refer-queue-bare-verify-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in account without a verified work email opens `/queue` (bare, or with an invalid `?request=` value) and taps **Add work email**. The work-email code completes and the done panel offers **Go to referrer home** (or **Set up referring**) — never the queue they opened. The sibling `/queue?request=<n>` link keeps its request through `/verify` and returns with **Review the request**.

## Evidence (28 Dec 2026, origin/main `4a4c635c7`; local Vite dev server from origin/main, mocked API, 390x844 and 1280x900)

- **The gate.** `client/src/pages/MyCompanyInbox.tsx:395-398`: `if (!verified) { ... const verifyHref = requestedGateId === null ? "/verify" : `/verify?returnTo=${encodeURIComponent(`/queue?request=${requestedGateId}`)}`; return shell(<GoalEmptyState title="Verify your work email." body="A one-time code confirms your company. Your name and work email never appear to job seekers." action={{ label: "Add work email", onClick: () => go(verifyHref) }} />); }` — bare `/queue` (and an invalid `?request=` value, which `referDoorRequestId` maps to `null`) gets bare `/verify` with no `returnTo`.
- **Where the done panel goes.** `client/src/pages/goal/verify/GoalVerify.tsx:135-137`: `requestReturnTo = returnTo ? referrerPageReturnTo(returnTo) : "/referrer-setup"; targetsRequest = /^\/(?:referrer|queue)\?request=\d+$/.test(requestReturnTo); finishHref = targetsRequest ? requestReturnTo : returnTo || (hasPreferences ? "/referrer-home" : "/referrer-setup");` — with no `returnTo`, a referrer with saved preferences lands on `/referrer-home` ("Go to referrer home") and one without lands on `/referrer-setup` ("Set up referring").
- **The helper already accepts bare `/queue`.** `client/src/lib/referrerSignIn.ts:163`: `if (page.path === "/queue" && !page.query.has("request")) return "/queue";` — and `GoalVerify` treats a safe page return as "Continue" with its href (`verifyGoal.test.tsx:436-445`).
- **Measured on the probe** (mock `GET /api/company-referrals/access` → `{ verifiedCompanyAccess: false, workEmailDomain: null }`, `GET /api/companies` → Acme, `POST /api/work-email/otp/send|verify` and `POST /api/company-referrals/verify-work-email` → success, `GET /api/referrer-preferences` → saved areas or none):
  - `/queue` at 390x844 and 1280x900: "Verify your work email." with an **Add work email** button; clicking it lands on `/verify` (no query).
  - completing the code: "You're verified at Acme." with primary link **Go to referrer home** → `/referrer-home` (preferences saved) or **Set up referring** → `/referrer-setup` (no preferences); no `/queue` link is offered.
  - contrast, `/queue?request=901`: clicking **Add work email** lands on `/verify?returnTo=%2Fqueue%3Frequest%3D901`, and the done panel shows **Review the request** → `/queue?request=901`.
  - direct `/verify?returnTo=%2Fqueue`: the done panel shows **Continue** → `/queue`, so the return target already works once the gate carries it.
- **Why it matters.** The queue is the referrer's review surface; the person opened it and the verify gate is the one step in front of it. Dropping the page after the code makes them find their way back (D-153: the done panel's next step should be the page they were on; D-437: the flow completes where it started), while the sibling `/queue?request=<n>` gate already returns to the queue with its request (D-1396).
- **Not covered** (28 Dec 2026, origin/main `4a4c635c7`; `docs/plans/rows/` and open pull requests checked): `REFER-queue-verify-return` (D-1396) covers only `/queue?request=<n>`; `REFER-verify-gate-return` (D-1436) covers the five standalone referrer pages and `/verified-history`; `REFER-drive-verify-return` (D-1600) covers `/drive/:driveSlug`; `myCompanyInbox.goalReview.test.tsx:362-372` pins `go("/verify")` for bare `/queue` and `:387-395` pins bare `/verify` for invalid request values; no row, packet, decision or open pull request names the bare `/queue` verify return.

## What to build (`owns`)

`client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/myCompanyInbox.goalReview.test.tsx`, this packet and its row file.

- In `MyCompanyInbox.tsx:397`, build the verify href with a safe `returnTo` for every unverified state: `/queue?request=<n>` when `requestedGateId` is a valid positive safe integer, and `/queue` when it is `null` (bare `/queue` or an invalid `?request=` value) — for example `const verifyReturnTo = requestedGateId === null ? "/queue" : `/queue?request=${requestedGateId}`; const verifyHref = `/verify?returnTo=${encodeURIComponent(verifyReturnTo)}`;`.
- Keep the signed-out gate (`gateReturnTo` on `Use company email` and the passkey link, `:127,379-381`), the verify gate title, body and action label, the `code_required` step-up, the queue's other states and the valid-request href unchanged.
- Red-first tests in `client/src/pages/myCompanyInbox.goalReview.test.tsx`: bare `/queue` calls `go("/verify?returnTo=%2Fqueue")` (fails before: it called `go("/verify")`); each invalid request value (`0`, `abc`, `-5`, `1.5`) also calls `go("/verify?returnTo=%2Fqueue")`; the valid `?request=901` case keeps `go("/verify?returnTo=%2Fqueue%3Frequest%3D901")`; keep the signed-out gate and the existing queue tests green.
- **Not in scope:** no change to the API, server, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the verify gate sends the person back to the queue they opened after the code, with the same "Continue" label `GoalVerify` already uses for a safe page return.
- **Any referrer, any device:** 390, 320 and 1280 at `/queue` signed in unverified; the button keeps its existing phone box; no layout overflow added.
- **Accessibility and phone rules:** the action is the existing `GoalEmptyState` button; the href change adds no control.
- **Empty, error, offline:** the verify gate, the `code_required` step-up, the signed-out gate and the queue's other states are unchanged.

## Acceptance

- Red-first tests in `client/src/pages/myCompanyInbox.goalReview.test.tsx` fail before (bare `/queue` and invalid request values call `go("/verify")`) and pass after; the suite stays green.
- `pnpm check`, `pnpm vitest run client/src/pages/myCompanyInbox.goalReview.test.tsx client/src/pages/verifyGoal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/queue` signed in unverified: clicking **Add work email** lands on `/verify?returnTo=%2Fqueue`, and the done panel offers **Continue** → `/queue`; 0 horizontal overflow.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `4a4c635c7`: `client/src/pages/MyCompanyInbox.tsx:126-127,379-381,395-398`; `client/src/pages/goal/verify/GoalVerify.tsx:135-137,179`; `client/src/lib/referrerSignIn.ts:158-165`; `client/src/pages/myCompanyInbox.goalReview.test.tsx:362-395`; `client/src/pages/verifyGoal.test.tsx:436-445`.
- Local probe: Vite dev server from origin/main, mocked API, `/queue` and `/queue?request=901` at 390x844 and 1280x900, plus `/verify?returnTo=%2Fqueue`.
- Related rows: D-1396 (`REFER-queue-verify-return`), D-1436 (`REFER-verify-gate-return`), D-1600 (`REFER-drive-verify-return`), D-1356, D-1281, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-queue-bare-verify-return: in progress — DeepSeek V4.1 Flash 1214 · e692 — 2026-12-28 — branch agent/queue/refer-queue-bare-verify-return
- REFER-queue-bare-verify-return: done — d3f229d83 — DeepSeek V4.1 Flash 1214 · e692 — 2026-12-28 — branch agent/queue/refer-queue-bare-verify-return; `MyCompanyInbox.tsx` unverified gate builds `verifyReturnTo = requestedGateId === null ? "/queue" : `/queue?request=${requestedGateId}`` and `verifyHref = /verify?returnTo=${encodeURIComponent(verifyReturnTo)}`, keeping the signed-out gate, title/body/action label, `code_required` step-up and valid-request href; red-first 5 failed / 20 passed then 66/66 in `myCompanyInbox.goalReview.test.tsx` + `verifyGoal.test.tsx`; `pnpm check`, token audit, migration lint, deploy triggers, build pass; local Playwright readback at 390x844 and 1280x900: Add work email → `/verify?returnTo=%2Fqueue`, done panel **Continue** → `/queue`, 0 overflow, no page errors; full vitest 34,653 passed with 7 unrelated machine/parallel failures (3 scripts temp git-hooks, 4 agent tests 169/169 in isolation)
