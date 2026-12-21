# UX-persona-geography-fixes: one navigation shell, localized landing language, skip-link targets and one main landmark on referrer surfaces

| Field | Value |
|---|---|
| Task / tier | `UX-persona-geography-fixes` / Tier 2 |
| Lane / branch | `ux-persona-geography-fixes` / `agent/queue/ux-persona-geography-fixes` |
| Packet | `docs/plans/UX-persona-geography-fixes.md` |
| Checked | main `eee84b3e0`, D-981 |
| Depends on | none (shares client shell/landing/referrer files with open rows; whoever lands second merges current main and keeps both changes) |

## Why

The 19 Dec 2026 persona/geography audit walked the live site at 1280×800 and 390×844 across 16 routes and found six cross-persona problems that are not covered by the existing performance, tap-target or copy rows:

1. **Navigation changes shape between pages.** `/explore`, `/plans`, `/help` and company pages use the app shell; `/pricing`, `/refer`, `/contact` and legal pages use the marketing header; `/how-it-works` has only the logo and Sign in. On mobile, `/how-it-works` has no menu at all.
2. **Pricing and Plans are hidden on the mobile app shell.** At 390px `/explore`, `/jobs` and `/explore/stripe` have no visible link to `/pricing` or `/plans`; the More sheet lists Help, Terms, Privacy, Support, Feedback and Appearance only.
3. **Localized landings lose their language.** `/es` and `/pt-br` are prerendered with `lang="es"` / `lang="pt-BR"`, but after hydration `document.documentElement.lang` is `en`; there is no visible language switch, and the only twin links are in a screen-reader-only crawler nav.
4. **Skip-link targets are missing on landing and sign-in.** The global skip link points to `#main-content`; landing renders `<main id="landing-top">` and sign-in renders `<main>` with no id, so the skip link does nothing for keyboard and screen-reader users.
5. **Referrer surfaces render a nested `<main>` inside AppShell.** `GoalReferrer`, `GoalReferrerImpact`, `GoalReferrerSetup`, `GoalReferrerHome` and `FindCandidates` each return `<main>` while AppShell already renders `<main id="main-content">`; axe reports duplicate-main landmarks on `/referrer`.
6. **The `/referrer` sign-in dialog clips its primary CTA on a 390×844 phone.** The dialog is `max-h-[calc(100dvh-40px)]` with `p-6`; the “Send my code” button sits below the dialog fold and needs an inner scroll.

## What to build (`owns`)

