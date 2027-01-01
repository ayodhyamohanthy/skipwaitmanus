# REFER-write-net: the shared referrer write (`sendJson`) and workspace settings helper (`authedJson`) show the browser's raw network error on a dropped save, pause or settings read

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zjvqthxxl8gnctumksp701f9k2m456fehte5q6n3tkouccy1xqwulnqujbjuvq3g5tppqmi73l246lxa79gaq3w482olell0pu82c3x03lflx0jx5xrzt0vs0jbzd0deuc7i6z7zg0cyae42ko2w7zsw9rx8ac61a9.md) · `agent/queue/refer-write-net` · no dependencies.

**Human:** a newly verified employee finishes `/referrer-setup` on a phone in a lift, taps **Finish**, and the alert under the button reads "Failed to fetch" on Chrome or "Load failed" on Safari. The same thing happens when a verified referrer taps **Pause referral requests** or **Resume** on `/referrer-home`, saves the Setup & capacity form on `/referrer`, or updates their referral link or wall picks, because every one of those writes goes through the shared `sendJson` (or the workspace settings `authedJson`) and a rejected `fetch` propagates the browser's own `TypeError` unchanged. The repository already has the plain sentences the people should read — the same ones the claimed-review read uses (D-1345): "You are currently offline. Check your connection and try again." / "Unable to reach the server. Please check your connection and try again."

## Evidence

The full evidence is in the decision, recorded on origin/main `28f3d7430f` (2 Jan 2027):

- `client/src/components/referrer-home/referrerApi.ts:57-66` — `sendJson` awaits `fetch(...)` at `:59` with no `try`/`catch`; only `readApiJson` on `:60` is guarded. A rejected `fetch` (`TypeError("Failed to fetch")` on Chrome, `"Load failed"` on Safari) propagates unchanged; a server refusal is a `ReferrerApiError` carrying the server's own message (`:62`). `sendJson` is the shared referrer write for `saveReferrerPreferences` (`client/src/components/referrer-home/referrerData.ts:121-122`, `PUT /api/referrer-preferences`), `referralLinkApi.ts:62,66,71`, `wallPicksApi.ts:41,45`, `OpenCandidateInterest.tsx:38` and `referrerData.ts:418`.
- `client/src/components/referrer/capacitySettingsData.ts:33-42` — `authedJson` has the same shape: `await fetch(...)` at `:35` with no catch, only `readApiJson` at `:36` guarded. It is used by `fetchCapacitySettings` (`:49-53`) and `saveCapacitySettings` (`:78-83`, `PUT /api/referrer-preferences`) — the Setup & capacity panel on `/referrer`.
- **Where the raw message renders (all `role="alert"`):**
  - `/referrer-setup` Finish — `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:95-98` (`mutationFn: () => saveReferrerPreferences(...)` at `:96`), rendered at `:167` (`save.error.message || "We could not save your preferences."`).
  - `/referrer-home` Pause / Resume — `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:318-320` (`pause` mutation calling `saveReferrerPreferences(fetchToken, { paused })`), rendered at `:415` (`pause.error.message || "We could not update your referral settings. Try again."`).
  - `/referrer` setup dialog and Setup & capacity form — `client/src/pages/goal/referrer/GoalReferrer.tsx:182-183` and `:294-295` (`saveCapacitySettings`), rendered at `:232`, `:255`, `:256`, `:330`, `:355`.
  - Further `sendJson` consumers that render their mutation error: `client/src/pages/goal/wall-link/GoalWallLink.tsx:81` (`referralLinkApi`), `client/src/components/wall-picks/WallCareersPicksPanel.tsx:43` (`wallPicksApi`).
