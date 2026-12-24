# REFER-setup-gate: /referrer-setup has no referrer access gate — a code_required session sees the setup wizard and its save fails with the step-up message and no code field

| Field | Value |
|---|---|
| Task / tier | `REFER-setup-gate` / Tier 2 |
| Lane / branch | `refer-setup-gate` / `agent/queue/refer-setup-gate` |
| Packet | `docs/plans/REFER-setup-gate.md` |
| Checked | main `79e7e98f6`, D-936 |
| Depends on | none |

## Why

`/referrer-setup` is the referrer's roles, capacity and notification settings page, linked from
referrer home when capacity is full, the queue is paused or preferences are unset
(`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:239-246,284`). Every other referrer
surface gates on the server's referrer verdict (`useReferrerAccess`) and renders the in-portal
`/verify` enrollment for an unverified account and `GoalWorkEmailStepUp` for a `code_required`
session (D-057, D-245): `/queue`, `/referrer-home`, `/referrer/impact`, `/post-opportunity`,
`/inbox`, `/conversation/:id`, `/referrer/find-candidates` (D-923, D-933). `/referrer-setup` does
not:

- `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:173` reads only `useAuth`; it imports
  neither `useReferrerAccess` nor `GoalWorkEmailStepUp` (`:1-20`).
- `fetchSetup` (`:31-42`) calls `fetchCompanyAccess` — which returns `verified: true` with
  `codeRequired: true` for a `code_required` session (`server/privateReferralRoutes.ts:1354`,
  `shared/referrerAccess.ts:69`, `client/src/components/referrer-home/referrerData.ts:159`) — and
  `fetchReferrerPreferences`, whose `GET /api/referrer-preferences` is not gated
  (`server/profileRoutes.ts:112-120`; only the `PUT` is in
  `server/referrerSessionGate.ts:123`). So `data.access.verified` is true and the wizard renders
  (`:217-230`).
- Saving calls `saveReferrerPreferences` (`:92`) → `PUT /api/referrer-preferences`, which the
  session gate refuses with `403 workEmailCodeRequiredBody()`
  (`server/referrerSessionGate.ts:123,270-291`; `shared/referrerStepUp.ts:25-26`). The page shows
  the refusal as an alert (`:145`): "Confirm your work email with a code to continue." — with no
  code field and no step-up.
- When preferences are unset, `!data?.access.verified || !data.preferences` (`:217`) shows
  "Verify work email" → `/verify` (`:219-222`), the enrollment page, instead of the in-session
  step-up.
- No test covers `GoalReferrerSetup`'s access states (`client/src/pages/goal/referrer-home/` has
  no `GoalReferrerSetup` test; `client/src/components/appShell.test.tsx:196` only lists the route).

What a referrer hits today: a verified referrer signed in through a personal login (D-057) or a
stale work-email password/passkey session (D-494/D-408) opens `/referrer-setup` from referrer home,
changes a preference and clicks Finish, and sees "Confirm your work email with a code to continue."
with no code field; a new referrer in the same session sees "Verify work email" → `/verify`
instead of the in-place step-up.

No open row or pull request covers it: `REFER-wall-link-gate` (D-935) is `/referrer/wall-link`;
`REFER-find-candidates-gate` (D-933) is `/referrer/find-candidates`; `REFER-conversation-stepup`
(D-923) is `/conversation/:id`; `REFER-inbox-home-stepup` (D-901) is `/inbox` and `/referrer-home`
(board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx`**:
  - import `useReferrerAccess` and `GoalWorkEmailStepUp`; in the signed-in page read the verdict
    and gate before the setup query/wizard:
    - `checking` → the page intro and `GoalSkeletonRows` (no setup fetch);
    - `error` → the page intro and `GoalErrorState` with `access.retry` (no setup fetch);
    - `code_required` → the page intro and `<GoalWorkEmailStepUp access={access.access} />` (no
      setup fetch; after the code confirms, the existing `referrerAccessKey` invalidation re-reads
      the verdict and the setup page opens in place);
    - `unverified` → the page intro and a verify card with "Verify your work email" linking to
      `/verify` (no setup fetch, never `referrerSignInHref` for a signed-in person);
    - `verified` → the existing setup query, wizard, bonus panel and wall picks.
  - keep the signed-out gate (`referrerSignInHref("/referrer-setup")`), the wizard steps, the
    save error alert and the copy unchanged.
- **`client/src/pages/goal/referrer-home/goalReferrerSetup.test.tsx`** (new): mock
  `@/hooks/useReferrerAccess` with a mutable status defaulting to `verified` and `@/_core/auth`;
  add red-first tests: `code_required` shows the step-up and no wizard and fetches no setup route;
  `unverified` shows "Verify your work email" linking to `/verify` and fetches no setup route;
  `checking` shows the loading state; `error` shows the retryable access error; the existing
  verified wizard and signed-out tests stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1291-REFER-setup-gate.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The session gate and every server rule
stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person on desktop or phone:** an unverified account gets one clear "Verify your
  work email" action to `/verify`; a personal-login referrer gets the in-place step-up; a verified
  referrer sees the setup wizard unchanged.
- **Truth:** the page no longer shows a wizard whose Finish button can only fail with the step-up
  sentence.
- **Keyboard and screen reader:** `GoalWorkEmailStepUp` and the verify card use the existing goal
  primitives and labels; the page keeps one h1.
- **Failure stays honest:** the access error is retryable; the wizard's own save error/offline
  states stay.
- **No new cost or risk:** one client gate; no fetch for refused accounts.

## Acceptance

- Red-first `client/src/pages/goal/referrer-home/goalReferrerSetup.test.tsx`; affected referrer
  suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, a `code_required` session on `/referrer-setup` at 1280 and 390 sees the step-up;
  a signed-in unverified account sees "Verify your work email" → `/verify`; a verified referrer
  sees the wizard.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `79e7e98f6`):
  `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:1-20,31-42,92,145,173-178,182-190,217-230`;
  `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:239-246,284`;
  `client/src/components/referrer-home/referrerData.ts:147-169`;
  `server/profileRoutes.ts:112-120`; `server/referrerSessionGate.ts:123,270-291`;
  `server/privateReferralRoutes.ts:1354`; `shared/referrerAccess.ts:69`;
  `shared/referrerStepUp.ts:25-26`; `client/src/components/appShell.test.tsx:196`.
- D-057, D-245, D-494, D-408, D-901, D-919, D-923, D-933, D-935, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-setup-gate: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · a5b4 — 2026-12-21 — branch agent/queue/refer-setup-gate. `GoalReferrerSetup.tsx` gates the signed-in page on `useReferrerAccess` before the setup query (`checking` goal next-step + skeleton, `error` retryable `GoalErrorState`, `code_required` `GoalWorkEmailStepUp`, `unverified` "Verify work email" → `/verify`, only `verified` fetches setup and renders the wizard/bonus/wall picks; signed-out gate unchanged); red-first `goalReferrerSetup.test.tsx` 6 pass; setup/referrer/shell suites 108 pass; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` green on main `a114c1e28`; full vitest 28,222 passed with the 3 known macOS temp-path script failures and 2 load flakes that pass alone; PR opened.
