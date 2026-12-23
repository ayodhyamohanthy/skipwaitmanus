# REFER-settings-gate: /settings Notifications renders referrer alert controls for a code_required session and their saves fail with the step-up message and no code field

| Field | Value |
|---|---|
| Task / tier | `REFER-settings-gate` / Tier 2 |
| Lane / branch | `refer-settings-gate` / `agent/queue/refer-settings-gate` |
| Packet | `docs/plans/REFER-settings-gate.md` |
| Checked | main `46bd87961`, D-950 |
| Depends on | none |

## Why

`/settings?section=notifications` renders the referrer's alert controls through a work-email
verdict that cannot see the in-session step-up state:

- **`client/src/pages/goal/settings/NotificationsSection.tsx:39,59-69`** reads
  `useCompanyAccess(getToken)` and shows the `Referrer alerts` section (the
  `Email when a new referral request arrives` switch in `NewAskEmailRow` at `:19-36` and
  `SlackAlerts` at `:67`) whenever `hasVerifiedWorkEmail(access.data)` is true.
- **`client/src/components/settings/settingsQueries.ts:6-8`** calls `fetchCompanyAccess` from
  `client/src/components/settings/settingsApi.ts:112-114`, which returns only
  `{ verifiedCompanyAccess, workEmailDomain }` and **drops `codeRequired`**. The server sends
  `codeRequired: body.verifiedCompanyAccess && !sessionPasses` for a verified referrer whose
  session has no work-email code session or fresh step-up proof
  (`server/privateReferralRoutes.ts:1354`). `hasVerifiedWorkEmail`
  (`client/src/components/settings/settingsApi.ts:118` → `isVerifiedReferrer`,
  `shared/referrerAccess.ts:69`) is therefore true for a `code_required` session, and the
  section and its controls render.
- Both referrer actions inside that section are behind the D-057 session gate
  (`server/referrerSessionGate.ts`), which refuses with
  `403 workEmailCodeRequiredBody()` = `{ error: "Confirm your work email with a code to
  continue.", code: "work_email_code_required" }` (`:270-292`, `shared/referrerStepUp.ts:25-26`):
  - **`PUT /api/referrer-preferences`** is in `REFERRER_ACTION_ROUTES` at
    `server/referrerSessionGate.ts:123` (the `GET` at `server/profileRoutes.ts:112-120` is not
    gated). The switch loads, and clicking it calls `saveReferrerPreferences`
    (`NotificationsSection.tsx:23` → `client/src/components/referrer-home/referrerData.ts:135-144,170-172`),
    which throws a `ReferrerApiError` carrying the step-up sentence; `NewAskEmailRow` shows only
    the generic `"We could not save that. Try again."` (`:33`) with no code field and no step-up.
  - **`GET/PUT/DELETE /api/referrer/slack-webhook`** are in `REFERRER_ACTION_ROUTES` at
    `server/referrerSessionGate.ts:88-90` (handlers `server/privateReferralRoutes.ts:537-566`).
    `SlackAlerts` (`client/src/pages/goal/settings/slackAlerts.tsx:14`) fetches the status on
    mount; for a `code_required` session the 403 makes `fetchSlackStatus`
    (`client/src/components/settings/settingsApi.ts:146-148`, `readReply` `:104-110`) throw the
    step-up sentence, and `:41` renders it as the `GoalErrorState` title
    (`"Confirm your work email with a code to continue."`) with
    `"Nothing was changed. Check your connection and try again."` and a `Try again` button that can
    never succeed — no code field and no step-up.

What a person hits today: a verified referrer signed in through a personal login (D-057) or a
stale work-email password/passkey session (D-494/D-408) opens Settings → Notifications, sees the
referrer alert controls, turns off the new-request email or tries to connect Slack, and either
gets the generic `"We could not save that. Try again."` or sees the step-up sentence as an error
title with a dead `Try again`. The in-place `GoalWorkEmailStepUp` that `/queue`, `/referrer-home`,
`/referrer/impact`, `/post-opportunity`, `/inbox`, `/conversation/:id`,
`/referrer/find-candidates`, `/referrer/wall-link` and `/referrer-setup` show never appears.

- **Tests:** `client/src/pages/settings.slackTriage.test.tsx:34-79` stubs only a verified access
  payload (`verifiedCompanyAccess`/`workEmailDomain`) and never covers a `code_required` session;
  `client/src/pages/settingsGoal.test.tsx:177-205` (notifications) and `:352-362` (access check
  error) do the same. No test covers the Notifications referrer step-up.