- **The plain-words sentences already exist.** `client/src/pages/goal/referrer/GoalReferrer.tsx:63-70` `claimedReadFailureMessage` — offline → "You are currently offline. Check your connection and try again."; network `TypeError` / `/failed to fetch|networkerror/i` → "Unable to reach the server. Please check your connection and try again."; `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:88-99` carries the same two branches; `client/src/lib/threadApi.ts:21` `NETWORK_ERROR`.
- **Tests today pin a server message only.** `client/src/pages/referrerHome.test.tsx:191-203` ("keeps the paused state and says so when the pause change fails") returns a 500 `{ error: "We could not save your referrer settings" }`; `goalReferrerSetup.test.tsx` and `capacitySettings.test.tsx` have no dropped-connection case; no test rejects `fetch` with `TypeError("Failed to fetch")` on `sendJson` or `authedJson`.
- **Not covered** (2 Jan 2027, origin/main `28f3d7430f`; `docs/plans/rows/`, `docs/decisions/` and the open pull requests' changed files checked): `REFER-access-net` (open PR #7931) owns `referrerApi.ts`'s `getJson` and `useReferrerAccess.ts` and its packet's **Not in scope** names "`sendJson` writes"; `REFER-claimed-review-network-error-copy` (open PR #7783) owns `GoalReferrer.tsx`'s own decide, claim, enrollment, inbox-load and access error bodies; `REFER-queue-network-copy` (open PR #7807) owns `MyCompanyInbox.tsx`; `SEEKER-ask-draft-net-copy` owns `useAskComposer.tsx`; `REFER-claimed-review-load-error` (D-1345) covers the claimed-review load read only. No row, packet, decision or open pull request translates a rejected `fetch` in `sendJson` or `capacitySettingsData.ts`'s `authedJson`.

## What to do (`owns`)

`client/src/components/referrer-home/referrerApi.ts`, `client/src/components/referrer/capacitySettingsData.ts`, `client/src/components/referrer-home/referrerApi.test.ts` (new), `client/src/components/referrer/capacitySettings.test.tsx`, `client/src/pages/goal/referrer-home/goalReferrerSetup.test.tsx`, `client/src/pages/referrerHome.test.tsx`, this packet and its row file.

1. **Translate a dropped connection at both boundaries.** Wrap the `fetch(...)` call in `sendJson` (`referrerApi.ts:59`) and in `authedJson` (`capacitySettingsData.ts:35`) so a rejected `fetch` (`TypeError`, or `navigator.onLine === false`) throws a plain `Error` with the existing sentences — offline → "You are currently offline. Check your connection and try again."; network `TypeError` → "Unable to reach the server. Please check your connection and try again." — using one small shared helper in `referrerApi.ts` imported by `capacitySettingsData.ts` with wording byte-identical to `claimedReadFailureMessage` (D-1345). Do not move that helper out of `GoalReferrer.tsx` (an open PR owns that file). Keep an `AbortError` untouched, keep a server refusal (`ReferrerApiError`, a 4xx/5xx server message) and its own words exactly as today, and keep each caller's non-`Error` fallback. Do not edit `getJson` or `useReferrerAccess.ts` (REFER-access-net owns them): merge `origin/main` into the branch and keep both changes.
2. **Red-first tests.**
   - A boundary unit test (`client/src/components/referrer-home/referrerApi.test.ts` or a new adjacent file) with `fetch` rejecting `TypeError("Failed to fetch")`: `sendJson` rejects with the plain network sentence, not "Failed to fetch"; with `navigator.onLine === false` the offline sentence; an `AbortError` stays an abort; a 409/400 server refusal keeps the server's message. The same cases for `authedJson` via `saveCapacitySettings` in `capacitySettings.test.tsx`.
   - A rendered `/referrer-setup` case in `goalReferrerSetup.test.tsx`: Finish with `PUT /api/referrer-preferences` rejecting `TypeError("Failed to fetch")` shows `Unable to reach the server. Please check your connection and try again.` in the alert, not "Failed to fetch", and keeps the wizard on step 2 for retry.
   - A rendered `/referrer-home` case in `referrerHome.test.tsx`: Resume with the `PUT` rejecting `TypeError("Failed to fetch")` shows the plain sentence, keeps the paused state and the existing 500-message test (`:191-203`) green.
   - A server refusal (the existing 500 test) keeps its own words; `goalReferrerSetup.test.tsx` and `capacitySettings.test.tsx` stay green.
3. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`.

**Not in scope:**
- `getJson` / `useReferrerAccess.ts` (REFER-access-net, PR #7931), `GoalReferrer.tsx` page bodies (REFER-claimed-review-network-error-copy, PR #7783), `MyCompanyInbox.tsx` (REFER-queue-network-copy), `useAskComposer.tsx`, the server or API, and any other surface's error copy.
- Any change to the write payloads, routes, query keys, retries, mutation flows, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer on desk and phone:** a dropped connection while saving preferences, pausing or resuming, or saving the workspace settings says what happened and what to do in the sentences the claimed-review read already uses; a real server refusal keeps its own message.
- **Any person:** the sentence names no employer and no person, so sighted and screen-reader users get the same meaning; every existing alert keeps `role="alert"`, and no layout, control, focus or disabled-reason change is made.
- **No surprise:** the error clears on retry exactly as today; the saved state, paused state and ethics/vouch choices are unchanged; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests in `client/src/components/referrer-home/`, `client/src/pages/goal/referrer-home/goalReferrerSetup.test.tsx` and `client/src/pages/referrerHome.test.tsx` cover the `sendJson` and `authedJson` dropped-connection and offline paths, an `AbortError`, a server refusal and the two rendered alerts; they fail before and pass after.
- `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`; required CI is green on the exact head.
- No change to the login rule, identity, money, schema, migrations, switches, environment keys, dependencies or legal text.

## Status

- REFER-write-net: registered by CEO review (D-085, D-515 stand-in — referrer journey: sign-in, review, accept on desktop and phone) on `docs/ceo-review-refer-write-net-20270102`, 2 Jan 2027. `todo`, no claim or build yet.
