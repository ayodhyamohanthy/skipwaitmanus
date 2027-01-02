# SKIPPY-network-copy: the live /skippy chat says plain words, not the browser's raw network error, when the connection drops

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4012.md) · `agent/queue/skippy-network-copy` · no dependencies.

**Human:** a signed-in seeker on `/skippy` (the live Skippy chat, open to every seeker) loses the connection while Skippy is reading a job link or a reply, while approving the money card, or while uploading a résumé. The alert under the chat reads the browser's own string — "Failed to fetch" on Chrome, "Load failed" on Safari — instead of the plain sentence the same page already uses for its state read ("We could not load Skippy.") and the rest of the product shows for a dropped connection: "Unable to reach the server. Please check your connection and try again." (or "You are currently offline. Check your connection and try again." when offline).

## Evidence

Recorded on origin/main `a2f8273cfa` (2 Jan 2027):

- **The page is live for every signed-in seeker.** `wrangler.jsonc:147-148` sets `SKIPPIE_SEEKER_ENABLED: "true"` and `SKIPPIE_SEEKER_USER_IDS: "all"`; `client/src/App.tsx:42` lazy-loads `./pages/Skippy` and `:292` routes `/skippy`; `client/src/pages/Skippy.tsx:1-8` renders `GoalSkippy`. Server routes: `server/skippieSeekerRoutes.ts:249` `GET /api/skippie/access`, `:256` `GET /api/skippie/state`, `:262` `POST /api/skippie/turn`, `:272` `POST /api/skippie/cards/:id/approve`.
- **`client/src/pages/goal/skippy/GoalSkippy.tsx` — three raw `fetch` paths surface the browser string:**
  - `turn()` (`:62-75`) awaits `fetch("/api/skippie/turn")` at `:63` with no `try`/`catch`; only a non-OK response gets a sentence (`:71-74`), so a dropped connection rejects with the browser's own `TypeError` ("Failed to fetch" in Chrome, "Load failed" in Safari).
  - `send()` (`:174-189`) catches at `:182`: `setError(e instanceof Error ? e.message : "Skippy hit a snag. Try again.")` — the raw `e.message`.
  - `approveCard()` (`:192-215`) awaits `fetch(\`/api/skippie/cards/${encodeURIComponent(card.id)}/approve\`)` at `:198`; the catch (`:207-212`) clears the card at `:210` and sets `e.message` at `:211` (fallback "We could not open the secure checkout. Nothing has been charged.").
  - `onUpload()` (`:217-235`) awaits `uploadResume(file, getToken)` at `:226`; the catch at `:230` sets `e.message` (fallback "The upload failed. Try again."). `client/src/lib/resumeUpload.ts:44-61` awaits `fetch` at `:49`, `:54` and `:57` with no `try`/`catch`, so a rejected connection propagates the browser `TypeError`; only non-OK responses get a sentence (`:51`, `:55`, `:59`).
  - The one alert renders the string at `:300-304` (`<p role="alert">{error}</p>` at `:302`).
- **The same page already translates its state read.** `fetch("/api/skippie/state")` at `:115-125` maps any failure to "We could not load Skippy." at `:125` (404 to "Skippy is not turned on for your account yet." at `:118`), so only the three paths above are inconsistent.
- **The plain sentences already exist on the house pattern.** `client/src/components/referrer/capacitySettingsData.ts:33-34` (`OFFLINE_MESSAGE = "You are currently offline. Check your connection and try again."`, `UNREACHABLE_MESSAGE = "Unable to reach the server. Please check your connection and try again."`) with `networkFailureMessage` at `:41-45`; `client/src/pages/MyCompanyInbox.tsx:140-151` (`queueNetworkFailureMessage`); `client/src/pages/goal/referrer/GoalReferrer.tsx:63-70` (`claimedReadFailureMessage`).
- **Tests today.** `client/src/pages/Skippy.test.tsx:100-109` ("surfaces a server error instead of failing silently") stubs a 422 response carrying a server sentence — a non-OK response, not a rejected `fetch`; `client/src/pages/goal/skippy/GoalSkippy.purchase.test.tsx:54` stubs `fetch` returning `Response` objects; no test rejects `fetch` and none pins the raw string.
- Not covered (2 Jan 2027, origin/main `a2f8273cfa`; rows, decision files and open pull-request files checked): no row, packet or decision names `GoalSkippy.tsx` for network copy. The four rows that own the file are done copy/target rows (`COPY-referral-words`, `COPY-ask-words-request-path`, `COPY-skippy-ask-words`, `SKIPPY-job-link-input-target`). Open PR #8269 (the `AGENT-ACT-skippy-send-scope` build) touches `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentSkippy.test.ts` and the llms briefs, not `GoalSkippy.tsx`; open PR #7505 touches `client/src/lib/skippyAccess.ts` only.

