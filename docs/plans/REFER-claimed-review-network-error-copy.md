# REFER-claimed-review-network-error-copy: the claimed-review page says plain words, not the browser's raw network error, when a decision, claim or enrollment loses the connection

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-900000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/refer-claimed-review-network-error-copy` · no dependencies.

**Human:** a verified employee opens `/referrer?request=<id>` on a phone and taps "Approve referral" or "Decline respectfully" as the connection drops (or the auto-claim / work-email enrollment POST loses the network). The alert reads the browser's own string — "Failed to fetch" on Chrome, "Load failed" on Safari — instead of the plain sentence the same page already shows when the initial request read fails: "You are currently offline. Check your connection and try again." / "Unable to reach the server. Please check your connection and try again." The file's own `claimedReadFailureMessage` helper (D-1345) already makes that translation for the load read; the other error paths just pass `error.message` through.

## Evidence

The full evidence is in the decision, recorded on origin/main `e3b6e0a7c2` (1 Jan 2027):
- `client/src/pages/goal/referrer/GoalReferrer.tsx:63-70` — `claimedReadFailureMessage(reason)`: offline → "You are currently offline. Check your connection and try again."; `TypeError` / `failed to fetch` / `networkerror` → "Unable to reach the server. Please check your connection and try again."; otherwise the trimmed message or the fallback. Used only at `:494` (claimed-request load error), pinned by `client/src/pages/goal/referrer/goalReferrer.loadError.test.tsx:78-81`.
- `GoalReferrer.tsx:431-450` — `companyFetch` awaits `fetch(...)` outside its `try` (only `readApiJson` is guarded), so a rejected fetch propagates the browser's `TypeError` unchanged.
- The raw-message sites: `decide()` catch `:556-563` (`setInboxError(error instanceof Error ? error.message : "We could not record this referral decision")` at `:562`); auto-claim catch `:524-527` (`:526`); enrollment catch `:468` (`setWorkEmailError(error instanceof Error ? error.message : …)`); inbox-load `else` branch `:496`; the two access-error bodies `:266` (`GoalSetupDialog`) and `:612` (workspace), where `access.error` can be a fetch `TypeError` from `fetchCompanyAccess` (`client/src/components/referrer-home/referrerApi.ts:47-63`, `getJson` has no catch around `fetch`).
- Where it renders: `client/src/components/referrer/ClaimedReview.tsx:97` renders `{error}` in `<p role="alert" …>`; the enrollment error shows in `overviewAlert` (`GoalReferrer.tsx:590,627`); the access error in `GoalErrorState`.
- Tests today: `client/src/pages/goal/referrer/goalReferrer.vouch.test.tsx:77-80` covers a 409 server message only; `client/src/pages/referrerGoal.test.tsx` stubs `TypeError("Failed to fetch")` for the access error but asserts the title, not the body; no test asserts plain words for decide, claim, enrollment, inbox or access errors on this page.
- Not covered: `REFER-claimed-review-load-error` (D-1345) covers the load read only; no row, decision or open pull request names these error paths. `client/src/pages/myCompanyInbox.vouch.test.tsx:91-93` deliberately pins the raw `Failed to fetch` text on the `/queue` decision path (`MyCompanyInbox.tsx`) — a different file, left out of this row.

## What to do (`owns`)

`client/src/pages/goal/referrer/GoalReferrer.tsx`, the test files under `client/src/pages/goal/referrer/`, this packet and its row file.

1. **Reuse the helper for every raw-message site (`GoalReferrer.tsx`).** Give `claimedReadFailureMessage` an optional fallback argument (defaulting to today's "We could not load this private request. Try again.") so the offline and network branches stay shared and call sites keep their own fallback sentence; or add a sibling helper with the same branches. Apply it at the decide catch (`:562`), the auto-claim catch (`:526`), the enrollment catch (`:468`), the inbox-load `else` branch (`:496`) and both access-error bodies (`:266`, `:612`). A server-sent message (409/400, e.g. "This referral request can no longer be reviewed") keeps its own text as today; only the offline/network translation is added.
2. **Red-first tests** in `client/src/pages/goal/referrer/` (a new `goalReferrer.networkError.test.tsx`, or additions to the existing `goalReferrer.*` files) with `fetch` throwing `TypeError("Failed to fetch")`:
   - `/referrer?request=<id>` pending: pressing "Approve referral" (with vouch + ethics ticked) or "Decline respectfully" shows `Unable to reach the server. Please check your connection and try again.` in the alert, not "Failed to fetch".
   - With `navigator.onLine === false` (or a network TypeError while offline) the same action shows `You are currently offline. Check your connection and try again.`
   - Auto-claim POST failing the same way shows the plain sentence; the enrollment POST failing shows the plain sentence; the access-error body shows the plain sentence.
   - A 409 server message still shows the server's words (`goalReferrer.vouch.test.tsx:77-80` stays green) and `goalReferrer.loadError.test.tsx:78-81` stays green.
3. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- `client/src/pages/MyCompanyInbox.tsx` and its pinned `myCompanyInbox.vouch.test.tsx:91-93`, `client/src/components/referrer-home/referrerApi.ts`, `capacitySettingsData.ts` or any other surface's error copy; the server, API, the request/decision logic, `recoverAcceptance`, `vouchAcceptance`; copy outside the error paths.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening `REFER-claimed-review-load-error` (D-1345); its cell stands.

## 10/10 precheck (D-437)

- **Truth (D-153):** offline and dropped connections say what happened in plain words; the same sentences the load path already uses; a real server refusal keeps the server's own message.
- **Any device:** the degraded copy is identical at 390 and 1280; no layout or control changes.
- **No surprise:** the error branch still clears when the referrer retries; the retry, the kept vouch choice and the ethics tick are unchanged; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests in `client/src/pages/goal/referrer/` cover the decide, claim, enrollment, inbox and access error paths with a `TypeError("Failed to fetch")` fetch stub and the offline sentence; they fail before and pass after.
- `pnpm check`, the affected Vitest files, `pnpm build` and design-token audit pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- REFER-claimed-review-network-error-copy: registered by CEO review (D-085, D-515 stand-in, the referrer journey sign-in/review/accept focus) on `docs/ceo-review-refer-claimed-review-network-error-20270101`. `todo`, no claim or build yet.
- REFER-claimed-review-network-error-copy: in progress — DeepSeek V4.1 Flash · 3e16 — 2027-01-01 — branch agent/queue/refer-claimed-review-network-error-copy
- REFER-claimed-review-network-error-copy: done — bc4035efac — DeepSeek V4.1 Flash · 3e16 — 2027-01-01 — branch agent/queue/refer-claimed-review-network-error-copy. `claimedReadFailureMessage(reason, fallback)` gains an optional per-caller fallback and is used at the decide catch (:562), auto-claim catch (:526), verify-work-email enrollment catch (:468), overview inbox read else (:496) and both access-error bodies (:266, :612), so an offline state or network `TypeError` shows the page's own sentence while a 409 keeps the server's words. Red-first `goalReferrer.networkError.test.tsx` 8 failed / 1 passed at `efc19be5af`, 9/9 at `eefd3d5d69`; focused referrer tests 78/78; wider referrer sweep on the merged tree 371/371; `pnpm check`, `pnpm build`, design-token-audit OK on the branch merged with `origin/main` `197dc5c771` (`bc4035efac`). Required CI and live leg in the PR.
