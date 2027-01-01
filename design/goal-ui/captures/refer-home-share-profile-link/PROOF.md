# REFER-home-share-profile-link capture proof (D-992)

Mounted surface: `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx` and
`client/src/components/referrer-home/referrerData.ts` on `/referrer-home`. The existing first-time empty
state keeps its title, body and `data-testid="goal-empty-state"` contract and gains one outline link,
`Share my profile`, beside the body. It targets `/p/<handle>` when the signed-in referrer has a public
handle, otherwise `/profile?focus=handle`. The handle rides the home bundle's existing `profile` read (or
the existing fallback `/api/profile/me` read); there is no new endpoint or extra profile request.

Fictional referrer/session and requests only; every `/api` call is answered over loopback by `capture.mjs`
(no real account, database or message).
Reproduce: `pnpm build && node design/goal-ui/captures/refer-home-share-profile-link/capture.mjs`.

| State | 1280 | 390 | Checks |
|---|---|---|---|
| Verified referrer with a public handle (`meera-iyer`) | `handle-known-1280.png` | `handle-known-390.png` | Empty-state title/body unchanged; `Share my profile` inside `goal-empty-state`; href `/p/meera-iyer`; no overflow; one `/api/referrer/home-bundle`; zero `/api/profile/me` |
| Verified referrer with no handle set | `handle-unset-1280.png` | `handle-unset-390.png` | Same title/body and link; href `/profile?focus=handle`; no overflow; one `/api/referrer/home-bundle`; zero `/api/profile/me` |

`manifest.json`: 4/4 screens at 1280 and 390 with `pageErrors: []`, `consoleErrors: []`, `unmocked: []` and
`scrollWidth === clientWidth` (zero horizontal overflow). The one recorded `consoleNotices` entry is the
documented server-session-only auth fallback (`VITE_WORKOS_CLIENT_ID is not set`), because the local build
has no WorkOS client id; it is not a page or request failure. The per-tab first-sign-in welcome line is
suppressed in the capture session so the screenshots isolate the home empty state.

Focused tests at the same source state: 11 files / 172 tests green. Red first: the three new
`referrerHomeGoal.test.tsx` link cases failed (`3 failed | 48 passed`) before the implementation and pass
51/51 after; the setup parity `referrerSetup.test.tsx` remains green. `pnpm check`,
`node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
`node scripts/check-deploy-triggers.mjs` and `pnpm build` pass.

Unverified until deploy: the live signed-in readback of the link at 1280 and 390 on the deployed build.
The captures here are synthetic and served from the local production build after the merge.
