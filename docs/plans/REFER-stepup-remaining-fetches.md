# REFER-stepup-remaining-fetches: three referrer surfaces still skip the in-session step-up signal on a 403 work_email_code_required

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9500.md) · `agent/queue/refer-stepup-remaining-fetches` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer whose 12-hour work-email step-up proof lapsed (or was superseded by a second tab) searches candidates on `/referrer/find-candidates`, reads their record on `/referrer/impact`, or sends an interview prep note on an accepted conversation. The server refuses with 403 `work_email_code_required`; the page shows only "Confirm your work email with a code to continue." and a Try again that fails again, never the `GoalWorkEmailStepUp` the page already renders from `access.status === "code_required"`.

## Evidence (28 Dec 2026, origin/main `122042635`; code read)

- **The gate and its refusal.** `server/referrerSessionGate.ts:237,313-319` refuses a referrer action with `workEmailCodeRequiredBody()` (`shared/referrerStepUp.ts:25-26`: `{ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }`) when the session has no fresh work-email proof (12 h TTL; a second tab's step-up supersedes the first tab's). `notifyWorkEmailCodeRequired()` (`client/src/lib/referrerStepUpApi.ts:22`) plus the `useReferrerAccess.ts:75` subscription invalidates `["referrer-access", account]`, so `useReferrerAccess()` returns `{ status: "code_required", access }` and the page renders `GoalWorkEmailStepUp`.
- **D-1361 fixed five fetches; these three remain.** `REFER-remaining-action-stepup` (D-1361, row 1638) added the signal to `capacitySettingsData.ts`, `settingsApi.ts`, `Handoff.tsx`, `FitPacket.tsx` and `GoalReferrerImpact.tsx`; `REFER-conversation-action-stepup` (D-1361) fixed `ReferralConversation.tsx`; `REFER-claimed-review-load-error` (D-1345) added it to `GoalReferrer.tsx` `companyFetch`. The three below have no `isWorkEmailCodeRequired`/`notifyWorkEmailCodeRequired` reference:
  - **`client/src/pages/goal/referrer/FindCandidates.tsx`** — raw `fetch` at `:121` (POST interest), `:243` (aggregate GET), `:257` (interests GET), `:274` (search GET), `:294` (load-more GET) and `:309` (withdraw POST); each parses with `readApiJson` and sets `error`/`interestsError` to the server sentence. `server/referrerSearchRoutes.ts:162-170` `authorizeReferrer` returns `403 workEmailCodeRequiredBody()` on every referrer-search route when `referrerSessionPasses` is false. The page already renders `GoalWorkEmailStepUp` when `access.status === "code_required"` (`FindCandidates.tsx:349-353`), but nothing raises the signal.
  - **`client/src/components/referrer-record/ReferrerRecordSections.tsx`** — raw `fetch` at `:54` (`GET /api/referrer/record`); `/api/referrer/record` is in `REFERRER_ACTION_ROUTES` (`server/referrerSessionGate.ts:104`), so the gate returns `403 work_email_code_required`; the component sets `error` to the server sentence and shows `GoalErrorState` with Try again (`:98-104`). It is rendered on `/referrer/impact` (`GoalReferrerImpact.tsx:137,173`), which already renders `GoalWorkEmailStepUp` when `access.status === "code_required"` (`GoalReferrerImpact.tsx:107`).
  - **`client/src/components/referrer/InsiderPrepNoteCard.tsx`** — raw `fetch` at `:45` (GET) and `:113` (POST); `server/insiderPrepNote.ts:141` returns `403 workEmailCodeRequiredBody()` on both. The POST branch at `:124` checks `response.status === 403 && details.code === "code_required"` and sets "Verify your work email again to send this note.", but the server's code is `work_email_code_required`, so the check never matches and the card shows the server sentence; the GET branch has no check at all. The card is rendered on an accepted conversation (`ReferrerConversation.tsx`), where `ReferralConversation.tsx:146` renders `GoalWorkEmailStepUp` when `access.status === "code_required"`.
