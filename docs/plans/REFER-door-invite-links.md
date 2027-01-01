# REFER-door-invite-links: put the employer-policy door on the direct invite and shared-request pages

**Decision:** D-987 (CEO review, D-515 stand-in, referrer supply; 21 Dec 2026).
**Row:** `REFER-door-invite-links` · Tier 2 · `docs/plans/tasks/1297-REFER-door-invite-links.json`.
**Depends on:** `REFER-door-referrer-pages` (D-973), whose registration landed on `main` at
`a0e7bdc30` (PR #4147) and whose task row remains `todo`. That task adds
`referDoorHref(returnTo)` beside `referrerSignInHref` in `client/src/lib/referrerSignIn.ts` and lets
`/refer`'s `PolicyCheck.tsx` commit read the page's safe `returnTo` query. This row carries
`dependsOn: REFER-door-referrer-pages` and must not start until that task is done.

## Finding

The direct seeker-to-referrer paths still ask for the work email before the employer-policy door.

- **`/r/:token`** (`client/src/pages/AskInviteLink.tsx`): `SignInAction` (`:96-101`) tells a signed-out
  visitor "Sign in with a verified work email at {companyName} to take this referral request." and
  renders the primary "Use your company email" link as
  `referrerSignInHref(\`/r/${token}\`)` (`:100`). After a signed-in claim answers
  `work_email_code_required`, the page repeats the request and renders a second `signInHref` link
  (`:176`, `:249`). The page has no `PolicyCheck` and never names `/refer`.
- **`/request-share/:token`** (`client/src/pages/RequestShare.tsx`): the signed-out branch says "Use
  your work email at {companyName} to continue." and its "Continue with work email" link is
  `referrerSignInHref(\`/request-share/${token}\`)` (`:152`, `:183`). It has no `PolicyCheck` and
  never names `/refer`.

Both routes are direct links from a seeker to a referrer. The recipient already has the token and the
company name is on the page; the next step asks for a work email without the D-508 (5) employer
policy answer. That is the same seam D-948 built the door for on the company page, worldwide page,
loading fallback, demand line/list and shell "Give a referral".

D-948 (`REFER-door-entries`, landed) covered only those entries; its task row is one of the
landed-report mismatches D-972 registers. The D-973 `REFER-door-referrer-pages` task (on `main`,
`todo`) owns the helper, `/refer`'s `returnTo` commit and the generic referrer pages; its `owns` list
does not include either invite page. The open `UNFURL-invite-links` row owns `functions/r/[token].ts`
and neither client page. No open queue row owns these two pages; board, task rows and open PR findings
checked 21 Dec 2026 at main `8099c2754`.

## Owner direction and prior decisions

- **D-508 (5):** the employer-policy choice comes before the work-email field, not after it.
- **D-511 (1):** a "No" answer is not offered sign-in; the door's pass state stands.
- **D-514:** the `/refer` door and its copy; D-948 put the same door on the other signed-out entries.
- **D-948:** landed; its entry list does not include `/r/:token` or `/request-share/:token`, and its
  task row is one of the landed-report mismatches D-972 registers.
- **D-030:** work-email-only sign-in and its verification gates stay unchanged.
- **D-973 (landed at `a0e7bdc30`; task `REFER-door-referrer-pages` on main, todo):** adds `referDoorHref(returnTo = "/referrer-setup")` and
  consumes a safe `returnTo` at the `/refer` commit. This row consumes that helper; it does not
  reimplement the door.

## What to build (`owns`)

1. **`client/src/pages/AskInviteLink.tsx`**
   - Import `referDoorHref` from `@/lib/referrerSignIn` once `REFER-door-referrer-pages` lands the helper.
   - `SignInAction`: change the "Use your company email" link to
     `referDoorHref(\`/r/${token}\`)`. The same link is the signed-out primary CTA; keep the copy,
     its button styling and `companyName` display.
   - The `work_email` claim error path (`:249`): change its retry link to the same
     `referDoorHref(\`/r/${token}\`)`, so a signed-in user whose claim asked for a verified work email
     also sees the policy door before the work-email sign-in. Keep the `ClaimStepUp`,
     `code_required`, `account_unavailable`, `retry` and signed-in `canClaim` branches unchanged.
   - Remove the now-unused `referrerSignInHref` import from this file.
2. **`client/src/pages/RequestShare.tsx`**
   - Import `referDoorHref`; change `signInHref` (`:152`) to
     `referDoorHref(\`/request-share/${token}\`)`.
   - The signed-out "Continue with work email" button (`:183`) uses that helper. Keep the signed-in
     "Continue to review" branch, `resolve()`, `ShareStepUp`, and every `outcome` branch unchanged;
     the existing `/referrer` link in the `not_available` outcome is the generic door's entry and
     remains with the referrer-pages lane.
   - Remove the now-unused `referrerSignInHref` import.
3. **Do not copy the helper.** `referDoorHref`, its tests and its safe `returnTo` handling stay with
   `REFER-door-referrer-pages`. These pages call it with the current token path only. Do not edit
   `client/src/lib/referrerSignIn.ts`, `client/src/components/refer/PolicyCheck.tsx`, `/refer`, or
   any generic referrer page here.
4. **No other surface.** This packet does not change the signed-in gates, the 403 work-email step-up,
   the bottom-bar/shell "Give a referral" link, the landing footer or snapshots, the API, any route,
   any switch or environment key, or any price, money, login method, identity, privacy, legal or
   ranking order.

## Red-first tests and proof

- **`client/src/pages/AskInviteLink.test.tsx`**: pinned expectations that a signed-out visitor's
  primary CTA and the `work_email` retry both go to
  `/refer?returnTo=%2Fr%2F<token>`; the signed-in `canClaim` path does not route through the door.
- **`client/src/pages/RequestShare.test.tsx`** (new): signed-out CTA is
  `/refer?returnTo=%2Frequest-share%2F<token>`; the signed-in branch still resolves and shows the
  review action.
- **`client/src/lib/referrerSignIn.test.ts` and `client/src/pages/referDoor.test.tsx`** are the D-973
  task's tests; do not alter their helper contract.
- Focused proof: `pnpm vitest run client/src/pages/AskInviteLink.test.tsx
  client/src/pages/RequestShare.test.tsx`, `pnpm check`, `pnpm build`; the landing PR's required CI
  covers the remaining D-370 checks.
- User-facing evidence: 1280 and 390 signed-out captures of `/r/:token` and `/request-share/:token`
  with the door link in place (under `design/goal-ui/captures/refer-door-invite-links/**`). If a
  valid token is not available locally, use the existing page-test fixtures and record the capture
  source; do not add a fixture route.
- No live server, API, schema, migration, switch or environment change. No owner approval, spend or
  owner token is needed.

## Status

- `REFER-door-invite-links`: done — 34e9e5f8b — DeepSeek V4.1 Flash 1214 · 9291 — 2026-12-22 — branch agent/queue/refer-door-invite-links. Takeover from new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 5993 (claim 2cbe8f3e9); merged origin/main (which now carries `referDoorHref` from PR #4198, merge 75d911ebc); `AskInviteLink.tsx` and `RequestShare.tsx` now call `referDoorHref` for the signed-out CTA and the `work_email` retry, with `referrerSignInHref` removed; red-first 3 failed then 68/68 focused tests (`AskInviteLink`, `requestShare`, `referrerSignIn`, `referDoor`); captures at 390x844 and 1280x900 in `design/goal-ui/captures/refer-door-invite-links/` (door link found, href matches `/refer?returnTo=...`, 0 overflow; public landing APIs answered from the existing page-test fixtures through Playwright route interception, no fixture route added); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 30,922 passed / 70 skipped with 6 failed files that are the 3 known macOS script flakes (`branchHygiene`, `syncClone`, `syncTidy`) and 3 load flakes that pass alone (`workosAuth`, `referralConversation`, `seekerAgentRequests`).
