# REGISTRATION-door: the landing has no account door for a new visitor (D-708)

| Field | Value |
|---|---|
| Task / tier | `REGISTRATION-door` / Tier 2 |
| Lane / branch | `registration-door` / `agent/queue/registration-door` |
| Depends on | none |
| Tracked issue | #3464 (open, 19 Dec 2026) |
| Checked | main `ad00f0649` (live read 2026-12-19), D-708 |

## Why

The landing is the first page a future seeker or referrer sees, and it has no account door
for someone who does not have an account yet. The header's only account control is a
`Sign in` link, which reads as a door for people who already have an account. The words
"Create a free account" appear nowhere on the page, and on `/sign-in` the only place that
tells a visitor that signing in creates an account is one help line under the email field —
which the phone (`compact`) layout drops completely. A first-time visitor on a phone
therefore sees no sentence anywhere that names the step that creates their account.

Live evidence, 19 Dec 2026 (`GET https://skipwait.me/`, signed out):

| Words on the live landing | Count |
|---|---|
| `Fair rules` | 6 |
| `Give a referral` | 5 |
| `How it goes` | 4 |
| `I can refer at my company` | 2 |
| `Sign in` | 2 |
| `Create a free account` | 0 |
| `New here` | 0 |

Code facts on `ad00f0649`:

- `client/src/pages/goal/home/GlobalLandingHero.tsx:82` renders the header's only account
  control, `<Link href="/sign-in" className="sw-sign-in">Sign in</Link>`. The hero's
  action-helper row at `:215` carries only `aside={<LandingReferrerLink />}`
  (`:88-93`, "I can refer at my company →"); there is no seeker account link beside it.
- `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:131` sets the email field's help
  line to `compact ? undefined : "We'll email you a sign-in link and a code. New here?
  This creates your free account."`. `GoalSeekerForm.tsx:106,135` renders that component
  with `compact` on the phone layout, so the account-creation sentence disappears exactly
  where it is needed most.
- `shared/landingContent.ts:314` has `referrerLink: "I can refer at my company"` and
  `:407` its type; the es and pt-BR twins have the same field at
  `shared/landingContentEs.ts:159` (`"Puedo referir en mi empresa"`) and
  `shared/landingContentPtBr.ts:159` (`"Posso indicar na minha empresa"`).
- The signup flow already exists on `/sign-in` (one flow, D-494): this row adds a door to
  it, never a second signup route, form or account type.
- Issue #3464 records a pushed branch `landing-signup-door` (head `75b909ee0`, 6 files,
  31 insertions) with the same change, but it has no pull request and its branch name is
  not a landable shape under D-166; the builder applies the same change on
  `agent/queue/registration-door` rather than pushing to that branch.

What a new visitor hits today: they land from a shared link or search, see a search box and
"I can refer at my company" plus a `Sign in` link, and if they want to ask for a referral
they either tap `Sign in` (not knowing it also creates an account) or look for a sign-up
word that is not on the page. On a phone the one sentence that would have told them
signing in creates an account is not rendered at all.

## What to build (`owns`)

- **`shared/landingContent.ts`** (and the `shared/landingContentEs.ts`,
  **`shared/landingContentPtBr.ts`** twins): add `createAccountLink` to the global content
  and its type — English `"New here? Create a free account"`, with natural Spanish and
  pt-BR equivalents in the same register as their `referrerLink` lines (for example
  `"¿Primera vez aquí? Crea una cuenta gratis."` and
  `"Primeira vez aqui? Crie uma conta grátis."`).
- **`client/src/pages/goal/home/GlobalLandingHero.tsx`**: add a
  `LandingCreateAccountLink` beside `LandingReferrerLink` in the hero's existing
  action-helper row (the `aside` at `:215`), pointing at `/sign-in` so there is one
  signup flow, not a second one. Keep the header untouched (it stays tight at 360–1150px)
  and keep the link's accessible name the visible `createAccountLink` words; it is a
  normal link in the tab order (no button styling or new primary action).
