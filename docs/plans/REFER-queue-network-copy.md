# REFER-queue-network-copy: the referrer's /queue says plain words, not the browser's raw network error, when a load, claim, decision or capacity action loses the connection

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999.md) · `agent/queue/refer-queue-network-copy` · no dependencies.

**Human:** a verified employee opens `/queue` from the review email to accept or decline a private referral request. The connection drops — a lift, a train, a phone switching networks — and the alert reads the browser's own string, "Failed to fetch" on Chrome or "Load failed" on Safari, instead of a sentence that says what happened and what to do. The repository already has that sentence (`claimedReadFailureMessage`, D-1345) on the sibling claimed-review page; `/queue` passes `error.message` straight through at five sites. The same referrer would rather read "Unable to reach the server. Please check your connection and try again."

## Evidence

The full evidence is in the decision, recorded on origin/main `76d631d7cd` (1 Jan 2027):

`client/src/pages/MyCompanyInbox.tsx:258-267` — `companyFetch` awaits the network call itself (`earlyOrRequest(...)`, wrapping `fetch`) outside any `try`; only `readApiJson` on line 262 is guarded, so a rejected `fetch` propagates the browser's own `TypeError` — "Failed to fetch" on Chrome, "Load failed" on Safari — unchanged to every caller.
The raw-message sites on `/queue`:
  - `:302` `loadInbox()` — `catch (reason) { setLoadFailed(true); setError(reason instanceof Error ? reason.message : "We could not load your queue"); }`, rendered as `GoalErrorState` `body={error}` (`:572`). The queue is what a referrer opens from the review email, so a phone that loses signal while it opens reads "Failed to fetch" under the title "We could not load your queue".
  - `:334-337` the auto-claim catch — `setError(reason instanceof Error ? reason.message : "We could not claim this request for review")`, rendered in `role="alert"` at `:509` and `:643`.
  - `:440-451` the accept/decline catch — `const message = reason instanceof Error ? reason.message : "This private request can no longer be reviewed"; setError(...)` (`:446`), so a decision that never reached the server shows the raw string. (Its `no longer available` branch is the only branch with plain words.)
  - `:463` `openReferralCapacity()` — `setCapacityError(reason instanceof Error ? reason.message : "We could not open referral capacity")`, rendered in `role="alert"` at `:589-594`.
  - `:532` the access read — `body={`${access.error.message || "Check your connection and try again."} …`}`, and `access.error` can be the `fetch` rejection from `fetchCompanyAccess` (`client/src/components/referrer-home/referrerApi.ts`), so the verification-error panel prints "Failed to fetch" too.
**The plain-words translation already exists in this repository and this page does not use it.** `client/src/pages/goal/referrer/GoalReferrer.tsx:63-70` `claimedReadFailureMessage(reason)` (REFER-claimed-review-load-error, D-1345): offline (`navigator.onLine === false`) → "You are currently offline. Check your connection and try again."; a network failure (`reason.name === "TypeError"` or `/failed to fetch|networkerror/i`) → "Unable to reach the server. Please check your connection and try again."; anything else keeps its trimmed message. It is applied only to the claimed-review page's own reads.
**A test currently pins the wrong behaviour.** `client/src/pages/myCompanyInbox.vouch.test.tsx:90-97` ("a lost response that never committed reports the failure and keeps the choice for the retry") throws `new TypeError("Failed to fetch")` from the review call and asserts `expect((await screen.findAllByText(/Failed to fetch/)).length).toBeGreaterThan(0)`. The row must flip that assertion to the plain sentence while keeping its real intent — the failure is reported, the conversation is not opened, and the vouch choice survives for the retry.

