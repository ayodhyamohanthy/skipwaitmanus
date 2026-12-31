# REFER-circles-signin-gate: the signed-out `/circles` and `/circles/join/:code` gates offer only the seeker sign-in

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-160000000.md) · row `docs/plans/rows/160000000-REFER-circles-signin-gate.json` · branch `agent/queue/refer-circles-signin-gate`.

**Human:** a verified referrer invited to a private circle — or opening `/circles` signed out or after their session expired — lands on a gate whose only sign-in action opens the shared chooser with the seeker form selected, while the invite code stays in the address bar. The same gate was already fixed on `/inbox`, `/conversation/:id`, `/alerts`, `/profile`, `/work`, `/suggest-company`, `/report` and `/messages` (D-716, D-2900000, D-5000000, D-20000000, D-16420000); `/circles` and `/circles/join/:code` were left out.

## Evidence (31 Dec 2026; origin/main `8cdd429431`; live probes on `https://skipwait.me`)

- **The two gates.** `client/src/pages/goal/circles/GoalCircles.tsx:333` renders the signed-out `/circles` gate: `<GoalNextStep reason="Sign in to create a circle for your alumni, cohort, friends or laid-off team, or to join one with an invite link.">` with one `<GoalButton variant="primary" onClick={() => openSignIn()}>Sign in</GoalButton>`. `:467` renders the signed-out `/circles/join/:code` gate: `<GoalNextStep reason="Sign in to join the circle you were invited to. This invite link stays in the address bar until you are signed in.">` with the same one button. The file imports neither `referDoorHref` nor `ReferrerPasskeySignInLink`.
- **Circles are shared pages.** `GoalCircles.tsx:408` states "Anyone signed in can create a circle for alumni, a cohort, friends or a laid-off team, or join one with its invite link. Up to 500 members." The join view keeps the invite in the address bar through sign-in (`:461-462`).
- **Live probes, 31 Dec 2026, `https://skipwait.me` (Playwright, signed out, 390 × 844 and 1280 × 900).** `/circles` and `/circles/join/ABC123` answer 200; the only "work email" link is the shell header `Give a referral · Work email only → /refer`; there is no in-page "sign in with your work email" link and `Use a passkey` count is 0 on both routes at both widths; the body carries the shared goal line and `Sign in`.
- **Sibling gates already carry both paths.** `GoalInbox.tsx:155-163` (D-716), `GoalAlerts.tsx:47-54` (D-2900000), `GoalProfile.tsx:122-129`, `GoalWork.tsx:130-137`, `GoalSuggestCompany.tsx:48-54` (D-5000000), `GoalReport.tsx:135-142` (D-20000000) and `GoalMessages.tsx:324-331` (D-16420000) put a `referDoorHref(...)` link and lazy `ReferrerPasskeySignInLink returnTo=... primary={false}` beside the one primary `Sign in`; `loginRule.test.tsx:192-216` pins the earlier ones. `GoalCircles.tsx` has neither.
- **Today's tests pin today's behaviour.** `client/src/pages/goal/circles/circlesGoal.test.tsx:103-113` asserts one `Sign in` button and `openSignIn` once for `/circles` signed out; `:290-297` asserts the invite stays in the address bar and one `Sign in` commit for `/circles/join/:code`. Neither asserts a work-email door or passkey link.
- **Not covered** (31 Dec 2026, origin/main `8cdd429431`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): rows naming circles are `ENTRY-circles`, `CIRCLE-release`, `CIRCLE-coverage-signed-out`, `AGENT-ACT-circles` and `CIRCLE-ui`; none changes the signed-out gates. `REFER-messages-referrer-gate` (D-16420000) and the open `/messages` review own `GoalMessages.tsx` only; `REFER-signin-role-door` owns `GoalSignInPage.tsx`; `REFER-shared-pages-give-referral-return` owns the shell return. No row or open pull request names a `/circles` or `/circles/join/:code` sign-in gate.

## What to build (`owns`)

`client/src/pages/goal/circles/GoalCircles.tsx`, `client/src/pages/goal/circles/circlesGoal.test.tsx`, `client/src/pages/loginRule.test.tsx`, this packet and `docs/plans/rows/160000000-REFER-circles-signin-gate.json`.

