# REFER-verify-done-return: the /verify done panel keeps the carried return link when the referral-preferences read fails

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9000000000000000000000000000000000.md) · `agent/queue/refer-verify-done-return` · no dependencies.

**Human:** a verified employee opens the waiting-request email link `/referrer?request=9` (or `/queue`, `/queue?request=9`, `/conversation/9?from=inbox`) while their work email is not yet verified, taps "Verify your work email" (`/verify?returnTo=…`), enters the six-digit work-email code and confirms. The code works and the page says "You're verified at <Company>". Then a second, unrelated read (`GET /api/referrer-preferences`) fails, and the panel shows "We could not load your referrer settings." with one "Try again" button — the "Review the request" / "Open the conversation" / "Continue" link back to the page they came from is not on the screen at all. On a persistent failure the referrer has finished the verification but no link back to the waiting request; the destination was already worked out from `returnTo` alone.

## Evidence

The full evidence is in the decision, recorded on origin/main `43180a14ec` (31 Dec 2026):
- `client/src/pages/goal/verify/GoalVerify.tsx:141-222` — `VerifiedResult` (rendered at `:414` once `step === "done"`) shows the verified badge and runs `preferences` (`:142`, `fetchReferrerPreferences`, `retry: false`), `handle` (`:143`), `searchVerdict` and `inboxCount`.
- `GoalVerify.tsx:64-66,235` — `readReturnTo()` reads `?returnTo=` with `safeReturnTo`; `const [returnTo] = useState(readReturnTo)` keeps it for the done panel.
- `GoalVerify.tsx:167-176` — `requestReturnTo`, `targetsRequest`, `finishHref` (`:169`) and `finishLabel` (`:170-176`: "Review the request" for `/referrer?request=<n>` or `/queue?request=<n>`, "Open the conversation" for `/conversation/<id>`, "Continue" for any other safe page) are computed from `returnTo`; only the no-`returnTo` default reads `hasPreferences`.
- `GoalVerify.tsx:206-217` — `checkingPreferences ? … : preferences.isError ? (alert at :210 + "Try again" at :211) : (the finishHref GoalButton at :213-217)`. The carried return link is never rendered in the error branch.
- `client/src/components/referrer-home/referrerData.ts:117-119` — `fetchReferrerPreferences` = `getJson("/api/referrer-preferences", …, "We could not load your referrer settings.")`, so a 5xx, timeout or dropped network rejects and `preferences.isError` is true.
- The carriers: `client/src/pages/goal/referrer/GoalReferrer.tsx:365,602`, `client/src/pages/MyCompanyInbox.tsx:539-540`, `client/src/pages/ReferralConversation.tsx:44-47`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:203,383,386`, and `referrerPageReturnTo` (`client/src/lib/referrerSignIn.ts:158-165`).
- Tests today: `client/src/pages/goal/verify/verifyGoal.test.tsx` has no preferences-error case (`stubApi` at `:37,53` accepts a `preferences` reply list; its returnTo cases `:258-315` cover the success path only).
- Not covered: `REFER-request-verify-return` (D-1281), `REFER-conversation-unverified-gate` (D-1407), `REFER-queue-verify-return` (D-1396), `REFER-verify-gate-return` (D-1436), `REFER-drive-verify-return` (D-1600), `REFER-queue-bare-verify-return` (D-2002) and `REFER-verify-page-links-return` (D-3400) add the carriers; none touches the error branch. No open pull request touches `GoalVerify.tsx` (31 Dec 2026).

## What to do (`owns`)

`client/src/pages/goal/verify/GoalVerify.tsx`, `client/src/pages/goal/verify/verifyGoal.test.tsx`, this packet and its row file.

1. **Keep the return link in the preferences-error branch (`client/src/pages/goal/verify/GoalVerify.tsx`).** In `VerifiedResult`'s `preferences.isError` branch (`:208-212`), when `returnTo !== ""`, render the carried destination beside the alert and "Try again": a `<GoalButton variant="outline" touch="large" asChild>` wrapping `<Link href={finishHref}>{finishLabel}</Link>` (the same `finishHref` / `finishLabel` the success branch uses; both are already correct from `returnTo` alone). Keep "Try again" as the single `variant="primary"` control. With an empty `returnTo`, keep the branch exactly as today (no "Set up referring" or "Go to referrer home" link, since the default destination depends on the failed read).
2. **Red-first tests (`client/src/pages/goal/verify/verifyGoal.test.tsx`).** With `preferences` failing and a carried `returnTo`:
   - `/verify?company=tcs.com&returnTo=%2Freferrer%3Frequest%3D901` with `preferences: [fail(500, { error: "We could not load your referrer settings." })]`: after the code and enrolment succeed the done panel shows "You're verified at …", the alert, "Try again" and a link "Review the request" with href `/referrer?request=901` (fails before, passes after).
   - `/verify?company=tcs.com&returnTo=%2Fconversation%2F9%3Ffrom%3Dinbox` with a failed preferences read keeps the link "Open the conversation" (`/conversation/9?from=inbox`).
   - bare `/verify?company=tcs.com` with a failed preferences read shows the alert and "Try again" and no "Set up referring" or "Go to referrer home" link.
   - Keep every existing success-path returnTo pin and the rest of `verifyGoal.test.tsx` green.
3. **Validate.** `pnpm check`, `client/src/pages/goal/verify/verifyGoal.test.tsx` (with Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- The verify flow itself (`checkWorkEmailCode`, `enrollWorkEmail`, the company/email/code steps), the server, the preferences endpoint or its schema, the `handle`, `searchVerdict` and `inboxCount` reads, copy outside the error branch, the `checkingPreferences` and success branches (`showWaitingReview` included), and the "View my profile" link.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening `REFER-request-verify-return`, `REFER-conversation-unverified-gate`, `REFER-queue-verify-return`, `REFER-verify-gate-return`, `REFER-drive-verify-return`, `REFER-queue-bare-verify-return` or `REFER-verify-page-links-return`; their cells stand.

## 10/10 precheck (D-437)

- **Truth (D-153):** the panel says "You're verified" only when it is true, and keeps the same destination label the success path would use for the same `returnTo`.
- **Any device:** the extra outline link sits with the existing touch-sized (`touch="large"`) controls in the same column, so the 390 and 1280 layouts stack the same way; the primary stays "Try again".
- **No surprise:** a carried returnTo keeps its link through a failed preferences read; no carried returnTo behaves exactly as today; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests in `client/src/pages/goal/verify/verifyGoal.test.tsx` cover the carried-returnTo error case (`/referrer?request=<n>`, `/conversation/<id>`) and the no-returnTo error case; they fail before and pass after.
- `pnpm check`, the affected Vitest file, `pnpm build` and design-token audit pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- REFER-verify-done-return: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 64dd — 2027-01-01 — branch agent/queue/refer-verify-done-return.
- REFER-verify-done-return: done — 251131f201. Verification re-sync (D-986) by Claude Code · db76, 31 Dec 2026, of PR #7734 (merged 20:33 UTC as 251131f201, head 5308995510): (1) the preferences-error branch of `VerifiedResult` renders the carried `finishHref`/`finishLabel` as an outline `touch="large"` link beside the single primary "Try again" only when `returnTo` is set, and leaves the no-returnTo branch unchanged; (2) red first: with `GoalVerify.tsx` from 251131f201^1 the `/referrer?request=901` and `/conversation/9?from=inbox` cases fail (2 failed, 22 passed), and the no-returnTo guard passes before and after as intended; on origin/main `verifyGoal.test.tsx` is 24/24; (3) `tsc --noEmit` exit 0 and `design-token-audit` OK on origin/main containing the merge; (4) required CI on the exact head 5308995510 green (19 success, 3 skipped), run as a `pull_request` event on the branch merged with main: typecheck, production build, unit shards 1-3, e2e shards 1-4, CodeQL and queue checks. No live leg is named in the acceptance.
