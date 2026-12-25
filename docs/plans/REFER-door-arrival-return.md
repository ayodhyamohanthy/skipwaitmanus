# REFER-door-arrival-return: a referral-request email link loses its request at sign-in and lands the referrer on setup instead of the waiting request

| Field | Value |
|---|---|
| Task / tier | `REFER-door-arrival-return` / Tier 2 |
| Lane / branch | `refer-door-arrival-return` / `agent/queue/refer-door-arrival-return` |
| Packet | `docs/plans/REFER-door-arrival-return.md` |
| Depends on | none |
| Tracked issue | none open (D-1269, filed with this packet) |
| Checked | main `bbebf31ba`, live API and web `7a71046d36c6ad477d92d014e54518b32e232594`, 25 Dec 2026 |

## Why

`shared/referrerRequestEmail.ts:46-62` sends a referrer the one direct link
`/refer?company=<company>&request=<id>&role=...&location=...&employment=...&posted=...`. The owner's
arrival card (`REFER-door-arrival`, PR #4722, 22 Dec 2026) draws that request on `/refer`, and
`shared/referDoorArrival.ts:29` says the request id is "carried so a later step can open the right
one; never rendered."

That later step is already built: `GoalReferrer` at `/referrer?request=<id>` loads
`/api/company-referrals/<id>` for a verified referrer and renders the claimed review directly
(`client/src/pages/goal/referrer/GoalReferrer.tsx:336-337,407,416,449`); an unverified referrer gets
the verify gate first. `client/src/pages/referrerGoal.test.tsx:80-101` already pins the signed-out
deep link preserving `returnTo=/referrer?request=901` (D-973), and
`client/src/pages/referrer.otp.test.tsx:204,235` already pins the claimed-review route.

But every action on `/refer` drops the request id:

- `client/src/components/refer/ReferralRequestCard.tsx:22` uses one `const nextStep = referrerSignInHref()` for both Accept and Pass, ignoring `arrival.request`.
- `client/src/components/refer/PolicyCheck.tsx:27,76` reads only a `returnTo` query parameter from the door URL; the email link carries none, so Continue falls back to `/referrer-setup`.
- `client/src/pages/ReferDoor.tsx:44` passes `signInHref={referrerSignInHref()}` to the static frame, so header Sign in drops it too.

Live read 25 Dec 2026 at 390×844 of a real arrival link at
`https://skipwait.me/refer?company=<company>&request=<id>&role=...&location=...&posted=...`
(200, arrival card rendered; values withheld here) showed all four links pointing at
`/sign-in?intent=referrer&returnTo=%2Freferrer-setup`:

- header Sign in: `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`
- Continue with work email: `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`
- Accept: `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`
- Pass: `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`

Adding `returnTo=%2Freferrer%3Frequest%3D<id>` to the same URL made only Continue keep it; header
Sign in, Accept and Pass still pointed at `/referrer-setup`. The sign-in page
`/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D<id>` answers 200 and shows the
work-email form.

After sign-in `GoalSignInPage.tsx:100,157,205` assigns `referrerReturnTo`, which defaults to
`/referrer-setup`. A returning verified referrer then sees `GoalReferrerSetup.tsx:151-167`, the
wizard's final step "You're ready to review referral requests." with **Share my profile** and **Go
to referrer home** — not the request they clicked, and no link to `/inbox` where the request is
waiting. An unverified referrer sees `GoalReferrerSetup`'s "Verify first." gate with a link to
`/verify`, also not the request.

`client/src/pages/referDoor.test.tsx:166-194` checks only that the card's Accept and Pass links
exist, never their `href`; the default `referrerSignInHref()` pins at lines 66, 74 and 83 are for a
door URL with no arrival. No row or open pull request covers this join (board and open pull
requests checked 25 Dec 2026): `REFER-door-arrival` was the owner's card and is not an open row;
`REFER-otp-landing-repeat` is the repeated `/inbox` landing in one tab; `REFER-mark-referred-phone`
(#5596) is the post-Accept phone button; `JOURNEY-referrer-10` (#5601 merged, #5562 open) is
acceptance evidence; `REFER-door-referrer-pages` (D-973) added `returnTo` without joining it to the
arrival `request`.

## What to build (`owns`)

- **`shared/referDoorArrival.ts`** and **`client/src/lib/referrerSignIn.ts`** (wherever the rule
  fits best between arrival parsing and `safeReturnTo`/`referrerSignInHref`): one pure destination
  rule for the door's sign-in links:
  - when the URL has the arrival `company` and `request` parses to a positive safe integer
    (matching `GoalReferrer`'s `Number.isInteger(n) && n > 0` acceptance, plus a safe-integer bound
    so the digits never lose precision), the target is `/referrer?request=<n>` with base-10 digits
    — and this wins when an explicit `returnTo` is also present, because the link's subject is the
    request;
  - otherwise keep today's D-973 rule: a safe same-origin `returnTo` when present, else
    `/referrer-setup`;
  - never let an unsafe or off-origin value through (existing `safeReturnTo` rules stay the guard).
- **`client/src/components/refer/ReferralRequestCard.tsx`**: both Accept and Pass link through
  `referrerSignInHref()` with that destination instead of the bare default. Labels, outline style,
  copy (`REFER_DOOR.arrival`), note and the no-fetch/no-decision behavior stay identical.
- **`client/src/components/refer/PolicyCheck.tsx`**: the Continue commit uses the same destination
  (not only a bare `returnTo`), so Yes and Not sure keep a valid arrival request too. The `No` path
  still withholds the way in and stays unchanged.
- **`client/src/pages/ReferDoor.tsx`**: header `GoalStaticFrame signInHref` uses the same
  destination. The page stays fetch-free and still renders with no arrival on a URL without
  `company`.
- **Tests (red first):**
  - `shared/referDoorArrival.test.ts` / `client/src/lib/referrerSignIn.test.ts` (beside wherever the
    rule lands, new or extended): valid `company` + positive integer `request` yields
    `/referrer?request=<id>` (including normalised digits); `request` missing, `0`, negative,
    fractional, non-numeric or overlong falls back to `returnTo` or `/referrer-setup`; a request
    without `company` does not form an arrival destination; request beats a valid `returnTo`;
    unsafe `returnTo` falls back safely.
  - `client/src/pages/referDoor.test.tsx`: with
    `/refer?company=OpenAI&request=123&role=...` the header Sign in, Continue (after Yes and after
    Not sure), Accept and Pass all have `href` `referrerSignInHref("/referrer?request=123")`, and
    no fetch happens. With `company` and no `request`, they keep today's `referrerSignInHref()`;
    the D-973 `returnTo` and unsafe-`returnTo` tests still pass; a link with both `request` and
    `returnTo` uses the request destination; Accept/Pass still make no decision and create no
    session change before sign-in.
  - `client/src/pages/signInGoal.test.tsx`: pin that
    `?intent=referrer&returnTo=%2Freferrer%3Frequest%3D901` still ends the work-email sign-in with
    `location.assign("/referrer?request=901")` (existing referrer returnTo behavior; add the
    query-string form if not already covered).
  - `e2e/referrer-sign-in.e2e.ts`: a browser assertion that the live-built `/refer` arrival URL
    renders the card with all four links carrying
    `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D901`, and following one reaches the
    work-email sign-in with that `returnTo` in the URL, at a phone viewport and desktop.
- **This packet**, `docs/plans/tasks/1472-REFER-door-arrival-return.json` and
  `docs/plans/assignments.json` (canonical form, `node scripts/taskRows.mjs --write`): status only.

Do not change `GoalSignInPage`, `GoalReferrer`, `GoalReferrerSetup`, the arrival email, any API,
the login rule or the sign-in page. Do not make `/refer` read a session or fetch. No copy, price,
money, login, identity, privacy, legal-text, schema, migration, switch, environment key, dependency
or ranking-order change. An already signed-in referrer still passes through `/sign-in` (where
passkey or work-email sign-in is one step) as today; the door stays static and does not inspect the
session.

## 10/10 precheck (D-437)

- **Truth (D-153):** the email's own link already names the request; after this row every door
  action preserves it, and `/referrer?request=<id>` opens exactly that request without auto
  accepting or passing anything. The card's copy ("Accept opens your company's own form. Pass is
  private.") is unchanged and still accurate about what happens after verification.
- **Any referrer, desktop and phone:** header Sign in, Continue, Accept and Pass all carry the same
  `returnTo=/referrer?request=<n>`. After work-email code, password or passkey sign-in the referrer
  arrives at `/referrer?request=<n>`; a verified referrer sees the claimed review, an unverified
  referrer sees the verify gate and then the review, and no decision was made for them.
- **Empty and error states:** a URL without `company`, without `request`, or with an invalid
  `request` behaves exactly as today (`/referrer-setup` or a safe explicit `returnTo`); unsafe
  `returnTo` stays rejected; no dead link and no crash.
- **Accessibility and mobile rules:** no layout, label, focus or target-size change; the existing
  44px targets and `GoalButton` links are untouched; no horizontal overflow at 1280, 390 or 320.
- **Privacy and no cost:** the request id is already in the email link and never rendered; no
  candidate note, name or resume enters the URL; no new fetch, API call, schema item, provider or
  dependency.

## Acceptance

- Red-first tests above pass (the arrival, sign-in returnTo and door test files: `shared/referDoorArrival.test.ts`, `client/src/lib/referrerSignIn.test.ts`, `client/src/pages/referDoor.test.tsx`, `client/src/pages/signInGoal.test.tsx`); `pnpm check`; `node scripts/design-token-audit.mjs`; `pnpm build`; required CI green on the exact head (D-082).
- After deploy: read a live arrival URL at 1280 and 390; header Sign in, Continue, Accept and Pass
  all carry `returnTo=%2Freferrer%3Frequest%3D<id>`; opening the sign-in link shows the work-email
  form; record the probe output and screenshots if layout changed (it should not).
- No copy, price, money, login, identity, privacy, legal-text, schema, migration, switch,
  environment key, dependency or ranking-order change.

## Sources

- Live reads 25 Dec 2026: `GET https://skipwait.me/api/health/ready` commitSha
  `7a71046d36c6ad477d92d014e54518b32e232594`; `GET https://skipwait.me/` meta `git-commit`
  `7a71046d36c6ad477d92d014e54518b32e232594`; Playwright at 390×844 on
  a real arrival link `https://skipwait.me/refer?company=<company>&request=<id>&role=...&location=...&posted=...`
  (values withheld) showed the arrival card with header Sign in, Continue with work email, Accept
  and Pass all pointing to `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`;
  `https://skipwait.me/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D<id>` answered
  200 with the work-email form.
- Code read 25 Dec 2026 (main `bbebf31ba`): `shared/referrerRequestEmail.ts:46-62`;
  `shared/referDoorArrival.ts:29`; `client/src/components/refer/ReferralRequestCard.tsx:22`;
  `client/src/components/refer/PolicyCheck.tsx:27,76`; `client/src/pages/ReferDoor.tsx:44`;
  `client/src/lib/referrerSignIn.ts:9-24`; `client/src/pages/goal/sign-in/GoalSignInPage.tsx:100,157,205`;
  `client/src/pages/goal/referrer/GoalReferrer.tsx:336-337,407,416,449`;
  `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:151-167`;
  `client/src/pages/referDoor.test.tsx:66-83,145-158,166-194`;
  `client/src/pages/referrerGoal.test.tsx:80-101`; `client/src/pages/referrer.otp.test.tsx:204,235`.
- D-1269, D-1115, D-973, D-508, D-511, D-030, D-494, D-495, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-door-arrival-return: done — 35daab825 — new-provider-19/deepseekv4.1-flash-1214 · efc9, 2026-12-26 — took over from new-provider-14 · 0372. One destination rule (`referDoorSignInReturnTo`): valid arrival company + positive safe-integer request → `/referrer?request=<n>` (beats an explicit `returnTo`); else a safe same-origin `returnTo`; else `/referrer-setup`; used by Accept, Pass, Continue and the header Sign in; the door stays fetch-free and makes no decision before sign-in. Red-first tests: `shared/referDoorArrival.test.ts`, `client/src/lib/referrerSignIn.test.ts`, `client/src/pages/referDoor.test.tsx`, `client/src/pages/signInGoal.test.tsx`, `e2e/referrer-sign-in.e2e.ts` (arrival link at 390 and 1280). Focused 11 files / 290 tests, `pnpm check`, `node scripts/design-token-audit.mjs` and `pnpm build` pass; e2e not run locally (no MySQL), CI runs it; live href probe at 1280 and 390 after deploy.
- REFER-door-arrival-return: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 0372 — 2026-12-25 — branch agent/queue/refer-door-arrival-return.
- REFER-door-arrival-return: todo — registered by CEO review (D-1269) — 2026-12-25.