## What to do (`owns`)

`client/src/pages/goal/skippy/GoalSkippy.tsx`, `client/src/pages/goal/skippy/GoalSkippy.network.test.tsx`, this packet and its row file.

1. **Translate dropped connections in the three paths.** Add one small helper in `GoalSkippy.tsx` (offline first, then the browser network failure, else the caller's own message or fallback unchanged), following `queueNetworkFailureMessage` (`client/src/pages/MyCompanyInbox.tsx:144-151`) and `networkFailureMessage` (`client/src/components/referrer/capacitySettingsData.ts:41-45`):
   - `navigator.onLine === false` → "You are currently offline. Check your connection and try again."
   - an `Error` whose `name === "TypeError"` or whose message matches `/failed to fetch|load failed|networkerror/i` → "Unable to reach the server. Please check your connection and try again."
   - anything else → the error's own message, or the path's existing fallback sentence ("Skippy hit a snag. Try again.", "We could not open the secure checkout. Nothing has been charged.", "The upload failed. Try again.").
   Use it in `send()`'s catch (`:182`), `approveCard()`'s catch (`:211`) and `onUpload()`'s catch (`:230`). Keep every server-sent message (non-OK JSON `error`, 400/422/500) unchanged; keep `approveCard`'s clear of the spent card (`:210`) and `send`'s echo of the seeker's message (`:183`); leave the state read (`:115-125`), the payment-return poll (`:140-167`) and `client/src/lib/resumeUpload.ts` untouched.
2. **Red-first tests** in `client/src/pages/goal/skippy/GoalSkippy.network.test.tsx` (jsdom, `@/_core/auth` mocked as in `GoalSkippy.purchase.test.tsx`), with `fetch` rejecting `TypeError("Failed to fetch")` and `TypeError("Load failed")`:
   - a chat turn (`/api/skippie/turn`) shows the alert "Unable to reach the server. Please check your connection and try again.", not "Failed to fetch";
   - the money-card approve call (`/api/skippie/cards/:id/approve`) shows the same plain sentence and still clears the card;
   - a résumé upload whose `fetch` rejects shows the same plain sentence, not "Failed to fetch";
   - with `navigator.onLine === false`, each path shows "You are currently offline. Check your connection and try again.";
   - a server 422 sentence still shows the server's own message, and the existing tests in `Skippy.test.tsx` and `GoalSkippy.purchase.test.tsx` stay green.
3. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- `client/src/lib/resumeUpload.ts`, `/api/skippie/state`, the payment-return poll, any other page or component's error copy, the server or API.
- `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts` and the llms briefs (owned by `AGENT-ACT-skippy-send-scope`, open PR #8269).
- Any change to schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.
- Re-opening any done copy or target row named above; their cells stand.

## 10/10 precheck (D-437)

- **Truth (D-153):** a dropped connection says what happened in plain words and says what to do; a real server refusal keeps the server's own message.
- **Any device and entry path:** the degraded copy is identical at 390 and 1280 on `/skippy`; no layout, control, focus or step change; the one alert already has `role="alert"`.
- **No surprise:** the alert clears on the next attempt exactly as today; the card clear, the echo of the seeker's message, the draft and the quote are unchanged; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests cover the dropped-connection turn, card-approve and upload paths with a rejecting `fetch` stub; they fail before and pass after.
- The offline sentence and the server-message pass-through are covered, and the existing `Skippy.test.tsx` and `GoalSkippy.purchase.test.tsx` tests stay green.
- `pnpm check`, the affected Vitest files, `pnpm build` and design-token audit pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- Registered by CEO review (D-085, D-515 stand-in, D-481 focus) on origin/main `a2f8273cfa`; see [D-4012](../decisions/D-4012.md). No code change yet.
