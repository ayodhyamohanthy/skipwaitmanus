# REFER-signin-existing-session: a signed-in referrer following the request email is asked to sign in again

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1408.md) · `agent/queue/refer-signin-existing-session` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer is already signed in on their browser. They open the referral-request email, which goes to `/refer?company=<company>&request=<id>&role=…`. They answer the policy question and press **Continue with work email** — and land on the work-email sign-in form (`/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D9`) with an empty work-email field, exactly as if they were signed out. They must enter their work email and wait for another code before the waiting request they clicked opens. The same form appears to a signed-in visitor who taps **Sign in** in the header of a static public page.

## Evidence (28 Dec 2026, main `17c2c4650`; local dev-server fixture probe with a mocked signed-in session at 1280x900 and 390x844)

- **The request email's path runs through `/refer` and `/sign-in`.** `shared/referrerRequestEmail.ts:51-61, 88` sends `/refer?company=<company>&request=<id>&role=…`; the door is fetch-free by construction (`client/src/pages/ReferDoor.tsx:21-25`: no auth read); its commit (`client/src/components/refer/PolicyCheck.tsx:78`) opens `referrerSignInHref(returnTo)`, and `referDoorArrivalReturnTo` (`shared/referDoorArrival.ts:87-90`) returns `/referrer?request=<n>`, giving `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D9`.
- **Measured with a signed-in session, 390x844:** `/refer?company=Acme&request=9&role=Product+Designer` shows the policy chips; after choosing "Not sure" the commit link reads **Continue with work email** with `href="/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D9"`; the door header **Sign in** and the request card's Accept / Pass links carry the same href. With no request, `/refer` header Sign in and commit point at `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`.
- **`/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D9` renders the sign-in form for a signed-in session.** With `/api/dev-auth/session` answering `{ signedIn: true, account: Rao Verma, rao.verma@acme.com }`:
  - 1280x900: `h1` **Sign in to find or give a referral.**, one empty input `#goal-otp-referrer-email`, buttons **Send sign-in code**, **Sign in with password instead**, **Find a referral** / **Give a referral**.
  - 390x844: `h1` **Sign in with your work email.**, the same empty `#goal-otp-referrer-email`, buttons **Switch**, **Send my code**, **Sign in with password instead**.
  - Both match the signed-out probe (`signedIn: false`) at the same widths line for line.
