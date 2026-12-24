# Group Plan acceptance and readiness

**2026-12-23 — [D-1148](../decisions/D-1148.md): acceptance outstanding; both switches stay off.**
Both local runs used `e2e/group-plan.e2e.ts` (blob `c9e753624`), MySQL 8.0.46, mocked Chargebee
and email, and direct cancellation service calls. Counts show included units before → cancel → replay.

- **Before (`590bd66a7`):** immediate claim hit MySQL 1406 (`sourceCycleKey` 57 characters, limit 16;
  earlier #4955 fixture `4235a9ec7`: 55). A six-hour delay left 4→4→4. The replacement cycle stayed intact.
- **After (integrated base `1fee9edc5`):** 6/6 journeys passed in 35.6 s. Both claim times gave 4→0→0;
  replacement 4→4→4. Grant and expiry cycle IDs matched; 2 purchased and 3 free units remained.
  Cleanup left zero synthetic buyers, orders or allocations.
- **Independent calendar check:** every day in 2027–2028 at `09:23:45.678Z`: 13/731 month ends wrong
  before, 731/731 correct after.

Checkout guard: `76b41d2c1`. [Independent-seat TEST proof](group-provider-contract.md) remains open.
Live delivery remains unverified; Group sales stay off.

> **20 Dec 2026 (D-826, P0 row `P0-group-plan-switch-revert`):** PR #3752 (`685aaef4f`, merged
> `68af2fde3`) switched `GROUP_PLAN_ENABLED` and `VITE_GROUP_PLAN` on in production while the gaps
> below were still open and the owner's one-line yes to the sales/consent wording was not recorded.
> The P0 row switches both flags back to `"false"`; the gaps below still block a live release and
> the "both switches stay off" state above is what the revert restores.

## Historical test run — 2026-12-21 (GROUP-qa-gaps)

| Item | Evidence |
| --- | --- |
| Branch / code | `agent/queue/group-qa-gaps` (D-949); the composed journey `e2e/group-plan.e2e.ts` and `e2e/group-plan-fixtures.ts` updated for all nine gap fixes; exact-head CI run recorded in the pull request |
| Schema | Prepared local e2e database (`scripts/e2e-server.mjs prepare`): migration `0128_group_plan.sql` (nine group tables), `0177_group_institution_approvals.sql` (admin institution-approval store) plus the applied deploy migrations |
| Policy / catalog | `group-d413-v1`; catalog `banded-d219-v1`; fixture witness `volumeDiscountBasis: "order"`, `institutionApproved: false` (named fixture assumption, never a production default); production witness counts the order's total extras (`volumeDiscountBasis: "order"`, the owner's decision 21 Dec 2026, commit f340d289e) and reads the institution 10% from the admin approval store |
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

## Historical assertions — 2026-12-21 (mocked Chargebee)

