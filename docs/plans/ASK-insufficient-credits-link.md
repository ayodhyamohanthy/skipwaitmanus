# ASK-insufficient-credits-link: the insufficient-credits refusal names Plans without linking to it

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1408.md) · `agent/queue/ask-insufficient-credits-link` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in seeker with no referral requests available at their level fills in `/ask` (or the company page's ask drawer) and taps **Send referral request**. The server refuses with "Your balance has no referral requests available at this level. Review Plans before sending." The sentence is shown as plain alert text with no link to Plans, so the seeker is told to review Plans with no path there — while every sibling refusal on the same send path links the destination it names.

## Evidence (28 Dec 2026, main `17c2c4650`; code read; existing pins)

- **Server refusal.** `server/privateReferralRoutes.ts:1269` catches `InsufficientCreditsError` (`server/creditLedger.ts:39-45`, `code = "insufficient_credits"`, status 402) and answers `{ code: "insufficient_credits", error: "Your balance has no referral requests available at this level. Review Plans before sending." }`. Nothing is created or charged.
- **Client has no branch for it.** `client/src/pages/explore/useAskComposer.tsx` handles the sibling refusals before the success parse: slot cap (`:975-990`, nudge renders `<Link href="/plans">` at `:985`), own employer (`:992-998`, links `/explore`), company cap (`:1000-1004`), coverage changed (`:1010-1022`, links the company page), rules changed (`:1030-1039`), plan limit (`:1027,1041-1047`). No client source names `insufficient_credits`: `:1049-1050` `const created = response.ok ? parseSentAsk(payload) : null; if (!created) throw new Error(payload.error)` throws the server sentence into the catch at `:1086-1090` (`setSendError(failed)` with the plain string, `announceSendProblem(failed)`).
- **Both surfaces render it as plain text.** `client/src/pages/Ask.tsx:205` renders `composer.sendError` inside `<div role="alert" data-testid="ask-send-error">` as text; `client/src/pages/explore/AskDrawer.tsx:223` renders `props.error` inside `<GoalFieldError role="alert">` as text. No link to `/plans` is added.
- **No pre-send warning and no dormant recovery link.** `useAskComposer.tsx:736` calls `askCostLine({ open: null, balance: ... })`; `shared/moneyCopy.ts:219` returns `blockedReason: null` whenever `open === null`, so `balanceBlocked` (`:770`) and `creditRecovery` (`:1270`) are false and the `View referral options` link (`Ask.tsx:204`, `AskDrawer.tsx:222`) never shows; `topUp` is hard-coded `null` (`:754`) so the `composer.topUp` branch (`Ask.tsx:218-220`) never renders. The 402 sentence is the only place Plans is named on this path, and it carries no link.
- **Pins.** `client/src/pages/askCta.test.tsx:119-129` stubs a 400 `"Your balance is too low. View referral options in Plans."` and asserts the alert's exact `textContent`; `client/src/pages/exploreDrawer.test.tsx:345-357` stubs the same 400 in the drawer; `exploreDrawer.test.tsx:319-329` is the model for asserting a refusal's link (own employer → `/explore`). A fix keeps the 400 pins on plain text and adds a 402 `insufficient_credits` case.
- **Nothing covers it.** Board rows under `docs/plans/rows/` on main `17c2c4650` and open pull requests checked 28 Dec 2026 name none of the insufficient-credits refusal link; `ASK-send-tap-goes-somewhere` (#5415), `ASK-link-typed-words`, `ASK-drawer-refund-phone` and `ASK-fresh-link-wins` cover other composer steps.

## What to build (`owns`)

- **`client/src/components/ask/askApi.ts`** — add `parseInsufficientCredits(status, payload)` beside `parseSlotCapReached` (`:40-44`) and `parsePlanLimit` (`:52-56`): status `402` with `code: "insufficient_credits"` and a non-empty `error` string returns `{ error }`; anything else returns null.
- **`client/src/components/ask/askApi.test.ts`** — red-first pins for the parser: accepts 402 + `insufficient_credits` + non-empty error; rejects other statuses, other codes, missing/blank error.
- **`client/src/pages/explore/useAskComposer.tsx`** — in `send()` beside the other refusal branches (before `:1049`), when the parser matches, set `sendError` to the server's own sentence with a `<Link href="/plans">` appended in the same style the slot-cap nudge uses (`:985`), keep `announceSendProblem` on the plain sentence, create nothing and retire nothing, and keep the catch's re-quote invalidation unchanged. Both `/ask` and the drawer render `sendError`/`error`, so this one branch covers both.
- **`client/src/pages/askCta.test.tsx`** — a 402 `insufficient_credits` send shows the server sentence in the alert with a link to `/plans`, and keeps the draft link, reasons and resume in the form; the existing 400 exact-text pin at `:119-129` stays green.
- **`client/src/pages/exploreDrawer.test.tsx`** — the same 402 refusal in the drawer shows the sentence and a `/plans` link; the existing 400 pin at `:345-357` stays green.
- **`docs/plans/ASK-insufficient-credits-link.md`** and its row file **`docs/plans/rows/1654-ASK-insufficient-credits-link.json`** — row state only.

**Not in scope:** no login rule, API, server, route, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change; the server sentence stays verbatim (D-153); the pre-send cost line and the dormant top-up path are untouched.

## 10/10 precheck (D-437)

- **Any seeker, any device, either surface:** a 402 `insufficient_credits` refusal on `/ask` or in the ask drawer shows the server sentence with a working link to `/plans`, and the typed link/reasons/resume stay in the form.
- **Truth (D-153):** the server's sentence is shown unchanged plus a link to the page it names; no price, allowance or availability claim is invented.
- **Privacy and safety:** no new request, storage or field; the refusal still creates and charges nothing.
- **Empty, error, offline:** other statuses (400, 409, 500, network) keep today's handling; the existing 400 pins stay green.

## Acceptance

- Red-first tests in `client/src/components/ask/askApi.test.ts`, `client/src/pages/askCta.test.tsx` and `client/src/pages/exploreDrawer.test.tsx` fail before the change and pass after; the existing pins in those files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the focused `pnpm vitest run` set, `pnpm build` and required CI on the exact head pass (D-082).
- No login rule, API, server, route, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `17c2c4650`: `server/privateReferralRoutes.ts:1269`; `server/creditLedger.ts:39-45`; `client/src/pages/explore/useAskComposer.tsx:736,754,770,975-1049,1086-1090,1270`; `client/src/components/ask/askApi.ts:40-56`; `client/src/pages/Ask.tsx:204-205,218-220`; `client/src/pages/explore/AskDrawer.tsx:222-223`; `shared/moneyCopy.ts:219`.
- Tests: `client/src/pages/askCta.test.tsx:119-129`; `client/src/pages/exploreDrawer.test.tsx:319-329,345-357`; `client/src/components/ask/askApi.test.ts`.
- D-153, D-176, D-437, D-434, D-085, D-515, D-200.

## Status

- ASK-insufficient-credits-link: done — DeepSeek V4.1 Flash 1214 · 70a5 — 2026-12-28 — branch agent/queue/ask-insufficient-credits-link, [PR #6250](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/6250) merged as `7ff2a3fdb`: `parseInsufficientCredits` in `askApi.ts`; `useAskComposer.tsx` `send()` renders the server sentence with a `See Plans` link to `/plans`; red-first tests in `askApi.test.ts`, `askCta.test.tsx`, `exploreDrawer.test.tsx` (3 new assertions failed before, 38 tests pass after); `pnpm check` 0, token audit / migration lint / deploy triggers OK, `pnpm build` exit 0; required checks green on the exact head (e2e shard 4/4 pending at merge).
