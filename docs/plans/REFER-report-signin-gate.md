# REFER-report-signin-gate: the signed-out `/report` gate has no work-email path for a referrer

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-20000000.md) · row `docs/plans/rows/20000000-REFER-report-signin-gate.json` · branch `agent/queue/refer-report-signin-gate`.

**Human:** a referrer whose accepted conversation shows "Report or block" (`ReferrerConversation.tsx:525`) opens `/report` on a new device, after their session expired, or from a link: the gate offers one `Sign in` button that lands on the shared `/sign-in` page with the seeker side selected ("Use your personal email or Google.") and no work-email door or passkey path. The same gate was already fixed on `/inbox`, `/conversation/:id`, `/alerts`, `/profile`, `/work` and `/suggest-company` (D-716, D-2900000, D-5000000); `/report` was left out. It is the safety page a referrer reaches in the one moment that should not send them through a personal-email sign-in first.

## Evidence (31 Dec 2026; origin/main `eecce05d7f`; live API/web `eda94951fa`; builtAt `2026-12-30T21:11:14.498Z`)

- **`/report` is a shared page a referrer reaches.** `client/src/App.tsx:270` mounts `/report`; `client/src/pages/conversation/ReferrerConversation.tsx:525` links "Report or block" to `/report?request=${request.id}` (bare `/report` after a pass); `client/src/pages/goal/support/GoalSafety.tsx:41` links the shared safety page to it as "Report".
- **The signed-out gate offers only the seeker sign-in.** `client/src/pages/goal/support/GoalReport.tsx:123-137`: `if (!isSignedIn)` renders `data-skipwait-screen="report-sign-in"`, "Report a problem.", "Reporting is confidential. The other person isn't told who reported them." and `<GoalNextStep reason="Sign in to file a report.">` with one `<GoalButton variant="primary" onClick={() => openSignIn()}>Sign in</GoalButton>` (`:132`). There is no `referDoorHref`, no `ReferrerPasskeySignInLink` and no `/refer` link in the gate. `openSignIn()` goes to the shared `/sign-in?returnTo=…` with the seeker side selected at 1280.
- **Live probes, 31 Dec 2026, `https://skipwait.me`** (API and web commit `eda94951fa8b11dde9d1d72426732c5a40d66cf4`, `build-info.json` targetSha `eda94951fa8b11dde9d1d72426732c5a40d66cf4`, builtAt `2026-12-30T21:11:14.498Z`; Playwright, signed out):
  - `/report` at 1280 × 900 and 390 × 844 answers 200; the page's controls are `Sign in` (the page button) plus the cookie buttons; main text is `Report or block | Report a problem. | Reporting is confidential. The other person isn't told who reported them. | Your next step | Sign in to file a report. | Sign in`; the gate shows no `sign in with your work email` link and no `Use a passkey`. The shell header offers `Sign in → /sign-in?returnTo=%2Freport` and a bare `Refer → /refer` at 1280 (`Give a referral Work email only → /refer` at 390), with no `returnTo` and no work-email path at the gate.
  - `/report?request=1` at 1280 × 900 is the same; the page's `Sign in` button lands at `https://skipwait.me/sign-in?returnTo=%2Freport%3Frequest%3D1`, which renders "Sign in to find or give a referral.", `Find a referral` and "Use your personal email or Google." — the seeker default, no work-email path selected.
  - The sibling gates at 1280 × 900 show the standard: `/inbox` links `sign in with your work email → /refer?returnTo=%2Finbox` and its text ends `Give referrals? You can sign in with your work email. | Use a passkey`; `/alerts` links `sign in with your work email → /refer?returnTo=%2Falerts` and `Use a passkey`; `/conversation/1` links `sign in with your work email → /refer?returnTo=%2Fconversation%2F1` and `Use a passkey`.
- **The sibling gates already carry both paths.** `GoalInbox.tsx:155-163` (D-716; `referDoorHref("/inbox")`, lazy `ReferrerPasskeySignInLink returnTo="/inbox" primary={false}`); `GoalAlerts.tsx:47-54` (D-2900000, for `/alerts`); `GoalProfile.tsx:122-129`, `GoalWork.tsx:130-137`, `GoalSuggestCompany.tsx:48-54` (D-5000000, for `/profile`, `/work`, `/suggest-company`); `loginRule.test.tsx:192-208` pins those gates. `GoalReport.tsx` has none of it.
- **Tests pin today's behaviour.** `client/src/pages/goal/support/supportGoal.test.tsx:179-188` ("signed out: one commit, a sign-in, and no network call") asserts the `Sign in` button and no fetch; `:482-493` ("signed out: the Sign in commit is one button, not nested in another, and opens sign-in") asserts one real button and `openSignIn` once; `client/src/pages/loginRule.test.tsx:192-208` pins `GoalInbox.tsx`, `SeekerConversation.tsx` and `GoalAlerts.tsx` only; nothing names `GoalReport.tsx`.
- **Not covered** (31 Dec 2026, origin/main `eecce05d7f`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): D-716 covers `/inbox`, `/conversation/:id`; D-2900000 covers `/alerts`; D-5000000 covers `/profile`, `/work`, `/suggest-company`; `REFER-report-block-entry` (row 1382, done) added the conversation entry only; `AGENT-ACT-safety-reports` (row 1439) is the signed-in report API; `REFER-shared-pages-give-referral-return` (D-2800000) covers the shell give-referral return on `/inbox`, `/conversation/:id`; the open `/messages` review (worktree `docs/ceo-review-refer-messages-gate-20261231`) owns `GoalMessages.tsx`; no row or open pull request names a `/report` gate change.

## What to build (`owns`)

