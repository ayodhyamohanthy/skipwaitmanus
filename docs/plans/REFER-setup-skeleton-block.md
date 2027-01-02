# REFER-setup-skeleton-block: the referrer's /referrer-setup wizard waits for the optional /api/profile/me profile read, so a slow or hung read leaves roles and capacity unreachable behind the loading skeleton (D-437, D-153)

**Row:** `REFER-setup-skeleton-block` · Tier 2 · lane `refer-setup-skeleton-block` · branch `agent/queue/refer-setup-skeleton-block` · decision D-4024 · registered 3 Jan 2027 by CEO review (D-085, D-515 stand-in — referrer journey: sign-in, review, accept on desktop and phone).

**In one line:** `GoalReferrerSetup`'s `fetchSetup` (`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:35-40`) awaits one `Promise.all` over `fetchReferrerPreferences` and the optional `fetchProfileHandle` (`/api/profile/me`, `client/src/components/referrer-home/referrerData.ts:113-115,261-263`), and neither `getJson` nor `getOptional` has a timeout, so a pending profile read keeps `setup.isPending` true and the page stays on its loading skeleton — the wizard never opens.

## Evidence (3 Jan 2027; origin/main `09bff72660`; live QA artifacts, code read and a local probe)

- **The gate.** `GoalReferrerSetup.tsx:35-40`:
  `const access = await fetchCompanyAccess(getToken); if (!access.verified) return { access, preferences: null, handle: null }; const [preferences, handle] = await Promise.all([fetchReferrerPreferences(getToken), fetchProfileHandle(getToken)]);`
  The setup query (`:215`) runs only when `referrerAccess.status === "verified"`; while `setup.isPending` the page renders the `GoalNextStep` "We are checking your verified work email and saved referral preferences." with an "Open referrer home" link and a 3-row skeleton (`:298-305`), so no roles, capacity or notification controls render.
- **The optional read in the blocking `Promise.all`.** `fetchProfileHandle` (`referrerData.ts:261-263`) is `profileHandleOf(await getOptional("/api/profile/me", getToken, handleSchema))`; `getOptional` (`:113-115`) catches a rejected read but awaits it, and `getJson` (`client/src/components/referrer-home/referrerApi.ts:62`) calls `fetch` with no timeout. A `/api/profile/me` request that never answers holds `Promise.all` forever; React Query's `retry: 1` never runs because the promise is still pending.
- **What the handle is used for.** Only the Ready step's "Share my profile" link (`GoalReferrerSetup.tsx:183`): `profileHandle ? /p/<handle> : /profile?focus=handle`. Nothing in the wizard's steps depends on it, and the null-handle fallback already exists.
- **Live QA, run 53284523439** (artifact `live-qa-5b2cb6eabff9c4207d8f6b41eb8bf94524052576`, 2 Jan 2027 11:03-11:06 UTC): `summary.json` records `referrer /referrer-setup` `preferenceState: "loading"` at 1280 and 390 and `"wizard"` at 320 (`preferenceStateOf`, `scripts/live-qa-signed-in.mjs`); the job log shows `/referrer-setup @1280` 11:03:20.31 → 11:03:30.76 (10.44 s) and `@390` 11:04:41.55 → 11:04:51.87 (10.31 s), both the 10 s `waitForLoadState("networkidle")` timeout, while `@320` 11:05:48.67 → 11:05:55.42 (6.75 s) reached the wizard; no fails, findings, 4xx/5xx or console errors were recorded for the route. Runs 53330029165 and 53336057970 show `pref= wizard` at all three widths (a normal pass).
- **Local probe.** Vite dev server on `127.0.0.1:5199`, routed APIs: `/api/trpc/auth.me` → `{result:{data:{json:{id:7,email:"referrer@example.com",name:"Demo Referrer"}}}` (batch array), `/api/company-referrals/access` → verified `acme.com`/`Acme`, `/api/referrer-preferences` → a valid preferences payload with empty areas, `/api/company-referrals/inbox?scope=new` → `{requests:[]}`, `/api/profile/me` → `{profile:{handle:null,workEmailVerifiedAt:null,referralCapacity:null}}` in run 1 and left pending in run 2. Six seconds after navigating to `/referrer-setup`: run 1 `loading: false, wizard: true` ("Which roles can you judge?" present); run 2 `loading: true, wizard: false` (the loading skeleton text present, nothing else pending).
- **Not covered** (3 Jan 2027, origin/main `09bff72660`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): open PR #8313 `REFER-queue-skeleton-block` covers the same class only on `/queue` (`client/src/pages/MyCompanyInbox.tsx` and its test) and names the rest out of scope; open rows and PRs `REFER-access-net`, `REFER-otp-landing-repeat`, `REFER-queue-network-copy` and `REFER-stepup-band` cover other turns of the journey; no row, packet, decision or open PR names the `/referrer-setup` loading gate, `fetchSetup`'s `Promise.all`, or a hung `/api/profile/me` blocking the wizard.