- **`client/src/components/goal/GoalMoreMenu.tsx`**: add `Pricing` (`/pricing`) and `Plans` (`/plans`) rows to the More menu for both rail and bar variants, before Help & safety. Keep the existing rows, feedback, install and appearance behavior.
- **`client/src/pages/goal/how-it-works/GoalHowItWorks.tsx`**: add a desktop nav with Explore, Jobs, Pricing, Plans and a mobile `Menu` disclosure with the same links; keep the existing Sign in link and the single `<main id="main-content">`.
- **`client/src/lib/landingLocale.ts`**: add `useLandingDocumentLang(path?)` that sets `document.documentElement.lang` from `landingLocaleForPath` and `dir="ltr"`; call it from `GoalLandingV9` and `GoalMobileLanding`.
- **`client/src/pages/goal/how-it-works/LandingProofSections.tsx`** and **`scripts/prerender-public-pages.tsx`**: add a visible language switch in the footer bottom bar with English (`/`), Español (`/es`) and Português (Brasil) (`/pt-br`), carrying `hrefLang` and `lang`; keep the footer copy and layout otherwise unchanged.
- **`client/src/pages/GoalLandingV9.tsx`**, **`client/src/pages/goal/home/GoalMobileLanding.tsx`**, **`scripts/prerender-public-pages.tsx`**: change the landing main to `id="main-content" tabIndex={-1}` (prerender `tabindex="-1"`).
- **`client/src/pages/GoalSignIn.tsx`** and **`client/src/pages/goal/sign-in/GoalAuthFrame.tsx`**: give the main landmark `id="main-content" tabIndex={-1}` (including the passkey-management main in `GoalSignIn`).
- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**, **`GoalReferrerImpact.tsx`**, **`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`**, **`GoalReferrerHome.tsx`**, **`client/src/pages/goal/referrer/FindCandidates.tsx`**: change the root `<main>` to `<div>` because AppShell owns the single `<main id="main-content">`; keep every screen attribute, class and child unchanged.
- **`GoalReferrer.tsx` sign-in dialog**: use `p-2 gdesk:p-5` on the scrim and `max-h-[calc(100dvh-16px)] ... p-4 gdesk:p-8` on the dialog so the primary CTA fits at 390×844 without an inner scroll; keep focus trap, Escape and close behavior.
- **`e2e/referrer-width.e2e.ts`**: select the referrer screen by `[data-skipwait-screen]` instead of `main[data-skipwait-screen]`, because AppShell now owns the single `<main>` and the screen root is a `<div>`.
- **Tests (red first):** `goalMoreMenu.test.tsx` (Pricing and Plans rows in both variants), `howItWorksLandmark.test.tsx` (desktop nav and mobile Menu links), `landingLocale.test.tsx` (document lang for `/`, `/es`, `/pt-br`), `landingFooter.test.tsx` (visible language links with `hrefLang`/`lang`), `GoalLandingV9.test.tsx` / `landingBar.test.tsx` (skip target), `GoalSignIn` / `GoalAuthFrame` tests (skip target), `referrerGoal.test.tsx` (no nested main; dialog still opens and closes), and affected referrer suites.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1297-UX-persona-geography-fixes.json`** and **`docs/plans/assignments.json`**: row registration and state only.

No server, API shape, schema, migration, switch, environment key, dependency, price, money, login method, identity, privacy, legal text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, referrer or visitor:** every public page offers a way to reach Explore, Jobs, Pricing, Plans and Sign in; mobile app pages expose Pricing and Plans in More; localized landings keep their language and show a visible switch.
- **Keyboard and screen-reader users:** the skip link reaches `#main-content` on landing, sign-in and the app shell; every page has exactly one main landmark; the referrer dialog CTA is reachable without an inner scroll at 390×844.
- **Truth:** language links point to the real `/`, `/es` and `/pt-br` landings; no new copy promises a referral, price or outcome; no legal text changes.
- **Failure stays honest:** no new fetch, provider or storage; the changes are static navigation, language attributes and landmarks.
- **No new cost or risk:** no new dependency, table, key, switch or paid service.

## Acceptance

- Red-first focused tests for the owned client suites; affected referrer, landing, sign-in and shell suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `/how-it-works` at 1280 and 390 shows Explore, Jobs, Pricing, Plans and Sign in; mobile `/explore` More shows Pricing and Plans; `/es` and `/pt-br` keep `document.documentElement.lang` after hydration and show the visible language switch; landing and sign-in skip links focus `#main-content`; `/referrer` has one `<main>` and the 390×844 dialog shows “Send my code” without an inner scroll.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Persona/geography audit 19 Dec 2026: live `https://skipwait.me` at 1280×800 and 390×844; 16 routes; axe WCAG 2.2 AA; keyboard/skip-link checks; 53 internal links.
- Code on main `eee84b3e0`: `GoalMoreMenu.tsx`, `GoalHowItWorks.tsx`, `GoalLandingV9.tsx`, `GoalMobileLanding.tsx`, `LandingProofSections.tsx`, `GoalSignIn.tsx`, `GoalAuthFrame.tsx`, `GoalReferrer.tsx`, `GoalReferrerImpact.tsx`, `GoalReferrerSetup.tsx`, `GoalReferrerHome.tsx`, `FindCandidates.tsx`, `scripts/prerender-public-pages.tsx`.
- D-153, D-437, D-434, D-200, D-085.

## Status

- UX-persona-geography-fixes: done — DeepSeek V4.1 Flash 1214 · be3f — 2026-12-21. Built: Pricing and Plans in `GoalMoreMenu`; Explore/Jobs/Pricing/Plans navigation on `/how-it-works`; `useLandingDocumentLang` + visible English/Español/Português footer switch; `main-content` skip targets on landing, mobile landing, sign-in and auth frame; referrer surfaces no longer nest `<main>` inside AppShell; `/referrer` sign-in dialog padding tightened for 390px. Focused suites 15 files / 164 tests and prerender/snapshot suites 3 files / 91 tests pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass. Required CI and live 1280/390 readback remain.