1. **`/circles` signed-out gate (`GoalCircles.tsx:333`)** — keep the primary `Sign in` (`openSignIn()`) and add the D-716 referrer path beside it exactly as `GoalAlerts.tsx:47-54` / `GoalInbox.tsx:155-163` do: a `referDoorHref("/circles")` link ("Give referrals? You can sign in with your work email", the shared inline-link class) and lazy `ReferrerPasskeySignInLink returnTo="/circles" primary={false}` (`lazy`/`Suspense`, `referDoorHref` from `@/lib/referrerSignIn`, lazy import `../sign-in/ReferrerPasskeySignIn`). Keep the heading, privacy line and reason; never `SignInButton` or the hosted AuthKit page.
2. **`/circles/join/:code` signed-out gate (`GoalCircles.tsx:467`)** — the same pair with `referDoorHref(\`/circles/join/${code}\`)` and `ReferrerPasskeySignInLink returnTo={\`/circles/join/${code}\`} primary={false}`, so the invite code stays in the return target through the door and sign-in; keep the existing `codeIsValid`, `joined`, `!isLoaded` and `!signedIn` order and the one primary `Sign in`.
3. **Tests** — in `circlesGoal.test.tsx` add red-first signed-out assertions for the door hrefs (`/refer?returnTo=%2Fcircles`, `/refer?returnTo=%2Fcircles%2Fjoin%2F<code>`), the gate copy, still one primary `Sign in`/`openSignIn` call and no network read, plus a source pin that `GoalCircles.tsx` imports `referDoorHref` and `ReferrerPasskeySignInLink` and uses both on both gates. In `loginRule.test.tsx`'s D-716 block add `GoalCircles.tsx`: no `SignInButton`/`auth/workos`, `referDoorHref("/circles")`, the join returnTo pattern, and `ReferrerPasskeySignInLink` with `primary={false}`.
4. **This packet and its row file.**

**Not in scope:** `GoalMessages.tsx` and its tests, the circles API/server/schema, signed-in circle creation/join/coverage UI, `GoalSignInPage.tsx` (D-1800000), `AppShell.tsx` (D-2800000), copy, server, API, routes, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`circlesGoal.test.tsx` and the `loginRule.test.tsx` pin: on origin/main `8cdd429431` the two signed-out `/circles` gates have no `referDoorHref` link and no `ReferrerPasskeySignInLink`, so the new assertions fail; after the change they pass and the existing one-commit pins stay green.

## 10/10 precheck (D-437)

- **Any referrer:** signed out or expired on `/circles` or an invite link keeps the seeker's `Sign in` and gets the work-email door and passkey link; the invite code stays in the join return target; a seeker still sees one primary `Sign in` with the same `openSignIn()` and copy.
- **Truth (D-153):** the gates state only what the routes do; the door keeps the work-email-only rule; the passkey link renders only when the server enables it.
- **Privacy and truth:** no data is fetched or shown by the gates; no circle, member or invite data changes; the invite code is only carried in the same-origin returnTo.
- **Empty, error, offline:** auth loading still shows no sign-in flash; a signed-out state with no network does not fetch; no new request.
- **No new cost or risk:** one client file and its tests; no runtime, data or provider change.

## Acceptance

- Red-first `circlesGoal.test.tsx`; `loginRule.test.tsx` green; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI on the exact head (D-082).
- Live readback once released: signed-out `/circles` and `/circles/join/<code>` at 390 and 1280 show the `Give referrals? You can sign in with your work email` link to `/refer?returnTo=%2Fcircles` and `/refer?returnTo=%2Fcircles%2Fjoin%2F<code>`, the passkey link when enabled, and the one seeker `Sign in`.
- No change to `GoalMessages.tsx`, `GoalSignInPage.tsx`, `AppShell.tsx`, the circles API/server or signed-in content, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order. Rollback: one-line revert.

## Sources

- Code on origin/main `8cdd429431`: `client/src/pages/goal/circles/GoalCircles.tsx:333,408,461-467`; `client/src/pages/goal/inbox/GoalInbox.tsx:155-163`; `client/src/pages/goal/alerts/GoalAlerts.tsx:47-54`; `client/src/pages/goal/profile/GoalProfile.tsx:122-129`; `client/src/pages/goal/profile/GoalWork.tsx:130-137`; `client/src/pages/goal/seeker-small/GoalSuggestCompany.tsx:48-54`; `client/src/pages/goal/support/GoalReport.tsx:135-142`; `client/src/pages/goal/messages/GoalMessages.tsx:324-331`; `client/src/pages/goal/circles/circlesGoal.test.tsx:103-113,290-297`; `client/src/pages/loginRule.test.tsx:192-216`.
- Live probes, 31 Dec 2026: `https://skipwait.me/circles` and `/circles/join/ABC123` at 390 × 844 and 1280 × 900 (Playwright signed out).
- Decisions: D-716, D-2900000, D-5000000, D-20000000, D-16420000, D-476, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-circles-signin-gate: done — 1b7f5f18ef — DeepSeek · 7f83 — 2026-12-31 — branch agent/queue/refer-circles-signin-gate — both signed-out gates keep the one primary `Sign in`/`openSignIn()` and add `referDoorHref("/circles")` / ``referDoorHref(`/circles/join/${code}`)`` with "Give referrals? You can sign in with your work email." plus lazy `ReferrerPasskeySignInLink` with the same `returnTo` and `primary={false}`; red-first pins in `circlesGoal.test.tsx` (door hrefs, copy, passkey returnTo, one Sign in, no fetch, source pin) and `loginRule.test.tsx` D-716 block (25/25 pass); `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass on merged origin/main `547c7c9bfd`; full local vitest 36,994 passed with 10 failures in 8 unrelated files (3 Mac-env script files `branchHygiene`/`syncClone`/`syncTidy`, rate-limiter timing tests that pass alone, `workosAuth` and `liveQaWorkflows` flakes); exact-head CI and post-release live readback pending (unverified).
