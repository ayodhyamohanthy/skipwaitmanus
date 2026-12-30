# REFER-snapshot-door-links: seven no-JS referrer snapshots still send the employee-verify CTA past the `/refer` door

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-920000.md) · row `docs/plans/rows/920000-REFER-snapshot-door-links.json` · branch `agent/queue/refer-snapshot-door-links`.

**Human:** a referrer who opens a link to a referrer or account page before the app has hydrated — or an agent, crawler or no-JS reader reading the same HTML (D-443: real HTML facts without JavaScript) — is still given a "Verify your work email" link that goes straight to `/verify` (the work-email page) or `/referrer`, not the `/refer` page that asks the employer-policy question before any work email (D-508 (5), D-973, D-1017). The hydrated page on the same route sends every sign-in control to `/refer?returnTo=…`.

## Evidence (30 Dec 2026; origin/main `f23b397d0`; live API/web `f3b692dbfe`)

- **The door rule.** D-508 (5) and D-973 put the `/refer` employer-policy door before any work email. The hydrated signed-out referrer pages use `referDoorHref(returnTo)` (`client/src/lib/referrerSignIn.ts:35-37`, `${REFER_DOOR_ROUTE}?returnTo=…`, `REFER_DOOR_ROUTE = "/refer"` at `shared/referDoorContent.ts:28`, e.g. `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:229`). D-973 fixed five public snapshots (`/explore`, `/wall`, `/referrer`, `/sign-in`, `/verify`) and D-1017 fixed the React components of the remaining pages.
- **The snapshots.** `scripts/prerender-public-pages.tsx` `entrySnapshots()`/`publicSnapshots()` serve the static HTML a crawler, no-JS reader, agent or first paint sees. Seven of those snapshots still carry an employee-verify CTA that bypasses the door:
  - `/referrer-setup` (`:678`): `<a href="/verify">Verify your work email</a>`.
  - `/referrer/find-candidates` (`:497`): `<a href="/referrer">Verify a work email to review private referrals</a>` and `<a href="/verify">Verify your work email</a>`.
  - `/referrer/wall-link` (`:501`): `<a href="/referrer">Verify a work email to review private referrals</a>`.
  - `/queue` (`:668`): `<a href="/referrer">Verify a work email to review private referrals</a>`.
  - `/referrer-home` (`:674`): `<a href="/referrer">Verify a work email to review private referrals</a>`.
  - `/suggest-company` (`:417`): `<a href="/verify">Verify your work email</a>`.
  - `/circles` (`:493`): `<a href="/verify">Verify your work email</a>`.
- **Live readback, 30 Dec 2026 ~14:20 UTC (`https://skipwait.me`, web/API `f3b692dbfe`).** `GET https://skipwait.me/referrer-setup` answers 200 and its raw HTML carries `/verify | Verify your work email`; the same route at 390 × 844 after hydration links every sign-in control to `/refer?returnTo=%2Freferrer-setup` (Playwright list: `Refer`, `Sign in`, `Sign in`, `Give a referralWork email only`, `Sign in with work email`). The already-fixed snapshots link `/refer` (`scripts/prerender-public-pages.tsx:152,357,361,377,463,467`).
- **The pin misses them.** `scripts/prerenderPublicPages.test.ts:179-189` loops only over `["/explore", "/wall", "/referrer", "/sign-in", "/verify"]`; its `not.toContain('href="/referrer"')` / `toContain('href="/refer"')` assertions never see these seven snapshots. `scripts/agentReadPublicPages.test.ts:206` pins only the `/referrer-setup` heading copy; no test names the employee-verify target on these routes.
- **Not covered** (30 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): D-973 owns the five pinned snapshots; D-1017 owns the React components; D-1269 owns the arrival `returnTo`; `REFER-door-entries` (D-948) and `REFER-door-invite-links` (D-987) own other entry lists; `/inbox` (`:519`) and `/referrer/impact` (`:556`) snapshots carry no links; no row, decision or open pull request names the snapshot links of these seven routes.

## What to build (`owns`)

`scripts/prerender-public-pages.tsx`, `scripts/prerenderPublicPages.test.ts`, this packet and `docs/plans/rows/920000-REFER-snapshot-door-links.json`.

