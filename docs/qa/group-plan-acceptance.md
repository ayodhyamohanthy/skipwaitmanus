# Group Plan acceptance and readiness

**Overall: the composed QA journey passes on local MySQL 8 through the real Express routes, real
MySQL stores and the real referral creator, with Chargebee and the email sender mocked. The nine
GROUP-qa gaps that blocked a real-provider or live release are fixed (D-949, branch
`agent/queue/group-qa-gaps`); both switches stay off and the owner's one-line yes to the
sales/consent wording stays with the owner.**

> **20 Dec 2026 (D-826, P0 row `P0-group-plan-switch-revert`):** PR #3752 (`685aaef4f`, merged
> `68af2fde3`) switched `GROUP_PLAN_ENABLED` and `VITE_GROUP_PLAN` on in production while the gaps
> below were still open and the owner's one-line yes to the sales/consent wording was not recorded.
> The P0 row switches both flags back to `"false"`; the "both switches stay off" state above is what
> the revert restores. The gaps below were still open at the revert; they are now fixed by the
> GROUP-qa-gaps row (D-949/D-968), while the owner's one-line yes to the sales/consent wording remains
> the open release prerequisite.

## Tested state — 2026-12-21 (GROUP-qa-gaps)

| Item | Evidence |
| --- | --- |
| Branch / code | `agent/queue/group-qa-gaps` (D-949); the composed journey `e2e/group-plan.e2e.ts` and `e2e/group-plan-fixtures.ts` updated for all nine gap fixes; exact-head CI run recorded in the pull request |
| Schema | Prepared local e2e database (`scripts/e2e-server.mjs prepare`): migration `0128_group_plan.sql` (nine group tables), `0177_group_institution_approvals.sql` (admin institution-approval store) plus the applied deploy migrations |
| Policy / catalog | `group-d413-v1`; catalog `banded-d219-v1`; fixture witness `volumeDiscountBasis: "order"`, `institutionApproved: false` (named fixture assumption, never a production default); production witness leaves the pooling basis open and reads the institution 10% from the admin approval store |
| Flags | Shipped default pinned: `GROUP_PLAN_ENABLED=false`, `GROUP_DELEGATED_SEND_ENABLED=false` (`readGroupPlanFlags({})`); the journey app injects `enabled: () => true` for the journey only |
| Command | `LANG=en_US.UTF-8 pnpm exec playwright test -c <throwaway DB-only config>` (no web server) |
| Result | **3 passed**: flags/recovery, purchase→send→privacy→decline→revocation, refunds→restart recovery |
| Typecheck | `pnpm check` clean |

The journey composes `registerGroupPlanRoutes` with real Drizzle stores over the local e2e database,
the real referral creator (`previewBandedAskCost` / `createPreparedCompanyReferralRequestInTx`) and
the real recovery/notification services. Only the external boundaries are mocked: Chargebee checkout
pages and invoice/subscription/credit-note reads, and the transactional email sender. Fictional
buyer, candidates, referrers and four listed companies are created per run under a unique suffix and
removed in `finally` (verified: zero `group-qa-%` users/companies and zero group rows remain).

## Required full-stack assertions