- Not covered (1 Jan 2027, origin/main `76d631d7cd`; rows, decision files and open pull-request files checked): `REFER-claimed-review-network-error-copy` (D-900000000000000000000000000000000000000000000000000000000000000000000000000000000, PR #7753, merged `2711221f10`) registers the same defect for `GoalReferrer.tsx` and its packet's **Not in scope** section explicitly names `client/src/pages/MyCompanyInbox.tsx` and its pinned `myCompanyInbox.vouch.test.tsx:91-93` as "a different file, left out of this row"; `REFER-claimed-review-load-error` (D-1345) covers the claimed-review load read only; the consent-band rows (`REFER-signin-consent-band`, `REFER-claimed-review-consent-band`, `REFER-email-review-consent-band`, `REFER-door-setup-verify-consent-band`, `REFER-signedout-gates-consent-band`, `EXPLORE-company-hero-consent-band`) cover the cookie card's cover, not error copy; `REFER-queue-routing-unknown`, `REFER-queue-race-credit-copy`, `REFER-queue-signin-intent`, `REFER-queue-email-promise`, `REFER-queue-detail-decision-deadline` and `REFER-conversation-phone-decision` cover other queue behaviour. Two rows touch this file's error area but neither covers this copy: `REFER-queue-open-capacity-error` (done, D-1900) fixed *where* the open-capacity failure renders and that its retry re-posts `availability/open` — its own title is about placement and the retry target, not the sentence — and `REFER-queue-decline-race-copy` (done, D-055/D-180) fixed *which* message the decline race shows. Both leave `reason.message` as the source of the text. No row, decision or open pull request names the raw browser network message on these five `/queue` error paths.

## What to do (`owns`)

`client/src/pages/MyCompanyInbox.tsx`, the `client/src/pages/myCompanyInbox.*.test.tsx` files it touches, this packet and its row file.

1. **Share the existing translation.** Move `claimedReadFailureMessage` (`client/src/pages/goal/referrer/GoalReferrer.tsx:63-70`) into a small client helper whose offline and network branches are byte-identical, and import it here; or, if sharing would change the claimed-review page's established wording, add a local copy with the same two sentences. Record which was chosen and why in this packet's Status. Keep each caller's current fallback for a non-`Error` throw.
2. **Apply it at the five sites**, adding only the offline/network translation: `:302` (queue load), `:334-337` (auto-claim), `:446` (accept/decline), `:463` (open referral capacity), `:532` (access-error body). A genuine server message — the `no longer available` branch, a 409, a validation refusal — keeps its exact current words.
3. **Red-first tests** in `client/src/pages/myCompanyInbox.*.test.tsx` with `fetch` throwing `TypeError("Failed to fetch")`:
   - the queue load shows `Unable to reach the server. Please check your connection and try again.` under "We could not load your queue", not "Failed to fetch";
   - the auto-claim, accept/decline and capacity failures each show the plain sentence;
   - with `navigator.onLine === false` the same actions show `You are currently offline. Check your connection and try again.`;
   - `myCompanyInbox.vouch.test.tsx:90-97` flips from pinning `/Failed to fetch/` to asserting the plain sentence, while still asserting no conversation was opened and the vouch choice survives the retry;
   - the `no longer available` branch and `myCompanyInbox.serverAccess.test.tsx`'s verification-error test stay green.
4. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- `GoalReferrer.tsx`'s own error paths (registered separately as D-900000000000000000000000000000000000000000000000000000000000000000000000000000000, PR #7753), any other surface's error copy, `recoverAcceptance`, `vouchAcceptance`, the server or API.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening `REFER-claimed-review-load-error` (D-1345) or D-900000000000000000000000000000000000000000000000000000000000000000000000000000000; their cells stand.

## 10/10 precheck (D-437)

- **Truth (D-153):** a dropped connection says what happened in plain words and says what to do; a real server refusal keeps the server's own message. No copy claims more than the product does.
- **Any device and entry path:** the degraded copy is identical at 390 and 1280; no layout, control or focus change, and the retry controls the callers already render are untouched.
- **Any person:** the sentence names no employer and no person, so a screen-reader user and a sighted user get the same meaning; the offline sentence is the one D-1345 already ships, so the vocabulary does not fork.
- **No surprise:** the error clears on retry exactly as today; the kept vouch choice, the ethics tick and the decision itself are unchanged; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests in `client/src/pages/myCompanyInbox.*.test.tsx` cover the load, auto-claim, accept/decline, capacity and offline paths with a `TypeError("Failed to fetch")` fetch stub; they fail before and pass after.
- `myCompanyInbox.vouch.test.tsx:90-97` asserts plain words instead of the raw string, keeping its own intent.
- `pnpm check`, the affected Vitest files, `pnpm build` and design-token audit pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- REFER-queue-network-copy: registered by CEO review (D-085, D-515 stand-in, the referrer journey sign-in/review/accept focus) on `docs/ceo-review-refer-queue-network-error-20270101`. `todo`, no claim or build yet.
- REFER-queue-network-copy: in progress — DeepSeek · 9c28 — 2027-01-01 — branch agent/queue/refer-queue-network-copy
- REFER-queue-network-copy: built — DeepSeek · 9c28 — 2027-01-01 — branch agent/queue/refer-queue-network-copy — added a local `queueNetworkFailureMessage(reason, fallback)` in `client/src/pages/MyCompanyInbox.tsx` (same two sentences as D-1345's `claimedReadFailureMessage`; the local copy was chosen because moving that helper would touch `GoalReferrer.tsx`, another row's file) and applied it at the five sites: queue load, auto-claim, accept/decline, open referral capacity and the verification-error body; server messages and the `no longer available` branch keep their exact words. Red-first tests in `myCompanyInbox.pendingStates.test.tsx` (queue load network, offline, capacity), `myCompanyInbox.detailDeadline.test.tsx` (auto-claim), `myCompanyInbox.serverAccess.test.tsx` (verification check) and `myCompanyInbox.vouch.test.tsx` (accept/decline flipped from `/Failed to fetch/` to the plain sentence while keeping the vouch choice and no conversation opened) failed 6 before the change; green after: 50/50 across the four files and 123/123 across all 13 `myCompanyInbox*` files. `pnpm check`, `node scripts/design-token-audit.mjs` and `pnpm build` green on the branch merged with main. Remaining: required CI on the exact head and landing.