`client/src/pages/goal/support/GoalReport.tsx`, `client/src/pages/goal/support/supportGoal.test.tsx`, `client/src/pages/loginRule.test.tsx`, this packet and `docs/plans/rows/20000000-REFER-report-signin-gate.json`.

1. **Signed-out gate (`GoalReport.tsx:123-137`)** — keep the one primary `Sign in` (`openSignIn()`) and add the referrer work-email path beside it exactly as `GoalAlerts.tsx:47-54` and `GoalInbox.tsx:155-163` do: a `referDoorHref("/report")` link ("Give referrals? You can sign in with your work email", the shared inline-link class) and the lazy `ReferrerPasskeySignInLink returnTo="/report" primary={false}` (`lazy`/`Suspense`, `referDoorHref` from `@/lib/referrerSignIn`, lazy import `../sign-in/ReferrerPasskeySignIn`). Keep the heading, the confidential line, the `Sign in to file a report.` reason and the primary button; never `SignInButton` or the hosted AuthKit page.
2. **Tests** — `supportGoal.test.tsx` signed-out cases: red-first assertions that the gate exposes the `referDoorHref("/report")` link (`/refer?returnTo=%2Freport`) and the passkey link beside `Sign in`, with still exactly one primary `Sign in`, one `openSignIn()` call and no network read; `loginRule.test.tsx` D-716 gate block: add `GoalReport.tsx` pinning `referDoorHref("/report")`, `ReferrerPasskeySignInLink returnTo="/report" primary={false}` and no `SignInButton`/`auth/workos`.
3. **This packet** and its row file.

**Not in scope:** `GoalMessages.tsx` and its tests (another session's review), `GoalInbox.tsx`, `GoalAlerts.tsx`, `GoalSignInPage.tsx` (D-1800000), `client/src/components/AppShell.tsx` (D-2800000, including the bare header `Refer` link at `/report`), the signed-in report flow, the blocks API, support copy, server, API, routes, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text and ranking order.

## Red-first test (fails before the change)

`client/src/pages/goal/support/supportGoal.test.tsx` and the D-716 pin in `client/src/pages/loginRule.test.tsx`: on origin/main `eecce05d7f` the signed-out `/report` gate has no `referDoorHref("/report")` link and no `ReferrerPasskeySignInLink`, so the new assertions fail; after the change they pass and the existing one-button pins stay green.

## 10/10 precheck (D-437)

- **Any referrer:** signed out or expired on `/report`, the gate keeps the seeker's `Sign in` and offers the work-email door (`/refer?returnTo=%2Freport`, the employer-policy question first) and the passkey link; a seeker still sees one primary `Sign in` with the same `openSignIn()` and copy.
- **Truth (D-153):** the gate states only what the routes do; the door keeps the work-email-only rule; the passkey link renders only when the server enables it.
- **Privacy and truth:** no data is fetched or shown by the gate; no new copy about confidentiality; no change to the report flow, blocks or the signed-in steps.
- **Empty, error, offline:** auth loading still shows no sign-in flash (`:114-121`); a signed-out state with no network does not fetch; no new request.
- **No new cost or risk:** one client file and its tests; no runtime, data or provider change.
- **Person routes unchanged:** the signed-in report flow, the blocks API, `/report?request=<id>` and every other gate keep behaving as today.

## Acceptance

- Red-first `supportGoal.test.tsx`; `client/src/pages/loginRule.test.tsx` green; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI on the exact head (D-082).
- Live readback once released: signed-out `/report` at 390 and 1280 shows the `Give referrals? You can sign in with your work email` link → `/refer?returnTo=%2Freport` and the passkey link when enabled, beside the one `Sign in`; a signed-out seeker still gets one `Sign in` and the same copy; a referrer signed in keeps the report flow.
- No change to `GoalMessages.tsx`, `GoalInbox.tsx`, `GoalAlerts.tsx`, `GoalSignInPage.tsx`, `AppShell.tsx`, the signed-in report flow, the blocks API, server, API, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order. Rollback: one-line revert.

## Sources

- Code on origin/main `eecce05d7f`: `client/src/pages/goal/support/GoalReport.tsx:123-137`; `client/src/App.tsx:270`; `client/src/pages/conversation/ReferrerConversation.tsx:525`; `client/src/pages/goal/support/GoalSafety.tsx:41`; `client/src/pages/goal/inbox/GoalInbox.tsx:155-163`; `client/src/pages/goal/alerts/GoalAlerts.tsx:47-54`; `client/src/pages/goal/profile/GoalProfile.tsx:122-129`; `client/src/pages/goal/profile/GoalWork.tsx:130-137`; `client/src/pages/goal/seeker-small/GoalSuggestCompany.tsx:48-54`; `client/src/pages/goal/support/supportGoal.test.tsx:179-188,482-493`; `client/src/pages/loginRule.test.tsx:192-208`.
- Live probes, 31 Dec 2026: `GET https://skipwait.me/report` at 1280 × 900 and 390 × 844, `/report?request=1` at 1280 × 900 and `/sign-in?returnTo=%2Freport%3Frequest%3D1` (Playwright visible controls and body text); sibling `/inbox`, `/alerts`, `/conversation/1` at 1280 × 900; `GET https://skipwait.me/api/health/ready` and `build-info.json` commit `eda94951fa8b11dde9d1d72426732c5a40d66cf4`, builtAt `2026-12-30T21:11:14.498Z`.
- Decisions: D-716, D-2900000, D-5000000, D-3100, D-4800, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-report-signin-gate: todo — registered by the D-20000000 CEO review (docs only); no build, and no code written.
- REFER-report-signin-gate: in progress — DeepSeek V4.1 Flash 1214 · 18f3 — 2026-12-31 — branch agent/queue/refer-report-signin-gate
