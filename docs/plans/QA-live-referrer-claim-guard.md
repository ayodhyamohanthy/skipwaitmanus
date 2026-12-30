# QA-live-referrer-claim-guard: the live QA referrer-journey guard aborts the claim-on-open write, failing the open step

Registered by CEO review D-283600 (D-085, D-515 stand-in, open GitHub bug issues that no queue row covers),
30 Dec 2026, origin/main `7698585a7`, live web `47b35c146b`, live API `47b35c146b`. Tier 2,
`syncedTo: D-283600`, `dependsOn: []`.

**Human:** the dispatched live QA `referrer-journey` run must prove a referrer can open a pending request
from their inbox. Instead its own page guard refuses the claim write the product has sent on open since
D-4600, fetch rejects, the page shows "We couldn't reach skipwait.me. Check your connection and try again.",
and the `open` step fails at 320, 390 and 1280 — filing issue #7034 against a product that did nothing wrong.
Every future dispatch will keep failing the same step until the guard allow-list learns the claim write.

## Evidence, 30 Dec 2026

- **The product's claim-on-open write.** Since REFER-clarify-claim-event (D-4600, PR #6652 merged 28 Dec
  2026, commit `2af4381d2`) the referrer conversation claims a pending ask once when it opens for decision:
  `client/src/pages/conversation/ReferrerConversation.tsx:203-216` (the `decidingPending` effect) calls
  `props.onClaim` → `client/src/pages/ReferralConversation.tsx:118-120` `claimForReview` →
  `client/src/lib/threadApi.ts:287-289` `claimReferralRequest` → `POST /api/company-referrals/:id/claim`.
  The server's claim operation is the idempotent `claim:${userId}` operation.
- **The guard refuses it.** `scripts/liveQaReferrerJourney.mjs:42-50` `WRITES` lists only
  `one-click-review` (POST), `step-back` (POST), `PUT /api/referrer-preferences` and
  `referrer-fast-track/me/(deactivate|resume)`; `installReferrerGuard`
  in `scripts/live-qa-referrer-journey.mjs` aborts every other same-origin non-GET request and records it in
  `blocked`. The claim POST is not matched, so it is aborted.
- **What the run recorded.** Run [52661076420](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52661076420)
  (30 Dec 2026, API/web `47b35c146b`; artifact `live-qa-referrer-journey-47b35c146b6ee8bc4aa3826d7c1bb50a2096684f`,
  `summary.json`): `roles[0].routes[6..8]` (`/conversation/:journey-request#open`, 320/390/1280) all fail
  "an error showed: We couldn't reach skipwait.me. Check your connection and try again." and
  `routes[6].notes` reads "Writes the guard refused: POST /api/account/signup-attribution,
  POST /api/account/signup-language, POST /api/company-referrals/:id/claim, POST /cdn-cgi/rum".
  `client/src/lib/threadApi.ts:21,189-191` maps a failed fetch to that sentence, and
  `ReferrerConversation.tsx:209-213` stores the rejection in `actionError`.
- **Why it appears now.** No other `referrer-journey` dispatch appears among the last 100 `live-qa.yml`
  runs before 52661076420, and the previous workflow_dispatch was run 52158859088 on 27 Dec 2026
  (`gh run list --workflow=live-qa.yml --event workflow_dispatch`), before PR #6652 merged on 28 Dec;
  the guard allow-list was written before the claim write existed.
- **The issue.** [#7034](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/7034), open, labels bug +
  automated, created 2026-12-30T02:42:11Z from that run; no row, packet, decision or open PR names it.

## What to build (`owns`)

`scripts/liveQaReferrerJourney.mjs`, `scripts/liveQaReferrerJourney.test.ts`, this packet and its row file.

- Add `["POST", /^\/api\/company-referrals\/[1-9]\d*\/claim$/]` to `WRITES` in
  `scripts/liveQaReferrerJourney.mjs:42-47`, with a comment naming D-4600 and that the server's claim
  (`claim:${userId}`) is idempotent, so the referrer journey may claim the pending ask it opens. Update the
  doc comment above `isAllowedReferrerWrite` to name the claim write.
- Keep refusing every other write: `/progress` (Mark as referred), `/conversation` (messages),
  `screen-name`, request creation, checkout, admin routes, and the non-flow beacons
  (`/api/account/signup-attribution`, `/api/account/signup-language`, `/cdn-cgi/rum`) stay refused.

## Red-first test (fails before the change)

- `scripts/liveQaReferrerJourney.test.ts`:
  - `isAllowedReferrerWrite("POST", "/api/company-referrals/42/claim")` is `true` (fails on origin/main
    `7698585a7`, where the guard has no claim entry);
  - still `false` for `["GET", "/api/company-referrals/42/claim"]`,
    `["POST", "/api/company-referrals/0/claim"]`, `["POST", "/api/company-referrals/42/claim/extra"]`, and
    every entry in the existing refused list;
  - keep the existing allowed and refused assertions unchanged.

## 10/10 precheck (D-437)

- **Truth (D-153):** no product or copy change; the guard permits exactly one more idempotent product
  write that the journey itself performs on open.
- **Any device and width:** the test runs in node; the next dispatch captures `open` at 320, 390 and 1280.
- **Privacy and money:** no new write beyond the claim the product already sends; Mark as referred,
  messages and payments stay refused.

## Acceptance

- The red-first pin fails before and passes after; `npx vitest run scripts/liveQaReferrerJourney.test.ts`
  (Node 22) is green; `pnpm check` and required CI on the exact head pass (D-082).
- After landing: dispatch `live-qa.yml` with `mode=referrer-journey` on a quiet release (no active Deploy
  API/Web run) — the `open` step passes at 320/390/1280 with no refused claim write in its notes, and the
  next passing run auto-closes #7034 (D-409).

## Out of scope

Product code, server routes, `client/src/pages/conversation/ReferrerConversation.tsx`,
`client/src/pages/ReferralConversation.tsx`, `client/src/lib/threadApi.ts`, every other write or QA mode,
the journey script `scripts/live-qa-referrer-journey.mjs`, `.github/workflows/live-qa.yml`, prices, money
rules, legal text, login, identity, privacy, routes, schema, migrations, switches, environment keys,
dependencies and ranking order.

## Status

- QA-live-referrer-claim-guard: done — 80f9f9cad — Cline · cc17 — 2026-12-30 — branch agent/queue/qa-live-referrer-claim-guard; added the claim-on-open write `["POST", /^\/api\/company-referrals\/[1-9]\d*\/claim$/]` (D-4600, the server's `claim:${userId}` is idempotent) to `WRITES` in `scripts/liveQaReferrerJourney.mjs` and named it in the `isAllowedReferrerWrite` doc comment; red-first pin in `scripts/liveQaReferrerJourney.test.ts` failed before (`expected false to be true` at `:45`) and passes after (31/31); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main `83471b8c6`; full local vitest 35,907 passed, 8 files failed (4 pass alone on rerun — timing; the 4 `scripts/*` failures reproduce identically on clean `origin/main` in this clone: git hook template dir, `/var` vs `/private/var`, 20 s 400-commit timeout); live re-dispatch of `live-qa.yml` `mode=referrer-journey` pending (unverified).