- **Not covered** (28 Dec 2026, origin/main `122042635`; `docs/decisions/`, `docs/plans/rows/` and open pull requests checked): `REFER-remaining-action-stepup` (D-1361) names only the five fetches above; `REFER-conversation-action-stepup` (D-1361) owns `ReferralConversation.tsx`; `REFER-claimed-review-load-error` (D-1345) owns `GoalReferrer.tsx`; `REFER-find-candidates-gate` (D-1345) is the verify gate; `REFER-journey-touch-targets` (D-1350) is target sizes; no row, packet, decision or open pull request names these three files for the step-up signal.

## What to build (`owns`)

`client/src/pages/goal/referrer/FindCandidates.tsx`, `client/src/pages/goal/referrer/findCandidates.test.tsx`, `client/src/components/referrer-record/ReferrerRecordSections.tsx`, `client/src/components/referrer-record/ReferrerRecordSections.test.tsx`, `client/src/components/referrer/InsiderPrepNoteCard.tsx`, `client/src/components/referrer/insiderPrepNoteCard.test.tsx`, this packet and its row file.

- In each raw fetch, after `readApiJson` and before the `!response.ok` error branch, add `if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();` (imported from `@/lib/referrerStepUpApi`): all six fetches in `FindCandidates.tsx` (send, aggregate, interests, search, load-more, withdraw), the record load in `ReferrerRecordSections.tsx`, and the GET and POST in `InsiderPrepNoteCard.tsx`; in `InsiderPrepNoteCard.tsx:124` also replace the never-matching `details.code === "code_required"` check with the shared `isWorkEmailCodeRequired(response.status, details)` (or remove it in favour of the shared signal), keeping the existing message and error states as today.
- Keep every thrown message, error state, retry control and the page's existing `GoalWorkEmailStepUp` rendering unchanged; a non-step-up refusal keeps today's sentence.
- Red-first tests: `client/src/pages/goal/referrer/findCandidates.test.tsx` (a search or send answering 403 `work_email_code_required` raises the signal / flips `useReferrerAccess` to `code_required` and renders the step-up; a non-step-up 403 keeps the sentence), `client/src/components/referrer-record/ReferrerRecordSections.test.tsx` (a 403 `work_email_code_required` record read raises the signal; a 500 keeps the error and Try again), `client/src/components/referrer/insiderPrepNoteCard.test.tsx` (GET and POST 403 `work_email_code_required` raise the signal; the existing send/read cases stay green).
- **No change to** the server, API shape, schema, migration, route, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the page's alert says "Confirm your work email with a code to continue." and the page now offers the code step-up in place; no copy changes.
- **Any entry path and account:** `/referrer/find-candidates` (search, send, withdraw), `/referrer/impact` (record), accepted `/conversation/:id` (prep note GET/POST), desktop and phone; a non-step-up refusal keeps today's sentence.
- **Accessibility and phone rules:** the existing `GoalWorkEmailStepUp` and controls are unchanged; no new control.
- **Failure stays honest:** a failed read still shows its error and Try again; a step-up refusal flips to the existing step-up.

## Acceptance

- Red-first tests fail before the change (the signal is not raised / the step-up does not render) and pass after; affected suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the three test files, `pnpm build` and required CI on the exact head pass (D-082).
- After deploy: on `/referrer/find-candidates`, `/referrer/impact` and an accepted conversation, a 403 `work_email_code_required` refusal shows the in-session work-email step-up in place and the same page reopens after the code confirms.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `122042635`: `client/src/pages/goal/referrer/FindCandidates.tsx:121,243,257,274,294,309,349-353`; `client/src/components/referrer-record/ReferrerRecordSections.tsx:54-55,98-104`; `client/src/components/referrer/InsiderPrepNoteCard.tsx:45-49,113-129`; `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:107,137,173`; `client/src/pages/ReferralConversation.tsx:146`; `client/src/lib/referrerStepUpApi.ts:22`; `client/src/hooks/useReferrerAccess.ts:75`; `server/referrerSearchRoutes.ts:162-170`; `server/insiderPrepNote.ts:141`; `server/referrerSessionGate.ts:104,237,313-319`; `shared/referrerStepUp.ts:25-26`.
- Decisions and packets: D-9500, D-1361, D-923, D-901, D-1345, D-057, D-245, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-stepup-remaining-fetches: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · c6fa — 2026-12-28 — branch agent/queue/refer-stepup-remaining-fetches
