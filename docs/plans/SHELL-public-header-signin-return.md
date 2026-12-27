# SHELL-public-header-signin-return: the public pages' header Sign in drops the page the seeker is on

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1369.md) · `agent/queue/shell-public-header-signin-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker reads `/how-it-works`, a referral guide (e.g. `/how-to-ask-for-a-referral`), a policy page or `/status` and taps the header **Sign in**. The link is bare `/sign-in`, so after signing in they land on `/explore` instead of the page they were reading. The app shell, `/radar`, `/referral-proof` and the password-reset path already carry the page through sign-in (D-1322, D-1349, D-1354); the static public pages — the one shared frame and three direct headers — do not. `/pricing` stays bare `/sign-in` on purpose (`NO_SIGN_IN_LANDING_PATHS`).

## Evidence (27 Dec 2026; main `d8141fb6c4ce43dd934ddcd779d329508b478e64`)

- **Frame default.** `client/src/components/goal/GoalStaticFrame.tsx:31` — `export function GoalStaticFrame({ status, children, chromeLang, signInHref = "/sign-in" })`; `:34` passes it to `PublicHeader`. `client/src/components/nav/PublicNav.tsx:79,82` — `PublicHeader` defaults `signInHref = "/sign-in"`.
- **Static pages take the default.** `client/src/pages/goal/pricing/GoalPricing.tsx:81`; `client/src/pages/goal/for-companies/GoalForCompanies.tsx:136`; `client/src/pages/goal/policy/GoalPolicyPage.tsx:78` (`GOAL_LINES` `:19-25` — `/terms`, `/privacy`, `/refunds`, `/cancellations`, `/shipping`, `/guidelines`, `/about`, `/contact`); `client/src/pages/goal/policy/GoalGuidePage.tsx:58` passes `guide.callout ? referDoorHref() : undefined`, so the two callout employee guides (`/how-employees-refer-candidates`, `/for-employees`) use the referrer door and every seeker guide falls to `/sign-in`.
- **Direct callers pass none.** `client/src/pages/goal/how-it-works/GoalHowItWorks.tsx:17`; `client/src/pages/Status.tsx:19`; `client/src/pages/CompanyClaim.tsx:75,96`.
- **Bare `/sign-in` lands on `/explore`.** `client/src/pages/goal/sign-in/seekerReturnTo.ts:5,15-18`; `signInPagePath` `shared/authReturnTo.ts:47-50`; `safeSignInReturnTo` `:33-40` rejects only auth pages, root and `/pricing` (`NO_SIGN_IN_LANDING_PATHS` `:24`), so `/how-it-works`, `/about`, `/status`, a guide and `/company/claim` are valid return destinations.
- **Live readback, 27 Dec 2026.** `https://skipwait.me/how-it-works`, `/status`, `/about`, `/terms`, `/how-to-ask-for-a-referral`, `/how-to-apply-for-jobs` each serve one `href="/sign-in"` with no `returnTo`; `/for-employees` serves the referrer door.
- **Existing pin.** `client/src/components/goal/goalStaticFrame.test.tsx:41-47` pins the bare `/sign-in` default for a frame with no `signInHref`; it stays true.
- **Not covered.** No row, packet, decision or open PR on 27 Dec 2026 names the public header Sign in return; `SHELL-signin-cta-return` (D-1349) fixed `/radar` and `/referral-proof` only, `SHELL-appshell-signin-return` fixed AppShell only.

## What to build (`owns`)

