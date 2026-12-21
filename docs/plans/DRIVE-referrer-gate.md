# DRIVE-referrer-gate: the referral-drive pages have no referrer access gate, the composer shows raw error codes, and the co-host CTA never enrolls a colleague

| Field | Value |
|---|---|
| Task / tier | `DRIVE-referrer-gate` / Tier 2 |
| Lane / branch | `drive-referrer-gate` / `agent/queue/drive-referrer-gate` |
| Packet | `docs/plans/DRIVE-referrer-gate.md` |
| Checked | main `79e7e98f6`, D-936 |
| Depends on | none |

## Why

Referral drives are live (`REFERRAL_DRIVES_ENABLED = true`, `shared/referralDrives.ts:6`). The
backend gates every write on a verified work email and a passing work-email-code session
(`server/referralDrivesRoutes.ts:145-177,199-225,266-287`), and the two client pages do not read
that verdict:

- **`/drives/new` (`client/src/pages/goal/drives/GoalCreateDrive.tsx`)** reads only `useAuth`
  (`:57`) and gates only on `!isLoaded` and `!isSignedIn` (`:159-176`). Every signed-in account
  falls through to the composer. On publish (`:116-135`):
  - an unverified account gets `403 { error: "verify_work_email" }`
    (`server/referralDrivesRoutes.ts:155`), and `serverError` (`:46-50`) returns `body.error`
    verbatim, so `setError(serverError(body) ?? …)` (`:129`) renders the raw machine code
    `verify_work_email` in the alert (`:240`);
  - a `code_required` session (D-057 personal-login session, or a D-494/D-408 session whose
    work-email proof is stale) gets `403 workEmailCodeRequiredBody()`
    (`server/referralDrivesRoutes.ts:172`; `shared/referrerStepUp.ts:25-26`), whose message
    "Confirm your work email with a code to continue." is shown in the alert (`:240`) with no code
    field and no step-up;
  - `rate_limited`, `invalid_input` and `operation_conflict` are also shown as raw codes
    (`server/referralDrivesRoutes.ts:29-36`).
- **`/drive/:slug` (`client/src/pages/goal/drives/GoalReferralDrive.tsx`)** renders the co-host CTA
  as a plain link to the standalone work-email sign-in for every visitor
  (`:219-221`, `referrerSignInHref(\`/drive/${drive.slug}\`)`):
  - a signed-out colleague signs in and returns to the same page, which shows the same link again;
  - a signed-in verified referrer is sent to `/sign-in` (the page has no signed-in redirect) and
    returns to the same link;
  - a signed-in unverified account is sent to the standalone work-email sign-in instead of
    `/verify` (the D-919 class);
  - a `code_required` session is sent to the sign-in instead of the in-session step-up.
  Nothing in `client/src` calls `POST /api/drives/co-host` (`server/referralDrivesRoutes.ts:266-287`,
  `server/referralDrivesStore.ts:326-361`), so the colleague co-host enrollment the backend built
  has no UI path at all.
- **Tests:** `client/src/pages/goal/drives/referralDrives.test.tsx` pins the co-host link to
  `referrerSignInHref` (`:103-104`) and mocks the publish refusal with a plain sentence
  (`:208-212`), so neither the raw code nor the missing gate is covered.

What a person hits today: a signed-in unverified account that opens `/drives/new` (by URL or a
shared link) fills the composer and sees `verify_work_email`; a `code_required` referrer who opens
it from the account menu, the wall or referrer home fills it and sees the step-up sentence with no
code field; a colleague who clicks "Co-host this drive" signs in and lands back on the same link
with no enrollment.

