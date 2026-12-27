# REFER-queue-stale-request: a `/queue?request=<id>` link for a request no longer in the queue is silently ignored

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1390.md) · `agent/queue/refer-queue-stale-request` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens a link to one request — `/queue?request=<id>` from a `/referrer-home` row or a shared-request resolve — after that request was withdrawn, closed, accepted by another verified colleague, or on a different account. The queue loads and shows its normal list or empty state, the URL still says `?request=<id>`, and nothing says the linked request is gone.

## Evidence (28 Dec 2026; main `e30df91e7`; code read; existing tests)

- **Where the link comes from.** `/referrer-home` queued-request rows link to `/queue?request=${item.id}` (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:144`); a shared referral request resolves to `{ state: "review", nextHref: "/queue?request=<id>" }` (`server/requestShareStore.ts:422`); the queue's signed-out gate keeps a valid id through the door and passkey (`client/src/pages/MyCompanyInbox.tsx:120-125,364-366`, D-1356); both sign-in return helpers keep `/queue?request=<n>` (`client/src/lib/referrerSignIn.ts:113-118,130-141`).
- **The silent miss.** `requestedId = Number(requestParam)` (`MyCompanyInbox.tsx:120-121`). The deep-link effect (`:227-234`) returns while the queue is not verified, the id is not a positive integer, `requests` is empty or a selection exists; then `const requested = requests.find(item => item.id === requestedId); if (!requested) return;` (`:230-231`). A valid id that is not in the loaded inbox sets no error and no notice. With rows the page renders "Your next step" / "Read next request" and the list, desktop placeholder "Pick a request to read it." (`:433-441,501`); with no rows it renders the routing-dependent empty state "No requests right now." / "New requests are paused" / "Ready to help?" (`:410-430`). The nearby alert (`:353`) shows `error` only when `requests.length && !loadFailed && !selected`, and nothing sets it for a missing requested id; `:409` is only the failed-load state.
- **Sibling pages state the miss.** `/referrer?request=<id>` renders its unavailable alert when the claimed request cannot be loaded (D-1345); `/email-review/:linkToken` states its unavailable state and links to the inbox. `/queue?request=<id>` has no equivalent.
- **Not covered.** D-1356 (`REFER-queue-request-return`) fixes the signed-out return through the door and sign-in; the open `REFER-queue-verify-return` PR covers the unverified gate dropping `/queue?request=<n>`; D-1386 (`REFER-queue-routing-unknown`) covers the routing-read failure empty state; D-1118 and D-1396 cover accept/decline race messages; D-1345 covers `/referrer?request=<id>` load errors. Board (`docs/plans/rows/`, 1,638 row files on main `e30df91e7`) and open pull requests checked 28 Dec 2026 name none of this case.

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`** — after the queue has loaded (verified, not loading, not `loadFailed`), when the URL carries a valid positive integer `request` id that is not in `requests`, show one honest notice (`role="alert"` / status) above the list and inside the empty-state body when there are no rows: "That referral request is no longer in your queue. It may have been withdrawn, closed, or accepted by another verified colleague." Keep the URL; issue no new request or retry; clear the notice when the person selects a row, opens the next request, or the id appears in `requests`. Keep the present-request rules (pending auto-selects, claimed goes to `/conversation/<id>?from=inbox`), absent/invalid parameters (no notice) and every other state unchanged.
- **`client/src/pages/myCompanyInbox.staleRequest.test.tsx`** (new, red first; reuse the existing inbox harness pattern such as `myCompanyInbox.unhandled.test.tsx` / `myCompanyInbox.goalReview.test.tsx`): with rows `[31]` and `/queue?request=77` the notice renders and no detail opens; with an empty active queue and `/queue?request=77` the empty state plus the notice renders; `/queue?request=31` opens request 31 as today with no notice; no parameter, `?request=abc` and `?request=0` show no notice; selecting a row clears the notice.
- **`docs/plans/REFER-queue-stale-request.md`** and its row file **`docs/plans/rows/1645-REFER-queue-stale-request.json`** — row state only.

Not in scope: any API, server, route, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change; no copy change outside this one notice; the queue's existing empty, loading, error, pass, accept and tracking states.

## 10/10 precheck (D-437)

- **Any referrer, any device:** a stale `/queue?request=<id>` on phone or desktop states plainly that the linked request is no longer in the queue, with the list and normal actions still usable; a present request opens exactly as today.
- **Empty, error, offline:** the notice appears only after a successful inbox read (never during loading or the failed-load state); absent/malformed ids show today's plain queue; no new request or retry loop.
- **Truth (D-153):** the sentence says only what the loaded inbox proves (the request is not in this account's queue) and names no person, company or outcome.
- **Privacy:** no new data is read or shown; the requested id stays in the URL and is not logged.

## Acceptance

- Red-first tests in `client/src/pages/myCompanyInbox.staleRequest.test.tsx` fail before the change and pass after; the existing `myCompanyInbox.*.test.tsx` suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build`, the focused `pnpm vitest run` set and required CI on the exact head pass (D-082).
- No API, server, route, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `e30df91e7`: `client/src/pages/MyCompanyInbox.tsx:120-125,227-234,353,364-366,409-441,501`; `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:144`; `server/requestShareStore.ts:422`; `client/src/lib/referrerSignIn.ts:113-118,130-141`.
- D-1356, D-1386, D-1345, D-1118, D-1396, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-queue-stale-request: done — ad8077e59 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 63de — 2026-12-28 — branch agent/queue/refer-queue-stale-request. Built: `client/src/pages/MyCompanyInbox.tsx` states one `role="alert"` sentence (`STALE_REQUEST_NOTICE`) when the loaded queue does not hold the valid linked request id — above the list with rows and above the empty state with no rows — cleared on row select, Read next request, J/K and prev/next; present-request rules and invalid/absent params unchanged. Evidence: red-first `client/src/pages/myCompanyInbox.staleRequest.test.tsx` (3 failing before, 7/7 after); `myCompanyInbox*.test.tsx` 11 files / 100 tests pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; live readback pending the merged deploy.
