# REFER-prompt-routes: the remaining referrer-route checks miss /drives/new and /verified-history

| Field | Value |
|---|---|
| Task / tier | `REFER-prompt-routes` / Tier 2 |
| Lane / branch | `refer-prompt-routes` / `agent/queue/refer-prompt-routes` |
| Packet | `docs/plans/REFER-prompt-routes.md` |
| Checked | main `d9d5eb90d`, D-974 |
| Depends on | none |
| Goal / loop | L1 demand-to-supply: keep every referrer entry on the work-email sign-in so supply is not lost to a seeker sign-in prompt (D-030, D-064) |

## Why

D-030 (founder-locked) and D-510 say referrer surfaces never offer personal email, password or
social sign-in: "Referrers still get only their work-email passkey (D-030, D-408)". The device
auto-prompt (`AUTH-device-auto-prompt`, released under D-538; `DEVICE_AUTO_PROMPT_ENABLED = true`)
is mounted once inside the auth provider (`client/src/_core/auth.tsx:156`) and chooses the audience
with `classifyDevicePromptSurface` (`shared/deviceAutoPrompt.ts:83-88`) → `classifyLocation`
(`:54-70`). Its referrer list (`shared/deviceAutoPrompt.ts:30-33`):

```ts
const REFERRER_ROOTS = [
  "/refer", "/referrer", "/referrer-home", "/referrer-setup", "/verify", "/queue",
  "/post-opportunity", "/email-review",
];
```

