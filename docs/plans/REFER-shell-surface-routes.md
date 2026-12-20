# REFER-shell-surface-routes: the shell's referrer-surface check misses /drives/new and /verified-history

| Field | Value |
|---|---|
| Task / tier | `REFER-shell-surface-routes` / Tier 2 |
| Lane / branch | `refer-shell-surface-routes` / `agent/queue/refer-shell-surface-routes` |
| Packet | `docs/plans/REFER-shell-surface-routes.md` |
| Checked | main `0b9d70002`, D-947 |
| Depends on | none |

## Why

`AppShell` decides whether the current route is a referrer surface with one regex
(`client/src/components/AppShell.tsx:24-26`):

```ts
const REFERRER_SURFACE = /^\/(queue|referrer(\/|-|$)|verify|post-opportunity)/;
```

`onReferrerSurface` (`:49`) then drives three things:

- the signed-out header **Sign in** link (`:67`): `onReferrerSurface ? referrerSignInHref() : "/sign-in"`;
- `referralCountLinked={!onReferrerSurface}` (`:88`), which makes `GoalShell` hide the seeker
  allowance pill on referrer surfaces (`client/src/components/goal/GoalShell.tsx:189-190`) and keeps
  it unlinked from `/plans` (D-222);
- `useShellClaimOfferSlots({ onReferrerSurface })` (`:50-55`), which suppresses the seeker
  early-bird claim offer and its `/api/credits/summary?role=job_seeker` +
  `/api/chargebee/banded/offer` reads on referrer surfaces (D-055;
  `client/src/components/goal/GoalClaimOfferButton.tsx:248-274`, `shared/earlyBirdOffer.ts:9`).

Two live referrer routes were added after that regex and are wrapped in `AppShell` at the route
level, but are not in it:

- **`/drives/new`** (`client/src/App.tsx:316-318`, `GoalCreateDrive`): the drive composer. Its own
  signed-out gate sends the visitor to `referrerSignInHref("/drives/new")`
  (`client/src/pages/goal/drives/GoalCreateDrive.tsx:218-228`), but the shell header's **Sign in**
  goes to `/sign-in` (the seeker sign-in page) because `onReferrerSurface` is false. A signed-in
  verified referrer also sees the seeker allowance pill linked to `/plans` and the shell may mount
  the seeker early-bird claim offer and fetch the seeker endpoints.
