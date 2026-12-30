# ONBOARDING-signin-answers-lost: signed-out `/onboarding` answers are lost on sign-in although the page says "Sign in to keep these answers"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1424.md) · `agent/queue/onboarding-signin-answers-lost` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-out seeker opens `/onboarding` (from a link or the Profile setup prompt) and answers the checklist — search goal, up to three target roles, experience level, work links, current city, countries and work authorization. The header line says **"Not saved yet. Sign in to keep these answers."** When the resume step asks them to sign in to upload (or they tap the shell header **Sign in**), they go to `/sign-in?returnTo=%2Fonboarding`, sign in, and come back to `/onboarding` with **none** of it: the page mounts from `emptyOnboarding()` and shows the account's saved (default) setup. They re-enter everything they just typed, and the line that promised to keep it was wrong.

## Evidence (28 Dec 2026, main `7b3bc14c3`; code read)

- **The page states the promise and holds the state in memory only.** `client/src/pages/goal/onboarding/GoalOnboarding.tsx:21-22` — `const { isSignedIn, getToken, openSignIn } = useAuth(); const [{ state, revision }, setDraft] = useState(() => ({ state: emptyOnboarding(), revision: 0 }))`. Signed out, the status line at `:136` reads "Not saved yet. Sign in to keep these answers." The module comment it relies on says the opposite: `client/src/components/onboarding/onboardingState.ts:6` — "Signed-out visitors keep answers in memory only."
- **Every signed-out edit is memory-only.** `edit()` (`GoalOnboarding.tsx:94-98`) calls `setDraft`; `patch`, `toggleRole`, `toggleLink` and every editor go through it (`:99-143`). There is no `localStorage`/`sessionStorage` write in `client/src/pages/goal/onboarding/` or `client/src/components/onboarding/`. The signed-in save effect (`:66-92`) returns early while `!isSignedIn || !loadedRef.current`, so nothing is PATCHed for a signed-out visitor.
- **Signing in is a full page navigation back to the same path.** The signed-out resume button is `<GoalButton variant="outline" onClick={() => openSignIn()}>Sign in to upload</GoalButton>` (`GoalOnboarding.tsx:180`); `openSignIn` sets `window.location.href = signInPagePath(options?.returnTo ?? window.location.href, window.location.origin)` (`client/src/_core/auth.tsx:99-104`), building `/sign-in?returnTo=%2Fonboarding`. The `/onboarding` route is wrapped in `<AppShell><ProfileSetup /></AppShell>` (`client/src/App.tsx:232-234`) whose header Sign in is `signInRedirectTarget(window.location)` (`client/src/components/AppShell.tsx:64`) — the identical `returnTo`, the identical full load. After sign-in, `seekerSignInReturnTo` returns the safe, non-auth, non-premium `/onboarding` path (`client/src/pages/goal/sign-in/seekerReturnTo.ts:15-22`; `shared/authReturnTo.ts:33-50`).
- **What returns is empty.** The new `/onboarding` document mounts from `emptyOnboarding()` (`GoalOnboarding.tsx:22`), then the signed-in effect reads `GET /api/profile/setup` (`:44-63`) and `setDraft({ state: saved, revision: savedRevisionRef.current })` (`:56`); for a new account `saved` is the default `DEFAULT_SEEKER_SETUP` (`shared/seekerSetup.ts:47`; `onboardingState.ts:23-25`). Every goal, role, level, work link, city, country, remote and work-authorization answer typed before sign-in is gone; for a returning account its saved setup replaces the typed edits in the same way.
- **The existing test does not cover the round trip.** `client/src/pages/onboardingGoal.test.tsx:91-103` only asserts the "Not saved yet" text and that `openSignIn` was called; it never remounts signed-in or checks an answer survives.
- **Not covered** (28 Dec 2026, main `7b3bc14c3`; `docs/plans/rows/` 1,678 files and open pull requests checked): `QA-onboarding-a11y` (done) is the checklist-row label and the Skip target; `A11Y-appshell-one-main` (done) is the nested `<main>`; the sign-in draft-preservation precedents — `askPrefill` (`ASK-composer-remount-link-loss`), `PLANS-claim-signin-return` (D-776), `ALERTS-save-signin-return` (D-922) — cover `/ask`, `/plans` and `/explore` searches, never `/onboarding`. No row, packet, decision or open pull request names onboarding answers lost across sign-in, and no open pull request touches `GoalOnboarding.tsx` or `onboardingState.ts`.

## What to build (`owns`)

`client/src/pages/goal/onboarding/GoalOnboarding.tsx`, `client/src/components/onboarding/onboardingState.ts`, `client/src/pages/onboardingGoal.test.tsx`, this packet and its row file.