misses the two live referrer routes **`/drives/new`** (`client/src/App.tsx:311-313`,
`GoalCreateDrive`) and **`/verified-history`** (`client/src/App.tsx:290-292`,
`GoalVerifiedHistory`). Both are referrer-only: their signed-out gates send the visitor to the
work-email sign-in (`client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:122-125`,
`client/src/pages/goal/drives/GoalCreateDrive.tsx:218-224`) and they render a static gate (no
redirect, no email field). `REFER-shell-surface-routes` (D-947, open PR #4133) covers the same two
missing routes in `AppShell` and `GoalAppShell` only.

What a signed-out visitor hits today on either route:

- `classifyDevicePromptSurface` classifies `/drives/new` and `/verified-history` as **seeker** (not
  in `QUIET_ROOTS`, not in `REFERRER_ROOTS`, no `data-auth-intent` is set outside `/sign-in`), so
  `maybeRunDeviceAutoPrompt` (`client/src/components/auth/DeviceAutoPrompt.tsx:361-399`) skips the
  referrer branch (`:377-383`, the work-email passkey only) and runs the seeker branch: with a
  saved seeker passkey hint and an eligible email field it calls the **seeker** passkey routes
  (`attemptConditionalPasskey` default plane, `:199-206`), otherwise after the 1.5 s email-field
  wait it calls `runGoogleOneTap` when the server is one-tap ready (`:395`).
- Live 21 Dec 2026 (main `d9d5eb90d`): `GET https://skipwait.me/api/auth/device-auto-prompt/availability`
  answers `{"enabled":true,"oneTap":true}` (handler `server/_core/workosAuth.ts:589-592`);
  `GET https://skipwait.me/drives/new` and `GET https://skipwait.me/verified-history` answer 200
  (the app shell). A signed-out visitor there with a saved Google account can therefore see Google
  One Tap (personal/social sign-in) on a referrer surface, which D-030 and D-510 forbid.

Two other place-based checks carry the same missing routes and the same drift:

- **`client/src/lib/signInRedirect.ts:8-28`**: `REFERRER_SURFACES` (`:8`) omits `/drives/new` and
  `/verified-history`, so `signInRedirectTarget` (`:22-28`) — used by `startLogin`
  (`client/src/const.ts:7-12`), called from the global unauthorized handler
  (`client/src/main.tsx:97-100`) when any query answers 401 — returns `/sign-in?returnTo=...` (the
  seeker sign-in page) instead of `/sign-in?intent=referrer&returnTo=...` on those two routes.
- **`client/src/components/goal/SignedInAs.tsx:84-99`**: `REFERRER_SURFACE` (`:84`) omits both
  routes, so `roleSwitchFor(twoRoles, path)` (`:96-101`) offers a two-role person
  `{ href: "/referrer-home", label: "Go to referring" }` on a page that is already a referring
  surface (`AccountMenu.tsx:56`, `SignedInWelcome.tsx:44`).

No open row or pull request covers these files: `REFER-shell-surface-routes` (D-947, PR #4133, in
progress) touches only `client/src/lib/referrerSignIn.ts`, `AppShell.tsx` and `GoalAppShell.tsx`;
`DRIVE-referrer-gate` (D-936) is the drive pages' own access states; `REFER-settings-gate` (D-950),
`REFER-setup-dialog-gate` (D-969), `REFER-find-candidates-gate` (D-933), `REFER-conversation-stepup`
(D-923), `REFER-inbox-home-stepup` (D-901), `REFER-company-verify-link` (D-940),
`REFER-door-entries` (D-948) and `REFER-shell-surface-routes` (D-947) are other referrer surfaces;
`AUTH-device-auto-prompt` and `AUTH-device-auto-prompt-release` built and released the prompt and
are done; `TECH-one-tap-sign-in-fix` is done (board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`shared/deviceAutoPrompt.ts`**: add `"/drives/new"` and `"/verified-history"` to
  `REFERRER_ROOTS` (`:30-33`). Keep `atRoot` (exact path or `path/…`), the `QUIET_ROOTS` order and
  the rest of `classifyLocation` unchanged. `shared/` cannot import from `client/`, so the shared
  list carries the two paths itself.
- **`client/src/lib/signInRedirect.ts`**: add `"/drives/new"` and `"/verified-history"` to
  `REFERRER_SURFACES` (`:8`). If `isReferrerSurfacePath` is already exported by
  `@/lib/referrerSignIn` on the branch (D-947 has landed) and recognises both routes, import and
  use it here instead of keeping a second list; otherwise keep the local list with the two paths.
- **`client/src/components/goal/SignedInAs.tsx`**: add `"/drives/new"` and `"/verified-history"` to
  its `REFERRER_SURFACE` regex (`:84`) while keeping the existing surfaces (including `/inbox` it
  already treats as referrer); if `isReferrerSurfacePath` from `@/lib/referrerSignIn` is present
  (D-947), delegate to it instead. Keep the `isReferrerSurfacePath` export name and
  `roleSwitchFor` behaviour unchanged elsewhere.
- **Red-first tests**:
  - `shared/deviceAutoPrompt.test.ts`: add `/drives/new` and `/verified-history` to
    `referrerPaths` (`:10-14`), so the existing `it.each` checks (stale seeker intent, trailing
    slash, uppercase path, unsafe and safe `returnTo`) cover them; also assert directly that
    `surface("/drives/new")` and `surface("/verified-history")` are `"referrer"`, including with
    `?intent=seeker` and a stale seeker `activeIntent`.
  - `client/src/components/auth/DeviceAutoPrompt.test.tsx`: add
    `{ pathname: "/drives/new", search: "" }` and `{ pathname: "/verified-history", search: "" }`
    to the "never runs Google One Tap on a referrer route or a live referrer role; the referrer
    passkey runner is used once" loop (`:209-223`) — the referrer passkey runner is called once and
    `runGoogle` never.
  - `client/src/lib/signInRedirect.test.ts`: add the two paths to the referrer table (`:13-23`),
    each expecting `/sign-in?intent=referrer&returnTo=%2Fdrives%2Fnew` /
    `/sign-in?intent=referrer&returnTo=%2Fverified-history`; keep the non-referrer cases.
  - `client/src/components/goal/signedInAs.test.tsx`: assert `roleSwitchFor(true, "/drives/new")`
    and `roleSwitchFor(true, "/verified-history")` answer `{ href: "/explore", label: "Go to
    asking" }`, beside the existing `/explore` and `/referrer-home` cases (`:92-95`), and keep
    near-miss paths (`/requests`, `/plans`, `/explore`) on "Go to referring".
- **Proof**: focused Vitest files above, `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build`,
  required CI green on the exact head (D-082), and after deploy a 1280/390 check of signed-out
  `/drives/new` and `/verified-history` showing the "Sign in with your work email" gate and no
  Google One Tap prompt; live readback of both routes and the availability endpoint.
- **Never**: offer personal email, password or social sign-in on any referrer surface (D-030); change
  the work-email-only gate, `/drive/:driveSlug` or `/invite` (shared surfaces per D-947), the public
  `/history/:token` page, or `client/src/lib/referrerSignIn.ts`, `AppShell.tsx`, `GoalAppShell.tsx`
  and `appShell.test.tsx` (D-947's owns) beyond importing its helper if present; add a server, API
  shape, schema, migration, route, switch, environment key, dependency, price, money, login method,
  identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any signed-out visitor on desktop or phone on `/drives/new` or `/verified-history`, with or
  without a saved Google account or seeker passkey:** the audience is referrer; only the work-email
  passkey may prompt; Google One Tap never runs; the page keeps its "Sign in with your work email"
  gate and `referrerSignInHref()` link.
- **Mid-session expiry:** a 401 on either route goes to the work-email sign-in with the return path,
  never the seeker sign-in page (`signInRedirectTarget`).
- **Two-role person:** on either route the account switch reads "Go to asking" → `/explore`, not
  "Go to referring".
- **Seeker and shared surfaces unchanged:** `/`, `/explore`, `/jobs`, `/sign-in?intent=seeker` keep
  the seeker device prompt; `/requests`, `/plans`, `/explore/<slug>` stay seeker; `/drive/:slug`,
  `/invite` and `/history/:token` are not reclassified; no new fetch, state, copy or dead link.
- **Failure stays honest:** no new provider call at page load; a failed availability check stays
  silent as before.

## Sources

- Code read 21 Dec 2026 (main `d9d5eb90d`): `shared/deviceAutoPrompt.ts:3,30-33,54-70,83-88`;
  `client/src/components/auth/DeviceAutoPrompt.tsx:199-206,361-399`; `client/src/_core/auth.tsx:156`;
  `client/src/App.tsx:290-292,311-313`;
  `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:122-125`;
  `client/src/pages/goal/drives/GoalCreateDrive.tsx:218-224`;
  `client/src/lib/signInRedirect.ts:8-28`; `client/src/const.ts:7-12`; `client/src/main.tsx:97-100`;
  `client/src/components/goal/SignedInAs.tsx:84-101`; `client/src/components/AccountMenu.tsx:56`;
  `client/src/components/goal/SignedInWelcome.tsx:44`;
  `shared/deviceAutoPrompt.test.ts:10-14,56-64`;
  `client/src/components/auth/DeviceAutoPrompt.test.tsx:209-223`;
  `client/src/lib/signInRedirect.test.ts:13-23`;
  `client/src/components/goal/signedInAs.test.tsx:92-95`;
  `server/_core/workosAuth.ts:589-592`.
- Live reads 21 Dec 2026: `GET https://skipwait.me/api/auth/device-auto-prompt/availability` →
  `{"enabled":true,"oneTap":true}`; `GET https://skipwait.me/drives/new` → 200;
  `GET https://skipwait.me/verified-history` → 200.
- D-030, D-510, D-511, D-408, D-538, D-947, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-prompt-routes: done — a775ad3ca — new-provider-19/deepseekv4.1-flash-1214 · 7f19 — 2026-12-21 — branch agent/queue/refer-prompt-routes.
- Evidence — REFER-prompt-routes — new-provider-19/deepseekv4.1-flash-1214 · 7f19 — 2026-12-21: Branch agent/queue/refer-prompt-routes @ a775ad3ca, merged with origin/main 7d776ed02 (merge 6c99d204a). Red first: 23 failing before the fix in shared/deviceAutoPrompt.test.ts, client/src/components/auth/deviceAutoPrompt.test.tsx, client/src/lib/signInRedirect.test.ts and client/src/components/goal/signedInAs.test.tsx. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1628 files passed / 28388 tests passed / 70 skipped / 3 known macOS script failures (branchHygiene, syncClone, syncTidy) · build 0. Live: pre-deploy readback 21 Dec 2026 — availability {"enabled":true,"oneTap":true}, /drives/new 200, /verified-history 200; post-deploy 1280/390 check pending the red live release (incident #4166, closed 05:19Z).
