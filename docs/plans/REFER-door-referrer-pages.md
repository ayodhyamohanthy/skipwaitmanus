# REFER-door-referrer-pages: the referrer's own pages and the links into them still ask for the work email before /refer

| Field | Value |
|---|---|
| Task / tier | `REFER-door-referrer-pages` / Tier 2 |
| Lane / branch | `refer-door-referrer-pages` / `agent/queue/refer-door-referrer-pages` |
| Packet | `docs/plans/REFER-door-referrer-pages.md` |
| Checked | main `240866bf6`, D-973 |
| Depends on | none |
| Goal / loop | L1 demand-to-supply: turn seeker demand at the companies they ask for most into reachable verified referrers (D-064, D-429) |

## Why

D-508 (5) and D-511 (1) put `/refer` before any work-email field: the employer-policy question
("Does your company let you refer someone you haven't worked with?"), the drawn Accept/Pass request,
and the five employer-rules points. `REFER-door` (D-514) built `/refer` and pointed the landing hero
actions and the two employee guides at it. `REFER-door-entries` (D-948) went further and routed the
company-page employee invitation (SSR and hydrated), the worldwide page, the loading fallback, the
demand line/list and the app shell's "Give a referral" link through `/refer`.

The referrer's own pages and the remaining links into them still skip the door:

- **`/referrer` itself.** `client/src/pages/goal/referrer/GoalReferrer.tsx:345` opens `GoalSignInDialog`
  (`:132` "Sign in with your work email." hosting `<GoalOtpSignIn />`) automatically for every
  signed-out visitor (`view !== "setup"`); `:450` "Set up as a referrer" and `:433`
  `GoalCapacityPanel`'s `onSignIn` open the same dialog; `:459` renders it. `/referrer` is a public
  page (`shared/publicRoutes.ts:46`, in the sitemap) linked from the landing footer, `/how-it-works`,
  `/wall`, `llms.txt` and the `/sign-in` snapshot. Live 21 Dec 2026
  (`GET https://skipwait.me/referrer`): the page snapshot links `<a href="/referrer">Verify a work
  email</a>` — a self-link.
- **`/referrer/impact`.** `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:95`: the signed-out
  "Sign in with work email" link calls `referrerSignInHref("/referrer/impact")`
  (`/sign-in?intent=referrer&returnTo=%2Freferrer%2Fimpact`). The page is linked from `/referrer`.
- **`/verify`.** `client/src/pages/goal/verify/GoalVerify.tsx:263-267`: the signed-out stage
  "Sign in to verify" links `referrerSignInHref(...)` with the current path. The public snapshot
  (`scripts/prerender-public-pages.tsx:416`) links "Verify a work email" to `/referrer`.
- **`/post-opportunity`.** `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:100,191`:
  the signed-out gate "Verify your work email first." links `referrerSignInHref("/post-opportunity")`
  (the signed-in `unverified` → `/verify` path from D-919 stays). `/wall` links there
  (`client/src/pages/goal/discovery/GoalWall.tsx:225`; snapshot `:312`).
- **Links into `/referrer` on public pages and snapshots.** Landing footer "Join as a referrer"
  (`shared/landingContent.ts:226`, `shared/landingContentEs.ts:122`,
  `shared/landingContentPtBr.ts:122`), the crawler-only explore lists "For employees"
  (`shared/landingContent.ts:68`, `Es:60`, `PtBr:60`), `/how-it-works` "Join as a referrer →"
  (`client/src/pages/goal/how-it-works/LandingProofSections.tsx:119`); snapshots: `/explore`
  "I can refer" (`scripts/prerender-public-pages.tsx:308`), `/wall` "Verify a work email to offer
  referrals" (`:312`), `/referrer` "Verify a work email" (`:328`, self-link), `/sign-in`
  "Verify a work email to review private referrals" (`:412`), `/verify` (`:416`).

Live 21 Dec 2026 (API `9b410c914`): `GET https://skipwait.me/` serves `/referrer` for "Join as a
referrer" and "For employees"; `/how-it-works` serves `/referrer` for "Join as a referrer →"; `/wall`
serves `/post-opportunity` and `/referrer`; `/referrer` and `/verify` each serve `/referrer` for
"Verify a work email".

