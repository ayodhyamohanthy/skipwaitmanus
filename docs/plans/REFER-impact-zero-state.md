# REFER-impact-zero-state: a referrer with waiting requests sees "YOUR IMPACT STARTS AT ZERO"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1903.md) · `agent/queue/refer-impact-zero-state` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer opens `/referrer/impact`. When they have a referral request waiting for their decision (or an unread message) but have not accepted a referral yet, the page says **"YOUR IMPACT STARTS AT ZERO" / "No invented scoreboards."**, shows three zero stats, and offers only **See how a request looks** → `/queue`. It never says a request is waiting or that a message is unread, although the summary the page already loaded carries both counts.

## Evidence (28 Dec 2026, main `a277c5d98`; source read)

- **The gate.** `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:127`: `if (summary.acceptedReferrals === 0) {` renders the zero state; the private impact view is `:143` onward.
- **The zero state.** `:131` kicker `YOUR IMPACT STARTS AT ZERO`, `:132` heading `No invented scoreboards.`, `:133` body "When real introductions happen, this space can reflect actions you control…", `:134` three stats only (introductions, active conversations, outcomes shared), `:135` one primary action `See how a request looks` → `/queue`.
- **The summary already carries the waiting work.** `:25` `ReferrerImpactSummary` has `pendingRequests`, `declinedRequests` and `unreadMessages`, parsed at `:83`; the non-zero view renders `pending decisions` and `unread messages` at `:150`.
- **The server returns them for every verified referrer.** `server/db.ts:1987-2002` `summarizeReferrerImpact` computes `pendingRequests = requests.filter(status === "pending").length` and `unreadMessages = source.unreadMessageCount`; `server/privateReferralRoutes.ts:1489-1501` `GET /api/referrer/impact-summary` returns the whole summary with no zero-accepted branch.
- **The gap is pinned by a test.** `client/src/pages/referrerImpact.test.tsx:102-114` answers `{ acceptedReferrals: 0, pendingRequests: 1, declinedRequests: 0, unreadMessages: 0, … }` and expects `No invented scoreboards.` (`:110`) with the three stats `["0","0","0"]` (`:113`).
- **Not covered** (28 Dec 2026, main `a277c5d98`; `docs/plans/rows/` and open pull requests checked): `REFER-impact-verify-link` (D-882) and `REFER-verify-gate-return` (D-1375) are the verify gate and returnTo on this page; `GIVING-card` and `ReferrerRecordSections` are other panels; no row, packet, decision or open PR names the `acceptedReferrals === 0` gate or the hidden pending/unread counts.

## What to build (`owns`)

`client/src/pages/goal/referrer/GoalReferrerImpact.tsx`, `client/src/pages/referrerImpact.test.tsx`, this packet and its row file.

- Keep the "YOUR IMPACT STARTS AT ZERO" state only for a truly empty summary (`acceptedReferrals === 0 && pendingRequests === 0 && unreadMessages === 0`).
- When `acceptedReferrals === 0` but `pendingRequests > 0` or `unreadMessages > 0`, render the private impact view with the real counts from the same summary: `introductions`, `active conversations`, `outcomes shared`, `referrals accepted` (0), `pending decisions`, `unread messages`; primary next step names the waiting work — `Review your referral requests` → `/queue` when `pendingRequests > 0`, or `Open my inbox` → `/inbox` when only `unreadMessages > 0`.
- Keep D-055: private recognition only, never credits, never a public score or rank; add no money copy.
- Red-first tests in `client/src/pages/referrerImpact.test.tsx`: the `acceptedReferrals: 0, pendingRequests: 1` case shows `pending decisions` 1 and the `/queue` next step and never "No invented scoreboards."; an `acceptedReferrals: 0, unreadMessages: 2` case shows `unread messages` 2 and the `/inbox` next step; the all-zero case still shows "No invented scoreboards." and "See how a request looks"; keep the six-stat non-zero view and both `Try again` tests green.
- **Not in scope:** no change to the API, server, copy outside this state, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** a referrer with a waiting request reads that a request is waiting (its count) and can reach it in one press; a referrer with nothing at all still reads the honest zero state.
- **Any referrer, any device:** 390, 320 and 1280 at `/referrer/impact` in both the truly-empty and the pending-only states; no layout overflow added.
- **Privacy (D-055):** only the referrer's own private counts; no public metric, no credits, no ranking.
- **Empty, error, offline:** the all-zero state, the pending-only state and the existing failed-summary `Try again` are each distinct; nothing else on the page changes.

## Acceptance

- Red-first tests in `client/src/pages/referrerImpact.test.tsx` fail before (the `acceptedReferrals: 0, pendingRequests: 1` case renders "No invented scoreboards.") and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/referrerImpact.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/referrer/impact` with `acceptedReferrals: 0, pendingRequests: 1`: the page shows `pending decisions` 1 and the `/queue` next step; with all zeros it still shows the zero state; 0 horizontal overflow.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `a277c5d98`: `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:25,83,127-141,143-151`; `client/src/pages/referrerImpact.test.tsx:55-74,102-114`; `server/db.ts:1987-2002`; `server/privateReferralRoutes.ts:1489-1501`.
- Related rows: D-882 (`REFER-impact-verify-link`), D-1375 (`REFER-verify-gate-return`), D-055, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-impact-zero-state: done — 2877edf3c — DeepSeek V4.1 Flash · 2d44 — 2026-12-28 — branch agent/queue/refer-impact-zero-state. Built: `/referrer/impact` keeps the "YOUR IMPACT STARTS AT ZERO" state only for an all-zero summary and otherwise renders the private impact view with the real six counts and the next step to `/queue` ("Review your referral requests") when `pendingRequests > 0` or `/inbox` ("Open my inbox") when only unread messages remain; red-first `referrerImpact.test.tsx` 2 failed before / 8 pass after; 5 related suites 49/49; `pnpm check`, `design-token-audit`, `lint-deploy-migrations`, `check-deploy-triggers` and `pnpm build` pass; local readback 390x844 and 1280x900 with `{acceptedReferrals: 0, pendingRequests: 1}` shows `pending decisions` 1 and `Review your referral requests` → `/queue`, and with all zeros still shows "No invented scoreboards." and "See how a request looks", 0 horizontal overflow. Full local `pnpm vitest run`: 34553 pass, 8 unrelated files fail (`goalPagesBoundary` 44 and 3 git-script suites fail identically on pristine `origin/main`; `jobAsk` and 3 server suites pass individually). Live readback after release unverified.