| Journey / boundary | Result | Evidence in `e2e/group-plan.e2e.ts` |
| --- | --- | --- |
| Initial purchase and add-one replay | PASS | Two-seat initial order: draft → quote → confirm → checkout (one recurring plan component for 2 seats + one one-time referrals component for 2 extras; one hosted page per component). One-seat addition order on the same group settles independently; the original order and its allocations are byte-equal before and after. |
| Payment negatives and partial payment | PASS | Plan component settles first → order `partially_paid`, allocations stay `awaiting_payment`, recovery view shows one paid + one pending component; referrals component settles → `settled`/`paid`. Same event id and a new event id for the same paid invoice both answer `duplicate`. No grant or email before paid (`review:candidate_unclaimed`, `notification: not_paid`). |
| Candidate claim | PASS | Token resolves without consuming and returns the allocation UUID (not the numeric activation-outbox id); wrong candidate → 409 `email_mismatch`; buyer → 409 `buyer_cannot_claim`; verified candidate binds once; replay → 404 (token consumed); claim after refund → 409 `not_paid`. |
| Allocation grants and real spends | PASS (both seats) | The admin retry route grants both claimed allocations that share one plan component and one provider subscription id: included early 3, included mid 1, purchased mid 2 for candidateA; included early 3, included mid 1 for candidateB; replay → `duplicate`; receipts match. Nine sends through the real creator across three candidates: `banded:included:early` ×3, `banded:included:mid` + `banded:free:mid` ×2, `banded:included:mid` + `banded:purchased:mid` ×2; balances and wallet free allowance decrement exactly; every debit is −1. |
| Privacy and authorization | PASS | Buyer order DTO carries no `buyerCanonicalPersonId`, `idempotencyKey`, `candidateId`, `verifiedAliasId`, `paymentComponentId`, `documentIds` or `requestId`; buyer proposal view is coarse (no note, no request id); outsider gets 404 on order/proposal/delegation; candidate view carries no buyer email/name, document bytes, numeric `buyerId` or proposal `idempotencyKey`. |
| Consent, approval, denial and revocation race | PASS | Buyer consent → 403 `candidate_proof_required`; candidate consent → 200; decline → `denied`, no debit, no request; revoke → a proposal made before revocation answers `sendable: false` and approval → 409 `delegation_inactive`; a new proposal → 409 `delegation_inactive`. The concurrent approve/revoke and refund/send races are covered by the existing real-MySQL `e2e/group-plan-send.e2e.ts`. |
| Per-allocation refund | PASS (refund only, not cancellation) | Refund before claim → `prevent_activation`, allocation `refunded`, claim refused; unspent purchased lot → `revoked` 2 units once, replay → `duplicate`, balance 0; spent shortfall → `requires_review` `spent_units`, balance unchanged and non-negative. The journey calls the mounted admin route `POST /api/admin/group-plans/refunds` (not the recovery service directly). |
| Provider/email crash and uncertain acknowledgment | PARTIAL | Restart recovery: a fresh app instance and `jobs.reconcile()` finish a claimed, ungranted allocation once (two receipts, second run no duplicates); `jobs.email()` and `jobs.activation()` report zero failures. A settled payment enqueues the activation email automatically (webhook settler) and the reconcile batch enqueues any paid allocation with no obligation (`enqueueMissingPaid`). Provider crash/uncertain-ack paths are covered by the existing unit/MySQL proofs (`server/groupPlanNotifications.test.ts`, `e2e/group-plan-send.e2e.ts`), not re-run here. |
| Disabled defaults and accepted-obligation recovery | PASS | While off, every new-creation route answers 404 before identity/body/store work; buyer recovery GET answers 200 while off; outsider 404; admin review 200 for admin, 403 for buyer. |
| Buyer/candidate screen states | NOT RE-CAPTURED | The 1280/390 captures in `design/goal-ui/captures/groups/buyer/` (28 files) and `candidate/` (16 files) cover the same screens with 0 overflow and 0 page errors per their manifests. QA did not re-capture the live browser journey. |

## Historical gap report — 2026-12-21 (GROUP-qa-gaps, D-949)

1. **Multi-seat shared plan component could not grant the second candidate** (`ER_DUP_ENTRY` on
   `tokenBalances.subscriptionId`). Fixed: a group seat binds its wallet by plan and term dates,
   never by the shared provider subscription id (`server/groupPlanGrants.ts`,
   `server/groupPlanGrantStore.ts`, `server/bandedSpend.ts`); the journey grants both seats and
   asserts both wallets, balances and receipts.
2. **Recurring checkout.** #4134 allowed `hosted_pages/checkout_new_for_items` per plan component.
   That did not prove independent seats. The 2026-12-23 repair restores pre-HTTP refusal for new
   plan orders in the concrete provider on TEST and live; valid one-time referral charges and
   historical page/invoice reads remain available.
3. **Production quote witness refused `group_terms_unconfirmed`** (`volumeDiscountBasis:
   "unconfirmed"`, `institutionApproved: false`, no admin institution-approval store). Fixed: the
   production witness prices identically-priced orders under both open pooling readings and refuses
   only where they differ (the owner's pooling-basis question), and resolves the institution-only
   10% from the admin institution-approval store (`groupInstitutionApprovals`, migration 0177,
   admin route `POST /api/admin/group-plans/institutions`; `server/groupPlanInstitutionApprovals.ts`,
   `server/groupPlanRoutes.ts`, `server/groupPlanReviewRoutes.ts`). Superseded 21 Dec 2026:
   the owner decided the basis is the order's total extras (commit f340d289e), so the production
   witness declares `volumeDiscountBasis: "order"` and refuses `group_terms_unconfirmed` only for a
   witness that declares the basis `unconfirmed`.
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
8. **Term start (D-413 (4)).** The local calculation moved to candidate claim. It did not prove
   a full provider-confirmed month; see the 2026-12-23 month-end and cancellation findings above.
9. **Claim route returned the numeric activation-outbox id**. Fixed: the claim GET and POST return
   the allocation UUID (`groupPlanAllocations.id`).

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