- **Code.** `client/src/pages/goal/sign-in/GoalSignInPage.tsx` uses no auth hook (`:1-25` imports only React hooks; no `useAuth`); it computes `referrerReturnTo = safeReturnTo(requestedReturnTo, "/referrer-setup")` (`:100`) and `seekerReturnTo = seekerSignInReturnTo(requestedReturnTo, origin)` (`:103`) and renders the forms unconditionally. `client/src/pages/SignIn.tsx:7-9` only routes `/sign-in?passkeys=manage` to `GoalSignIn`, else `GoalSignInPage`. `GoalStaticFrame` defaults `signInHref = "/sign-in"` (`client/src/components/goal/GoalStaticFrame.tsx:31`); measured signed in, `/` and `/how-it-works` header **Sign in** → `/sign-in`.
- **What must not be disturbed.** After a same-page code verify the session flips to signed in while the page stays mounted and the form runs its own save steps: `GoalReferrerCodeForm.tsx:105-113` sets `mode("save-passkey")` or `mode("save")` around `rememberSignInEmail`; the seeker's passkey completion page is a separate load at `/sign-in?completion=passkey` (`GoalSignInPage.tsx:116-124`, `postSignInCompletion.ts:50`) that also runs with a live session; the emailed-link confirm state is `link.status !== "absent"` (`GoalSignInPage.tsx:84-98`). The redirect must fire only when the page was opened with an existing session.
- **Not covered** (28 Dec 2026, main `17c2c4650`; board rows and open pull requests checked): `SHELL-public-header-signin-return` (PR #6208) carries the page through Sign in for signed-out visitors on static public pages; `REFER-page-header-return` (D-1375) and `REFER-wall-link-header-return` (D-1389) are signed-out return targets; `REFER-queue-verify-return` (D-1396) is the unverified gate; `REFER-otp-landing-repeat` (open) is the one-shot landing marker sending `/referrer` to `/inbox`; `REFER-queue-stale-request` (D-1390) is the queue's missing-request notice. No row, packet or open pull request names an existing-session `/sign-in` redirect.

## What to build (`owns`)

- **`client/src/pages/goal/sign-in/GoalSignInPage.tsx`**
  - Read `isLoaded` and `isSignedIn` from `useAuth` (placed above the `completion=passkey` early return, so hooks stay unconditional).
  - When the page mounts with an existing session (`isLoaded && isSignedIn` true on arrival), there is no `completion=passkey` parameter, and `link.status === "absent"`, navigate to the same destination a completed sign-in uses for the chosen side: `referrerReturnTo` when the intent is referrer (`/referrer-setup` by default, `/referrer?request=<n>` from the request email), `seekerReturnTo` for the seeker side.
  - A session that becomes signed in during this page visit (code, password or passkey verification) must not trigger the redirect: capture the on-arrival state (for example a `useRef`/initial state set from the first loaded auth state) so the in-page save-passkey/password steps (`GoalReferrerCodeForm.tsx:105-113`) and every form's own navigation continue as today. Signed-out rendering, `completion=passkey`, the emailed-link confirm state (`link.status !== "absent"`) and `/sign-in?passkeys=manage` are unchanged.
- **`client/src/pages/goal/sign-in/signedInSession.test.tsx`** (new, red first) — a mounted signed-in session on `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D9` navigates to `/referrer?request=9` (fails before: no navigation, the form is shown); signed-in referrer intent with no returnTo navigates to `/referrer-setup`; signed-in seeker intent with `returnTo=/ask?jobUrl=…` navigates there; signed out renders the form and never navigates; signed-in with `completion=passkey` renders the completion step without navigating to the return target; a signed-out mount whose auth flips to signed in afterwards does not navigate.
- **`docs/plans/REFER-signin-existing-session.md`**, **its row file** — row state only.

**Not in scope:** no server, API, route, schema, migration, switch, environment key, dependency, price, money, login-rule, paywall, identity, privacy, legal-text or ranking-order change; no change to `/refer`, `PolicyCheck`, the static frames, `GoalReferrerCodeForm`, `GoalSeekerForm` or `GoalPostSignInCompletion`; no copy change.

## 10/10 precheck (D-437)

- **Truth (D-153):** an existing session lands on the destination a completed sign-in uses — no extra step is claimed and none is added; signed-out rendering is untouched.
- **Any entry path and account:** the request email, the `/refer` door, static public pages' header Sign in, and any safe `returnTo` reach the same destination a signed-in visit would; the passkey completion load, the emailed-link confirm and the in-page save-passkey/password steps keep their own flow.
- **Phone rules:** no layout change; the redirect removes the form the person should not have been shown at 390 and 1280 alike.
- **Privacy and login rule (D-030/D-494/D-495):** no new data is read, stored or shown; the same session and destinations are used; referrer sign-in stays work-email only.

## Acceptance

- Red-first tests in `client/src/pages/goal/sign-in/signedInSession.test.tsx` fail before the change (no navigation on a mounted signed-in session) and pass after; existing sign-in tests (`client/src/pages/signInGoal.test.tsx`, `client/src/pages/goal/sign-in/*.test.tsx`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run` on the focused set and `pnpm build` pass, and required CI on the exact head is green (D-082).
- Fixture probe after the change at 1280 and 390: a signed-in session on `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D9` lands on `/referrer?request=9` without the form; a signed-out visit still shows the form; `/sign-in?completion=passkey` still shows the completion step.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login-rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `17c2c4650`: `client/src/pages/goal/sign-in/GoalSignInPage.tsx:1-25,71,83-103,116-124`; `client/src/pages/SignIn.tsx:7-9`; `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:105-113`; `client/src/pages/goal/sign-in/postSignInCompletion.ts:50`; `client/src/components/goal/GoalStaticFrame.tsx:31`; `client/src/components/refer/PolicyCheck.tsx:78`; `client/src/pages/ReferDoor.tsx:21-25,39`; `shared/referrerRequestEmail.ts:51-61,88`; `shared/referDoorArrival.ts:87-90`.
- Probe: local Vite dev server from main `17c2c4650`, mocked `/api/dev-auth/session` signed-in and signed-out, `/refer?company=Acme&request=9&role=Product+Designer`, `/refer`, `/how-it-works`, `/`, `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D9` at 1280x900 and 390x844.
- Decisions and rows: D-1269, D-1390, D-1396, D-1375, D-1389, D-973, D-494, D-495, D-437, D-153, D-434, D-200; `REFER-otp-landing-repeat` (open), PR #6208 (`SHELL-public-header-signin-return`).

## Status

- REFER-signin-existing-session: registered by CEO review (D-085, D-515 stand-in, referrer journey: sign-in) on `docs/ceo-review-refer-email-signed-in-20261228`; `todo`, no implementation yet.