- **`client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx`**: on the phone (`compact`)
  layout keep the short sentence in the email field's help line —
  `"New here? This creates your free account."` — instead of `undefined`; the desktop
  help line stays as it is.
- **Tests**: `client/src/pages/goal/home/globalLanding.test.tsx` asserts the account door
  exists on the landing, links to `/sign-in` and carries the copy;
  `client/src/pages/signInGoal.test.tsx` (or the sign-in suite that renders the compact
  form) asserts the phone layout keeps the short free-account sentence;
  `shared/landingContent.test.ts`, `shared/landingContentEs.test.ts` and
  `shared/landingContentPtBr.test.ts` pin `createAccountLink` in each locale. Add the new
  assertions red-first.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No server, route, API, schema, migration, switch,
environment key, dependency, price, money, login-rule, identity, privacy or legal-text
change. The header, the hero search box, the referrer door and the `/sign-in` flow keep
their current behaviour.

## 10/10 precheck (D-437)

- **Any new visitor, every supported language and screen size:** an English, Spanish or
  pt-BR visitor on a 390 phone or a 1280 laptop sees the words "Create a free account"
  (localized) on the landing and lands on the single `/sign-in` flow; a phone visitor on
  `/sign-in` sees "New here? This creates your free account." under the email field.
- **Truth:** the door says what happens — one account, free, created by the same sign-in;
  it never promises a referral, a job or an outcome (D-153).
- **Keyboard and screen-reader users:** the link is a plain link with a visible name in
  the existing tab order; no layout shift, no squeeze of the header or the helper row at
  360, 390, 768 and 1280.
- **Failures stay honest:** no network call is added; the link is a client route link to
  the existing page, so offline and error states are unchanged.
- **Money and privacy:** no price, credit, plan or consent copy changes; the existing
  landing copy tests and D-180 money-word guards stay green.

## Acceptance

- Red-first tests for the landing door, the phone sign-in help sentence and the three
  locale strings fail before the change and pass after; the focused suites
  (`globalLanding`, `signInGoal`, `landingContent`, `landingContentEs`,
  `landingContentPtBr`, `landingLocales`, `landingBar`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `pnpm build` and required exact-head
  CI pass on the branch merged with current `main`.
- Captures at 1280 and 390 of the landing (en, es, pt-BR) and of the phone `/sign-in`
  layout in the PR; the pull request carries its `Gauge:` line and `Human:` line with
  evidence (D-442, D-454).
- After deploy, live readback: `GET https://skipwait.me/` contains the
  "Create a free account" door linking to `/sign-in`; a signed-out 390 viewport shows it
  without squeezing the header; the phone `/sign-in` page shows the short free-account
  sentence.
- No server, route, API, schema, migration, switch, environment key, dependency, price,
  money, login-rule, identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/` (word counts above; no
  "Create a free account"/"New here"); issue #3464 (open, 19 Dec 2026) with the signed-out
  landing and `/sign-in` finding.
- `client/src/pages/goal/home/GlobalLandingHero.tsx:82,88-93,215`;
  `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:131`;
  `client/src/pages/goal/sign-in/GoalSeekerForm.tsx:106,135`;
  `shared/landingContent.ts:314,407`; `shared/landingContentEs.ts:159`;
  `shared/landingContentPtBr.ts:159`; `shared/landingLocales.test.ts`;
  `client/src/pages/goal/home/globalLanding.test.tsx`.
- Branch `landing-signup-door` (`75b909ee0`) — reference only, not landable under D-166.
- D-708, D-153, D-180, D-434, D-437, D-442, D-454, D-494, D-547, D-085.

## Status

- REGISTRATION-door: registered — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · a16b — 2026-12-19 — CEO review; row registered from live evidence; build, tests and live readback pending.
