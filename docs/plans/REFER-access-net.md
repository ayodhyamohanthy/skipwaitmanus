# REFER-access-net: the shared referrer-access read's error panel says the browser's raw network error ("Failed to fetch" / "Load failed") on eleven signed-in surfaces

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000073513.md) · `agent/queue/refer-access-net` · no dependencies.

**Human:** a verified employee opens skipwait.me on a phone as the connection drops — in a lift, on a train, switching networks — and the page that checks their work-email verification shows "We couldn't check your verification." with the browser's own string underneath: "Failed to fetch" on Chrome or "Load failed" on Safari, instead of a sentence that says what happened and what to do. The same panel appears on the home page, the inbox, the conversation, the queue, the referrer page, impact, Find candidates, post-opportunity, the drives and the wall link, because all eleven read the one shared access hook. The person would rather read the plain sentence the repository already uses elsewhere: "Unable to reach the server. Please check your connection and try again." (offline: "You are currently offline. Check your connection and try again.").

## Evidence

The full evidence is in the decision, recorded on origin/main `005b9eeda0` (1 Jan 2027):

- `client/src/components/referrer-home/referrerApi.ts:42-54` — `getJson` awaits `earlyOrRequest(..., () => fetch(path, { credentials: "include", headers: authHeaders(token), signal }))` at `:46` with no `try`/`catch`; a dropped connection rejects with the browser's `TypeError` ("Failed to fetch" / "Load failed") and propagates unchanged. `earlyOrRequest` (`client/src/lib/requestsPrefetch.ts:35-38`) is `prefetched ?? request()` and adds no catch. `fetchCompanyAccess` (`referrerApi.ts:69-76`) passes the rejection straight through. A server refusal is a `ReferrerApiError` carrying the server's message (`refusal`, `:37-39`).
- `client/src/hooks/useReferrerAccess.ts:63-73` — the access query calls `fetchCompanyAccess(...)` at `:67` with `retry: 1`; `:86` returns `{ status: "error", error: query.error, … }` with the raw error.
- The raw `access.error.message` is rendered by eleven signed-in surfaces:
  - `client/src/pages/goal/home/HomeSignedIn.tsx:43` (`body={access.retrying ? "Trying again…" : access.error.message}`);
  - `client/src/pages/goal/inbox/GoalInbox.tsx:169,212` (`errorMessage(failed[0])` returns `error.message` when present at `:44-46`);
  - `client/src/pages/ReferralConversation.tsx:164`;
  - `client/src/pages/goal/referrer/GoalReferrer.tsx:271,617`;
  - `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:113`;
  - `client/src/pages/goal/referrer/FindCandidates.tsx:365`;
  - `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:93`;
  - `client/src/pages/goal/drives/GoalCreateDrive.tsx:269`;
  - `client/src/pages/goal/drives/GoalReferralDrive.tsx:176`;
  - `client/src/pages/goal/wall-link/GoalWallLink.tsx:91`;
  - `client/src/pages/MyCompanyInbox.tsx:532` (queue; the queue row `REFER-queue-network-copy` owns that file's five site fixes).
- **The plain-words translation already exists.** `client/src/lib/threadApi.ts:21` `NETWORK_ERROR = "We couldn't reach skipwait.me. Check your connection and try again."`; `client/src/pages/goal/referrer/GoalReferrer.tsx:63-70` `claimedReadFailureMessage(reason)` — offline → "You are currently offline. Check your connection and try again."; network `TypeError` → "Unable to reach the server. Please check your connection and try again."; otherwise the trimmed message (D-1345).
- **Tests today.** `client/src/hooks/useReferrerAccess.test.tsx:47-57` pins the server 401 message and the working retry; no test rejects `fetch` with `TypeError("Failed to fetch")` on the access read. `client/src/pages/myCompanyInbox.serverAccess.test.tsx:99-104` pins the 500 server message on the queue panel.
- **Not covered** (1 Jan 2027, origin/main `005b9eeda0`; rows, decision files and open pull-request files read): `REFER-queue-network-copy` (open) owns `MyCompanyInbox.tsx` only and its packet puts "any other surface's error copy" out of scope; `REFER-claimed-review-network-error-copy` (PR #7783, merged `2711221f10`) owns `GoalReferrer.tsx`; `SEEKER-ask-draft-net-copy` (open) owns `useAskComposer.tsx`; `REFER-claimed-review-load-error` (D-1345) covers only the claimed-review read. No row, packet, decision or open pull request translates network errors in `referrerApi.ts` or `useReferrerAccess.ts`, and no open pull request touches either file.

## What to do (`owns`)

`client/src/components/referrer-home/referrerApi.ts`, `client/src/hooks/useReferrerAccess.ts`, `client/src/hooks/useReferrerAccess.test.tsx` (and a new adjacent test file if needed), this packet and its row file.

1. **Translate the dropped connection at the shared read boundary.** In `getJson` (`referrerApi.ts:42-54`), wrap the `earlyOrRequest(...)` call at `:46` so a rejected `fetch` (`TypeError`, or `navigator.onLine === false`) throws a plain `Error` with the existing sentence — either reuse the `claimedReadFailureMessage` rules (move it to a small shared client helper, or add a local one with byte-identical wording; record which in the Status) or the `threadApi.ts` `NETWORK_ERROR` sentence. Keep an `AbortError` (the query `signal` from an unmounted screen) untouched, and keep a server refusal (`ReferrerApiError`) and its message exactly as today. If a narrower change in `useReferrerAccess`'s `queryFn` is preferred, apply the same translation there and record why.
2. **Red-first tests** in `client/src/hooks/useReferrerAccess.test.tsx` (or a new adjacent test file) with `fetch` rejecting `TypeError("Failed to fetch")`:
   - `status` is `"error"` and `error.message` is the plain network sentence, not "Failed to fetch";
   - with `navigator.onLine === false`, it is the offline sentence;
   - an `AbortError` stays an abort (no retranslation);
   - the existing `401` server-message + retry test and the malformed-reply fallback stay green;
   - a rendered consumer (for example one access-error panel from `HomeSignedIn` or `GoalInbox`) shows the plain sentence, not the raw string.
3. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- The five site fixes in `client/src/pages/MyCompanyInbox.tsx` (`REFER-queue-network-copy`), `GoalReferrer.tsx`'s own read error paths (`REFER-claimed-review-network-error-copy`, merged), `useAskComposer.tsx` (`SEEKER-ask-draft-net-copy`), any other surface's error copy, `sendJson` writes, the server or API.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening the sibling rows; their cells stand.

## 10/10 precheck (D-437)

- **Truth (D-153):** a dropped connection says what happened in plain words on every access-error panel; a server refusal keeps the server's own message.
- **Any device and entry path:** the sentence is the same at 390 and 1280 and on every surface that reads the shared hook; no layout, control or focus change.
- **No surprise:** the error state, the retry button and the never-"unverified" rule are unchanged; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests cover the dropped-connection, offline, abort and server-message paths; they fail before and pass after.
- Neither `getJson` nor `useReferrerAccess` returns the browser's raw `TypeError` message on a dropped connection; the access-error panels show the plain sentence.
- `pnpm check`, the affected Vitest files, `pnpm build` and design-token audit pass on the branch merged with `origin/main`; required CI is green on the exact head.

## Status

- REFER-access-net: done — 3ab066dcae — DeepSeek V4.1 Flash · b931 — 2027-01-01 — branch agent/queue/refer-access-net — boundary: translated in `getJson` (`referrerApi.ts`) so every shared-read caller gets the plain sentence and `useReferrerAccess.ts` is unchanged; local helper byte-identical to `claimedReadFailureMessage` (`GoalReferrer.tsx`, D-1345) because that file is outside `owns`; `AbortError`, `ReferrerApiError`, fallback and retry unchanged. Red first: `useReferrerAccess.test.tsx` 4 failed (raw "Failed to fetch" / "Load failed" reached the hook and the `HomeSignedIn` panel), 11 passed; after: 15 passed; focused batch 7 files / 131 tests passed; `pnpm check` exit 0; design-token audit OK; migration lint OK; deploy triggers OK; full local vitest 38,386 passed with 18 failures in 10 env/parallel files (macOS loopback EADDRNOTAVAIL, /var path) — 5 server files rerun serially 73/73 passed; `pnpm build` OK; required CI and live readback pending.