No open row or pull request covers it: `REFER-wall-link-gate` (D-935) is `/referrer/wall-link`;
`DRIVE-referrer-gate` and `REFER-setup-gate` (D-936) are the drive pages and `/referrer-setup`;
`REFER-company-verify-link` (D-940) is the company pages and demand lines;
`REFER-find-candidates-gate` (D-933) is `/referrer/find-candidates`; `REFER-conversation-stepup`
(D-923) is `/conversation/:id`; `REFER-inbox-home-stepup` (D-901) is `/inbox` and `/referrer-home`
(board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/settings/NotificationsSection.tsx`**:
  - import `useReferrerAccess` from `@/hooks/useReferrerAccess` and `GoalWorkEmailStepUp` from
    `@/components/goal/GoalWorkEmailStepUp`; drop the `useCompanyAccess` and
    `hasVerifiedWorkEmail` imports once no longer used.
  - read `const access = useReferrerAccess();` and render the referrer-alerts part by
    `access.status`:
    - `checking` → `<Section title="Referrer alerts">` with a status line
      (`role="status"`, e.g. "Checking your work email…") and no switch, Slack form or referrer
      fetch;
    - `error` → the existing `Section title="Referrer alerts"` + `GoalErrorState`
      ("We could not check your work email.", body "Your referrer alert settings stay hidden
      until the check works. Nothing was changed.", retry uses `access.retry` /
      `access.retrying`);
    - `code_required` → `<Section title="Referrer alerts"><GoalWorkEmailStepUp
      access={access.access} /></Section>` (no `NewAskEmailRow`, no `SlackAlerts`, so no
      `/api/referrer-preferences` or `/api/referrer/slack-webhook` fetch runs before the code
      confirms; after it confirms, the existing `referrerAccessKey` invalidation re-reads the
      verdict and the controls open in place);
    - `unverified` or `signed-out` → render nothing (unchanged: the section is hidden for
      accounts without a verified work email);
    - `verified` → the existing hint sentence, `NewAskEmailRow` and `SlackAlerts` unchanged.
  - keep "How we reach you", push, alert channels, the Open Alerts next step and all copy
    unchanged; keep one page h1 (the section headings stay h2-h4).
- **`client/src/components/settings/settingsQueries.ts`**: update the `useCompanyAccess` comment
  to say only Account uses it (no behaviour change).
- **`client/src/pages/settings.slackTriage.test.tsx`**: mock `@/hooks/useReferrerAccess` with a
  mutable status defaulting to `verified`; add red-first tests:
  - `code_required` → renders the step-up ("Confirm you still work at Acme with a code to your
    work email."), no email switch, no Slack webhook input/form, and no fetch to
    `/api/referrer-preferences` or `/api/referrer/slack-webhook`;
  - `checking` → shows a status line and no switch/Slack form, and no referrer fetches;
  - `error` → shows "We could not check your work email." with a `Try again` that calls
    `access.retry`, and no switch/Slack form;
  - `unverified` → the Referrer alerts section stays hidden and no referrer fetch runs;
  - `verified` → the existing Slack connect/disconnect and email-switch tests stay green.
  - update any existing test that reached Notifications through the old settings access fetch
    (`client/src/pages/settingsGoal.test.tsx:177-205,352-362`) to the new hook while keeping its
    intent (the `access` error case now goes through `useReferrerAccess`'s error status).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1294-REFER-settings-gate.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The session gate and every server
rule stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person on desktop or phone:** a `code_required` referrer gets the in-place
  work-email code step-up in Settings → Notifications, and the email and Slack controls open after
  the code confirms; a verified referrer sees today's controls; a seeker or unverified account
  sees no Referrer alerts section (unchanged).
- **Truth:** no control is offered whose save can only fail with a step-up sentence, and no
  `Try again` can never succeed.
- **Keyboard and screen reader:** `GoalWorkEmailStepUp` and the existing `GoalErrorState`,
  `Section` and status primitives/labels; headings stay under the page h1.
- **Failure stays honest:** the access error is retryable; the switch and Slack error handling
  stay.
- **No new cost or risk:** one client gate; no referrer fetches for refused accounts.

## Acceptance

- Red-first `client/src/pages/settings.slackTriage.test.tsx`; affected settings suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, a `code_required` session on `/settings?section=notifications` at 1280 and 390
  sees the step-up; a verified referrer toggles the email switch and connects Slack; a signed-in
  unverified account sees no Referrer alerts section.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `46bd87961`):
  `client/src/pages/goal/settings/NotificationsSection.tsx:8-10,19-36,39,59-69`;
  `client/src/pages/goal/settings/slackAlerts.tsx:13-14,32,40-41`;
  `client/src/components/settings/settingsQueries.ts:6-8`;
  `client/src/components/settings/settingsApi.ts:96-118,146-157`;
  `client/src/components/referrer-home/referrerData.ts:112-144,147-172`;
  `server/referrerSessionGate.ts:88-90,123,270-292`;
  `server/profileRoutes.ts:112-120,132`;
  `server/privateReferralRoutes.ts:537-566,1354`;
  `shared/referrerAccess.ts:69`; `shared/referrerStepUp.ts:25-26`;
  `client/src/pages/settings.slackTriage.test.tsx:34-79`;
  `client/src/pages/settingsGoal.test.tsx:177-205,352-362`.
- D-057, D-245, D-494, D-408, D-901, D-919, D-923, D-933, D-935, D-936, D-940, D-153, D-437,
  D-434, D-200, D-085.

## Status

- REFER-settings-gate: built — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 0e27 — 2026-12-21 — branch agent/queue/refer-settings-gate; NotificationsSection gates Referrer alerts on useReferrerAccess (checking status, retryable error, code_required GoalWorkEmailStepUp, verified controls, unverified/signed-out hidden); red-first client/src/pages/settings.slackTriage.test.tsx and alertChannels.test.tsx updated to mock useReferrerAccess; focused 38/38 pass, pnpm check/design-token-audit/lint-deploy-migrations/check-deploy-triggers/build pass, full vitest 28,285 passed with 3 known macOS script-path failures and 2 server-route load flakes that pass alone; required CI and live check pending.