What a person hits today: an employee clicking "Join as a referrer" in the landing footer, "I can
refer" on the plain-HTML `/explore`, or opening `/referrer` itself gets the work-email sign-in dialog
or link without the employer-policy question or the five rules; `/verify` and `/post-opportunity`
signed-out CTAs go to `/sign-in?intent=referrer` the same way. That is the exact trust gap the owner
called "our main blocker" (D-508/D-511).

No open row or pull request covers it: `REFER-door-entries` (D-948) is done and scoped to the
company-page, demand-line, worldwide/loading and shell entries above; `REFER-company-verify-link`
(D-940), `REFER-setup-gate` (D-950), `REFER-shell-surface-routes` (D-947), `REFER-wall-link-gate`
(D-935), `REFER-find-candidates-gate` (D-933), `REFER-verify-link-remaining` (D-919) and
`REFER-company-verify-return` (D-702) are different signed-in gates. Open PRs checked 21 Dec 2026.

## What to build (`owns`)

- **`client/src/lib/referrerSignIn.ts`** — add `referDoorHref(returnTo = "/referrer-setup")`:
  returns `/refer?returnTo=<encoded safe same-origin path>` built with the existing `safeReturnTo` and
  `REFER_DOOR_ROUTE` (`@shared/referDoorContent`). Keep `referrerSignInHref` unchanged and export the
  new helper from the same module so every entry builds the door URL in one place. Add
  `client/src/lib/referrerSignIn.test.ts` pinning the default (`/refer?returnTo=%2Freferrer-setup`), a
  `/verify?x=1` round trip, and that `//evil.com`, `https://evil.com`, `javascript:alert(1)` and a
  blank string fall back to `/referrer-setup`.
- **`client/src/components/refer/PolicyCheck.tsx`** — `/refer`'s commit (`:73`) reads the page's
  `returnTo` query (guarding `typeof window === "undefined"` for the prerender) and calls
  `referrerSignInHref(returnTo || "/referrer-setup")`; `safeReturnTo` inside `referrerSignInHref`
  rejects anything not same-origin. Keep the policy answers, the "No" pass state, telemetry
  (`recordReferDoorAnswer` / `recordReferDoorSignInStart`) and the `/refer` header Sign in
  (`ReferDoor.tsx:37`, `referrerSignInHref()`) unchanged.
- **`client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`** — carry the verified work email and the door `returnTo`'s coverage invite into the session keys `/referrer`'s enrollment effect reads (D-990/D-064), keeping the work-email-only sign-in and every other behaviour unchanged.
- **`client/src/pages/goal/referrer/GoalReferrer.tsx`** — signed out: do not auto-open
  `GoalSignInDialog` (`:345`) and do not open it from "Set up as a referrer" (`:450`) or
  `GoalCapacityPanel` `onSignIn` (`:433`); those controls and the signed-out page's next-step link go
  to `referDoorHref(currentPathname + currentSearch)` so deep links (`?company=&invite=`, `?request=`,
  `?setup=work-email`, `?returnTo=/post-opportunity`) survive the door and return after sign-in. The
  dialog render (`:459`) is removed or unreachable signed out. Keep every signed-in state exactly as
  D-901/D-940 define them (`unverified` → `/verify`, `code_required` → `GoalWorkEmailStepUp`,
  `verified` → overview/inbox/claimed review).
- **`client/src/pages/goal/referrer/GoalReferrerImpact.tsx`** — signed-out "Sign in with work email"
  (`:95`) → `referDoorHref("/referrer/impact")`; keep `ReferrerPasskeySignInLink`, the signed-in
  impact view and its states unchanged.
- **`client/src/pages/goal/verify/GoalVerify.tsx`** — signed-out "Sign in to verify" link (`:267`) →
  `referDoorHref(current path + search)`; the signed-in sign-in/verify states stay unchanged.
- **`client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx`** — the signed-out gate (`:100`)
  and the form-bottom signed-out fallback (`:191`) → `referDoorHref("/post-opportunity")`; keep the
  signed-in `unverified` → `/verify` path (D-919) and the `code_required` step-up.
