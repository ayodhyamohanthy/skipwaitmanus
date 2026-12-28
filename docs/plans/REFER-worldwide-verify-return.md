# REFER-worldwide-verify-return: the worldwide company page and route-code loading fallback return a newly verified referrer to the public company page

| Field | Value |
|---|---|
| Task / tier | `REFER-worldwide-verify-return` / Tier 2 |
| Lane / branch | `refer-worldwide-verify-return` / `agent/queue/refer-worldwide-verify-return` |
| Depends on | none (follow-up to `REFER-company-verify-return`, D-702) |
| Checked | main `3611d1020` (live read 2026-12-20), D-844 |
| Goal / loop | L1 demand-to-supply: turn demand at the companies seekers ask for most into verified referrers (D-064, D-429) |

## Why

D-702 fixed the listed company page's employee link (`ExploreCompany.tsx:249` now calls
`referrerSignInHref()`), so a newly verified referrer lands on `/referrer-setup`. Two
placements of the same employee invitation still pass the public company page as `returnTo`:

- **`client/src/pages/ExploreDiscoveredCompany.tsx:97`** (worldwide company door
  `/companies/:domain`): `referrerSignInHref(\`/companies/${document.identity.domain}\`)`.
  A hydrated read on 20 Dec 2026 at 1280 for `https://skipwait.me/companies/intel.com`
  shows the employee link `Verify your work email to give referrals` with
  `href="/sign-in?intent=referrer&returnTo=%2Fcompanies%2Fintel.com"`, while the same read
  on `https://skipwait.me/explore/openai` gives `returnTo=%2Freferrer-setup` (D-702's
  fix). The page has no referrer-aware state.
- **`client/src/pages/explore/CompanySeoLoading.tsx:77`** (the `Suspense` route fallback
  for every route, `client/src/App.tsx:187`, including both company doors):
  `referrerSignInHref(company.canonicalPath)`, which passes `/explore/<slug>` or
  `/companies/<domain>` while the lazy route chunk loads.

The server-rendered company page already emits the correct invitation:
`shared/companySeoHtml.ts:45-46` renders `data-company-seo-invitation` with
`referrerSignInHref()`, pinned by `shared/companySeoHtml.test.ts:90`. Hydration on the
worldwide page replaces it with the wrong link. `GoalSignIn.tsx:128,143,173` reads and
assigns that safe `returnTo` after the work-email code, while the default referrer
destination is `/referrer-setup`; the returned employee therefore lands on the public
seeker page, which still shows the same "Verify your work email" link and no queue or
setup next step.

Live 20 Dec 2026 (main `3611d1020`, live API `4834fab273644d7b5297f2d8d325fe133c912b99`,
live web `6c6d5c73966f6d2880d04136a61e23720aeae11c`):

| Read | Answer |
|---|---|
| Hydrated `https://skipwait.me/companies/intel.com` at 1280 | `Verify your work email to give referrals` → `/sign-in?intent=referrer&returnTo=%2Fcompanies%2Fintel.com` |
| Hydrated `https://skipwait.me/explore/openai` at 1280 | `Work at OpenAI? Verify your work email` → `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` (D-702 fix) |
| Server HTML of `/companies/intel.com` | `data-company-seo-invitation href="/sign-in?intent=referrer&returnTo=%2Freferrer-setup"` |
| `GET https://skipwait.me/api/company-seo/worldwide/intel.com` | `state: "empty"`, `presence: "none"`, `canonicalPath: "/companies/intel.com"` |

