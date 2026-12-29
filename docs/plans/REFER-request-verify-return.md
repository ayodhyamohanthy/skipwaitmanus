# REFER-request-verify-return: the waiting request is lost at the /referrer header Sign in and at the verify gate

**Registration only · 26 Dec 2026 · `todo` · Tier 2 · L1.** [D-1281](../decisions/D-1281.md) · `agent/queue/refer-request-verify-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer clicks the referral-request email link and lands on the request. D-1269 (`REFER-door-arrival-return`, merged as `303fd65af`, PR #5682) carries the request id through the door's Accept, Pass, Continue and header Sign in to `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D<id>`, and after sign-in the referrer reaches `/referrer?request=<id>`. Two hops still drop it: a signed-in account without a verified work email is sent to `/verify` with no return target and lands on `/referrer-home` or `/referrer-setup` after verifying, and a signed-out visitor who clicks the `/referrer` page's header **Sign in** instead of the page's own buttons goes to the door with `returnTo=/referrer-setup`. The request they were notified about is not opened.

## Evidence (26 Dec 2026, main `337090d77`, live web and API `e6b826bc5673c8d8b6bda9dbf4a4671610e9265c`)

Live read at 1280×840 and 390×844, signed out, `https://skipwait.me/referrer?request=123`:

| Control | `href` |
|---|---|
| header **Sign in** (desktop sidebar and phone header) | `/refer?returnTo=%2Freferrer-setup` |
| **Set up as a referrer** | `/refer?returnTo=%2Freferrer%3Frequest%3D123` |
| **Preview incoming referral requests** | `/refer?returnTo=%2Freferrer%3Frequest%3D123` |

Code read on main:

- `client/src/pages/goal/referrer/GoalReferrer.tsx:326` — `const doorHref = referDoorHref(currentPath)` (keeps the query); used at `:86` and `:485`.
- `client/src/components/goal/GoalAppShell.tsx:71` — the shell's signed-out Sign in is `onReferrerSurface ? referDoorHref() : signInHref`; `referDoorHref()` defaults `returnTo` to `/referrer-setup` (`client/src/lib/referrerSignIn.ts:18-20`).
- `client/src/pages/goal/referrer/GoalReferrer.tsx:104` — `const verifyHref = inviteCompany ? \`/verify?company=${encodeURIComponent(inviteCompany)}\` : "/verify";`, linked at `:109` as "Verify your work email".
- `client/src/pages/goal/verify/GoalVerify.tsx:40,50` — reads only `invite` and `company` from the query; no `returnTo`.
- `client/src/pages/goal/verify/GoalVerify.tsx:161` — the done panel's primary link is `hasPreferences ? "/referrer-home" : "/referrer-setup"` ("Go to referrer home" / "Set up referring").
- `client/src/pages/goal/verify/GoalVerify.tsx:309-311` — the signed-out verify page's sign-in and passkey links already carry the current path and query, so a `returnTo` on `/verify` survives that entry too.
- `client/src/pages/goal/sign-in/GoalSignInPage.tsx:100,157,205` — reads `returnTo` through `safeReturnTo` and sends the referrer there after code, password or passkey sign-in; `safeReturnTo` (`client/src/lib/referrerSignIn.ts:24-26`) accepts same-origin paths only.
- `client/src/lib/referrerSignIn.ts:34-39` — `referDoorSignInReturnTo(search)` (landed with D-1269, PR #5682) already turns a door query into the safe destination (arrival request wins, else safe `returnTo`, else `/referrer-setup`); reuse it rather than adding a second rule.

**No row or open pull request covers it** (board and open pull requests checked 26 Dec 2026):

- `REFER-door-arrival-return` (D-1269, PR #5682) owns the door's four links only; its packet says "Do not change GoalSignInPage, GoalReferrer, GoalReferrerSetup".
- `REFER-verify-link-remaining` (D-919) fixed which signed-in unverified surfaces link to `/verify`, not what `/verify` returns to.
- `REFER-inbox-home-stepup`, `REFER-otp-landing-repeat` and `REFER-mark-referred-phone` cover other referrer surfaces.

## What to build (`owns`)

- **`client/src/lib/referrerSignIn.ts`** — reuse `referDoorSignInReturnTo(search)` and `safeReturnTo` (landed with D-1269) for the `/referrer` page's current path and query: a `/referrer?request=<n>` with a positive safe integer `request` is kept (base-10 digits); anything unsafe or off-origin falls back to `/referrer-setup`. No second rule.
- **`client/src/components/goal/GoalAppShell.tsx`** and **`client/src/components/AppShell.tsx`** — the signed-out Sign in on a referrer surface passes the current path and query through `referrerPageReturnTo(...)` to `referDoorHref`, so `/referrer?request=<id>` keeps the request through the door and sign-in. The goal shell (`GoalAppShell.tsx`) was done by PR #5745; `/referrer` renders inside `AppShell` (`client/src/App.tsx:346-349`), so `AppShell.tsx` is the remaining leg (it currently calls `referDoorHref()` with no argument and drops the request). Surfaces with no request keep today's `/referrer-setup` default.
- **`client/src/pages/goal/referrer/GoalReferrer.tsx`** — `GoalVerifyGate`'s "Verify your work email" link carries the request as a safe same-origin `returnTo` (`/verify?returnTo=%2Freferrer%3Frequest%3D<id>`, keeping `company` when present). Copy, heading, lock icon and the signed-out links stay unchanged.
- **`client/src/pages/goal/verify/GoalVerify.tsx`** — read a safe same-origin `returnTo` from the query and use it for the done panel's primary link (`:161`); label it "Review the request" when it targets a request, otherwise keep today's "Go to referrer home" / "Set up referring". Absent or unsafe `returnTo` keeps today's behaviour.
- **Tests (red first):**
  - `client/src/lib/referrerSignIn.test.ts` — the helper keeps `/referrer?request=901`; rejects `request` of `0`, negative, fractional, non-numeric or overlong; rejects off-origin or `//host` values; falls back to `/referrer-setup`.
  - `client/src/components/goal/goalAppShell.identity.test.tsx` — signed out on `/referrer?request=123`, the header Sign in href is `/refer?returnTo=%2Freferrer%3Frequest%3D123`; on `/referrer` with no request it stays `/refer?returnTo=%2Freferrer-setup`.
  - `client/src/components/appShell.test.tsx` — the `/referrer` route renders in `AppShell`: signed out on `/referrer?request=123`, both Sign in links point at `/refer?returnTo=%2Freferrer%3Frequest%3D123`; on `/referrer` with no request they stay `/refer?returnTo=%2Freferrer-setup`. `client/src/pages/loginRule.test.tsx` updates its source pin to the new `referDoorHref(referrerPageReturnTo(...))` expression (the work-email-only rule is unchanged).
  - `client/src/pages/referrerGoal.test.tsx` — a signed-in unverified account on `/referrer?request=901` sees "Verify your work email" linking to `/verify?returnTo=%2Freferrer%3Frequest%3D901`; the signed-out page's own links keep the request as today.
  - `client/src/pages/verifyGoal.test.tsx` — `/verify?returnTo=%2Freferrer%3Frequest%3D901` renders the request as the post-verify primary link with the "Review the request" label; absent or unsafe `returnTo` keeps `/referrer-home` / `/referrer-setup`.
- **`docs/plans/REFER-request-verify-return.md`**, **`docs/plans/tasks/1479-REFER-request-verify-return.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: changing the login rule, the door's fetch-free contract, the arrival email, any API, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order; no copy change beyond the one post-verify primary label when a request is the target.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/lib/referrerSignIn.test.ts client/src/components/goal/goalAppShell.identity.test.tsx client/src/pages/referrerGoal.test.tsx client/src/pages/verifyGoal.test.tsx`, `pnpm build` and the required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390, signed out: `/referrer?request=123` header Sign in points at `/refer?returnTo=%2Freferrer%3Frequest%3D123`; the verify gate link carries the request; `/verify?returnTo=%2Freferrer%3Frequest%3D123` shows the request as the post-verify primary link.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live reads 26 Dec 2026 (web and API `e6b826bc5673c8d8b6bda9dbf4a4671610e9265c`): `/referrer?request=123` at 1280×840 and 390×844, signed out; `/refer?returnTo=%2Freferrer%3Frequest%3D123` at 390×844.
- `client/src/pages/goal/referrer/GoalReferrer.tsx:86,104,109,322-326,485`; `client/src/components/goal/GoalAppShell.tsx:71`; `client/src/lib/referrerSignIn.ts:18-25`; `client/src/pages/goal/verify/GoalVerify.tsx:44,52,161,309-311`; `client/src/pages/goal/sign-in/GoalSignInPage.tsx:100,157,205`.
- D-1269, D-919, D-973, D-085, D-515, D-437, D-153, D-434, D-200.

## Status

- REFER-request-verify-return: registered by a CEO review (D-085, D-515 stand-in, referrer journey focus) on `docs/ceo-review-refer-request-verify-return-20261226`; row `todo`, no implementation yet.
- REFER-request-verify-return: re-synced to D-1286 (D-202) — Kimi k3.1 pro · 6381 — 2026-12-26 — read D-1278–D-1286 in full: D-1281 is this registration review and matches the packet; D-1282 (`REFER-claimed-review-zero-files`) and D-1286 (`REFER-otp-landing-repeat`) are sibling referrer rows, and D-1278–D-1280 and D-1283–D-1285 register or rule on other rows; none changes this packet's scope, owns or acceptance; no code change. `syncedTo: D-1286`.
- REFER-request-verify-return: in progress — new-provider-20/deepseekv4.1-flash-1214 · 1982 — 2026-12-26 — branch agent/queue/refer-request-verify-return
- REFER-request-verify-return: in progress — DeepSeek V4.1 Flash 1214 · 0ba5 — 2026-12-27 — branch agent/queue/refer-request-verify-return-20261227 (remaining leg: `AppShell.tsx`'s signed-out Sign in on `/referrer?request=<id>`; verify gate and post-verify return are already on main from PR #5745).
- REFER-request-verify-return: verification re-sync (D-986, D-1209) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 497f — 27 Dec 2026 — PR #5745 merged (`04f837daf`) and is in live web/API `167e2685c4d804d1a8fa4bed7f066d4ed055b895`; its required CI head is green and focused tests on main `24999e393` pass 128/128 (referrerSignIn, goalAppShell.identity, referrerGoal, verifyGoal); live signed-out readback at 1280×840 and 390×844 on `167e2685c`: `/referrer?request=123` "Set up as a referrer" and "Preview incoming referral requests" link to `/refer?returnTo=%2Freferrer%3Frequest%3D123`, and `/verify?returnTo=%2Freferrer%3Frequest%3D123` "Sign in with work email" keeps it (`/refer?returnTo=%2Fverify%3FreturnTo%3D%252Freferrer%253Frequest%253D123`), but the header Sign in (desktop sidebar and phone header) on `/referrer?request=123` still links to `/refer?returnTo=%2Freferrer-setup` at both widths: `/referrer` renders in `AppShell` (`client/src/App.tsx:347-349`), whose signed-out Sign in at `client/src/components/AppShell.tsx:73` calls `referDoorHref()` with no current path, while PR #5745 changed `GoalAppShell.tsx`, which `/referrer` does not use; the verify gate link and post-verify "Review the request" link are covered by the merged tests (`referrerGoal.test.tsx`, `verifyGoal.test.tsx`) only, not live-exercised signed in. Row stays `todo`; branch moves to the fresh carrier `agent/queue/refer-request-verify-return-20261227` (D-1209); `dependsOn` stays empty. Remaining leg: apply `referrerPageReturnTo` to `AppShell`'s signed-out Sign in and add a focused test, then re-read `/referrer?request=123` at 1280 and 390 signed out for `/refer?returnTo=%2Freferrer%3Frequest%3D123` plus live proof of the verify gate and post-verify links.
- REFER-request-verify-return: done — verification re-sync (D-942) by `new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · f7a8`, 27 Dec 2026: latest landed report `6cac745b0` names PR #5984 merged as `7832cb96f` (on `origin/main`, exact-head required checks green, 180/180 focused tests, red-first AppShell test); row `status` set to `done` in `docs/plans/assignments.json` with `syncedTo`, `owns` and `note` preserved.