## What to build (`owns`)

- **`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`** — make the wizard depend only on the access verdict and `fetchReferrerPreferences`: `fetchSetup` no longer awaits `fetchProfileHandle` inside the required `Promise.all` (return `handle: null`, or drop it from `SetupData`), and the optional profile handle is read in its own non-blocking query (`useQuery`, `retry: false`, no gate on `setup.isPending`) so a pending or failed `/api/profile/me` never holds the wizard. When the handle resolves, the Ready step's "Share my profile" link still goes to `/p/<handle>`; while it is pending or failed, the existing `/profile?focus=handle` fallback stays. Keep the existing loading, error/retry, step-up, waiting-count and signed-out states unchanged; reuse the existing copy.
- **Red-first `client/src/pages/goal/referrer-home/goalReferrerSetup.test.tsx`**: (a) `/api/profile/me` returns a never-resolving promise while `/api/company-referrals/access` and `/api/referrer-preferences` answer → the wizard heading "Which roles can you judge?" renders (fails on origin/main `09bff72660`, passes after); (b) with preferences on the Ready step: a resolved handle renders the `/p/<handle>` link and a pending or failed `/api/profile/me` keeps `/profile?focus=handle`; (c) the existing access-gate, waiting-count and ready-step tests stay green.
- **`docs/plans/REFER-setup-skeleton-block.md`** (this packet) and its row file `docs/plans/rows/202701030015-REFER-setup-skeleton-block.json`.

**Not in scope:** the server routes and their timeout policies, `referrerData.ts`'s other reads, `useReferrerAccess`, the queue (`REFER-queue-skeleton-block`), the bonus panel, wall picks, copy, prices, plans, checkout, money, login rule, identity, privacy, legal text, routes, APIs, schemas, migrations, switches, environment keys, dependencies or ranking order.

## Red-first test (fails before the change)

With `/api/profile/me` never resolving and access + preferences answered, `GoalReferrerSetup` today stays on the loading skeleton (`setup.isPending`) and never renders "Which roles can you judge?"; the new test asserting the wizard heading in that state fails before and passes after. The existing `goalReferrerSetup.test.tsx` suite stays green.

## 10/10 precheck (D-437)

- **Truth (D-153):** the wizard opens as soon as the required reads answer; a pending or failed optional handle read never invents a value — the Ready step keeps its existing `/profile?focus=handle` link until a real handle arrives.
- **Any referrer, desktop and phone:** same layout and steps at 1280, 390 and 320; the handle only refines one link on the Ready step.
- **Privacy (D-019(e)):** same owner-scoped reads, no new request, field or storage.
- **Empty, error, offline:** a failed preferences read still shows the existing setup error with Try again; a failed or hanging profile read leaves the wizard usable; the signed-out and step-up gates are unchanged.
- **Owner boundary:** no owner decision is required.

## Acceptance

- Red-first test fails on origin/main `09bff72660` and passes after; focused `goalReferrerSetup.test.tsx` and neighbouring referrer-home suites stay green; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release: `/referrer-setup` as the demo referrer renders the wizard ("Setup progress") at 1280/390/320 with `/api/profile/me` slow or failing, and the live QA `/referrer-setup` captures read `pref= wizard`.
- No change to the server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## Sources

- Decision: [D-4024](../decisions/D-4024.md) (CEO review, D-085, D-515 stand-in — referrer journey: sign-in, review, accept).
- Code on origin/main `09bff72660`: `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:35-40,183,215,298-305`; `client/src/components/referrer-home/referrerData.ts:113-115,258-263`; `client/src/components/referrer-home/referrerApi.ts:62`.
- Live QA: run 53284523439 (`summary.json`, job log 11:03:20-11:05:55 UTC); runs 53330029165, 53336057970.
- Probe: Vite dev server `127.0.0.1:5199`, mocked `/api/*`, two scenarios (profile answered vs profile pending).
- Related: open PR #8313 (`REFER-queue-skeleton-block`).

## Status

- REFER-setup-skeleton-block: todo — registered by CEO review (D-085, D-515 stand-in, referrer journey focus), 3 Jan 2027, origin/main `09bff72660`, row file `docs/plans/rows/202701030015-REFER-setup-skeleton-block.json`.