- **`client/src/lib/staticSignInHref.ts`** (new) — `staticSignInHref(path: string): string` built on `signInPagePath(path, "https://skipwait.me")` (`shared/authReturnTo.ts`): a safe same-origin non-auth, non-root, non-`/pricing` path becomes `/sign-in?returnTo=<encoded>`; `/pricing`, `/`, auth pages and unsafe values (`//host`, `https://…`, `/api/…`) return bare `/sign-in`. **`client/src/lib/staticSignInHref.test.ts`** (new, red first): keeps `/how-it-works`, `/about`, `/status`, `/how-to-ask-for-a-referral`, `/company/claim`; drops `/pricing`, `/`, `/sign-in`, `//evil.example`, `https://evil.example`, `/api/health`.
- **`client/src/components/goal/GoalStaticFrame.tsx`** — keep the bare default; no other change. **`client/src/components/goal/goalStaticFrame.test.tsx`** — keep the default pin and add a rendered `signInHref` assertion if missing.
- **`client/src/pages/goal/policy/GoalPolicyPage.tsx`** — `<GoalStaticFrame signInHref={staticSignInHref(path)}>`. **`client/src/pages/goal/policy/GoalGuidePage.tsx`** — `signInHref={guide.callout ? referDoorHref() : staticSignInHref(route.route)}`. **`client/src/pages/goal/for-companies/GoalForCompanies.tsx`** — `signInHref={staticSignInHref("/for-companies")}`. **`client/src/pages/goal/pricing/GoalPricing.tsx`** — `signInHref={staticSignInHref("/pricing")}` (renders bare `/sign-in`; document as the intended exclusion).
- **`client/src/pages/goal/how-it-works/GoalHowItWorks.tsx`** — `<PublicHeader current="/how-it-works" width="wide" signInHref={staticSignInHref("/how-it-works")} />`. **`client/src/pages/Status.tsx`** — same pattern for `/status`. **`client/src/pages/CompanyClaim.tsx`** — same pattern for `/company/claim` on both headers (`:75`, `:96`).
- **Tests:** extend `client/src/pages/goal/how-it-works/howItWorksLandmark.test.tsx`, `client/src/pages/goal/for-companies/forCompanies.goal.test.tsx`, `client/src/pages/goal/policy/guideNextStep.test.tsx`, `client/src/pages/goal/policy/policyText.goal.test.tsx` and `client/src/pages/CompanyClaim.test.tsx` to pin each page's header Sign in href (`/sign-in?returnTo=%2F…`; `/pricing` bare; `/for-employees` refer door unchanged).
- **`docs/plans/SHELL-public-header-signin-return.md`** and its row file **`docs/plans/rows/1630-SHELL-public-header-signin-return.json`** — row state only.

Not in scope: `/pricing`'s bare link, the callout employee guides' refer door, `/` and `/explore`, `GoalAppShell`/`GoalShell` (already return to the page), the login rule, routes, copy, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any seeker, any device:** the header Sign in on `/how-it-works`, a seeker guide, a policy page, `/status`, `/for-companies` and `/company/claim` returns to that page after signing in, on desktop and phone; `/pricing` still lands `/explore` as designed; `/for-employees` still opens the referrer door.
- **Keyboard and screen reader:** the same single header link, name and order; only its href changes.
- **Truth (D-153):** no copy change; a missing or unsafe return path still yields today's bare `/sign-in`.
- **Failures stay honest:** no fetch or router state added; the static pages keep prerendering without JavaScript.

## Acceptance

- Red-first: `staticSignInHref.test.ts` and the updated page pins fail before the change and pass after; `pnpm vitest run client/src/lib/staticSignInHref.test.ts client/src/components/goal/goalStaticFrame.test.tsx client/src/pages/goal/policy/ client/src/pages/goal/how-it-works/ client/src/pages/goal/for-companies/ client/src/pages/CompanyClaim.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Rendered header on `/how-it-works` contains `href="/sign-in?returnTo=%2Fhow-it-works"`; renderToStaticMarkup of `GoalPolicyPage` with `path="/about"` contains `/sign-in?returnTo=%2Fabout`; `/pricing` contains bare `href="/sign-in"`; the callout guide keeps `referDoorHref()`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/components/goal/GoalStaticFrame.tsx:31,34`; `client/src/components/nav/PublicNav.tsx:79,82`; `client/src/pages/goal/pricing/GoalPricing.tsx:81`; `client/src/pages/goal/for-companies/GoalForCompanies.tsx:136`; `client/src/pages/goal/policy/GoalPolicyPage.tsx:19-25,78`; `client/src/pages/goal/policy/GoalGuidePage.tsx:58`; `client/src/pages/goal/how-it-works/GoalHowItWorks.tsx:17`; `client/src/pages/Status.tsx:19`; `client/src/pages/CompanyClaim.tsx:75,96`; `client/src/pages/goal/sign-in/seekerReturnTo.ts:5,15-18`; `shared/authReturnTo.ts:14,24,33-40,47-50`.
- Tests: `client/src/components/goal/goalStaticFrame.test.tsx:41-47`; `client/src/components/nav/publicNav.test.tsx:40-42`.
- D-1369, D-1349, D-1281, D-1322, D-1354, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SHELL-public-header-signin-return: registered by CEO review (D-085, D-515 stand-in, seeker journey focus: search, request, pay) on `docs/ceo-review-public-header-signin-return-20261227`; `todo`, no implementation yet.
