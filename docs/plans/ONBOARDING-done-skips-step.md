# ONBOARDING-done-skips-step: /onboarding says "Done skips it" but Done keeps the same unfinished step open

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9800.md) · `agent/queue/onboarding-done-skips-step` · no dependencies. Implementation needs a separate assignment.

**Human:** On `/onboarding`, a seeker with their roles chosen reaches the "Add your resume" step. The page says **"No resume yet? Done skips it. You can add it before your first referral request."** They press the primary **Done** button with no resume uploaded — and the same "Add your resume" editor stays on screen, as if Done were broken. The only way out is **Skip for now**, which removes the whole "Your next step" block (heading, editor and both buttons) and leaves only the checklist.

## Evidence (28 Dec 2026, origin/main `a99662ea5`; jsdom probe on the real `ProfileSetup`; code read)

- **The page.** `/onboarding` routes to `ProfileSetup`, which renders `GoalOnboarding`. `readiness(state)` (`client/src/components/onboarding/onboardingState.ts:36-44`) lists five checklist items in order: Search goal (always `done: true`), Target roles, Resume, Work links, Location & authorization.
- **State.** `GoalOnboarding.tsx:147-150`: `const firstOpen = items.findIndex(item => !item.done); const active = focus ?? firstOpen; const ready = firstOpen === -1 && focus === null;`. `editors` (`:164-229`) renders each step by index.
- **Controls.** `GoalOnboarding.tsx:246-253`: `<GoalButton variant="primary" onClick={() => setFocus(null)}>Done</GoalButton>` (`:250`) and `<button … onClick={() => setFocus(READY_CHECKLIST_SKIP)}>Skip for now</button>` (`:251`; `READY_CHECKLIST_SKIP = -2` at `:268`).
- **The sentence.** `GoalOnboarding.tsx:202`: `No resume yet? Done skips it. You can add it before your first referral request.` (pinned by `client/src/pages/onboardingGoal.test.tsx:123`).
- **Why Done does not skip.** Pressing Done while the active item is unfinished sets `focus = null`; `active = focus ?? firstOpen` (`:149`) then resolves to `firstOpen`, the **same** unfinished item (Resume is index 2 once Target roles is answered). Only an item whose `done` is true moves `firstOpen` forward.
- **The probe** (28 Dec 2026, vitest jsdom on the real `client/src/pages/ProfileSetup`; `@/_core/auth` mocked signed in; `GET /api/profile/setup` → `{...emptyOnboarding(), roles: ["Software Engineer"]}`):
  - the page showed "Add your resume" and "No resume yet? Done skips it…"; after clicking the "Done" button it still showed "Add your resume" and did not show "Show your work" (the next unfinished item, index 3);
  - on a fresh mount, clicking "Skip for now" removed the whole "Your next step" block — its heading, the "Add your resume" editor, and the "Done" and "Skip for now" buttons — while "The full checklist" remained.
- **Existing tests.** `onboardingGoal.test.tsx:61-69` clicks Done only after choosing a role (so `firstOpen` already moved); `:123` pins the sentence only. No test clicks Done on an unfinished item.
- **Why it matters.** `/onboarding` is the first-run page every seeker sees and Done is its one black commit (`GoalOnboarding.tsx:250`). On the resume step — where a seeker is most likely to have nothing to upload yet — the page promises Done skips it, yet Done leaves the same editor on screen and looks dead; the only escape hides the page's whole next-step block and the primary button with it (D-153, D-437).
- **Not covered** (28 Dec 2026, origin/main `a99662ea5`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): rows touching `GoalOnboarding.tsx` are `0409` (D-180-referral-words, done), `0888` (QA-onboarding-a11y, done), `0905` (AUTOFILL-ui, done), `1273` (AGENT-ACT-resume-upload, done), `1554` (AGENT-ACT-resume-autofill, done), `1566` (A11Y-appshell-one-main, done), `1664` (ONBOARDING-signin-answers-lost, done), `1720` (SEEKER-onboarding-settings-targets, done — the Skip for now 44px phone target) and `5500` (COPY-onboarding-ask-words, done — wording only). None names the Done/Skip state machine, and no open pull request touches `GoalOnboarding.tsx` or `onboardingGoal.test.tsx`.

## What to build (`owns`)

`client/src/pages/goal/onboarding/GoalOnboarding.tsx`, `client/src/pages/onboardingGoal.test.tsx`, this packet and its row file.

