# REFER-find-candidates-gate: /referrer/find-candidates has no verified or in-session work-email gate

| Field | Value |
|---|---|
| Task / tier | `REFER-find-candidates-gate` / Tier 2 |
| Lane / branch | `refer-find-candidates-gate` / `agent/queue/refer-find-candidates-gate` |
| Packet | `docs/plans/REFER-find-candidates-gate.md` |
| Checked | main `7894b050c`, D-933 |
| Depends on | none |

## Why

`/referrer/find-candidates` is the verified referrer's candidate-search page (D-460, D-475). Every
other referrer surface gates on the server's referrer verdict (`useReferrerAccess`) and renders the
in-portal `/verify` enrollment for an unverified account and `GoalWorkEmailStepUp` for a
`code_required` personal-login session (D-057, D-245): the queue, referrer home, setup, `/referrer`
desk, impact page, inbox and conversation. `FindCandidates` does neither:

- `client/src/pages/goal/referrer/FindCandidates.tsx:1-20` — imports neither `useReferrerAccess` nor
  `GoalWorkEmailStepUp`; it only reads `useAuth`.
- `client/src/pages/goal/referrer/FindCandidates.tsx:302-310` — the only gates are `!isLoaded` and
  `!signedIn`; every signed-in account falls through to the search page at `:312-318`, and the
  aggregate/candidates/interests effects (`:216-266`) run for every signed-in account.
- `server/referrerSearchRoutes.ts:162-172` — `authorizeReferrer` answers 403
  `{ error: "Verify your work email to see candidates." }` when the account has no verified work
  email, and 403 `workEmailCodeRequiredBody()` when `referrerSessionPasses` is false (a personal-login
  session without a fresh work-email proof, D-057).
- `client/src/pages/goal/referrer/FindCandidates.tsx:252-255` — the candidates fetch puts that 403
  message into `error`; the page renders `GoalErrorState` "We couldn’t load candidates" with a
  "Try again" button that repeats the same 403, and `loadInterests` (`:232-242`) shows the same
  refusal in "Interests you sent". There is no verify action and no step-up.
- Compare `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:95-115` (signed-out gate,
  `code_required` → `GoalWorkEmailStepUp`, unverified → "Verify your work email" → `/verify`) and
  `docs/plans/REFER-inbox-home-stepup.md` (D-901), which fixed `/inbox` and `/referrer-home` but not
  this page.
- `client/src/pages/goal/referrer/findCandidates.test.tsx:1-30` mocks only `@/_core/auth`; it has no
  `useReferrerAccess` mock and no unverified or `code_required` test.

What a referrer hits: a signed-in account without a verified work email opens
`/referrer/find-candidates` (linked from the referrer home's "Find candidates" entry only when the
server says the viewer can search, but reachable by URL or a stale link) and sees the full search
form and a "We couldn’t load candidates" error with a "Try again" button that can never succeed; a
verified referrer signed in through a personal login (D-057) sees the same dead-end error instead of
the in-session work-email step-up that `/queue`, `/referrer` and `/referrer/impact` show.

No open row or pull request covers it: `REFER-inbox-home-stepup` (D-901) is `/inbox` and
`/referrer-home`; `REFER-conversation-stepup` (open PR #4077, D-923) is `/conversation/:id`;
`REFER-surface-signin-intent` (D-721) is the signed-out sign-in destination; `RSEARCH-referrer-ui`
(D-460) is the search page itself; `ENTRY-wall-link` (D-928) is the wall-link entry (board and open
PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/referrer/FindCandidates.tsx`**: import `useReferrerAccess` and
  `GoalWorkEmailStepUp`; in `SignedInFindCandidates` read the verdict and gate before the search
  page:
  - `checking` → the page heading and `GoalSkeletonRows` (no search fetch).
  - `error` → the page heading and `GoalErrorState` with `access.retry` (no search fetch).
  - `code_required` → the page heading and `<GoalWorkEmailStepUp access={access.access} />` (no
    search fetch; after the code confirms, the existing `referrerAccessKey` invalidation re-reads
    the verdict and the search page opens in place).
  - `unverified` → the page heading and a verify card with "Verify your work email" linking to
    `/verify` (no search fetch, never `referrerSignInHref` for a signed-in person).
  - `verified` → the existing search page, with the aggregate/candidates/interests effects enabled
    only when verified.
  Keep the signed-out gate (`referrerSignInHref("/referrer/find-candidates")`), the switch-off
  `null` return, the filters, cards, interests and copy unchanged.
- **`client/src/pages/goal/referrer/findCandidates.test.tsx`**: mock `@/hooks/useReferrerAccess`
  with a mutable status defaulting to `verified`; add red-first tests: `code_required` shows the
  step-up and no "We couldn’t load candidates"/"Try again" and fetches no search route;
  `unverified` shows "Verify your work email" linking to `/verify` and fetches no search route;
  `checking` shows the loading state; `error` shows the retryable access error; the existing
  verified and signed-out tests stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1289-REFER-find-candidates-gate.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The session gate and every server rule
stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person on desktop or phone:** an unverified account gets one clear "Verify your
  work email" action to `/verify`; a personal-login referrer gets the in-place step-up; a verified
  referrer sees the search page unchanged.
- **Truth:** the page no longer shows a search form and a retry that can never succeed for accounts
  the server refuses.
- **Keyboard and screen reader:** `GoalWorkEmailStepUp` and the verify card use the existing goal
  primitives and labels; the heading stays one h1.
- **Failure stays honest:** the access error is retryable; the search page's own error/offline
  states stay as they are.
- **No new cost or risk:** one client gate; no fetch for refused accounts.

## Acceptance

- Red-first `client/src/pages/goal/referrer/findCandidates.test.tsx`; affected referrer suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, a signed-in unverified account on `/referrer/find-candidates` at 1280 and 390 sees
  "Verify your work email" → `/verify`; a `code_required` session sees the step-up; a verified
  referrer sees the search page.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `7894b050c`):
  `client/src/pages/goal/referrer/FindCandidates.tsx:1-20,195-266,302-318`;
  `server/referrerSearchRoutes.ts:162-172`;
  `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:95-115`;
  `client/src/pages/goal/referrer/findCandidates.test.tsx:1-30`;
  `docs/plans/REFER-inbox-home-stepup.md` (D-901).
- D-460, D-475, D-057, D-245, D-721, D-901, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-find-candidates-gate: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-21 — branch agent/queue/refer-find-candidates-gate
