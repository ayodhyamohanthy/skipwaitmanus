# REFER-claimed-review-passed-state: after passing, `/referrer?request=<id>` says the request is not available to the person's verified employee account

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4250.md) · `agent/queue/refer-claimed-review-passed-state` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer receives the referral-request email, opens the request at `/referrer?request=<id>`, reads it, and presses **Decline respectfully** (pass privately). The page says "You passed privately." They reload the page — or reopen the email link later — and are told **"This private request is not available to your verified employee account."** with no decision card, no passed state and nothing to do but Back to `/inbox`. It was assigned to them and they passed; the screen gives a false reason and a dead end.

## Evidence (28 Dec 2026, origin/main `f3d3ffd2a9`; code read)

- **The link that brings the referrer back.** `shared/referrerRequestEmail.ts:29,34,51-62` builds the referral-request email's one link as `/refer?company=<company>&request=<id>&role=...`; `shared/referDoorArrival.ts:87-90` turns a valid arrival request into `/referrer?request=<n>`; the door's commit uses `referrerSignInHref(returnTo)` with that target (`client/src/components/refer/PolicyCheck.tsx:37,78`, `client/src/lib/referrerSignIn.ts:50-55`). After sign-in `GoalReferrer.tsx:456` reads `GET /api/company-referrals/<id>` and `:521-522` renders `ClaimedReview` while `:516` renders `DecisionRecorded` right after a decision made in the same load.
- **What passing does.** `Decline respectfully` calls `onDecide(false)` (`client/src/components/referrer/ClaimedReview.tsx:102`); `GoalReferrer.tsx:496-514` posts `POST /api/company-referrals/<id>/review` with `decision: "declined"`; `reviewReferralRequest` (`server/db.ts:5779`) reaches `passReferralRequestTx` (`server/db.ts:3824-3826`), whose patch clears `referrerId`, `referrerMessage`, `firstLookReferrerId` and `firstLookUntil`, and whose same transaction inserts the caller's `referralRequestPasses` row. The page then sets `decision = "passed"` (`GoalReferrer.tsx:506`) and shows `DecisionRecorded` (`:516`), heading "You passed privately." (`ClaimedReview.tsx:268`).
- **What the read does afterwards.** `getClaimedCompanyReferralDetail` (`server/db.ts:5552-5565`) selects only rows where `referralRequests.referrerId = userId` (`:5563`) and returns `undefined` when `passId !== null` (`:5565`). After the pass `referrerId` is null and the pass row exists; `GET /api/company-referrals/:requestId` (`server/privateReferralRoutes.ts:2246`) takes `if (!request) return res.status(404).json({ error: "This private request is not assigned to your verified employee account" })` (`:2253-2254`).
- **What the page shows.** `GoalReferrer.tsx:468-470` turns the 404 into `claimedRetryable=false` and `inboxError="This private request is not available to your verified employee account."`; `:521-534` renders `ReviewFrame screen="referrer-review-unavailable" title="Private request" backHref="/inbox"` with one `role="alert"` carrying that sentence, no decision card, no passed state, no Try again and only the Back link.
- **The passed screen already exists.** `DecisionRecorded decision="passed"` (`ClaimedReview.tsx:261-278`) renders "You passed privately." (`:268`), "Your name was never shown. Their ask is open again to other verified employees." (`:269`; open PR #6480, COPY-claimed-pass-ask-words, rewords only that sentence) and `Return to My Company Inbox` (`:273`). The page already renders it for the same decision in the same load (`GoalReferrer.tsx:516`); only a reload or a revisit falls to the 404.
- **Known remaining limit in two done rows.** `docs/plans/REFER-claimed-review-revisit-state.md:15,26` (D-1388, done) measured the passed revisit showing the not-available sentence and named it a "Known remaining limit (named, not fixed here)"; `docs/plans/REFER-claimed-review-load-error.md:24` (D-1345, done) kept the 404's not-available sentence with no Try again.
- **Not covered** (28 Dec 2026, origin/main `f3d3ffd2a9`; `docs/decisions/`, `docs/plans/rows/` and every open pull request's files checked): no row, packet, decision or open pull request names the passed-by-you revisit state on `/referrer?request=<id>`. Open PR #6480 (COPY-claimed-pass-ask-words) only rewords `ClaimedReview.tsx:269`; nothing else touches this state.

## What to build (`owns`)

`server/db.ts`, `server/privateReferralRoutes.ts`, `server/privateReferralRoutes.integration.test.ts`, `client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/goal/referrer/goalReferrer.loadError.test.tsx`, this packet and its row file.

- **`server/db.ts`**: add a narrow, ownership-scoped read for this account's own pass row on a request — whether `referralRequestPasses` has a row for `(requestId, referrerId = userId)` and whether the request is still `pending` (open) or closed — returning no request detail, no seeker identity, no note and no file data.
- **`server/privateReferralRoutes.ts`**: on `GET /api/company-referrals/:requestId`, only when `getClaimedCompanyReferralDetail` answers nothing and the caller has their own pass row on this request, answer the passed-by-you state (for example 200 `{ request: null, passedByYou: true, stillOpen }`, `Cache-Control: private, no-store`) instead of the 404; every other missing, other-account, blocked or unverified case keeps today's 404 (`:2254`) unchanged. Never release a request to an account with no own pass row.
- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**: read the passed-by-you signal and render `DecisionRecorded decision="passed" request={null} …` while the request is still open, or the same passed state with a truthful "no longer open" line when `stillOpen` is false, with `Return to My Company Inbox` as the one next step; keep every 404, 500, step-up, unverified and after-decision path unchanged. Do not edit `ClaimedReview.tsx:269` (open PR #6480 owns that wording); merge current main first.
- **Red-first tests:** `client/src/pages/goal/referrer/goalReferrer.loadError.test.tsx` (or a new `goalReferrer.passedState.test.tsx` added to owns) — a passed-by-you answer renders the passed screen with `Return to My Company Inbox` and never the not-available sentence; a 404 for any other case keeps the not-available sentence with no Try again; a failed read keeps its honest message and Try again. `server/privateReferralRoutes.integration.test.ts` — the route answers the passed-by-you state only for the caller's own pass row; a pass row for another account still answers 404.
- **Not in scope:** no copy change to `DecisionRecorded` (open PR #6480 owns the wording), no change to the pass transaction, request statuses, seeker-facing pass wording, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the account that passed sees its passed state; no one else learns anything new (every other 404 is unchanged).
- **Any referrer, desktop and phone:** a passed reload or reopened email link shows the passed state and `Return to My Company Inbox` with a 44px target; the still-open and no-longer-open cases each read truthfully.
- **Privacy (D-019(e)):** the passed signal is scoped to the caller's own pass row; no seeker name, note, file or request detail rides on it.
- **Failure stays honest:** a failed read, a 404 for another request and a step-up refusal keep their current messages and retries.

## Acceptance

- Red-first unit/route tests fail before the change and pass after: passed-by-you renders the passed screen with a next step; another account's pass or a missing request keeps the 404 sentence; a failed read keeps its honest error and Try again.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- After deploy: on `/referrer?request=<id>` pass a request, reload the page, and reopen the email link at 1280 and 390 — the passed state and `Return to My Company Inbox` show, never the not-available sentence; a different account's request id still answers the 404 sentence.
- No change to the pass transaction, request statuses, seeker-facing pass wording, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## Sources

- Code read 28 Dec 2026 (origin/main `f3d3ffd2a9`): `shared/referrerRequestEmail.ts:29,34,51-62`; `shared/referDoorArrival.ts:87-90`; `client/src/lib/referrerSignIn.ts:50-55`; `client/src/components/refer/PolicyCheck.tsx:37,78`; `client/src/pages/goal/referrer/GoalReferrer.tsx:456,468-470,496-516,521-534`; `client/src/components/referrer/ClaimedReview.tsx:102,261-278`; `server/privateReferralRoutes.ts:2246,2253-2254`; `server/db.ts:3824-3826,5552-5565,5779`.
- Packets and decisions: D-4250, D-1388, D-1345, D-1115, D-1269, D-153, D-437, D-434, D-200, D-085, D-515; `docs/plans/REFER-claimed-review-revisit-state.md:15,26`; `docs/plans/REFER-claimed-review-load-error.md:24`.

## Status

- REFER-claimed-review-passed-state: todo — registered by CEO review (D-4250) — 2026-12-28.
- REFER-claimed-review-passed-state: in progress — DeepSeek V4.1 Flash · 39d5 — 2026-12-28 — branch agent/queue/refer-claimed-review-passed-state.
