# REFER-company-verify-return: the company-page employee link returns a new referrer to the public company page

| Field | Value |
|---|---|
| Task / tier | `REFER-company-verify-return` / Tier 2 |
| Lane / branch | `refer-company-verify-return` / `agent/queue/refer-company-verify-return` |
| Depends on | none |
| Checked | main `a71e79d6b`, D-702 |
| Goal / loop | L1 demand-to-supply: turn seeker demand at the companies they ask for most into reachable verified referrers (D-064, D-429) |

## Why

On a listed company page with no verified referrer (`/api/companies/openai` answers `referrerPresence: "none"`), the
only page-specific door for someone who works there is `Work at OpenAI? Verify your work email`
(`client/src/pages/ExploreCompany.tsx:249`). Live `https://skipwait.me/explore/openai` renders that link pointing at
`/sign-in?intent=referrer&returnTo=%2Fexplore%2Fopenai`.

After the work-email code, `GoalSignIn.tsx:173` assigns the `returnTo` value, so the newly verified employee is sent
back to the public company page. That page has no referrer-aware state (`ExploreCompany.tsx` reads `useAuth` only for
the bonus line): it still shows the seeker view (`Ask for a referral`) and the same "Verify your work email" link, with
no queue, no "people are asking at OpenAI" next step and none of the normal post-verify `/referrer-setup` flow
(`GoalSignIn.tsx:128` defaults `INTENT_RETURN_TO.referrer` to `/referrer-setup`). The person who just proved they work
at the most-asked-for company has to find Referrer home or the inbox in the shell navigation.

Live demand for OpenAI is `state: "none"` (`GET /api/company-demand/openai`), so no demand line renders; the only
actionable referrer surface is the queue/home, which the link skips. Work-email verification auto-enrolls the
referrer profile (D-030/D-057), so the natural next screen is the one a regular referrer sign-in already opens.

## What to build

- Change the listed company page's `Work at <Company>? Verify your work email` link (`ExploreCompany.tsx:249`) so a
  successful work-email verification from it lands on the referrer destination with a direct next step to review
  requests (the existing `/referrer-setup`/`/referrer-home` flow, carrying company context where possible), not back on
  the public company page. If the company page keeps the return path instead, it must render a referrer-aware verified
  state with a direct link to review requests at that company. Keep `referrerSignInHref()` as the only sign-in link
  builder and the work-email-only rule (D-030, D-057, D-408, D-494).
- No sign-in, identity, privacy, money, schema, migration, dependency or legal-text change; no `post-opportunity`
  path change beyond the listed-company link.
- Owns `client/src/pages/ExploreCompany.tsx`, `client/src/pages/exploreCompany*.test.tsx`, this packet and
  `docs/plans/assignments.json`.
- Red-first component test: the listed-company employee link resolves every signed-in work-email success to the
  referrer destination (or presents the verified-referrer next step on the page); live check after deploy at 1280/390
  that the link's `returnTo` is not the public page; captures at 1280 and 390; Gauge 8/8, Agent 4/4 (D-528).

## Status

- REFER-company-verify-return: done — PR #3501 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · d9b3 — 2026-12-19 — branch agent/queue/refer-company-verify-return. `ExploreCompany.tsx:249` now uses `referrerSignInHref()` so Work at <Company>? Verify your work email opens `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` (the default referrer destination, earlier returnTo was `/explore/<slug>`); red-first `exploreCompany.verifyReturn.test.tsx` 2/2 (failed on the old href; GoalSignIn OTP success assigns `/referrer-setup`), exploreCompany*.test.tsx 8/8, loginRule + goalPagesBoundary 93/93; pnpm check, token audit, migration lint, deploy triggers and pnpm build pass on main `17a907234`; full local vitest 24,748 passed with 8 unrelated parallel-load failures (googleOneTapRoutes passes alone 19/19). Captures at 1280/390 and live returnTo readback follow the deploy (unverified until then).
