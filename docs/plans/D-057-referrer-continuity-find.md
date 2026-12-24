# D-057 Find nudge: offer a personal login only after real linking exists

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), and [MOBILE-app-flow](MOBILE-app-flow.md#remaining-work-routing).

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.find` / 1 |
| Lane / branch | `d057-continuity-find` / `agent/queue/d057-continuity-find` |
| Depends on | `D-057-referrer-continuity.ui` |
| Checked | main `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, D-424 |

## Goal and binding contract

D-414 approved a personal-login nudge before a work-email-only referrer job-hunts. The MOBILE packet and merged PR #1744 explicitly leave it unbuilt until real D-057 linking exists. It is not already delivered by `MOBILE-both-prompt`. D-057 keeps the person's record private and referrer entry work-email-only; D-153 forbids a link to an unbuilt action; D-421 keeps the mobile landing/sign-in/both-role switches off. D-370 requires protected green CI.

Current evidence: `client/src/components/goal/nav.ts:9-19` sends Find to `/explore`; `GoalAppShell.tsx:28-54` adapts signed-in app surfaces; `Explore.tsx:53-79` keeps query/company/drawer state; `/jobs` uses `JobExplorer.tsx:3-6` -> `goal/discovery/GoalJobs.tsx` -> `DiscoveryFrame.tsx:14-31`, not GoalAppShell. The nudge must cover both actual frames without rewriting search or duplicating a sign-in flow.

## Scope

Own new `client/src/components/continuity/ReferrerFindNudge.tsx` and `ReferrerFindNudge.test.tsx`; `client/src/components/goal/GoalAppShell.tsx` (Find-only mount); `client/src/pages/goal/discovery/DiscoveryFrame.tsx` (discovery entry mount); dedicated `goalAppShell.continuity.test.tsx` / `discoveryContinuity.test.tsx` beside those frames; `design/goal-ui/captures/d057-continuity/find/**`; and this packet. Reuse the UI child's hook and personal-login sheet. Do not edit the registry, search/composer, global nav destinations, AccountMenu, auth methods, money, legal text or mobile switches.
This row also owns only the remaining-work routing link in `docs/plans/MOBILE-app-flow.md`; completed MOBILE status/flags and all other rows remain unchanged.

## Behavior and edge cases

1. No mount/read while `REFERRER_CONTINUITY_ENABLED` is false. When on, offer the sheet only to a signed-in person whose server state proves work-email-only continuity (`personalLogin: absent`) and referrer history/current employment; never guess from a primary email or cached role. Signed-out seekers, ordinary seekers and linked personal users are unchanged.
2. At Find/discovery entry, show one short benefit: keep job-search access and the referral record with a personal login. One black "Add a personal login" opens the real sheet; a quiet "Not now" continues the existing destination. This is a nudge, not a new prohibition on searching or sending.
3. Technical UX default: dismissal suppresses this nudge for that authenticated app session, scoped to user; do not nag on every company/query/render. Session-local dismissal is presentation state only, never identity or authorization evidence. Clear it at sign-out/account change. Successful linking invalidates server state and prevents it across devices once the server reports linked.
4. Preserve exact safe internal path/query/company/job handoff when the person returns from settings/provider flow. Never persist a credential, fragment or full sensitive URL in local storage/telemetry. A route change or opening a second frame does not create two sheets. Dialog cancellation/focus return works by keyboard and touch.
5. A failed state read is not proof of an absent login. Show a nonblocking retryable check failure without a false claim; never trap search behind a failed nudge. Offline shows no fake linking action. Existing D-245 code-required Queue/Impact navigation and menu/sign-out behavior remain intact.
6. Merge current main's frame/header fixes, including automated issue fixes, before landing. A shared filename is not an output dependency or permission to replace a holder's work.

## Red-first proof and done

Test actual frame entry at `/explore`, `/explore/:slug`, `/jobs` and `/wall`: eligible-only prompt; no prompt/read off; existing linked/ordinary/signed-out users unchanged; one sheet across navigation; Not now once per source session; account switch clears dismissal; Add uses the real sheet and preserves return/query/job; completion removes prompt without changing identity; error/offline can continue; referrer step-up/menu/sign-out and small-phone header controls stay reachable.

Run dedicated nudge/frame tests, affected shell/discovery controls and `pnpm check` once after the coherent change. Token audit/build/required CI remain mandatory. Open and inspect the actual 1280/390 surface and 320x568 keyboard/touch states, including restore-focus and preserved deep links; sanitized captures only. Commit/push `feat(referrer): offer continuity before Find without blocking search`; update this one-line Status and the MOBILE remaining-work link. Protected auto-merge, switch remains off. Real personal-login linking must exist before this child lands; never ship a placeholder settings link or reopen completed MOBILE rows.

## Dependency evidence and resume requirements

The UI dependency landed as [PR #1826](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1826) (merge `aae050e48`, 18 Dec 2026): `client/src/hooks/useReferrerContinuity.ts`, `client/src/components/continuity/PersonalLoginSheet.tsx`, `useInvalidateReferrerContinuity` and the safe-return/fragment handling are on main. This child now consumes them directly: the nudge reads only the server continuity state through the hook (`REFERRER_CONTINUITY_ENABLED` still false), reuses the real sheet, passes the invalidation callback after a commit, and mounts once on both existing discovery frames without stubs or a placeholder settings link.

## Status

D-057-referrer-continuity.find: in progress — GPT-6.1 Sol · 2599 — 2026-12-01 — `agent/queue/d057-continuity-find` — awaiting the UI hook/sheet, session invalidation and safe-return interface.
D-057-referrer-continuity.find: build-ahead current — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · e37e — 2026-12-18 — takeover of GPT-6.1 Sol · 2599; merged origin/main `506413e1a` in `407d10fa2` (clean, no conflicts); UI hook/sheet and real personal-login linking still absent on main (PR #1826 open); docs-only draft kept current, switch off, no source implementation, browser or live proof.
D-057-referrer-continuity.find: done — cbaa2c35a — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · e37e — 2026-12-18 — `agent/queue/d057-continuity-find` — inline `ReferrerFindNudge` behind `REFERRER_CONTINUITY_ENABLED=false`, server-state-only eligibility (`personalLogin: absent` with current employment or referrer history), real `PersonalLoginSheet` reuse with invalidation on commit, session-local per-user dismissal cleared on sign-out/account switch, retryable check failure and quiet offline state; mounted once by `GoalAppShell` on `/explore`, `/explore/:slug`, `/companies/:domain` and by `DiscoveryFrame` on `/jobs` and `/wall`; 11 nudge + 8 shell + 3 discovery tests and boundary pin pass, `pnpm check`/token audit/build clean with the switch off, 23 local 1280/390/320 browser captures in `design/goal-ui/captures/d057-continuity/find/`; required CI, landing and release remain.