- **`/verified-history`** (`client/src/App.tsx:295-297`, `GoalVerifiedHistory`): the person's
  private verified work history, linked from `/referrer-home`
  (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:328-331`). Its own signed-out gate
  sends the visitor to `referrerSignInHref("/verified-history")`
  (`client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:122-128`), but the shell header's
  **Sign in** goes to `/sign-in`, and the same allowance/claim-offer drift applies.

`GoalAppShell` carries a second copy of the same predicate
(`client/src/components/goal/GoalAppShell.tsx:28`:
`/^\/(referrer(?:\/|-|$)|verify(?:\/|$)|post-opportunity(?:\/|$))/`) which also misses the two
routes; sharing one helper stops the two shells drifting again.

`/drive/:driveSlug` is a public drive page for seekers as well as teammates (its co-host CTA is
referrer-only, `GoalReferralDrive.tsx:143-165`), and `/invite` has a seeker `request` mode beside
its referrer `invite` mode (`GoalInvite.tsx:1-6`), so both stay shared surfaces and are not added.
`/email-review/:linkToken` renders its own `GoalFrame`, not `AppShell`.

No open row or pull request covers the missing routes: `REFER-surface-signin-intent` (D-721) fixed
the signed-out menu to read `onReferrerSurface` and the Find-candidates gate, but kept the same
regex; `DRIVE-referrer-gate` (D-936, open PR #4117) gates the drive pages' own access states;
`ENTRY-live-pages` (D-891) added the entry links; `JOURNEY-ref-allowance-pill` (D-467) added the
allowance rule for the routes then listed (board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/lib/referrerSignIn.ts`**: export
  `isReferrerSurfacePath(path: string): boolean` matching `/queue`, `/referrer`, `/referrer-*`,
  `/referrer/*`, `/verify`, `/post-opportunity`, `/drives/new` and `/verified-history` (pathname
  only; keep `referrerSignInHref` unchanged).
- **`client/src/components/AppShell.tsx`**: replace the local `REFERRER_SURFACE` regex with
  `isReferrerSurfacePath(path)` (import from `@/lib/referrerSignIn`); keep the signed-out menu,
  `referralCountLinked`, `useShellClaimOfferSlots` and the D-222/D-055/D-057 comments unchanged.
- **`client/src/components/goal/GoalAppShell.tsx`**: replace the inline regex with
  `isReferrerSurfacePath(path)` (keeping `referrerSurface || ...`).
- **`client/src/lib/referrerSignIn.test.ts`** (new, red first): `isReferrerSurfacePath` is true for
  `/queue`, `/referrer`, `/referrer-home`, `/referrer-setup`, `/referrer/impact`,
  `/referrer/find-candidates`, `/referrer/wall-link`, `/verify`, `/post-opportunity`, `/drives/new`
  and `/verified-history`, and false for `/requests`, `/explore`, `/drive/acme-2026`, `/invite`,
  `/inbox`, `/conversation/12`, `/plans` and `/referral-proof`.
- **`client/src/components/appShell.test.tsx`** (red first): add `/drives/new` and
  `/verified-history` to the referrer route lists — the signed-out **Sign in** href
  (`:126-139`), the hidden allowance pill (`:87-95`, `:104-115`) and the D-467 referrer routes
  (`:196-211`, including no `/plans` link and no purchase words in the banner); keep the seeker
  `/requests` assertions.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1296-REFER-shell-surface-routes.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone:** on `/drives/new` and `/verified-history` the shell's
  **Sign in** opens the work-email sign-in (not the seeker sign-in), and no seeker allowance pill
  or early-bird purchase offer appears.
- **Truth:** the shell's referrer-surface rule matches every live referrer route, from one shared
  helper, so the two shells cannot disagree.
- **Seeker surfaces unchanged:** `/requests`, `/explore`, `/drive/:slug`, `/invite`, `/inbox`,
  `/conversation/:id`, `/plans` and `/referral-proof` keep the seeker sign-in link and allowance.
- **Failure stays honest:** no new fetch or state; the existing loading/error states are untouched.
- **No new cost or risk:** one pure path predicate and its callers.

## Acceptance

- Red-first `client/src/lib/referrerSignIn.test.ts` and `client/src/components/appShell.test.tsx`;
  affected shell/referrer suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, signed-out `/drives/new` and `/verified-history` show the shell **Sign in** link to
  `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`, and a signed-in verified referrer sees no
  seeker allowance pill or early-bird claim offer on either page.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `0b9d70002`):
  `client/src/components/AppShell.tsx:24-26,49-55,67,88`;
  `client/src/components/goal/GoalAppShell.tsx:28`;
  `client/src/components/goal/GoalShell.tsx:56-95,189-190`;
  `client/src/components/goal/GoalClaimOfferButton.tsx:248-274`;
  `shared/earlyBirdOffer.ts:9`;
  `client/src/App.tsx:295-297,316-318`;
  `client/src/pages/goal/drives/GoalCreateDrive.tsx:218-228`;
  `client/src/pages/goal/drives/GoalReferralDrive.tsx:143-165`;
  `client/src/pages/goal/verified-history/GoalVerifiedHistory.tsx:122-128`;
  `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:328-331`;
  `client/src/pages/goal/invite/GoalInvite.tsx:1-6`;
  `client/src/components/appShell.test.tsx:87-95,104-115,126-139,196-211`.
- D-030, D-055, D-222, D-467, D-721, D-437, D-434, D-200, D-085.

## Status

- REFER-shell-surface-routes: done — dbd4801b0 — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-21 — branch agent/queue/refer-shell-surface-routes. Added `isReferrerSurfacePath` in `client/src/lib/referrerSignIn.ts` (queue, referrer, referrer-*, referrer/*, verify, post-opportunity, drives/new, verified-history; drive/:slug and invite stay shared) and used it in `AppShell.tsx` and `GoalAppShell.tsx`; red-first `client/src/lib/referrerSignIn.test.ts` (21 tests) and `appShell.test.tsx` (`/drives/new` and `/verified-history` added to the signed-out Sign in, hidden allowance and D-467 lists); focused shell/referrer suites 165 pass; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` green; full vitest 28,277 passed with the 3 known macOS script failures and 3 parallel-env flakes that pass alone (`dmRoutes` 27, `seekerAgentReferralProof` 27, `seekerAgents` 28).