- In `GoalOnboarding.tsx`, make **Done** advance past the current step: from the active item, Done opens the next unfinished item after it (for example from "Add your resume" to "Show your work", then the next unfinished item), and when no unfinished item follows, the ready section shows ("You are ready to ask." with "Find a referrer" and "Set alerts"). Clicking a checklist row must still open that item's editor; a fresh load still opens the first unfinished item. "Skip for now" (`:251`) and its 44px phone target (`max-gdesk:min-h-11`) stay unchanged.
- Red-first tests in `client/src/pages/onboardingGoal.test.tsx`: signed in with roles `["Software Engineer"]` and no resume, on "Add your resume", click "Done" → "Show your work" appears (fails before: still "Add your resume"); from the last unfinished item, clicking Done shows "You are ready to ask."; a checklist row still opens its editor; the existing onboarding cases stay green.
- **Not in scope:** no change to `/onboarding` copy (the "Done skips it" sentence becomes true), data, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** "Done skips it" is true: pressing Done leaves the current unfinished step and shows the next item (or the ready section).
- **Any seeker, any device, any entry path:** `/onboarding` at 390 and 1280, signed in and signed out (signed out, Done on the resume step needs no upload and moves on too), with resumes and without.
- **Accessibility and phone rules:** Done keeps its label, role and primary style; every existing 44px target (including "Skip for now") is unchanged; the editor's heading and fields keep their current roles.
- **Empty, error, offline:** unchanged; no new request or state is added beyond the step cursor.

## Acceptance

- Red-first pins in `client/src/pages/onboardingGoal.test.tsx` fail before (Done on the unfinished resume step leaves "Add your resume" on screen) and pass after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/onboardingGoal.test.tsx` and required CI on the exact head pass (D-082).
- Local fixture probe at 390 and 1280: signed in with roles done and no resume, `/onboarding` shows "Add your resume"; clicking Done shows "Show your work"; clicking Done on the last unfinished item shows "You are ready to ask."; a checklist row still opens its editor.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change; no copy change.

## Sources

- jsdom probe 28 Dec 2026 on the real `ProfileSetup` at main `a99662ea5`: signed in, `GET /api/profile/setup` → `{...emptyOnboarding(), roles: ["Software Engineer"]}`; after Done `{"hasResume":true,"hasShowWork":false}`; after Skip for now `{"hasResume":false,"hasNextStepHeading":false,"hasDone":false,"hasChecklist":true}`.
- Code on main `a99662ea5`: `client/src/pages/goal/onboarding/GoalOnboarding.tsx:147-150,164-229,246-253,268`; `client/src/components/onboarding/onboardingState.ts:36-44`; `client/src/pages/onboardingGoal.test.tsx:61-69,123`.
- Related rows and decisions: D-153, D-437, D-430, D-434, D-200, D-085, D-515.

## Status

- ONBOARDING-done-skips-step: registered — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 391f — 2026-12-28 — branch docs/ceo-review-onboarding-done-skips-step-20261228
- ONBOARDING-done-skips-step: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 6c3d — 2026-12-28 — branch agent/queue/onboarding-done-skips-step — Done advances past the active step to the next unfinished item or the ready section (`advance` + `READY_SECTION`; `edit()` pins the step being edited); red-first tests in `onboardingGoal.test.tsx` (3 failed before, 17/17 + 13/13 profileSetup pass); `pnpm check`, `design-token-audit`, `lint-deploy-migrations`, `check-deploy-triggers`, `pnpm build` pass; 390/1280 probe OK; [PR #6703](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/6703) open, landing held by red live release (D-212)
- ONBOARDING-done-skips-step: done — 7ef01f84d — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · c6b2 — 2026-12-29 — verification re-sync (D-986) of PR #6703 (18 checks success, 2 skipped; merged `7ef01f84d`): merged code in `client/src/pages/goal/onboarding/GoalOnboarding.tsx` makes Done call `advance()` (the next unfinished item after `active`, else `READY_SECTION`; `ready = focus === READY_SECTION || (firstOpen === -1 && focus === null)`; `edit()` pins the step being edited), with 3 red-first cases added to `client/src/pages/onboardingGoal.test.tsx`; merged-tree vitest `onboardingGoal.test.tsx` 17/17 pass; local Vite+Playwright fixture probe (mocked auth.me + `/api/profile/setup`, roles `["Software Engineer"]`, no resume) at 390x844 and 1280x900: initial "Add your resume", Done → "Show your work", the Resume checklist row → "Add your resume", Done → "Show your work" → Done → "Where can you work?" → Done → "You are ready to ask." with Find a referrer → /explore and Set alerts → /alerts, and Skip for now hides the whole "Your next step" block while keeping "The full checklist"; 0 horizontal overflow at both sizes; diff touches only `GoalOnboarding.tsx`, `onboardingGoal.test.tsx` and this packet (no server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change); live web/API at verification still `faba2b379` (built 19:53Z, predates the merge; a signed-out live probe still shows the old Done behaviour) — deploy catch-up will carry it, and the packet's acceptance is the local fixture probe and exact-head CI, both passed.