- **`client/src/components/onboarding/onboardingState.ts`**
  - Add a small signed-out draft helper next to `emptyOnboarding()`: a device-storage key (for example `skipwait-onboarding-draft`), a one-hour TTL like `client/src/lib/askPrefill.ts` (`ASK_PREFILL_TTL_MS`), `save`/`read`/`clear`, and validation on read with the shared setup shapes (`seekerSetupPatchSchema` and the orchestrator's constant-candidate fields — import from `@shared/seekerSetup`, never duplicate types). Storage access and JSON parse are guarded so a blocked store or corrupt value returns `null`, never throws. The draft never contains a resume (upload requires sign-in; `resume: null`).
  - Serialise the same fields the PATCH sends: `goal`, `roles`, `level`, `links`, `city`, `countries`, `remote`, `visa` (`toSetupPatch(state)` minus `resumeAttachmentId`).
- **`client/src/pages/goal/onboarding/GoalOnboarding.tsx`**
  - While signed out, write the draft on every `edit()` (`:94-98`) — one small call, including inside `patch`/`toggleRole`/`toggleLink` by virtue of going through `edit()` — so the typed answers survive the full-page round trip through either the page's "Sign in to upload" button or the AppShell header Sign in.
  - On mount signed in, after `GET /api/profile/setup` resolves and no local edit has been made (`latestEditRef.current === savedRevisionRef.current`), apply a valid draft only to fields the saved setup still leaves at their defaults (empty `roles`/`links`/`city`/`countries`, default `goal`/`level`/`visa`, `remote` false) — never overwrite non-empty saved answers — then let the existing debounced effect (`:66-92`) PATCH the merged state and clear the draft once that PATCH succeeds. A malformed, expired or absent draft changes nothing; an account with saved answers keeps the server's state.
  - Keep unchanged: the signed-in save/retry flow, the "Not saved yet. Sign in to keep these answers." line (it becomes true), the resume upload path, the checklist editors, the ready state, and the existing signed-out warning test (`onboardingGoal.test.tsx:91-103`).
- **Red-first tests (`client/src/pages/onboardingGoal.test.tsx`)**
  - Signed-out: pick a role (`Software Engineer`), a level, a link and a city, then remount with `isSignedIn = true` and `GET /api/profile/setup` answering the default empty setup → the page shows those answers and the PATCH body carries them (fails before: the draft is never written, the remount shows the empty defaults).
  - A signed-in account whose saved setup already has answers keeps them and does not take the draft.
  - No draft, an expired draft (`savedAt` older than the TTL) and a malformed draft leave today's behaviour (empty defaults, no throw).
  - Existing signed-out test (`:91-103`) and all current `onboardingGoal.test.tsx` cases stay green.
- **Not in scope:** no copy change required; no API, server, route, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the line "Sign in to keep these answers" becomes true — the answers the person typed are still there after sign-in and are saved by the existing account PATCH.
- **Any entry path and account:** `/onboarding` directly, from the page's "Sign in to upload" or the shell header Sign in; signed-out phone and desktop; a new account (empty saved setup) and a returning account (saved setup kept).
- **Empty, error and offline states:** blocked storage, corrupt or expired draft and a failed setup read behave exactly as today; a failed PATCH keeps today's "We could not save your answers. Try again." line.
- **Accessibility and phone rules:** no visual or target change; the restore is the same fields, same editors.

## Acceptance

- Red-first tests in `client/src/pages/onboardingGoal.test.tsx` (fail before: signed-out edits then a signed-in remount show empty defaults; the PATCH does not carry the typed answers).
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/onboardingGoal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390: signed out, `/onboarding` still shows the checklist and the "Not saved yet" line; after sign-in, the answers typed before sign-in are present and saved; a signed-in account with an existing setup is unchanged.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `7b3bc14c3`: `client/src/pages/goal/onboarding/GoalOnboarding.tsx:21-22,44-63,66-92,94-143,136,180`; `client/src/components/onboarding/onboardingState.ts:4-6,19-25`; `client/src/_core/auth.tsx:99-104`; `client/src/App.tsx:232-234`; `client/src/components/AppShell.tsx:64`; `client/src/pages/goal/sign-in/seekerReturnTo.ts:15-22`; `shared/authReturnTo.ts:33-50`; `shared/seekerSetup.ts:47`; `client/src/lib/askPrefill.ts` (TTL and validated device-storage precedent).
- Tests: `client/src/pages/onboardingGoal.test.tsx:91-103`.
- Packets and rows: `QA-onboarding-a11y` (done); `A11Y-appshell-one-main` (done); `ASK-composer-remount-link-loss`; `PLANS-claim-signin-return` (D-776); `ALERTS-save-signin-return` (D-922); D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ONBOARDING-signin-answers-lost: registered by CEO review (D-085, D-515 stand-in, seeker journey focus) on `docs/ceo-review-onboarding-signin-answers-20261228`; `todo`, no implementation yet.
- ONBOARDING-signin-answers-lost: done — DeepSeek V4.1 Flash 1214 · f665 — 2026-12-28 — branch agent/queue/onboarding-signin-answers-lost: `onboardingState.ts` adds a validated one-hour device draft (`skipwait-onboarding-draft`, `onboardingDraftSchema` picked from `seekerSetupPatchSchema`, never a resume) with save/read/clear/apply helpers; `GoalOnboarding.tsx` writes it on every signed-out `edit()`, and on signed-in mount after `GET /api/profile/setup` fills only fields still at `DEFAULT_SEEKER_SETUP` values from a valid draft (saved answers win; note `remote` default is `true` in `shared/seekerSetup.ts`, not false as the packet parenthetical said), lets the debounced PATCH save them and clears the draft on success. Red-first `onboardingGoal.test.tsx` 13/13 (failed before: no draft written), `profileSetup.test.tsx` 13/13; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI and live readback pending.