1. **`scripts/prerender-public-pages.tsx`** — in the seven snapshot markups at `:417`, `:493`, `:497`, `:501`, `:668`, `:674`, `:678`, change each employee-verify CTA anchor's `href` from `/verify` or `/referrer` to `${REFER_DOOR_ROUTE}` (`/refer`), keeping every anchor's text, the order of links and every other link on the line unchanged (e.g. `/queue` keeps `/referrer-home`, `/privacy & trust`, `/support`; `/referrer-setup` keeps `/referrer-home` and `/queue`). No React component, copy, label or route changes: the hydrated pages already use `referDoorHref(...)`.
2. **`scripts/prerenderPublicPages.test.ts`** — extend the D-973 test at `:179-189` to loop over all twelve routes (`/explore`, `/wall`, `/referrer`, `/sign-in`, `/verify`, `/referrer-setup`, `/referrer-home`, `/queue`, `/referrer/find-candidates`, `/referrer/wall-link`, `/suggest-company`, `/circles`), assert each snapshot contains `href="/refer"` and does not contain `href="/verify"` or `href="/referrer"` as an employee-verify link, and keep the wall `/post-opportunity` assertion. Red first: the seven routes fail on main and pass after.
3. **This packet and its row file.**

**Not in scope:** no React component (the hydrated pages already go through `referDoorHref`), no copy or label change, no route, server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the no-JS snapshot and the hydrated page agree: both send the employee-verify CTA through `/refer`, the employer-policy door D-508 (5) names.
- **Any reader:** a person on a slow phone's first paint, a no-JS reader, a crawler or an agent reading the 200 HTML all get `href="/refer"`; the hydrated page keeps `/refer?returnTo=…`.
- **Privacy and truth:** no copy, price, legal or privacy sentence changes; only a link target.
- **Empty, error, offline:** static markup only; no new state or request.
- **No new cost or risk:** a prerender link target and one test pin; no runtime, data or provider change.

## Acceptance

- Red-first `scripts/prerenderPublicPages.test.ts` (the seven routes fail before the change, the full pin passes after); `scripts/agentReadPublicPages.test.ts` stays green; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI on the exact head (D-082).
- Readback once released: the raw HTML of `https://skipwait.me/referrer-setup`, `/queue`, `/referrer-home`, `/referrer/find-candidates`, `/referrer/wall-link`, `/suggest-company` and `/circles` answers 200 and carries `href="/refer"` with no employee-verify `href="/verify"` or `href="/referrer"`; the hydrated signed-out `/referrer-setup` at 390 still links `/refer?returnTo=%2Freferrer-setup`.
- No change to copy, React components, routes, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `f23b397d0`: `scripts/prerender-public-pages.tsx:417,493,497,501,668,674,678` (the seven snapshots); `:152,357,361,377,463,467` (already-door snapshots); `client/src/lib/referrerSignIn.ts:35-37`; `shared/referDoorContent.ts:28`; `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:229`; `scripts/prerenderPublicPages.test.ts:168-189`; `scripts/agentReadPublicPages.test.ts:206`.
- Live probes, 30 Dec 2026 ~14:20 UTC: `GET https://skipwait.me/referrer-setup` raw HTML link table; Playwright hydrated signed-out link list at 390 × 844; `GET https://skipwait.me/api/health/ready` commit `f3b692dbfe79385f9d694504aacb6a5b1c3c2002`.
- Decisions: D-508 (5), D-511 (1), D-948, D-973, D-987, D-1017, D-1053, D-1269, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-snapshot-door-links: done — 4361b96003 — DeepSeek · 61ec — 2026-12-30 — branch agent/queue/refer-snapshot-door-links — the seven no-JS referrer snapshots (`scripts/prerender-public-pages.tsx:417,493,497,501,668,674,678`) now send their employee-verify CTA through `${REFER_DOOR_ROUTE}` (`/refer`), keeping every anchor's text, link order and every other link unchanged; the D-973 pin in `scripts/prerenderPublicPages.test.ts:179-188` now loops over all twelve routes and forbids `href="/verify"` and `href="/referrer"` on each; red-first failed on the seven routes and the pin plus `scripts/agentReadPublicPages.test.ts` pass 128/128 on the branch merged with main `e309722b1b`; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local suite 36,445 passed with 9 unrelated env/parallel failures (the 6 server/client files pass in isolation 150/150; the 3 scripts process tests fail in isolation on this machine); live readback pending deploy (unverified: raw HTML of the seven routes must carry `href="/refer"` with no employee-verify `href="/verify"` or `href="/referrer"`).
