# REGISTRATION-door (D-709): landing account door and phone free-account line

- Task: `REGISTRATION-door` (Tier 2, P1 by D-709), branch `agent/queue/registration-door`
- Built on main `435208a4a` merged into the branch; code commit `38c30b74e`
- Decision: D-709 · packet `docs/plans/REGISTRATION-door.md`

## What shipped

- `shared/landingContent.ts` (`createAccountLink: "New here? Create a free account"`), `shared/landingContentEs.ts` (`"¿Primera vez aquí? Crea una cuenta gratis."`) and `shared/landingContentPtBr.ts` (`"Primeira vez aqui? Crie uma conta grátis."`), with the `LandingGlobalContent` type.
- `client/src/pages/goal/home/GlobalLandingHero.tsx`: `LandingCreateAccountLink` beside `LandingReferrerLink` in the hero's existing action-helper row, linking to `/sign-in` (one signup flow, header unchanged).
- `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:131`: the phone (`compact`) layout keeps "New here? This creates your free account." under the email field; the desktop line is unchanged.
- Tests: `client/src/pages/goal/home/globalLanding.test.tsx`, `client/src/pages/signInGoal.test.tsx`, `shared/landingContent.test.ts`, `shared/landingContentEs.test.ts`, `shared/landingContentPtBr.test.ts` (written red-first; failed before the change: missing element/strings and the missing phone sentence).

## Captures (1280×900 and 390×844, clean Chromium, built `dist/public` from the branch merged with `main`)

`capture.mjs` was run headless (`node capture.mjs`) against a local static server of the built `dist/public` (pages prerendered with `scripts/prerender-public-pages.tsx`). Measured facts from the run:

| Capture | Link exists | href | Text | Rect (x, y, w, h) | Horizontal overflow |
|---|---|---|---|---|---|
| `landing-en-1280.png` | yes | `/sign-in` | `New here? Create a free account` | 199, 519, 210, 44 | no |
| `landing-en-390.png` | yes | `/sign-in` | `New here? Create a free account` | 24, 670, 225, 44 | no |
| `landing-es-1280.png` | yes | `/sign-in` | `¿Primera vez aquí? Crea una cuenta gratis.` | 117, 662, 275, 44 | no |
| `landing-es-390.png` | yes | `/sign-in` | `¿Primera vez aquí? Crea una cuenta gratis.` | 24, 760, 294, 44 | no |
| `landing-ptbr-1280.png` | yes | `/sign-in` | `Primeira vez aqui? Crie uma conta grátis.` | 103, 662, 263, 44 | no |
| `landing-ptbr-390.png` | yes | `/sign-in` | `Primeira vez aqui? Crie uma conta grátis.` | 24, 760, 282, 44 | no |
| `signin-seeker-desktop-1280.png` | n/a | — | help line includes `New here? This creates your free account.` | — | no |
| `signin-seeker-phone-390.png` | n/a | — | phone help line reads `New here? This creates your free account.` | — | no |

Inspected visually: the 1280 helper row shows `New here? Create a free account` beside `I can refer at my company →` without squeezing the search bar or header; at 390 the two links stack left-aligned under the bar; the phone `/sign-in` shows the short sentence under `Email address` with the one-screen phone layout.

## Automated checks run on the branch (merged with `main` `435208a4a`)

- Focused suites: `client/src/pages/goal/home`, `client/src/pages/goal/sign-in`, `client/src/pages/signInGoal.test.tsx`, `shared/landingContent*.test.ts`, `shared/landingGlobalTrust.test.ts`, `shared/landingLocales.test.ts` — 333 passed (25 files).
- `pnpm check` (tsc) exit 0; `node scripts/design-token-audit.mjs` OK; `bash scripts/lint-deploy-migrations.sh` exit 0; `node scripts/check-deploy-triggers.mjs` exit 0; `vite build` exit 0; `scripts/prerender-public-pages.tsx` exit 0.
- `node scripts/scope-check.mjs REGISTRATION-door`: every change inside owns.
- Full `vitest run`: 1548 passed / 7 failed; the 7 are environment failures (3 script tests — branchHygiene, syncClone, syncTidy — fail identically on the clean main checkout; 4 server tests are 20 s parallel-load timeouts that pass alone). CI is the authoritative full-suite gate.

## Gauge (D-442)

Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8 — intent: the landing names both audiences before any typing (`New here? Create a free account` beside `I can refer at my company`, localized in en/es/pt-BR); win: a cold visitor still searches jobs with no account and reaches the one-screen `/sign-in` signup in one 44 px tap; trust: plain action copy, one existing signup flow, no promise of a referral/job/outcome (D-153) and the phone form now says signing in creates the free account; return: the door opens the existing flows that leave something pending (a waiting request or a saved-search alert; unchanged).

Human: a first-time visitor from a shared link wants to know whether they can use SkipWait and how to start, and fears signing up for something paid or confusing. Naming the free-account action beside the referrer door uses recognition over recall (Nielsen 1994) and honest signposting; on the phone the sign-in form now states plainly that this creates their free account, with no scarcity, urgency or pressure. They would thank us: it names the action plainly.