| Journey / boundary | Result | Evidence in `e2e/group-plan.e2e.ts` |
| --- | --- | --- |
| Initial purchase and add-one replay | PASS | Two-seat initial order: draft → quote → confirm → checkout (one recurring plan component for 2 seats + one one-time referrals component for 2 extras; one hosted page per component). One-seat addition order on the same group settles independently; the original order and its allocations are byte-equal before and after. |
| Payment negatives and partial payment | PASS | Plan component settles first → order `partially_paid`, allocations stay `awaiting_payment`, recovery view shows one paid + one pending component; referrals component settles → `settled`/`paid`. Same event id and a new event id for the same paid invoice both answer `duplicate`. No grant or email before paid (`review:candidate_unclaimed`, `notification: not_paid`). |
| Candidate claim | PASS | Token resolves without consuming and returns the allocation UUID (not the numeric activation-outbox id); wrong candidate → 409 `email_mismatch`; buyer → 409 `buyer_cannot_claim`; verified candidate binds once; replay → 404 (token consumed); claim after refund → 409 `not_paid`. |
| Allocation grants and real spends | PASS (both seats) | The admin retry route grants both claimed allocations that share one plan component and one provider subscription id: included early 3, included mid 1, purchased mid 2 for candidateA; included early 3, included mid 1 for candidateB; replay → `duplicate`; receipts match. Nine sends through the real creator across three candidates: `banded:included:early` ×3, `banded:included:mid` + `banded:free:mid` ×2, `banded:included:mid` + `banded:purchased:mid` ×2; balances and wallet free allowance decrement exactly; every debit is −1. |
| Privacy and authorization | PASS | Buyer order DTO carries no `buyerCanonicalPersonId`, `idempotencyKey`, `candidateId`, `verifiedAliasId`, `paymentComponentId`, `documentIds` or `requestId`; buyer proposal view is coarse (no note, no request id); outsider gets 404 on order/proposal/delegation; candidate view carries no buyer email/name, document bytes, numeric `buyerId` or proposal `idempotencyKey`. |
| Consent, approval, denial and revocation race | PASS | Buyer consent → 403 `candidate_proof_required`; candidate consent → 200; decline → `denied`, no debit, no request; revoke → a proposal made before revocation answers `sendable: false` and approval → 409 `delegation_inactive`; a new proposal → 409 `delegation_inactive`. The concurrent approve/revoke and refund/send races are covered by the existing real-MySQL `e2e/group-plan-send.e2e.ts`. |
| Per-allocation refund/cancellation | PASS (mounted route) | Refund before claim → `prevent_activation`, allocation `refunded`, claim refused; unspent purchased lot → `revoked` 2 units once, replay → `duplicate`, balance 0; spent shortfall → `requires_review` `spent_units`, balance unchanged and non-negative. The journey calls the mounted admin route `POST /api/admin/group-plans/refunds` (not the recovery service directly). |
| Provider/email crash and uncertain acknowledgment | PARTIAL | Restart recovery: a fresh app instance and `jobs.reconcile()` finish a claimed, ungranted allocation once (two receipts, second run no duplicates); `jobs.email()` and `jobs.activation()` report zero failures. A settled payment enqueues the activation email automatically (webhook settler) and the reconcile batch enqueues any paid allocation with no obligation (`enqueueMissingPaid`). Provider crash/uncertain-ack paths are covered by the existing unit/MySQL proofs (`server/groupPlanNotifications.test.ts`, `e2e/group-plan-send.e2e.ts`), not re-run here. |
| Disabled defaults and accepted-obligation recovery | PASS | While off, every new-creation route answers 404 before identity/body/store work; buyer recovery GET answers 200 while off; outsider 404; admin review 200 for admin, 403 for buyer. |
| Buyer/candidate screen states | NOT RE-CAPTURED | The 1280/390 captures in `design/goal-ui/captures/groups/buyer/` (28 files) and `candidate/` (16 files) cover the same screens with 0 overflow and 0 page errors per their manifests. QA did not re-capture the live browser journey; the real provider adapter now supports the plan/recurring composition and the quote witness resolves the admin institution approval. |

## Resolved gaps (GROUP-qa-gaps, D-949)

1. **Multi-seat shared plan component could not grant the second candidate** (`ER_DUP_ENTRY` on
   `tokenBalances.subscriptionId`). Fixed: a group seat binds its wallet by plan and term dates,
   never by the shared provider subscription id (`server/groupPlanGrants.ts`,
   `server/groupPlanGrantStore.ts`, `server/bandedSpend.ts`); the journey grants both seats and
   asserts both wallets, balances and receipts.
2. **Real Chargebee adapter refused plan/recurring components** (`unsupported_composition`). Fixed:
   the adapter supports the real composition with one hosted page per component — a recurring plan
   component opens `hosted_pages/checkout_new_for_items` (subscription, first-invoice-only discount)
   and a one-time referrals component opens `hosted_pages/checkout_one_time_for_items`; the
   checkout service validates each page kind against its component and reads `checkout_new` pages
   (`server/groupPlanProvider.ts`, `server/groupPlanCheckout.ts`).
