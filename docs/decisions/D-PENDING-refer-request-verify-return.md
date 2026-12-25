---
id: D-PENDING
date: 2026-12-26
status: active
affects: REFER-request-verify-return
---
**Register `REFER-request-verify-return`: a signed-in unverified referrer who opens the referral-request email link loses the waiting request at the verify gate (`/referrer?request=<id>` → `/verify` → `/referrer-home` or `/referrer-setup`), and the `/referrer` page's header Sign in drops the request too; carry a safe same-origin `returnTo` through both (changeable; rated 7/10).**

CEO review under D-085, D-515, D-200, D-434, D-437 and D-153 · **7/10**. Register [REFER-request-verify-return](../plans/REFER-request-verify-return.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 26 Dec 2026 (main `337090d77`, live web and API `e6b826bc5673c8d8b6bda9dbf4a4671610e9265c`)

**The request id already reaches `/referrer?request=<id>`.** `shared/referrerRequestEmail.ts:46-62` sends the referrer `/refer?company=<company>&request=<id>&role=...&location=...&employment=...&posted=...`. `REFER-door-arrival-return` (D-1269) merged as `303fd65af` (PR #5682): it added `referDoorSignInReturnTo(search)` (`client/src/lib/referrerSignIn.ts:34-39`) and carries the request through the door's Accept, Pass, Continue and header Sign in to `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D<id>`, and `GoalSignInPage.tsx:100,157,205` sends the referrer to `/referrer?request=<id>` after sign-in. `GoalReferrer.tsx:336-337,407,416,449` renders the claimed review for a verified referrer at that URL.

**The `/referrer` page's own links keep the request; the shell header Sign in drops it.** Live read 26 Dec 2026 at 1280×840 and 390×844, signed out, `https://skipwait.me/referrer?request=123`:

- header **Sign in** (desktop sidebar and phone header): `/refer?returnTo=%2Freferrer-setup`
- **Set up as a referrer**: `/refer?returnTo=%2Freferrer%3Frequest%3D123`
- **Preview incoming referral requests**: `/refer?returnTo=%2Freferrer%3Frequest%3D123`

Code on main: `GoalReferrer.tsx:326` builds `doorHref = referDoorHref(currentPath)` (keeps the query) and uses it for both page links (`:86`, `:485`); `GoalAppShell.tsx:71` renders the shell's signed-out Sign in as `referDoorHref()` with no argument, and `referrerSignIn.ts:19-20` defaults `returnTo` to `/referrer-setup`. A signed-out referrer who clicks the header Sign in instead of the page's own buttons loses the request.

**The verify gate drops the request for a signed-in unverified account.** `GoalReferrer.tsx:104` builds `verifyHref = inviteCompany ? /verify?company=<domain> : "/verify"` and `:109` links "Verify your work email" to it; `GoalVerify.tsx:40,50` reads only `invite` and `company` from the query (no `returnTo`), and the done panel `:161` links "Go to referrer home" / "Set up referring" to `/referrer-home` or `/referrer-setup`. So a signed-in account without a verified work email — a seeker account, or a referrer between employers, the same account state `REFER-verify-link-remaining` (D-919) routes to `/verify` — who opens `/referrer?request=<id>` verifies and lands on the home or setup page, not the waiting request. The request is still reachable from `/inbox` or `/queue`, but the link's subject is lost.

**No row or open pull request covers it:** the board (1,571 rows) and open pull requests checked 26 Dec 2026 show no row for the verify gate's or the shell header's return target. `REFER-door-arrival-return` (D-1269, PR #5682) owns the door's four links only and its packet says "Do not change GoalSignInPage, GoalReferrer, GoalReferrerSetup"; `REFER-verify-link-remaining` (D-919) fixed which surfaces link to `/verify`, not what `/verify` returns to; `REFER-inbox-home-stepup`, `REFER-otp-landing-repeat` and `REFER-mark-referred-phone` cover other surfaces.

## (2) Ruling

Register Tier 2 row `REFER-request-verify-return` (lane `refer-request-verify-return`, branch `agent/queue/refer-request-verify-return`, packet `docs/plans/REFER-request-verify-return.md`, `syncedTo: D-1277`, dependsOn none, owns `client/src/components/goal/GoalAppShell.tsx`, `client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/goal/verify/GoalVerify.tsx`, `client/src/lib/referrerSignIn.ts`, `client/src/components/goal/goalAppShell.identity.test.tsx`, `client/src/pages/referrerGoal.test.tsx`, `client/src/pages/verifyGoal.test.tsx`, the packet, its task row file `docs/plans/tasks/1479-REFER-request-verify-return.json` and `docs/plans/assignments.json`):

- **One safe return target, reused.** Reuse `referDoorSignInReturnTo(search)` and `safeReturnTo` (`client/src/lib/referrerSignIn.ts:24-39`, landed with D-1269) for the `/referrer` page's current path and query: a `/referrer?request=<n>` with a positive safe integer `request` is kept; anything unsafe or off-origin falls back to `/referrer-setup`. No second rule.
- **Shell header Sign in on a referrer surface** (`GoalAppShell.tsx:71`): pass the current path and query (not the bare default) to `referDoorHref`, so `/referrer?request=<id>` keeps the request through the door and sign-in. Other referrer surfaces keep today's `/referrer-setup` default when they carry no request.
- **Verify gate** (`GoalReferrer.tsx:104`): the "Verify your work email" link carries the request as a safe same-origin `returnTo` (`/verify?returnTo=%2Freferrer%3Frequest%3D<id>`, keeping `company` when present).
- **`/verify` done panel** (`GoalVerify.tsx:161`): read a safe same-origin `returnTo` and use it for the primary post-verify link (label "Review the request" when it targets a request; otherwise today's "Go to referrer home" / "Set up referring"). The passkey and sign-in links on `/verify` already preserve the current path and query (`:309-311`), so the return target survives a signed-out verify entry too.
- **Red-first tests:** `goalAppShell.identity.test.tsx` (header Sign in on `/referrer?request=123` carries `returnTo=/referrer?request=123`; on `/referrer` without a request it keeps `/referrer-setup`; an unsafe `returnTo` falls back); `referrerGoal.test.tsx` (signed-in unverified on `/referrer?request=901` links "Verify your work email" to `/verify?returnTo=%2Freferrer%3Frequest%3D901`; the signed-out page's own links are unchanged); `verifyGoal.test.tsx` (a safe `returnTo` becomes the primary post-verify link and label; absent or unsafe `returnTo` keeps today's `/referrer-home` / `/referrer-setup`); `referrerSignIn.test.ts` for the helper's accept and reject cases.
- **Live readback after release:** at 1280 and 390, signed out, `/referrer?request=123` header Sign in points at `/refer?returnTo=%2Freferrer%3Frequest%3D123`; the verify gate link carries the request; `/verify?returnTo=%2Freferrer%3Frequest%3D123` shows the request as the post-verify primary link.

No change to the login rule, the door's fetch-free contract, the arrival email, any API, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order. No copy change beyond the one post-verify primary label when a request is the target.

## (3) Why 7/10, and the case against

The referral-request email is the referrer's first touch, and its whole point is to open the waiting request. D-1269 carries the request through the door and sign-in; these two remaining hops drop it exactly where a real referrer arrives: a signed-in account without a verified work email (a seeker account, or a referrer between employers) verifies and lands on `/referrer-home` or `/referrer-setup`, and a signed-out visitor who uses the header Sign in instead of the page's own buttons loses it before sign-in. The fix reuses the existing safe-return rule and touches three components plus tests, with no data, money or privacy change.

**Strongest counterargument:** the main path (signed-out → work-email code sign-in) is covered by D-1269's fix, the verify gate only affects a signed-in unverified account, and the request is still reachable from `/inbox` and `/queue`, so the loss is a detour rather than a dead end. That is why this is 7 and not 8. It is not lower because the header Sign in is the most prominent control on the page and the verify gate is the exact step a signed-in unverified referrer must pass through to review the request.

## (4) Counterargument

A reviewer could say the verify gate should simply verify the work email and then return to `/referrer?request=<id>` by keeping the query on the `/verify` URL rather than a `returnTo` parameter. Either shape is acceptable; the packet names `returnTo` because `GoalSignInPage` and `safeReturnTo` already use that contract and the door and sign-in links already carry it.

Affects tasks: REFER-request-verify-return