No open row or pull request covers it: `REFER-wall-link-gate` (D-935) is `/referrer/wall-link`;
`REFER-find-candidates-gate` (D-933) is `/referrer/find-candidates`; `REFER-conversation-stepup`
(D-923) is `/conversation/:id`; `REFER-inbox-home-stepup` (D-901) is `/inbox` and `/referrer-home`;
`DRIVE-ui` built the pages and `DRIVE-backend` built the co-host route (board and open PRs checked
21 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/drives/GoalCreateDrive.tsx`**:
  - import `useReferrerAccess` and `GoalWorkEmailStepUp`; in the signed-in page read the verdict and
    gate before the composer:
    - `checking` → the page header and `GoalSkeletonRows` (no form);
    - `error` → the page header and `GoalErrorState` with `access.retry` (no form);
    - `code_required` → the page header and `<GoalWorkEmailStepUp access={access.access} />` (no
      form; after the code confirms, the existing `referrerAccessKey` invalidation re-reads the
      verdict and the composer opens in place);
    - `unverified` → the page header and a verify card with "Verify your work email" linking to
      `/verify` (no form, never `referrerSignInHref` for a signed-in person);
    - `verified` → the existing composer.
  - keep the signed-out gate (`referrerSignInHref("/drives/new")`) and the success state unchanged.
  - map the server's machine error codes to plain copy in `serverError`/the 403 branch instead of
    rendering the raw code: `verify_work_email` → "Verify your work email before publishing a
    drive." with a link to `/verify`; `work_email_code_required` → the step-up message (the gate
    already prevents this state, keep the fallback plain); `rate_limited` → "Too many tries. Wait a
    minute and try again."; `invalid_input` → "Check the drive details and try again.";
    `operation_conflict` → "This drive was already published. Reload the page to see it.";
    `temporarily_unavailable` → "We couldn't publish this drive. Try again."; `sign_in_required` →
    the existing sign-in sentence.
- **`client/src/pages/goal/drives/GoalReferralDrive.tsx`**:
  - import `useReferrerAccess` and `GoalWorkEmailStepUp`; read the verdict in the co-host section
    (`:219-222`) and render:
    - `signed-out` → the existing `referrerSignInHref(\`/drive/${drive.slug}\`)` link;
    - `checking` → a short "Checking your work email…" status line (no link);
    - `error` → a retryable line with `access.retry`;
    - `code_required` → `<GoalWorkEmailStepUp access={access.access} />`;
    - `unverified` → "Verify your work email" linking to `/verify`;
    - `verified` → a "Co-host this drive" button that POSTs `{ slug: drive.slug }` to
      `/api/drives/co-host` with the same-origin credentials and JSON content type, shows
      "You're a co-host of this drive." on `200`/`201` (`coHostReceiptSchema`), and shows plain
      errors on failure (`company_employee_required` → "Only verified employees at {companyName}
      can co-host this drive."; `verify_work_email` → the verify card; `work_email_code_required` →
      the step-up; `rate_limited` → "Too many tries. Wait a minute and try again."; otherwise "We
      couldn't add you as a co-host. Try again."). Keep the button disabled while the request is in
      flight and keep the existing note that the verified mark is not an employer endorsement.
  - keep the public drive read, role request actions, ended/error/empty states and copy unchanged.
- **`client/src/pages/goal/drives/referralDrives.test.tsx`**: mock `@/hooks/useReferrerAccess`
  with a mutable status defaulting to `verified`; add red-first tests:
  - `/drives/new`: `code_required` shows the step-up and no composer; `unverified` shows "Verify
    your work email" linking to `/verify` and no composer; `checking` shows the loading state;
    `error` shows the retryable access error; a verified publish refusal with `{ error:
    "verify_work_email" }` renders the plain sentence, never the raw code; the existing signed-out
    and success tests stay green.
  - `/drive/:slug`: signed-out keeps `referrerSignInHref`; `unverified` shows the `/verify` link;
    `code_required` shows the step-up; `verified` shows the co-host button, POSTs
    `/api/drives/co-host` with `{ slug }` once, and renders the success line; a 403
    `company_employee_required` renders the plain sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1291-DRIVE-referrer-gate.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The session gate and every server rule
stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person on desktop or phone:** an unverified account gets one clear "Verify your
  work email" action to `/verify`; a personal-login referrer gets the in-place step-up; a verified
  referrer publishes a drive and co-hosts a colleague's drive in one tap; a signed-out colleague
  keeps the work-email sign-in link.
- **Truth:** no raw machine code is shown; the co-host button says what it did; the verified mark
  still says it is not an employer endorsement.
- **Keyboard and screen reader:** `GoalWorkEmailStepUp`, the verify card and the co-host button use
  the existing goal primitives and labels; the page keeps one h1.
- **Failure stays honest:** the access error is retryable; the co-host POST is idempotent on the
  server (`already: true` on replay) and the button disables while in flight; the composer's own
  error/offline states stay.
- **No new cost or risk:** one client gate and one existing backend call; no fetch for refused
  accounts.

## Acceptance

- Red-first `client/src/pages/goal/drives/referralDrives.test.tsx`; affected drive suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, a signed-in unverified account on `/drives/new` at 1280 and 390 sees "Verify your
  work email" → `/verify`; a `code_required` session sees the step-up; a verified referrer
  publishes; on `/drive/:slug` a verified colleague at the same company co-hosts and sees the
  success line.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `79e7e98f6`):
  `client/src/pages/goal/drives/GoalCreateDrive.tsx:46-50,57,116-135,159-176,240`;
  `client/src/pages/goal/drives/GoalReferralDrive.tsx:219-222`;
  `client/src/pages/goal/drives/referralDrives.test.tsx:103-104,208-212`;
  `server/referralDrivesRoutes.ts:29-36,145-177,199-225,266-287`;
  `server/referralDrivesStore.ts:326-361`; `shared/referralDrives.ts:6,67-68`;
  `shared/referrerStepUp.ts:25-26`.
- D-177, D-476, D-568, D-057, D-245, D-494, D-408, D-919, D-935, D-153, D-437, D-434, D-200, D-085.

## Status

- DRIVE-referrer-gate: done — a6d997042 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · b1cb — 2026-12-21 — branch agent/queue/drive-referrer-gate. Evidence — DRIVE-referrer-gate — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · b1cb — 2026-12-21. Branch agent/queue/drive-referrer-gate @ a6d997042, merged with origin/main 2e4e7ed60. Red first: 12 failing in client/src/pages/goal/drives/referralDrives.test.tsx before the fix. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 28,197 passed / 70 skipped / 7 failures (3 known macOS script flakes + 4 parallel flakes that pass 55/55 alone) · build 0. Left out / follow-ups: none. Live signed-in journeys pending deploy.