- **`client/src/pages/goal/how-it-works/LandingProofSections.tsx`** (`:119`) and
  **`shared/landingContent.ts`** (`:68`, `:226`), **`shared/landingContentEs.ts`** (`:60`, `:122`),
  **`shared/landingContentPtBr.ts`** (`:60`, `:122`) — point the signed-out "Join as a referrer" /
  "For employees" links at `/refer` (`REFER_DOOR_ROUTE`); keep labels and summaries.
- **`scripts/prerender-public-pages.tsx`** — snapshots at `:308`, `:312`, `:328`, `:412`, `:416`:
  every `href="/referrer"` CTA that invites an employee to verify goes to `/refer`; keep the `/wall`
  `/post-opportunity` link (that page now goes through the door) and every other link.
- **Red-first tests** — update the pins and add the new expectations:
  `client/src/lib/referrerSignIn.test.ts` (new), `client/src/pages/referDoor.test.tsx` (commit keeps
  a safe `returnTo`, unsafe falls back to `/referrer-setup`), `client/src/pages/referrerGoal.test.tsx`
  (signed-out `/referrer` opens no dialog and its next step links `/refer?returnTo=...`; deep-link
  returnTo kept), `client/src/pages/referrer.otp.test.tsx` (any signed-out pin),
  `client/src/pages/verifyGoal.test.tsx` (signed-out link `/refer?returnTo=%2Fverify`),
  `client/src/pages/goal/post-opportunity/goalPostOpportunity.test.tsx` (signed-out
  `/refer?returnTo=%2Fpost-opportunity`; `unverified` still `/verify`),
  `client/src/pages/GoalLanding.test.tsx`, `client/src/pages/home.snapshotParity.test.tsx`,
  `shared/landingContent.test.ts`, `shared/landingContentEs.test.ts`,
  `shared/landingContentPtBr.test.ts`, `scripts/prerenderPublicPages.test.ts` (no `href="/referrer"`
  CTA left in the `/explore`, `/wall`, `/referrer`, `/sign-in` and `/verify` snapshots).
- **Proof** — the focused Vitest files above, `pnpm check`, `node scripts/design-token-audit.mjs`,
  `pnpm build`, 1280 and 390 captures of `/referrer` signed out (no dialog, `/refer` next step),
  `/verify` signed out, `/post-opportunity` signed out, the landing footer and `/how-it-works`
  showing `/refer`, and a live readback after deploy.

## Never

- Offer personal email, social or password sign-in on `/refer` or any referrer entry (D-030); change
  `referrerSignInHref` or `safeReturnTo` semantics.
- Change the signed-in referrer gates (`unverified` → `/verify`, `code_required` →
  `GoalWorkEmailStepUp`, `verified` states as D-940/D-948 define), the `/verify` sign-in/verify flow,
  the post-opportunity `unverified` path (D-919), the passkey sign-ins
  (`ReferrerPasskeySignInLink`) or the work-email-only rule.
- Reopen `/refer`'s "No" answer, its copy, its telemetry or its header Sign in
  (`referrerSignInHref()`).
- Add a route or open redirect: use the existing `/refer` page and its safe `returnTo` query.
  No server, API shape, schema, migration, switch, environment key, dependency, price, money, login
  method, identity, privacy, legal or ranking-order change.

## Status

- `REFER-door-referrer-pages`: done — f5d92c81f — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — branch agent/queue/refer-door-referrer-pages.
- Landing merge (22 Dec 2026): merged latest main into the branch and kept main's newer referrer fixes: D-1094 inert background and focus return for the setup dialog, D-1092 workspace-nav and "Your private impact" 44px hit areas, D-1084 sign-in touch targets, D-1053 close label and D-1078 phone action; the sign-in dialog stays removed from `/referrer` signed out (D-973). D-990/D-064 coverage invite: `GoalReferrerCodeForm` now carries the verified work email and the door `returnTo`'s invite code into the session keys `/referrer`'s enrollment effect reads, so the invite still redeems once after the door sign-in; `referrer.otp.test.tsx` covers the door flow.
