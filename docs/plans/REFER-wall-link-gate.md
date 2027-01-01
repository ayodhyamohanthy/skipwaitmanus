# REFER-wall-link-gate: /referrer/wall-link treats checking, error and code_required sessions as unverified and sends them to /verify

| Field | Value |
|---|---|
| Task / tier | `REFER-wall-link-gate` / Tier 2 |
| Lane / branch | `refer-wall-link-gate` / `agent/queue/refer-wall-link-gate` |
| Packet | `docs/plans/REFER-wall-link-gate.md` |
| Checked | main `e901356f6`, D-935 |
| Depends on | none |

## Why

`/referrer/wall-link` is the verified referrer's opt-in public referrals link control (D-568 (3)(c),
(4)), routed at `client/src/App.tsx:239` and rendered inside `GoalAppShell`. Every other referrer
surface gates on the server's referrer verdict (`useReferrerAccess`) with distinct states:
`checking` shows loading, `error` shows a retryable access error, `code_required` shows the
in-session `GoalWorkEmailStepUp` (D-057, D-245), `unverified` shows the in-portal `/verify`
enrollment, and only `verified` renders the surface. `GoalWallLink` collapses all four non-verified
states into one branch:

- `client/src/pages/goal/wall-link/GoalWallLink.tsx:28-44` — `const access = useReferrerAccess();`
  and `const verified = access.status === "verified";`; the manage query is enabled only when
  `verified`.
- `client/src/pages/goal/wall-link/GoalWallLink.tsx:80-90` — after `!isLoaded` and `!isSignedIn`,
  the `!verified` branch (line 85-86) renders "Verify your work email to manage your public
  referrals link." with a link to `/verify` for `checking`, `error`, `unverified` and
  `code_required` alike.
- `client/src/hooks/useReferrerAccess.ts:17-23,47-55` — the verdict states are `checking`, `error`
  (with `retry`), `unverified`, `code_required` (verified but this personal-login session needs the
  in-session work-email proof) and `verified`.
- Compare `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:95-115` (signed-out gate,
  `code_required` → `GoalWorkEmailStepUp`, unverified → "Verify your work email" → `/verify`),
  `client/src/pages/goal/referrer/FindCandidates.tsx` (D-933, the same five states) and
  `docs/plans/REFER-inbox-home-stepup.md` (D-901).

What a referrer hits: a verified referrer signed in through a personal login (D-057) opens
`/referrer/wall-link` and is told "Verify your work email" with a link to `/verify` — the
add-work-email enrollment flow — instead of the in-session work-email step-up every other referrer
surface shows; while the verdict is still checking they see the same verify card instead of a
loading state, and when the verdict check fails they see the verify card instead of a retryable
error.

No open row or pull request covers it: `ENTRY-wall-link` (D-928, open PR #4068) adds the missing
in-app entry link to `/referrer/wall-link`; `REFER-verify-link-remaining` (D-919, landed) changed
the signed-in unverified link from the standalone sign-in to `/verify`; `REFER-inbox-home-stepup`
(D-901) is `/inbox` and `/referrer-home`; `REFER-conversation-stepup` (D-923, open PR #4077) is
`/conversation/:id`; `REFER-find-candidates-gate` (D-933, landed) is `/referrer/find-candidates`;
`REFER-impact-verify-link` (D-882) is `/referrer/impact` (board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/wall-link/GoalWallLink.tsx`**: import `GoalWorkEmailStepUp` and gate the
  signed-in page on `access.status` before the existing `!verified` branch:
  - `checking` → a loading status (`role="status"`, `GoalSkeletonRows`) with no verify card and no
    manage fetch.
  - `error` → a retryable `GoalErrorState` with `access.retry` (no verify card, no manage fetch).
  - `code_required` → `<GoalWorkEmailStepUp access={access.access} />` (no verify card, no manage
    fetch; after the code confirms, the existing `referrerAccessKey` invalidation re-reads the
    verdict and the page opens in place).
  - `unverified` → the existing "Verify your work email" card linking to `/verify`.
  - `verified` → the existing manage page unchanged.
  Keep the signed-out gate on `referrerSignInHref("/referrer/wall-link")`, the `GoalAppShell`
  frame, the heading, copy and every other state unchanged.
- **`client/src/pages/goal/wall-link/GoalWallLink.test.tsx`** (new, red first): mock
  `@/hooks/useReferrerAccess` and `@/_core/auth`; a `code_required` session sees the step-up
  ("Confirm you still work at Acme with a code to your work email.") and no "Verify your work
  email" link and no manage fetch; `checking` shows the loading state and no verify card; `error`
  shows the retryable access error and calls `retry`; `unverified` shows "Verify your work email"
  linking to `/verify`; a signed-out visitor keeps `referrerSignInHref("/referrer/wall-link")`; a
  verified referrer sees the manage page.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1290-REFER-wall-link-gate.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any signed-in referrer on desktop or phone:** a personal-login referrer gets the in-place
  work-email step-up; a checking verdict shows loading; a failed verdict check is retryable; an
  unverified account gets the `/verify` card; a verified referrer sees the manage page unchanged.
- **Truth:** the page no longer tells a verified referrer to verify their work email or shows a
  verify card while the verdict is unknown.
- **Keyboard and screen reader:** `GoalWorkEmailStepUp` and `GoalErrorState` use the existing goal
  primitives and labels; the heading stays one h1.
- **Failure stays honest:** the access error is retryable; the manage page's own error/offline
  states stay as they are.
- **No new cost or risk:** one client gate; no fetch for refused or unknown accounts.

## Acceptance

- Red-first `client/src/pages/goal/wall-link/GoalWallLink.test.tsx`; affected referrer suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, a `code_required` personal-login referrer on `/referrer/wall-link` at 1280 and 390
  sees the step-up; an unverified account sees "Verify your work email" → `/verify`; a verified
  referrer sees the manage page.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `e901356f6`):
  `client/src/pages/goal/wall-link/GoalWallLink.tsx:1-45,76-95`;
  `client/src/hooks/useReferrerAccess.ts:17-23,47-55`;
  `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:95-115`;
  `client/src/pages/goal/referrer/FindCandidates.tsx` (D-933);
  `docs/plans/REFER-inbox-home-stepup.md` (D-901);
  `docs/plans/REFER-verify-link-remaining.md` (D-919).
- D-568, D-057, D-245, D-901, D-919, D-928, D-933, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-wall-link-gate: in progress — DeepSeek V4.1 Flash 1214 · 22ff — 2026-12-21 — branch agent/queue/refer-wall-link-gate. `GoalWallLink.tsx` gates on `access.status` (`checking` loading, `error` retryable `GoalErrorState`, `code_required` `GoalWorkEmailStepUp`, `unverified` `/verify` card, `verified` manage page); red-first tests in `GoalWallLink.test.tsx` (6 pass); `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` green; full vitest 28,129 passed with the 3 known macOS temp-path script failures and 1 flaky test that passes in isolation; PR opened.