`client/src/pages/companySeoWorld.test.tsx:92` pins the wrong href
(`referrerSignInHref("/companies/acme.com")`). No open row or PR covers this: D-702's
`REFER-company-verify-return` (PR #3501, `57fa47be0`) changed one line in
`ExploreCompany.tsx`; `COMPANY-presence-empty-source` (D-818) and
`ADMIN-supply-domain-family` (D-828) do not touch these files.

## What to build (`owns`)

- **`client/src/pages/ExploreDiscoveredCompany.tsx:97`**: use `referrerSignInHref()` (the
  `/referrer-setup` default) for the worker invitation on `/companies/:domain`; keep the
  copy, layout and every other link unchanged.
- **`client/src/pages/explore/CompanySeoLoading.tsx:77`**: use `referrerSignInHref()`
  instead of `referrerSignInHref(company.canonicalPath)` so the loading fallback for
  `/explore/<slug>` and `/companies/<domain>` matches the SSR invitation and D-702.
- **`client/src/pages/companySeoWorld.test.tsx`** (red first): update the existing href
  assertion to `referrerSignInHref()` and prove it fails on the current code.
- **`client/src/pages/explore/companySeoLoading.test.tsx`** (new, red first): render
  `CompanySeoRouteLoading` with a bootstrap for a directory path `/explore/example-works`
  and a worldwide path `/companies/acme.com`; assert the `Verify your work email` link
  is `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` in both.
- **`docs/plans/REFER-worldwide-verify-return.md`** and **`docs/plans/assignments.json`**:
  this packet and the row.

No server, API shape, schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy, legal or ranking-order change. `referrerSignInHref()`
and the work-email-only sign-in rule (D-030) stay the only referrer sign-in link builder.

## 10/10 precheck (D-437)

- **Any employee on any company page:** the work-email invitation on `/explore/<slug>`,
  `/companies/<domain>` and the route loading state goes to `/referrer-setup` after the
  code, matching D-702 and the SSR page.
- **Truth:** the destination is the same one every regular referrer sign-in opens; no
  copy or route changes besides the href.
- **No dead end:** after verifying, the referrer reaches setup with the queue next step,
  not the public seeker page with the same verify link.
- **Loading/error states:** the Suspense fallback uses the correct href on both company
  doors; existing loading geometry and offline paths are untouched.
- **No new cost or risk:** two client hrefs and their tests; no provider, dependency,
  table, key, price or money change.

## Acceptance

- Red-first `client/src/pages/companySeoWorld.test.tsx` and
  `client/src/pages/explore/companySeoLoading.test.tsx`; affected company-page suites
  pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, a 1280 and 390 hydrated read of `https://skipwait.me/companies/intel.com`
  (or another worldwide company) and `/explore/openai` shows both employee links with
  `returnTo=%2Freferrer-setup`; captures in
  `design/goal-ui/captures/refer-worldwide-verify-return/`; live readback recorded in
  Status.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `3611d1020`, API `4834fab273644d7b5297f2d8d325fe133c912b99`,
  web `6c6d5c73966f6d2880d04136a61e23720aeae11c`): hydrated reads of
  `https://skipwait.me/companies/intel.com` and `https://skipwait.me/explore/openai`;
  SSR HTML of `/companies/intel.com`; `GET https://skipwait.me/api/company-seo/worldwide/intel.com`.
- `client/src/pages/ExploreDiscoveredCompany.tsx:97`;
  `client/src/pages/explore/CompanySeoLoading.tsx:77`;
  `client/src/pages/GoalSignIn.tsx:128,143,173`;
  `shared/companySeoHtml.ts:45-46`; `shared/companySeoHtml.test.ts:90`;
  `client/src/pages/companySeoWorld.test.tsx:92`; `client/src/pages/ExploreCompany.tsx:249`;
  `client/src/App.tsx:187`.
- D-064, D-702, D-030, D-057, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-worldwide-verify-return: done — Claude Code · ec9f — 2026-12-20 — branch `agent/queue/refer-worldwide-verify-return` — code `a36cf9b0b`; both company-door employee links call `referrerSignInHref()` (`returnTo=%2Freferrer-setup`); red-first 3 assertions failed, 8 affected Vitest files / 89 tests pass, `pnpm check`, design-token audit, migration lint, deploy-trigger check, scope-check and `pnpm build` pass; 1280/390 captures in `design/goal-ui/captures/refer-worldwide-verify-return/` (4 images, 0 overflow, 0 page errors, 0 unmocked routes); live readback is in the landed report (D-520 (4)).