3. **Production quote witness refused `group_terms_unconfirmed`** (`volumeDiscountBasis:
   "unconfirmed"`, `institutionApproved: false`, no admin institution-approval store). Fixed: the
   production witness prices identically-priced orders under both open pooling readings and refuses
   only where they differ (the owner's pooling-basis question), and resolves the institution-only
   10% from the admin institution-approval store (`groupInstitutionApprovals`, migration 0177,
   admin route `POST /api/admin/group-plans/institutions`; `server/groupPlanInstitutionApprovals.ts`,
   `server/groupPlanRoutes.ts`, `server/groupPlanReviewRoutes.ts`).
4. **Activation email enqueue was only reachable through admin retry**. Fixed: a settled payment
   enqueues each newly paid allocation's activation email automatically in the webhook settler, and
   the reconcile batch enqueues any paid allocation with no obligation (`enqueueMissingPaid`).
5. **`recoverRefund` had no mounted route or job caller**. Fixed: the admin route
   `POST /api/admin/group-plans/refunds` calls `recoverRefund` with a strict body, site binding and
   audit; the journey uses it.
6. **Candidate proposal view exposed the numeric `buyerId` and proposal `idempotencyKey`**. Fixed:
   the candidate view and list project `GroupPlanCandidateProposal` without either field.
7. **Banded plan wallets resolved to Free entitlements** (`openRequests` 3). Fixed by D-968: a
   banded plan wallet resolves to its banded label and paid open-request cap (Early to Mid 8, Mid to
   Senior 15, Senior to Executive 30), with catalog-only features at Free level.
8. **Term started at payment, not at candidate claim** (D-413 (4)). Fixed: the seat term starts at
   the candidate's claim and runs one full calendar month (`groupSeatTermEnd`), used for the
   included cycle, receipts, wallet binding and withdrawal.
9. **Claim route returned the numeric activation-outbox id**. Fixed: the claim GET and POST return
   the allocation UUID (`groupPlanAllocations.id`).

## Release readiness — 2026-12-19

_Updated 2026-12-21: the QA gaps are closed on main; the switches remain off pending the owner's one-line yes to the exact wording below._

**State: the Group switches are declared dark in the deployed config and the flip is held on the owner's one-line yes.**
`GROUP_PLAN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` are declared `"false"` in `wrangler.jsonc` vars and
`VITE_GROUP_PLAN` is declared `"false"` in the Pages build env; `.env.example` keeps all three `false`.
`server/configContract.test.ts` pins the dark declarations, the disabled parse and the Worker passthrough,
so the flip is a one-line change in each file plus the pin.

The QA gaps 1–9 that previously held the flip are fixed on main by `GROUP-qa-gaps` (D-949, D-968, PR #4134);
the composed journey passes and the resolved-gaps list above records no remaining blocking gap. D-542 records
the owner's release authority; it does not replace the owner's one-line yes to the exact sales and consent
wording below or the separate delegated-send yes. Two owner answers still hold the switches off (D-434 (3),
D-542 (3), D-760; packet §6.11):

1. **The owner's one-line yes on the exact Group sales and consent wording** (D-434 (3)). The exact wording
   shown to the buyer and the candidate is below; no sentence changes without that yes. The yes is not
   recorded as of 2026-12-21.
2. **The owner's separate yes for delegated send** before `GROUP_DELEGATED_SEND_ENABLED` flips. The plan
   switch may flip only after the first yes; delegated send stays `"false"` until this second yes.

### Exact Group sales and consent wording for the owner's one-line yes

Buyer (`/groups`, `client/src/pages/goal/groups/buyer/`):

- Goal line: "Buy and manage referral seats for your candidates."
- Recipient list: "Paste one email per line, or separate them with commas. We never create an account from this list."
- Plans: "Choose a plan and any extra referrals for each candidate. The next step shows the server quote and the full renewal terms."
- Quote: "Review the total and the renewal terms. Confirming locks this quote; you then continue to the payment provider."
- Renewal and refund terms:
  - "You are the payer and renewer for every seat in this group."
  - "Each candidate's seat starts its own full monthly term when the candidate claims it. A one-seat addition starts its own term and changes no existing seat."
  - "No proration: a seat starts a full month when claimed."
  - "A paid seat nobody has claimed stays claimable for that term and carries no new refund promise beyond the current Refund Policy."
  - "A candidate who already holds an active paid plan is left out before payment, so nobody pays twice."
- Checkout: "The order is confirmed. Continue to the payment provider to pay; nothing is charged until you complete the provider page."
- Checkout with a payment page: "Complete the payment on the provider page. We update this order when the provider confirms it."

Candidate (`/groups/claim`, `/groups/permissions`, `client/src/pages/goal/groups/candidate/`):

- Claim goal line: "Claim the referral seat bought for you."
- Claim header: "A Group Plan buyer paid for a SkipWait referral seat for your email. Only you can claim it with your own account."
- Claim next step: "Claiming binds this paid seat to your account. It does not let anyone send a referral request for you."
- Claim body: "After you claim it, you choose whether a buyer may prepare proposals for you to approve. Every send still needs your own approval."
- Claimed: "Your seat is claimed. Your own balance, documents and decisions stay yours."
- Permissions goal line: "Your Group Plan seats and proposals."
- Permissions header: "Your seat, your documents and your decisions stay yours. A buyer can prepare proposals only if you allow it, and every send needs your approval."
- Permission card: "Who may prepare proposals for you" — "A buyer can prepare referral proposals for you to review. They never see your documents or send anything until you approve each one."
- Permission length: "How long should the permission last?" — "7 days" or "30 days"; button "Allow this buyer to prepare proposals".
- Consent notice: "The buyer can now prepare proposals for you to approve. Every send still needs your approval."
- Revoke: "Revoke permission"; notice: "The permission is revoked. The buyer can no longer prepare proposals for you."

### Release and rollback checklist (after the owner's yes)

1. After the owner records the one-line yes to the exact wording below, flip `GROUP_PLAN_ENABLED` to `"true"` in
   `wrangler.jsonc` vars and `VITE_GROUP_PLAN` to `"true"` in the Pages build env; keep
   `GROUP_DELEGATED_SEND_ENABLED` `"false"` until the owner's separate yes on delegated send. Update the
   `server/configContract.test.ts` pin to `"true"` in the same pull request.
2. Protected merge, exact-main CI and both deploys; verify canonical API/web SHAs, readiness, the Group
   capabilities and the buyer/candidate UI at 1280 and 390; the live checkout handshake stops on the hosted
   page without paying. No live email or delegated request to real users. Record the exact-main CI run, both
   deploy SHAs, readiness and the live browser/checkout evidence here before marking the row done.
3. Rollback: set `GROUP_PLAN_ENABLED` and `VITE_GROUP_PLAN` back to `"false"` (and `GROUP_DELEGATED_SEND_ENABLED`
   if on); new creation and send stop, while accepted payment, refund and outbox recovery continue (D-042).

## Historical baseline and read receipt — 2026-11-25

| Item | Evidence / limit |
| --- | --- |
| Source audit | Main `f7020bb3789e562f3e7b970da6d45469fc9fbc18`; static inspection only. |
| Previous outcome | The branch held only the empty `999f0f5c4` claim; no QA implementation existed. |
| Goal | L6 saved progress: recover a paid allocation without losing work or paying twice. L3: candidate-approved referrals use the existing creator and can lead to the next request. |

## Evidence required to replace the remaining gaps

After the multi-seat grant fix and the real provider mapping land, re-run the composed journey on
the exact candidate SHA and record: the tested commit, migration path/checksum and apply-twice
result, catalog/policy fixture versions, flag settings, sanitized command output, persisted
order/allocation/provider-component receipts, request ids and ledger source/debit/reversal/outbox
rows before/after replay, race and restart, and inspected 1280/390 captures for the money, consent
and recovery states. GROUP-release separately requires the recorded Group activation authority,
policy and QA, and exact API/web release proof.
