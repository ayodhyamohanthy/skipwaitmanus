# Group Plan: execution packets for purchases, candidate activation and delegated referrals

Read `docs/BRIEF.md`, the assigned subsection below and `GROUP-bulk-oct31.md`. This is the
implementation split of the owner's October 31 direction, decided under D-200/D-223;
it is not approval of new commercial terms or a production switch. No Group Plan flow is built by this document.

| Field | Contract |
| --- | --- |
| Parent / growth loop | GROUP; L6 saved progress, with candidate-approved referrals feeding L3 |
| Registration | `GROUP-plan-split`, packet-only; `GROUP-recipients` keeps its existing branch and holder |
| Baseline | Main `47e8f6645`, November 25, 2026; register through D-399; claim `d16a563a7`, GPT-6.1 Sol · 01aa |
| Instruction refresh | D-400's founder-protection amendment read on main `30d2f6ebe`: preserve the fixed super administrator and consume existing admin/alert helpers |
| Prior outcome | October 31 direction recorded; #1601 registered the parser and this packet task; no Group runtime or migration exists at this baseline |
| Branches / files | Each row's exact `branch`, `owns` and dependencies are in `assignments.json`; every child updates only its own Status line here |
| Landing | Protected merge-commit auto-merge and required CI, every tier; no independent-review/model gate (D-370) |
| Activation | Group switches start off; only `GROUP-release` can propose activation after the commercial answers and full acceptance |

## 1. Goal and user model

A group buyer pastes candidate emails, checks the recipients and server quote, pays through Chargebee,
and can recover each candidate's allocation. A candidate retains their own account, balance, documents
and decisions. After that candidate grants permission, the buyer can prepare referral requests for the
candidate to approve and send through the existing referral flow. Initial seats and later one-seat additions
are part of the same group; a failed addition cannot damage a paid original purchase.

The buyer expects an exact bill and truthful progress, the seeker expects control of their identity and
applications, and the referrer expects the same private, relevant requests as today. Preview before commitment,
explicit candidate approval and recoverable partial fulfillment follow the existing D-096/D-097 principles;
these are design judgments, not measured conversion gains. Measure aggregate recipient-validation completion,
quote-to-checkout, verified-paid-to-claimed/active, oldest failed activation/email, and proposed-to-approved-to-sent.
Never put recipient addresses, notes or documents in analytics. No new tracking SDK or service.

## 2. Binding rules

- October 31: "Groups can buy a certain number of seats or can increase 1 by 1 post a group buy."
- `GROUP-bulk-oct31.md` §Product contract 1: "Validate, normalize and deduplicate; preview invalid/duplicate
  rows before checkout; never silently charge for dropped recipients. Existing-account lookup must not
  expose account existence or private data to an institute."
- The same contract: "Payment is not proof the buyer controls a candidate's identity, email, resume or
  referral consent" and "Do not quietly reduce that intent to gifting only."
- The same contract: "Paid-but-partly-activated must remain visible and recoverable"; do not invent expiry,
  redistribute candidate balances, remove existing benefits or charge again to recover.
- D-219: "buying never unlocks another level"; spending order is included at the level, free allowance,
  then purchased; founding places are issued and never recycled. `docs/PRICING.md` owns the frozen book.
- D-367: "the price shown is the price charged, with no fee line"; no GST while D-007 applies.
- D-019(e)/D-030/D-049/D-057: the candidate's normal sign-in and verified aliases remain authoritative;
  a referrer sees the name/files only after their own acceptance. No group login or impersonation.
- D-034/D-047/D-147: spend only at first visibility, hold when allowance is missing, and keep the charge
  spent on every employee decline. A group purchase buys no outcome, rank, referrer access or first look.
- D-060: pending-action transactional email, preferences respected, at most one per person per day.
- D-065: no agent real-money QA. TEST provider keys are used only inside Actions under D-387 (4).

## 3. Current behaviour, verified in code

Line anchors are on the baseline above; builders locate the named function again before editing.

| Evidence | Consequence for this build |
| --- | --- |
| `server/bandedCheckout.ts:135`, `startBandedPlanCheckout`: one user, one plan, active-plan and application refusals; `:158` creates one intent and founding reservation | A buyer's existing checkout cannot activate an uploaded list of candidates. Do not loop it with their ids or change the consumer gate. |
| `server/bandedCheckoutProvider.ts:42`, `createBandedPlanPage`: quantity 1 on `checkout_new_for_items`; `:57`, `createBandedReferralPage`: item-price charge lines and fixed-amount discount | Bulk recurring quantities, mixed plans and added-seat proration are not proven by the consumer adapter. Row 6.2 must prove the provider contract first. |
| `server/bandedGrantStore.ts:47`, `createBandedCheckoutIntent`; `drizzle/schema.ts:1500`, `bandedCheckoutIntents`: one user and unique site/invoice | A group needs separate immutable order/allocation receipts. Reusing one invoice as many consumer intents collides. |
| `server/bandedGrants.ts:91`, `fulfillBandedPlanSubscriptionTx`: sets one user's wallet and included cycle; `:246`, extras: purchase key is site/invoice/level | Replaying this function once per candidate can overwrite a plan or collapse ledger keys. Group grants need allocation-specific provenance and a typed adapter. Existing loose adapter types are not a template for new code. |
| `server/bandedSpend.ts:20`, `readBandedAllocationTx`; `:39`, `spendBandedReferralTx`; `:97`, `refundBandedDebitTx` | Retain the existing balance/spend order and lot links. Test group grants through real spend/reversal/refund paths, including later purchases. |
| `server/bandedCheckoutStore.ts:26`, `reserveFoundingPlace`: counter then membership locks; `drizzle/schema.ts:1476`, membership has unique site/subscription | Bulk founding allocation needs a compatible reservation design; one shared group subscription cannot simply be inserted once for every candidate. Never change the cap. |
| `server/db.ts:166`, `resolveLoginIdentity`; `drizzle/schema.ts:59`, `verifiedLoginAliases` | Exact verified alias and canonical owner are the identity source. An uploaded email and `users.email` alone are not proof. |
| `server/chargebeeRoutes.ts:414`, authenticated webhook: independent subscription/payment obligations; `server/chargebeePendingReconcile.ts:78`, recovery through provider truth | A group dispatch must own its event without falling through to legacy grants, while preserving non-group obligations and recovery. |
| `server/privateReferralRoutes.ts:801`, create route; `:852`, `createCompanyReferralRequest` call | Delegation calls the same creator as the candidate, with fresh company, document, cost, block and cap checks. No second referral engine. |
| `server/agentSendApproval.ts:73`, `decideAssistantApprovalWithAgentSend`; `shared/seekerAgents.ts:57`, seeker-created grants | Existing agent grants belong to the seeker, not an institution. Borrow the approve-every-send pattern; never hand a group an agent key or infer consent from payment. |
| `server/emailDelivery.ts:71`, `createTransactionalEmailSender` returns provider acceptance, not inbox delivery | Persist an outbox, leases and attempt results. "Sent" cannot mean the person received or opened an email. |

## 4. Contracts every child preserves

### 4.1 Flags, authorization and routing

`GROUP-contracts` declares `GROUP_PLAN_ENABLED=false`, `GROUP_DELEGATED_SEND_ENABLED=false` and
`VITE_GROUP_PLAN=false` in `.env.example`; server readers enable only the exact string `true`.
Forward server keys through `src/worker.ts`, validate config, and test the declarations/passthrough.
The separate send switch requires the group switch. Off means no menu/CTA, no group database/provider/email
mutation, and 404 from new application routes before reads. The capabilities response may expose only disabled
booleans, without authentication/account data. Existing consumer routes and flags are unchanged.

Recovery of an already-created group payment, grant, refund or outbox obligation continues while new sales are
off (D-042). Distinguish create/consent gates from recovery dispatch. UI hiding is never authorization.
No new auth provider, account role, dependency or paid service. New routes use the existing session resolver,
same-origin mutation protection, Zod validation, bounded inputs and `private, no-store` responses.

Proposed routes: buyer `/groups` and `/groups/:groupId`; candidate `/groups/claim` and
`/groups/permissions`; APIs under `/api/group-plans`. The mount row binds exact methods/paths from the
shared contracts once. Place the buyer entry in existing account navigation; the candidate's paid activation
email and their own Requests/approvals flow are entry points. There is no standalone contact-sales substitute.

### 4.2 Orders, allocations and money

`GroupPlanOrder` is an immutable, versioned server snapshot: group/buyer/site, initial or add-seat intent,
normalized recipient set, per-recipient plan/level quantities, currency/billing route, catalog and approved-policy
versions, integer minor-unit amounts, discount allocation, total and fingerprint. A changed recipient, quantity,
currency, policy or catalog needs a new confirmation. The client supplies neither a price nor eligibility.
Duplicates/invalid entries must be reviewed; never silently omit them at quote or checkout.

Every paid seat has its own allocation, independent of the payer's wallet, plus provider-component receipts.
Seat count derives from verified-paid allocations, never a client increment. An add-seat order belongs to an
existing buyer-owned group and adds exactly the confirmed candidate(s); a one-seat order is valid. Replaying an
addition adds nothing; failing it changes no original allocation. No unassigned paid seats or minimum quantity
are invented: initially seats correspond to the confirmed recipient list (a changeable implementation assumption).

No paid entitlement or activation email before a verified matching payment. Claim and activation are separate:
a paid allocation may await the candidate's existing secure sign-in and consent. Do not provision a user, alias,
password or session from a buyer's email list. Once claimed, grants go only to that canonical candidate.
An existing paid plan, conflicting alias, deleted/suspended account or elapsed paid term is a visible candidate/admin
review state, never an overwrite, merge, new full term or buyer-visible account-existence answer.

The quote can build against fixtures for explicit policy versions. Production returns
`group_terms_unconfirmed` before creating a payable intent if any commercial dimension in §8 is unresolved.
No undefined choice is represented as a zero discount or an implicit term. The 10% permission applies only
to institution purchases; buyer text cannot assert entitlement. How institution eligibility is evidenced is part
of the approved policy, not a new automatic email-domain test.

### 4.3 Persistent schema and transactions

Contract row defines the typed states and exact DDL blueprint before the migration row starts. Required entities:

| Entity | Minimum invariant |
| --- | --- |
| `groupPlanGroups` | Buyer canonical user, site, stable opaque id; deletion cannot cascade away paid evidence. |
| `groupPlanOrders` | Immutable snapshot/fingerprint, buyer/group foreign keys, kind, policy version; unique site/buyer/idempotency key; status and oldest-first recovery index. |
| `groupPlanAllocations` | Order/recipient index and normalized email; nullable canonical candidate bound only after proof; immutable plan/units/amount share; unique order/recipient; paid/claim/activation/review timestamps. |
| `groupPlanPaymentComponents` | Site, order/component/attempt, page/invoice/subscription binding and expected/verified amount/term; unique page/invoice binding and monotonic state/version. |
| `groupPlanProviderEvents` | Unique site/event and refund identifiers, component foreign key, validated outcome/amount/term and processing receipt; many renewal/refund events can refer to one invoice/component without colliding. No raw provider bodies. |
| `groupPlanGrantReceipts` | Unique allocation/provider-term/level/kind; exact ledger row ids and remaining/revoked provenance. Payment and candidate proof required. |
| `groupPlanEmailOutbox` | Allocation/purpose obligation, destination (private), token hash/expiry, attempts, lease, next attempt, provider acceptance and failure code; per-person/day send claim. |
| `groupPlanDelegations` | Candidate, buyer, group, explicit draft/propose scope, consent version, expiry, revocation and revision; no auth tokens. |
| `groupPlanSendApprovals` | Candidate-owned proposal, delegation revision, exact job/note/candidate-selected files and accepted quote fingerprint, expiry, idempotency key, executed request id; one committed request at most. |

Use existing ledger tables for grants/spends, not a second balance. New receipt identifiers must fit existing
column bounds; use validated digests where needed. The schema must make cross-group/order joins impossible
through foreign keys or transaction predicates and tests. All new table/query paths have ownership negatives.
Recipient lists, resume identifiers and tokens are excluded from public logs, Sentry and artifacts.

Use application timestamps. Transactions lock group/order/allocation records before candidate wallet/level
rows, with a documented stable ordering for multiple recipients. Any operation touching founding state locks
the existing site/plan counter before membership/reservation rows, and before wallet locks; plan ids and candidate
ids are sorted. No network call under database locks. The migration's unique constraints settle races.
If current locks cannot compose safely, stop that integration and amend the contract with evidence.

SQL is additive, guarded and apply-twice safe; no historical backfill, seed grants or enum reordering.
Allocate the next free migration number against main and open PRs at claim, pin that exact file in the registry,
and publish the checksum. Migration production acceptance precedes schema-dependent code. Rollback keeps
tables/receipts; forward-fix recovery, never drop purchases. This registration allocates no number or production SQL.

### 4.4 Payment and recovery state machines

Order states: draft -> quoted -> creating_checkout -> pending_payment -> paid -> activating -> complete;
refusals/failures use explicit `requires_review`/cancelled states. Multi-component payments also expose
`partially_paid`; never call the whole order paid before every priced obligation is satisfied. Per-allocation
state is independent, so a crash at candidate 10 resumes there without granting candidates 1-9 again.
Provider-contract evidence decides the supported hosted-page composition; do not pretend a many-plan cart is
one consumer subscription. Quote/confirmation must show any separate payment steps before commitment.

Webhook, authenticated return recovery and scheduled reconciliation call one settlement service. Match
site, buyer's provider customer, immutable component/intent, exact items/quantities, amount and currency.
The December 7 technical ruling in [DECISIONS](../DECISIONS.md) separates verified preclaim funding from
claim-time service evidence: funding proves only money actually received and attributable to an allocation
and buyer, never a monthly term or grant. Candidate claim must establish independent actual provider
subscription, paid invoice and current-term evidence bound to that allocation and buyer before grants.
The buyer remains the recurring payer; no term begins before claim, each term is a full month and no
proration is introduced. Catalog, discounts, founding caps/price locks and refund rights remain unchanged.
Subscription `active` or browser success alone is not paid evidence. A recognized group event cannot
credit the buyer through a legacy path. Unknown/mismatched events create a durable review obligation;
retryable database failure returns non-2xx and rolls back. Both obligations in a combined event remain recoverable.

Retain explicit partial/uncertain funding and refund recovery independently of term confirmation. Preserve
applied `0128_group_plan.sql` unchanged; any genuinely new storage obligation needs normal ownership and
migration-first coordination. This packet clarification changes no shared contract, SQL or runtime itself.

Grant keys include site, allocation, provider invoice/term, level and grant kind. Preserve lot ids through spend,
withdrawal and provider refund. The same invoice funding different candidates must not collide. Full refunds
revoke only that allocation's attributable unspent purchased units once; spent/partial/ambiguous amounts go to
review under existing policy, never a negative balance or seizure of another purchase. Refund-before-claim or
before-grant prevents later activation. Cancellation ends only the applicable included term and cannot erase
free/purchased balances. No automatic customer refund right, reassignment or unclaimed-allocation expiry is added.

Group recovery jobs are bounded, oldest first, leased and observable through the existing jobs framework.
Alerts are durable and sanitized. Crash/response loss after provider acceptance is recorded as uncertain and
reconciled; never promise exactly-once inbox delivery from an SMTP/HTTP acceptance. No blind automatic retry
around a payment failure. Recovery notes name the failing boundary and available admin action.
Use the existing admin authorization and alert envelope/recipient helpers as updated under D-400; no Group
module carries a literal administrator mailbox or new password/credential path. The permanent founder's
super-administrator access and canonical aliases can never be removed or suspended by a Group action.

### 4.5 Candidate-approved referrals on behalf

Changeable technical assumption under D-200, following the existing D-141 approve-every-send pattern:
the candidate grants a particular group buyer permission to draft and propose requests, with an expiry they
can see and immediate revocation. Each actual send still requires the candidate's own session approval.
This delivers on-behalf preparation and execution with consent; it is not gifting-only and not impersonation.
No unattended batch sends, general API key, delegated purchases or bypass of normal candidate limits.

Buyer sees their supplied recipient address, their own draft and coarse allocation/proposal progress only.
They get no candidate login method, unrelated wallet/history, resume bytes, referrer identity, private reply,
block reason or employer decision. Candidate selects their own resume and confirms the exact final note,
company/job and current cost. A group grant never unlocks candidate documents or an unaccepted referrer's DMs.

At send, re-check candidate/account state, grant revision/scope/expiry/revocation, proposal ownership/expiry,
document ownership, current quote/coverage and all existing creator rules. Revocation and execution serialize
under the grant/approval locks; the successful creator result, origin/audit and approval completion must have a
durable common idempotency/reconciliation path. Do not copy an approval-before-create gap from an older adapter.
Response loss returns the original request; it never sends twice. Candidate denial/revocation spends nothing.

## 5. Execution order and ownership

All new rows append at the FIFO tail; no existing row is reordered or claimed here. Each row is one file-owned
slice, its own branch/lane, and shares this packet's invariants. `dependsOn` names output, never a shared file.
Overlaps with current billing, schema, notification, navigation and agent work are announced at claim; the later
lander merges main and preserves both changes (D-309/D-314). No ACK from a particular model is a gate.

| Row | Tier | Output needed before it | Outcome / section |
| --- | --- | --- | --- |
| GROUP-terms | 3 | none; owner answer | Record the single commercial answer batch in §8; no runtime or legal edit |
| GROUP-contracts | 1 | GROUP-recipients | Shared schemas, pure state transitions, DDL blueprint, disabled flag readers; §6.1 |
| GROUP-provider | 1 | GROUP-contracts | Source-backed hosted-page/payment component adapter and fixtures; §6.2 |
| GROUP-migration | 1 | GROUP-contracts | Empty durable tables, actual MySQL/apply-twice and production checksum; §6.3 |
| GROUP-schema | 1 | GROUP-migration | Matching Drizzle models and readiness, no behavior switch; §6.3 |
| GROUP-orders | 1 | GROUP-schema | Owned draft/order/allocation repository and initial/add-one operations; §6.4 |
| GROUP-quote | 1 | GROUP-contracts | Frozen-book server quote, explicit policy or refusal; §6.4 |
| GROUP-checkout | 1 | GROUP-orders, GROUP-quote, GROUP-provider | Immutable intent before provider call and recoverable page binding; §6.5 |
| GROUP-payments | 1 | GROUP-checkout | Verified-paid group receipts and one settlement service; §6.5 |
| GROUP-claim | 1 | GROUP-payments | Inbox-proven canonical candidate binding without account creation; §6.6 |
| GROUP-grants | 1 | GROUP-claim | Per-candidate keyed paid-term/extra grants into existing ledger; §6.6 |
| GROUP-email-day-claim | 1 | GROUP-migration | Additive atomic recipient/day activation-email claim row before any sender; §4.3, §6.7 |
| GROUP-notifications | 1 | GROUP-payments, GROUP-email-day-claim | Capped paid-activation email outbox and retry, no marketing; §6.7 |
| GROUP-recovery | 1 | GROUP-grants, GROUP-notifications | Refund/cancellation, reconcile, daily checks and audited review; §6.7 |
| GROUP-delegation | 1 | GROUP-claim | Candidate grants/revokes draft/propose access; §6.8 |
| GROUP-send | 1 | GROUP-delegation, GROUP-grants | Candidate-approved send through existing creator; §6.8 |
| GROUP-api | 1 | GROUP-recovery, GROUP-send | Mount the complete services, jobs and authorization once; §6.9 |
| GROUP-buyer-ui | 1 | GROUP-api | Existing-account entry -> recipients -> quote -> checkout -> progress/add one; §6.10 |
| GROUP-candidate-ui | 1 | GROUP-api | Sign-in -> claim -> benefits -> consent -> approve/decline/revoke; §6.10 |
| GROUP-qa | 1 | GROUP-buyer-ui, GROUP-candidate-ui | Isolated full-stack journeys, negative/race/recovery proof; §6.11 |
| GROUP-release | 1 | GROUP-qa, GROUP-terms, BANDED-release | Explicit Group activation word, exact-SHA release/rollback proof; §6.11 |

`GROUP-terms` is the only owner-parked decision row: its release condition is an authenticated answer to §8,
recorded in the register and pricing/contract docs. Other rows build and land disabled against explicit policy
fixtures; no commercial answer is inferred. `GROUP-release` waits on that output and its own explicit activation
authority. D-399 permits build-ahead preparation, never choosing a reserved answer or landing an owner-held row.

## 6. Per-row build and red-first verification

Every subsection is its row's execution packet. Before edits, name exact planned paths from that row's `owns`,
re-read them and their callers, write its regression/contract tests, run them red, then implement and commit/push
the coherent green change. First commit updates that row's Status. No child changes prices, login, legal copy,
another row's status, or enables a flag. New module names below are planned, not claims that they exist.

### 6.1 GROUP-contracts

Own `shared/groupPlan.ts`, its tests, `server/groupPlanFlags.ts`, config-contract tests, `.env.example`,
Worker passthrough, and `docs/plans/GROUP-schema-contract.md`. Export inferred Zod types for GroupPlanOrder,
GroupPlanAllocation, GroupPlanQuote, GroupPlanPolicy, ProviderComponent, CandidateClaim, Delegation and SendApproval;
closed state/error unions, strict request/response allowlists, safe integer amounts, normalized parser output,
versioned policy/fingerprint inputs and transaction dependency interfaces. Keep Node crypto out of browser contracts.
The exact column/index/FK/check DDL blueprint is `docs/plans/GROUP-schema-contract.md`; migration builder does not invent new states.
Tests reject unknown fields, duplicate recipients/levels, negative/overflow amounts, cross-currency sums,
missing consent/payment evidence, invalid transitions and enabled-send-with-group-off. Round-trip valid payloads.
Pin public DTOs without private candidate/referrer fields and no I/O in shared modules. No database queries yet.

### 6.2 GROUP-provider

Own `server/groupPlanProvider.ts`, provider tests and `docs/qa/group-provider-contract.md`.
Read current official Chargebee docs for item-price quantity/discount/recurring checkout, one-time checkout,
invoice/payment/renewal/refund events, pagination and idempotency. Cite URLs and checked dates; mock HTTP first.
Export a typed provider adapter for the immutable component contract, never the recipient list. Prove how a
single-band group, mixed-band order and one added seat map to existing item prices and payer/customer receipts.
If the provider requires separate hosted pages, expose exact components/payment progress for confirmation;
never introduce an unapproved Group SKU or claim cross-page atomicity. Economics/proration come only from policy.
Tests verify exact form fields, nonempty idempotency key, bounded deadlines, safe provider response validation,
wrong-site refusal and page-loss recovery. Any TEST I/O uses the existing Actions-only key, no automatic card
attempt, captcha workaround, live customer/price modification or settings change. An unsupported API is reported
with its documented limit and a bounded alternative, not hidden behind a successful fixture.

**December 7 execution ruling (D-200/D-407/D-428/D-475):** continue disabled implementation, keeping
`GROUP-provider` at `todo`. The recurring `paid` component's subscription/current-term requirement cannot
represent a preclaim funding receipt; separate the evidence phases under §4.4 without weakening that
existing validator. The actual provider mapping remains implementation/acceptance work. No indispensable
unavailable capability, paid setting or account denial is proven, so do not repark the Group chain at `owner`.
Only a newly evidenced indispensable founder account/capability/settings/spend step is routed separately.

Preserve [draft #1631](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1631) and
[source receipt c295df678](https://github.com/ayodhyamohanthy/skipwaitmanus/blob/c295df678c51c793f5c36a5c85d8eab65906dfa3/docs/qa/group-provider-contract.md#2-supported-boundary-and-remaining-provider-contract);
no unlanded source or QA document is imported by this ruling. The December 7 ruling requires pre-HTTP plan refusal
until documented hosted funding, allocation reservation/application, the claim-start first invoice, buyer
recurring consent/renewal and refund/replay/crash recovery are demonstrated for all three plan order shapes.
Local deterministic contracts and mocked HTTP may proceed; fixtures never establish provider support.
Do not invent provider calls, change the approved payment semantics or declare provider acceptance complete.

**Implementation drift:** Since #4134 (adapter commit `7383c13c1`), the adapter sends
`POST /hosted_pages/checkout_new_for_items` per recurring component. `planGroupGrant` calculates seat dates
locally from `claimedAt` using a subscription ID that seats may share. This neither changes D-413 (4) nor
proves isolated funding or a provider-confirmed term per seat.

Pin full-month ends with UTC time unchanged: Jan 31 2027 → Feb 28 2027 and Jan 31 2028 → Feb 29 2028.
After a later claim, cancellation must match only the granted included cycle. Grants key it by `claimedAt`
(`server/groupPlanGrants.ts:208–235`); recovery uses the component's `termStart`
(`server/groupPlanRecovery.ts:592–603,956–969`). Different keys alone do not prove a database cancellation failure.

Official sources checked 2026-12-07: [hosted collection](https://apidocs.chargebee.com/docs/api/hosted_pages/collect-now.md)
collects due invoices without a documented arbitrary amount; [customer collection](https://apidocs.chargebee.com/docs/api/customers/collect-payment-for-customer.md)
describes due/unpaid invoices and surplus, while [excess-payment recording](https://apidocs.chargebee.com/docs/api/customers/record-an-excess-payment-for-a-customer.md)
records offline money. [Subscription creation](https://apidocs.chargebee.com/docs/api/subscriptions/create-subscription-for-items.md)
starts immediately by default and applies available balances. [Hierarchy](https://www.chargebee.com/docs/billing/2.0/customers/account-hierarchy)
has separate payment/invoice owners but select-plan/support prerequisites; its necessity/availability here
is unproven. [Gifts](https://www.chargebee.com/docs/billing/2.0/subscriptions/gift-subscriptions) exclude
Razorpay and are non-renewing; [advance renewals](https://apidocs.chargebee.com/docs/api/subscriptions/charge-future-renewals.md)
require an active subscription and enabled feature. These limits narrow options; they neither prove a full
approved funding-to-claim mapping nor universal provider impossibility. Full lifecycle and TEST proof remain.

Additional sources checked 2026-12-07: the [advance-payment FAQ](https://www.chargebee.com/docs/billing/2.0/kb/billing/can-i-collect-advance-payment-from-customers-for-multiple-months-and-do-the-billing-monthly-or-quarterly)
does not support online collection for its manual-credit workflow; this is not a universal API prohibition.
[Apply payments](https://apidocs.chargebee.com/docs/api/invoices/apply-payments-for-an-invoice.md) consumes
unused transaction money against an existing invoice, not a future allocation reservation. Prove isolation
from unrelated invoices and earlier seats' renewals before using any shared customer surplus; the
[Credits Flexibility settings](https://www.chargebee.com/docs/billing/2.0/invoices-credit-notes-and-quotes/credit-notes#credits-flexibility)
are not permission to change this site's configuration. [Razorpay Cards](https://www.chargebee.com/docs/payments/2.0/payment-gateways-and-configuration/razorpay-cards)
requires new payment-method setup for other subscriptions; a funding card alone proves no claim-time mandate.
The [Advance Invoices guide](https://www.chargebee.com/docs/billing/2.0/invoices-credit-notes-and-quotes/advance-invoices)
permits basic generation by default; scheduling requires support/dunning, while the API cited above requires
an active subscription. No unavailable paid feature is inferred. Document the actual provider-resource,
reservation and consent sequence before adding funding DTOs/storage; the phase split is not a substitute
for that proof. Preserve the recurring-paid validator and applied 0128 unchanged.

### 6.3 GROUP-migration and GROUP-schema

Migration owns only next-free `drizzle/deploy/*_group_plan.sql`, `e2e/group-plan-schema.e2e.ts` and this packet;
schema row owns matching `drizzle/schema.ts`, `server/schemaReconcile.ts` and `server/groupPlanSchema.test.ts`.
Follow §4.3 and pin the exact SQL path at allocation. Test real MySQL uniqueness, foreign keys, invalid states,
orphaned account retention, TEST/LIVE separation, immutable receipt binding and concurrent same-key inserts.
Apply twice with existing representative identity/wallet/ledger rows; zero original rows or balances change.
Record production migration/checksum acceptance before the schema row lands. Schema row compares models/readiness
to the accepted SQL and keeps all old consumers compatible. No runtime service or fake allocation seeds.

Migration allocation: `drizzle/deploy/0128_group_plan.sql`, reserved November 30 against main `fa74b4eb2` and open PR file lists (0127 belongs to #1594). SHA-256: `6d72eb06c2909a15f2894e3adbe9382b83385adf58fcb0c679555e9a522155dd`. The nine table definitions match the published blueprint; only guarded creation/deferred-FK application and explicit InnoDB are added. Real-MySQL CI and production ledger/checksum acceptance remain unverified. Existing transaction predicates must enforce cross-group/order ownership; foreign-key existence alone is not authorization.

**0161 `group_email_day_claim`** is allocated by `GROUP-email-day-claim` (D-522) on `agent/queue/group-email-day-claim`, December 17 2026, against main `e843b91fa` and all open pull-request deploy paths (main now ends at 0160: 0159 `work_email_recheck` and 0160 `request_share_publications`). `drizzle/deploy/0161_group_email_day_claim.sql` SHA-256 `c2697504a5040445412aa767fcb73e9cb01a64698de27b670841ca121cbf7d3e` adds one empty additive table `groupPlanEmailDayClaims` with primary key (`recipientKey`, `utcDay`), the `group_plan_email_day_claim_day_idx` day index and two enforced shape checks: `recipientKey` is `person:<canonicalPersonId>` or `email:<sha256 lowercase hex of the trimmed, lowercased address>`, and `utcDay` is a `YYYY-MM-DD` shape computed by the application from its own timestamp. It holds no token, token hash, body, address or marketing field, has no foreign key and no historical backfill; the nine 0128 tables are unchanged. `e2e/group-email-day-claim-migration.e2e.ts` proves discovery, a fresh apply and replay over populated claims, 0128 preservation, the exact columns/indexes/checks and a concurrent three-worker race on the same recipient and day on real MySQL 8.0.46 (5/5 pass locally). Exact-head CI, protected landing, production migration apply/checksum and any runtime sender remain unverified.

### 6.4 GROUP-orders and GROUP-quote

Orders owns `server/groupPlanStore.ts`, `server/groupPlanOrders.ts` and their tests. Export buyer-scoped
create/read/update-draft, lock-order/allocate and add-seat operations against §4.2/4.3. Closed/paid snapshots
cannot be edited. Caller-supplied buyer/candidate ids are never trusted. Foreign group/order/allocation is 404.
Tests use two buyers, two candidates, same-key changed bodies, concurrent additions and failed-addition rollback;
one paid seat appears once and existing seats never change. No account-existence lookup in buyer responses.

#### GROUP-orders implementation boundary (December 6, 2026)

- `createGroupPlanStore(db)` uses the migrated 0128 Drizzle models, not process-local state. Its
  `withGroup` boundary resolves the session user to an unsuspended canonical buyer, scopes site/environment,
  then locks group → order → sorted allocation IDs. Recipients are never looked up as accounts.
- `createGroupPlanOrders(store)` exports `createDraft`, `updateDraft`, `confirmDraft`, `readOrder` and
  `readAllocation`. `createDraft` accepts the strict shared initial/addition selection request plus a UUID
  request key. A later addition needs an existing buyer-owned paid order; one recipient is sufficient.
  New writes check `GROUP_PLAN_ENABLED`; owned recovery reads remain possible while creation is off.
- A draft stores explicit `unconfirmed` policy/catalog markers, zero non-payable amounts and no allocation.
  `draftFingerprint` binds every selected recipient, plan, extra quantity, currency and intent; update requires
  the current witness. A reused create key with different current selections conflicts, including after an edit.
- `confirmDraft` takes the buyer's strict quote-id/fingerprint confirmation and a **server-authorized**
  `GROUP-quote` result as separate arguments. The latter is never an HTTP body: quote eligibility, current
  policy/catalog and institution approval remain the quote/checkout owners' responsibility. This service
  revalidates the complete quote digest, then binds scope, order, selections and issue/expiry window under
  its group lock. A changed selection/policy/catalog needs a new quote and confirmation, not an overwritten order.
- Confirmation freezes the order and inserts exact per-recipient amount shares in one transaction; allocations
  remain unbound and `awaiting_payment`. No payment, wallet, founding place, candidate proof or email is created.
  Same-quote replay returns existing allocation IDs without another insert, including after expiry/payment.
  A different-key concurrent reservation for the same still-live group recipient refuses before any second seat.
- Buyer projections omit canonical/alias/payment-component IDs and account state. Paid-seat counts derive only
  from allocations in paid/claimed/activating/active states with both stored payment witnesses; no client count.
  Foreign nested IDs return the same 404. Raw store errors must use the existing sanitized API error boundary.
- `e2e/group-plan-orders.e2e.ts` adds local-MySQL proof to the existing journey collection: buyer/candidate/site
  isolation, canonical aliases, stale/tampered/expired confirmation, concurrent initial/addition replay,
  same-recipient races, immutable quoted/paid originals, and rollback after a real allocation insert failure.
  Its synthetic paid receipts are fixtures, not a provider/payment acceptance claim. No new dependency or SQL.
- 10/10 precheck: every audience/entry/device/language receives the same ownership and retry guarantees; no
  account-existence answer or partial addition leaks through. Human: autonomy and uncertainty reduction
  (`docs/PSYCHOLOGY.md`), preserving candidate control and the buyer's original paid seats. UI accessibility,
  slow/offline presentation, actual payment/provider recovery and canonical release remain their existing rows.

Local proof on the implementation checkpoint: seven focused suites pass **198 tests**; all **six MySQL
8.0.46 journeys** pass, including the real insert-failure rollback and simultaneous additions. Focused static
typechecking of both modules, their unit tests and the journey file passes; `pnpm build` passes. The first
combined check timed out at repository-wide `pnpm check --incremental false` with no diagnostics; it is not
recorded as a full typecheck pass. Exact-head required CI and composed Group acceptance remain unverified.


Quote owns `server/groupPlanQuote.ts`, its tests and the shared quote schema only. Derive item prices and
units from `shared/planFamily.ts`, `shared/bandedCatalog.ts` and the parser, not copied amounts. Export
`quoteGroupPlan` with a server-supplied approved-policy witness or `group_terms_unconfirmed`.
Known 10% arithmetic is integer-only, with a documented deterministic line-allocation algorithm whose shares
sum to the exact invoice total; a rounding witness cannot change the approved total. Do not choose stacking,
pooled volume thresholds, eligibility, renewal/addition discount or founding treatment. Tests cover each explicit
policy fixture, INR/USD, rounding, safe-integer overflow, 500/501 recipients, stale catalog/policy,
outside-band/application restrictions, and a missing policy before any payable intent or provider request.

### 6.5 GROUP-checkout and GROUP-payments

Checkout owns `server/groupPlanCheckout.ts`, `server/groupPlanCheckoutRoutes.ts` and tests. Buyer confirmation
binds the complete quote/recipient/component fingerprint to a durable order before provider access. Check both
flags and policy, canonical buyer, exact group ownership, application gate and founding reservation outcome.
Re-check catalog/provider price and handle reservations under the established counter order. Persist each page
binding before returning it; response loss reconciles the same component inside provider replay rules. Old keys
never silently open another chargeable page. Tests assert zero provider calls on every refusal, cross-buyer
recovery 404 before lookup, changed-body conflicts, provider timeout and uncertain-bind recovery.

#### December 7 checkout integration boundary

Read receipt: official takeover `559cba7f3` retains `cf2167a7d` and draft #1646;
current main `27afc941d`, BRIEF/PRD/instructions, continuity/collaboration/gate,
the Group packets, payments runbook and decisions through D-480 were inspected.
The previous claim that all dependency modules are absent is obsolete: orders,
shared contracts and the provider adapter now exist. No dependency is taken over.

Three current contracts must compose before a payable checkout can be implemented:

- `shared/groupPlanQuote.ts` requires one `banded_plan` line per recipient.
  `server/groupPlanProvider.ts` `validatedOrder` refuses every `plan`/`recurring`
  component before HTTP. The existing adapter therefore cannot create a hosted
  checkout for any valid initial or added-seat plan quote. Keep that refusal;
  the December 7 provider ruling requires actual claim-start funding, reservation
  isolation and buyer recurring consent, not a new funding DTO or mocked support.
- `planGroupCheckout` returns a single page containing all one-time components,
  and `createGroupCheckoutPages` returns every component ID on that page.
  `groupPlanPaymentComponents` has a unique `(site, environment, providerPageId)`
  index and one item/amount per row. Binding that page to multiple rows violates
  the migrated contract; binding it to only one loses exact component recognition.
  Do not drop the index, collapse distinct items or silently split payment pages.
  GROUP-provider must establish its supported page/component mapping; any needed
  additive storage contract follows the normal migration-first route.
- `server/groupPlanQuote.ts` currently exports only `priceGroupPlanLine` and
  `allocateGroupPlanDiscount`, not the §6.4 server-authorized `quoteGroupPlan`
  policy/catalog/eligibility boundary. The strict quote parser and
  `confirmDraft` explicitly do not establish that authority. Checkout cannot
  accept a buyer's parsed snapshot as an approved quote or silently choose the
  missing eligibility evidence.

These are bounded integration dependencies, not a new founder/settings block or
permission to park the whole Group chain. GROUP-checkout remains incomplete on
its existing carrier while the provider/quote owners establish those contracts.
Independent authorized work proceeds. No runtime, SQL, provider call, payment,
email, grant, money rule, commercial term or flag is changed by this receipt.
Human/10-of-10 bar: a buyer gets the exact confirmed bill and recoverable payment
progress without duplicate pages; a candidate retains a full term starting at
their own claim. Uncertainty reduction and autonomy (`docs/PSYCHOLOGY.md`) justify
showing the unsupported boundary rather than inventing activation. Composed
audience/device/accessibility/offline and canonical proof remain unverified.


Payments owns `server/groupPlanPayments.ts`, `server/groupPlanPaymentStore.ts`, their tests and the
`server/chargebeeRoutes.ts` group dispatch hunk plus tests. Export one typed settlement function for webhook,
return and reconcile. Preserve existing webhook auth and independent non-group obligations. Group invoice
recognition is a durable binding, never a prefix from untrusted `pass_thru_content` alone. Tests include unsigned,
unpaid, wrong customer/site/amount/currency/item/quantity, unknown invoice, delayed/reordered duplicate events,
subscription-active-but-unpaid, partially paid components and a transaction failure after several allocations.
Assert no legacy/buyer grant, no email on unpaid, and no partial committed receipt on failure.

#### December 16 unblock ruling (D-522)

Read receipt: official unblock `ZCode · 0374` on the lock branch, main `79632df84`.
`GROUP-payments` merged PR #1633 with zero files; `server/groupPlanPayments.ts` and
`server/groupPlanPaymentStore.ts` are absent. `GROUP-checkout` merged only a docs
handoff (#1646); its runtime files are absent. `GROUP-quote` merged only
`priceGroupPlanLine`/`allocateGroupPlanDiscount` (#1632), not the `quoteGroupPlan`
policy boundary. `GROUP-provider` still refuses `plan`/`recurring` components in
`validatedOrder` (#1631), as the December 7 receipt recorded. `groupPlanEmailOutbox`
has no recipient/day claim and there is no candidate email-preference store.

The four incomplete upstream rows keep their IDs, order lanes, tiers and `owns` and
move to absent fresh carriers under D-373 (6): `GROUP-provider` →
`agent/queue/group-provider-complete`, `GROUP-quote` → `agent/queue/group-quote-complete`
(back to `todo`), `GROUP-checkout` → `agent/queue/group-checkout-complete`,
`GROUP-payments` → `agent/queue/group-payments-complete`. New `GROUP-email-day-claim`
(depends on `GROUP-migration`) adds only the additive atomic per-recipient/day claim
row before any sender; `GROUP-notifications` depends on `GROUP-payments` and it.
Claim links reuse `mintClaimToken`/`hashedClaimToken` in `server/groupPlanClaim.ts`.
The D-060 activation email is transactional, not marketing: no marketing preference
or new preference store is invented. No paid-email-on-unpaid and no commercial
answer changes. Group stays off (`GROUP_PLAN_ENABLED = false`); `GROUP-release` stays
`owner`.

#### December 18 checkout boundary (implementation)

`server/groupPlanCheckout.ts`, `server/groupPlanCheckoutRoutes.ts`, `server/groupPlanFounding.ts`
and the additive group helpers in `server/bandedCheckoutStore.ts` implement the disabled
checkout boundary without changing `server/groupPlanProvider.ts`, `server/groupPlanQuote.ts`,
SQL or flags. The service verifies the confirmed quote digest, stored order, current
D-413 policy, current catalog witness, line prices, bands and the application gate; reserves
one founding seat per recipient under the established counter-first order (leaving
`subscriptionId` null so one shared group subscription never enters the consumer unique
index); persists order `creating_checkout` and component rows before the provider price read;
and binds every one-component page before returning its URL. Same-key response loss replays
inside the provider replay window, an old unbound key is refused after that window, and a
changed body conflicts. The provider adapter's pre-HTTP `plan`/`recurring` refusal is
preserved; a page carrying more than one component is refused before any provider action
because the migrated `(site, environment, providerPageId)` index holds one row. Reality
remains: no provider call, payment, migration or activation is proven; until GROUP-provider
publishes a compatible mapping, a real plan quote stops at the preserved refusal.

### 6.6 GROUP-claim and GROUP-grants

Claim owns `server/groupPlanClaim.ts`, `server/groupPlanClaimRoutes.ts` and tests. Export paid-allocation
claim/read functions using only the caller's exact verified alias and canonical person, plus a hashed,
short-lived claim token when the email link needs one. The token is not login authority: GET never consumes;
the existing sign-in returns to a token-free path and candidate POST confirms.

The alias is the locator, so the token-free path is a real route, not only a client state:
`readAllocationForCaller` resolves a signed-in caller's seat from their own verified aliases, and
`GET|POST /api/group/claim` serve it beside the token pair. It answers only a paid or already-claimed
seat whose exact normalized address is one of the caller's, refuses the buyer and another person's
claim before any button is offered, and refuses `allocation_ambiguous` rather than guessing when two
seats match two of the caller's aliases; the confirmed POST then binds through the same
`claimAllocation` rules. A candidate who opened the email on one device and signed in on another is
never left at a dead end. No token/email in URLs sent to
analytics, logs, referrers or sign-in return parameters; use the existing fragment/claim pattern where needed.
Tests cover unverified/wrong alias, token theft/replay/expiry, simultaneous aliases, suspended/deleted accounts,
refund-before-claim, second candidate and buyer attempting the claim. Payment alone binds no identity.

Grants owns `server/groupPlanGrants.ts`, `server/groupPlanGrantStore.ts`, tests and narrowly scoped existing
ledger/spend integration tests. Grant only a paid, candidate-bound allocation for the confirmed provider term.
Do not overwrite an existing personal or group subscription, refill a spent cycle on replay, or restart an elapsed
term. Park the unsupported state privately. Store allocation-specific ledger receipt keys and source provenance;
use typed adapters and the existing banded included/free/purchased rules. Tests execute grant -> spend ->
pre-pickup withdrawal, claim/decline -> withdrawal, provider refund and later-purchase isolation, two recipients
funded by the same invoice, repeated term events, cancellation/late renewals and concurrent claim/refund.
Purchased units must retain lot attribution; test actual creators/ledger consumers, not only a mock increment.

### 6.7 GROUP-notifications and GROUP-recovery

Notifications owns `server/groupPlanNotifications.ts`, its tests and templates in that module. A verified paid
allocation creates one activation obligation even when candidate activation waits. Use the existing transactional
sender and canonical public origin; no email before payment, no credentials or private candidate details in buyer
mail. Lease claims, capped exponential retries (five attempts, then durable admin review), recipient/day cap,
preferences and provider-accepted/failed/unknown states. Test crash before/after send, retry/backoff, duplicate
payment, same-person multiple allocations and no second acknowledged send. Do not claim inbox delivery.

Recovery owns `server/groupPlanRecovery.ts`, `server/groupPlanRefunds.ts`, their tests, group portions of
daily money checks and the existing audited admin review UI/API. Re-read provider records through §6.5's
settlement function, retry only failed allocation obligations, and provide authenticated buyer recovery plus
admin-only review with immutable audit. Handle confirmed refunds/cancellation as §4.4 requires, including a
refund that arrives before the paid event. No new refund promise, automatic real-money payout or raw balance edit.
Test response loss, out-of-order refund/renewal, spent shortfall, two invoices at one level, bounded repeated
job runs, transaction rollback, failed email, lost alert acknowledgement and recovery while sales are off.
Daily checks reconcile paid totals, allocation shares, grants/debits/revocations, seat counts and founding counts.

### 6.8 GROUP-delegation and GROUP-send

Delegation owns `server/groupPlanDelegation.ts`, its route/test files and shared delegation schemas.
Implement §4.5's candidate-only consent/revoke and buyer draft/propose, default no grant. Scope binds group,
buyer, candidate, explicit expiry and revision; a second buyer or revoked revision sees no candidate data.
Test denial with no consent, another group's paid allocation, suspension, expiry, revoke/regrant and
absence of documents/identities/private history in every buyer DTO.

Send owns `server/groupPlanSend.ts`, route/tests, the minimal existing creator hook and its regression tests.
Candidate approval carries the accepted cost, final note and candidate-owned attachments to the real creator.
All D-034/D-047/D-147, company cap, first-look, work-domain, block and pre-acceptance privacy tests stay green.
Tests race two approvals, revoke versus execution and provider-refund versus approval; interrupt after creator
commit before approval completion and replay to the same request. No auto-send or buyer-selected candidate identity.
Audit actor and candidate separately with sanitized ids, never misleading attribution to an AI agent.

### 6.9 GROUP-api

Own the new `server/groupPlanRoutes.ts` composition and tests, the group-only registration hunk in
`server/_core/index.ts`, group job registration/contracts/tests, and the AGENTS living map. Mount upstream
routes with real storage/provider/identity adapters, not placeholder dependencies. Register bounded group
reconcile, activation and email jobs once. Tests start the real Express route stack and prove end-to-end DTOs,
unauthenticated and cross-buyer/candidate denials, no group reads/writes when off, preserved consumer webhook
obligations and recovery while creation is off. Missing schema/config fails visibly before a provider side effect.
No unrelated refactor of the large route/db files.

Bound API surface (GROUP-api, 19 Dec 2026):
- Buyer orders/quotes: `POST /api/group-plans/orders`, `PUT|GET /api/group-plans/orders/:orderId`,
  `POST /api/group-plans/orders/:orderId/quote`, `POST /api/group-plans/orders/:orderId/confirm`,
  `GET /api/group-plans/orders/:orderId/allocations/:allocationId` (404 while off).
- Checkout: `POST /api/group-plans/orders/:orderId/checkout`, `POST .../checkout/recover`.
- Claim: `GET|POST /api/group/claim/:token` (404 while off).
- Delegation: `GET /api/group-plans/delegations/:delegationId`, `POST /api/group-plans/delegations`,
  `POST /api/group-plans/delegations/:delegationId/revoke`.
- Send: `POST|GET /api/group-plans/delegations/:delegationId/proposals`, `GET /api/group-plans/proposals`,
  `GET|POST /api/group-plans/proposals/:approvalId`, `POST /api/group-plans/proposals/:approvalId/decision`.
- Recovery (works while creation is off, D-042): `GET /api/admin/group-plans/review`,
  `POST /api/admin/group-plans/review/:allocationId`, `GET|POST /api/group-plans/orders/:orderId/recovery`.
- Chargebee webhook `settleGroupPayment` (GROUP-payments) and jobs `group-plan-reconcile`,
  `group-plan-activation`, `group-plan-email`.

### 6.10 GROUP-buyer-ui and GROUP-candidate-ui

Use `DESIGN.md`, the existing Goal primitives and approved goal doctrine. Before design work, inspect existing
flows and research references under the applicable design skill; capture existing relevant entry points. No
new visual system or nested-card scaffolding. Buyer owns `client/src/pages/goal/groups/buyer/**`; candidate owns
`client/src/pages/goal/groups/candidate/**`. Each has its own component tests and capture subfolder.

Buyer: paste -> valid/invalid/duplicate preview -> per-candidate plans/referrals -> server quote and full cost/
renewal terms -> confirmed provider component(s) -> paid/partial/activation/email progress; resume or add one
from the original group's page. Candidate: existing sign-in -> private paid-allocation confirmation -> benefit
status -> grant/deny draft permission -> exact request/resume/cost approval -> result/revoke. Payment/claim is
never consent to delegation. Component tests cover loading, empty, validation, stale quote, refused/pending/
partial payment, email retry, error and offline. Screens show one next step and one black commit.

The buyer row owns only its `/groups` route/navigation hunk; candidate row owns only its claim/permissions
route hunk and the Requests/approval entry. Both integrate current main and preserve each other's App routes.
The existing entry modules are `client/src/components/AccountMenu.tsx` and `client/src/pages/MyRequests.tsx`;
there is no `GoalAccountMenu.tsx` or `goal/requests/` route to invent.
Feature off shows no buyer entry and no new public promises. Capture actual 1280/390 pixels for every money,
consent, failure and recovery state; no product sample records. Test data stays in isolated fixtures.

### 6.11 GROUP-qa and GROUP-release

QA owns `e2e/group-plan.e2e.ts`, supporting fixtures and `docs/qa/group-plan-acceptance.md`.
Use an isolated QA MySQL database, fictional buyer/two candidates/referrer, mocked email and provider TEST/mocks;
never real recipients, payment, production SQL or unlimited demo exceptions for ordinary accounts. Prove initial
purchase, one-seat addition, partial payment, candidate claim, included/free/purchased spend, candidate-approved
on-behalf send, pre-acceptance privacy, decline/withdraw, revocation, duplicate events, refund and recovery after
process restart. Pin both flags off as the shipped default. If TEST payment automation is blocked, use the current
owner payment evidence route; never work around the provider's bot check. Record exact tested SHA/schema/policy,
real request/ledger evidence, redacted provider receipts and inspected 1280/390 captures, plus remaining gaps.

Release owns this packet, acceptance/pricing docs, declared config/Pages build flags and their contract tests.
First require §8 recorded answers, every child acceptance, the banded release/spend path, and explicit owner
authority for Group sales and delegated-send activation. Consumer BANDED-release approval is not Group approval.
Keep unresolved combinations disabled even if a switch is set. After protected merge and applicable exact-main
CI/deployment gates, verify canonical API/web SHAs, readiness, group capabilities and UI at both sizes. A live
checkout handshake stops on the hosted page without paying. No live email or delegated request to real users
is authorized by this packet. Disable new creation/send to roll back; accepted payment/refund/outbox recovery
continues. Done requires actual release evidence, not this packet, a fixture suite or a workflow upload.

## 7. Common verification and stop conditions

Each row: focused red-first tests and existing affected controls, `pnpm check`, `git diff --check`; runtime rows
also the applicable full gate/build and required CI on the composed head. Schema rows need actual MySQL and
production migration receipts. UI rows need inspected pixels. No skipped/weakened login, money, privacy or
existing paid-path assertions. Green required CI is the landing gate; independent review is optional (D-370).

Before calling a child complete, check with file/test evidence: (1) wrong buyer/candidate/site cannot act;
(2) no grant/email precedes paid evidence and candidate proof; (3) replay/crash/refund changes each allocation
once and leaves other purchases alone; (4) consent and current-cost checks survive a revoke/send race;
(5) off flags preserve existing users and accepted-payment recovery; (6) the row's actual API/DB/UI evidence
matches its claim. Packet-specific checks in §6 supplement, rather than replace, the existing controls.

Stop only the affected boundary and report evidence if a named current function changed, a transaction cannot
preserve existing ledger/identity semantics, the provider cannot represent the approved terms, a migration
number collides, the DTO exposes private state, or an action needs an unresolved owner decision. Update exact
scope/contract through normal docs routing; do not invent an API, balance, signup, refund or provider setting.
Push coherent work and report the real state, then take the next eligible task (D-235/D-399).

## 8. One commercial answer batch for the owner

`GROUP-terms` carries these questions together. They are unresolved in the October 31 direction and frozen
catalog; the recommendations below are proposals, not approved policy, and must not be implemented as defaults.

| Question | Recommendation, rating and strongest counterargument | Boundary waiting |
| --- | --- | --- |
| How is an institution purchase qualified, and how do 10% and volume discounts combine, including a later single seat? | Retain the institution-only 10%; explicitly approve its evidence rule and addition eligibility; choose the larger applicable discount rather than stacking, 7/10. This avoids compounded reductions; the counterargument is that institutions may expect both discounts. Non-institution buyers receive no institution discount. | Active policy and payable quotes; arithmetic/validation build against explicit fixtures. |
| Who renews/pays, when does a candidate's term start, and is a one-seat addition prorated/aligned? What happens to a paid unclaimed seat or a candidate already on a plan? | Buyer remains payer; an added seat starts its own full provider-confirmed monthly term without changing existing seats; no automatic proration, replacement, expiry or refund promise, 6/10. Independent dates are predictable but create billing clutter and can waste time before claim; approve the intended unclaimed/existing-plan treatment explicitly. | Provider payable composition, recurring grant interpretation and release; stores can retain exact provider evidence now. |
| How do group seats count toward the existing founding cap/price lock, and what initial minimum applies? | Count each issued candidate membership against the same existing cap, never recycle it, and use one candidate as the minimum, 7/10. It preserves consumer fairness but a large group can consume many founding places. Group billing cannot silently create extra caps or free places. | Founding reservation policy and release; all concurrency/storage work remains buildable. |

**Owner answer (D-413 (4), Nov 27 2026, approved policy; replaces "unapproved" above for these three questions):**
1. The institution-only 10% applies only to an institution the admin approves through the existing review, never to an individual buyer. When the institution 10% and a volume discount both apply, the larger one applies, never both; a later single-seat addition follows the same rule.
2. The buyer is the payer and renews. Each candidate seat starts its own full, provider-confirmed monthly term when the candidate claims it; a one-seat addition starts its own term and changes no existing seat; no automatic proration. A paid seat nobody has claimed stays claimable for that term and carries no new refund promise beyond the current Refund Policy. A candidate who already holds an active paid plan is not issued a seat: the quote leaves them out before payment, so nobody pays twice.
3. Every issued candidate membership counts once against the existing founding cap and price lock and is never recycled; the minimum group is one candidate.

Separate final release question after QA: approve the exact Group sales/consent wording and production activation
with the recorded policy and acceptance report. No new Terms/Privacy/Refund sentence is authored here.
The default visibility/approve-every-send assumption in §4.5 requires no extra data use or relaxed consent;
any proposal for wider buyer access or unattended sending returns to the owner first.

## 9. Delivery evidence and Status

For every child, replace its own line with session, branch/head, decisions checked, red/green test output,
PR/required-CI link and the applicable migration/QA/release evidence. Distinguish implementation, verified
payment, claimed allocation, activated benefits, provider-accepted email and complete user journey.

- GROUP-provider: owner — unblock ruling (D-1248) — ZCode · fb72 — 2026-12-25 — the block is valid: the remaining §6.2 independent-seat TEST proof needs a Chargebee catalog change (a credit unit and a credit-grant item price, a new SKU/price/term) for the Credit Grants ledger funding route, which D-1166 reserves to the owner. The row moves to `owner` with `needsAccess: "owner-catalog-change"`; the question to the owner is whether to authorize that catalog change or take another route. Release condition: the owner's answer; then the row returns to `todo` for the §6.2 TEST proof. No provider call, catalog write, payment or switch change.
- GROUP-provider: todo — verification re-sync (D-986) — Kimi k3.1 pro · 2393 — 2026-12-25 — against main `80b579d9c` and live web/API `72f050400fba`: PR [#5130](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5130) (head `50b16a4d1`, required checks green; merge `d5bc4e5d0`) is docs-only and is in both; focused provider/events suites 333/333 pass; live health `ready`, `schemaReconciled: true`, both switches off, and `/groups`, `/groups/claim`, `/groups/permissions`, `GET`/`POST /api/group-plans/orders` and `/api/group/claim/x` answer 404 while live orders still refuse `plan`/`recurring` before HTTP (`server/groupPlanProvider.ts:126-128`). Still open, so the row stays `todo` on fresh carrier `agent/queue/group-provider-independent-seat-proof-20261225`: §6.2 independent-seat TEST lifecycle proof (single-band, mixed-band and added-seat hosted funding/reservation, paid first invoice and full month at claim, buyer recurring consent/mandate, refund/replay/crash recovery). The December 24 research found the Credit Grants ledger route needs a credit unit and credit-grant item price absent from the banded catalog — the owner catalog step under D-1166; no provider call, catalog write, payment or switch change was made. The next session should report that owner step rather than rebuild.
- GROUP-provider: in progress — new-provider-19/deepseekv4.1-flash-1214 · da3c — 2026-12-24 — takeover on `agent/queue/group-provider-independent-seat-proof` (claim `8d04d7bdb`); focused provider/events suites 333/333 pass. §6.2 independent-seat TEST proof remains open: the Chargebee Credit Grants ledger (`ledger_operations/authorize` → `capture_authorization`/`release_authorization`) is the first documented hold-then-capture primitive, but it operates on a subscription's credit balance funded through a credit-grant item price; the banded catalog has no credit unit or credit-grant item price, so this route needs a catalog change (owner step under D-1166). Quotes convert to invoices; advance invoices/`terms_to_charge` operate on active subscriptions. No compliant complete route is established; no provider call, catalog write, payment or switch change ([research](../qa/group-provider-contract.md#december-24-ledger-and-quote-research-takeover-new-provider-19deepseekv41-flash-1214--da3c)). Sales off.
- GROUP-provider: in progress — GPT-6.3 Astra (Xingchi 7) · 3cbb — 2026-12-23 — takeover `a9c8e1946` on `agent/queue/group-provider-grants-recovery` (D-1148): pre-HTTP guard `76b41d2c1`; [local results](../qa/group-plan-acceptance.md) on base `1fee9edc5`: 6/6 MySQL journeys with mocks, 731/731 month ends. Post-merge `todo`: §6.2 independent-seat TEST proof on `agent/queue/group-provider-independent-seat-proof`. Sales off.
- GROUP-provider: block cleared — DeepSeek V4.1 Flash · 91f3 — 2026-12-23 — [D-1166](../decisions/D-1166.md): the D-1148 carrier landed the grants/recovery fixes (#5034 `633542eeb`); keep `todo` on `agent/queue/group-provider-independent-seat-proof` for §6.2 independent-seat TEST proof, claimed by GPT-6.3 Astra · 8300. Mock transport is not provider acceptance; no activation or real payment.
- GROUP-plan-split: original packet/registry work by GPT-6.1 Sol · 01aa — 2026-11-25 — claim `d16a563a7`, implementation `369f8d1dd`; prior evidence: `pnpm check`, focused `nextTask`/`queueGate`/`decisionIdCheck` 208/208, five registry integration tests, 455-row/20-child order validation and picker simulation passed. PR #1609 merged 2026-11-25T08:55:21Z as `dadc0528975dc4bc7fc6fefb8adc1799fe36acee` from exact head `c0cc452c8c84cb02a1ad937a5a4c55f885e87067`; required CI [run](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/45579946145) passed typecheck, 3 unit shards, aggregate tests, production build and e2e journeys. Reconciled by Codex GPT-6.1 Sol · 721e against main `f7020bb37`, D-398–D-405, sources `BRIEF`, `AGENTS`, `BUILD_CONTINUITY`, `COLLABORATION`, `PRD`, `DECISIONS`, `GROUP-bulk-oct31`, packet, `PRICING`, `DELEGATION`, and actual prior outcome. Fresh standard focused run is blocked by sparse setup: missing `server/_core/testCredentialGuard.ts`; no runtime/payment/email/migration/activation.
- GROUP-terms: done — Claude Code · 33aa, 2026-11-27 — owner answer recorded as D-413 (4) and in §8 above; Group sales stay off until GROUP-release.
- GROUP-contracts: in progress — GPT-6.1 Sol · e09c — 2026-11-29 — integrated carrier `55af16a92d` from current main `a71286d89d`; shared strict contracts, pure transitions, default-off flags/config passthrough, and DDL blueprint implemented. Proof: focused contract/config suite 156/156, `pnpm check`, token audit, migration/deploy-trigger checks, and `pnpm build` pass. Required CI, MySQL/apply-twice proof, production migration acceptance, and Group activation remain UNVERIFIED; no provider, payment, email, or runtime switch was enabled.
- GROUP-provider: still todo — GPT-6.3 Astra (ZCode) · 0900, 2026-12-23 — [#2878](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2878) `278051b6c` added the read-only payment-source reader `retrieveGroupPaymentSource` ([CI 50060082203](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50060082203)). D-986 on `4235a9ec7`: `pnpm check` and 686/686 focused tests passed; live API ready, sampled `GET /api/group-plans/orders` and `GET /api/group/claim/x` returned 404; `/groups` rendered `NotFound` on the same web SHA. Across every day in 2027 and 2028 at `09:23:45.678Z`, `groupSeatTermEnd` differed from the Gregorian target-month last-day clamp on 13/731 dates (Jan 31 2027 → Mar 3, not Feb 28). The grant test’s provider and claim timestamps yield different cycle keys; database cancellation and the Chargebee TEST lifecycle remain unverified. §4.4/§6.2 still require proof of hosted funding, per-allocation reservation/application, a paid first invoice and full term at claim, buyer recurring consent/renewal and refund/replay/crash recovery for all three order shapes. Group sales stay off.
- GROUP-migration: implementation pushed — GPT-6.1 Sol · 27e6 — 2026-11-30 — nine-table migration and five MySQL scenarios in [#1685](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1685), implementation `a78f200ecb`; local typecheck/lint/blueprint parity pass, and CI [46417293605](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46417293605) typecheck/build pass. MySQL execution, merge and production checksum acceptance remain unverified: GitHub API returned 403 rate-limit exceeded at 12:20:38 UTC. Official report/next claim require that API and were not retried; no manual marker, global task block or Group activation.
- GROUP-schema: done — verified 2026-12-22 (verification re-sync, D-986) by Kimi k3.1 pro · 8972 against main `4653cc59e` — [#1649](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1649) (head `3e191c7a7`) is merged as `8082ea9fa`, an ancestor of main; its required CI passed on that exact head (typecheck, three unit shards, aggregate unit+component+route, e2e journeys, production build, queue gate, release captures plan, CodeQL and all three Analyze jobs success; only the auto-merge and capture-matrix entries skipped). The nine exact-0128 Drizzle models still match the accepted SQL: `server/groupPlanModels.test.ts` 21/21 and `server/groupPlanSchema.test.ts` 24/24 pass on the head merged with current main, including the reconcile-readiness drift/recovery case. Production 0128 is the published file byte for byte (SHA-256 `6d72eb06c2909a15f2894e3adbe9382b83385adf58fcb0c679555e9a522155dd`) and the live runtime readiness passes with the Group check: `https://skipwait.me/api/health/ready` answers 200 `{state: "ready"}` and `/api/health` `schemaReconciled: true`, and `server/schemaReconcile.ts:2952` runs `validateGroupPlanSchema` unconditionally. Both Group switches stay off (`GROUP_PLAN_ENABLED` false at `wrangler.jsonc:101`, `VITE_GROUP_PLAN` false at `.github/workflows/deploy-pages.yml:136`); no runtime service, flow, order, grant or activation was added and no old consumer changed. Prior implementation evidence (GPT-6.1 Sol · 6383, 2026-12-06): local focused 265/265, all seven MySQL 8.0.46 scenarios, typechecks, build and migration lint; production 0128 checksum/apply accepted by [46419612119](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46419612119).
- GROUP-orders: done — 5175a3c81 — verified 2026-12-22 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `8c63a2ab9` — [#1634](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1634) (head `7da7d024e`) is merged as `5175a3c81`, an ancestor of main and of the live API `e623838a9` and web `a1ab409da`; its exact-head required CI passed on `7da7d024e` (typecheck, three unit shards, aggregate unit+component+route, e2e journeys, production build, queue gate, release captures plan, CodeQL and all three Analyze jobs success; only the auto-merge and capture-matrix entries skipped). On current main `8c63a2ab9`, `server/groupPlanStore.test.ts` and `server/groupPlanOrders.test.ts` pass 9/9 and the six local-MySQL journeys in `e2e/group-plan-orders.e2e.ts` pass 6/6 (owned drafts replay once, changed bodies and optimistic edits refused, buyer/candidate/site/environment isolation, atomic immutable confirmation, concurrent one-seat additions replay once and leave the paid original untouched, allocation insert failure rolls back the addition, distinct-key simultaneous additions cannot reserve the same recipient twice). Code read on main: `server/groupPlanStore.ts` exports `createGroupPlanStore` with `withGroup` resolving the session user to an unsuspended canonical buyer and locking group → order → sorted allocation IDs; `server/groupPlanOrders.ts` exports `createGroupPlanOrders` with `createDraft`, `updateDraft`, `confirmDraft`, `readOrder`, `cancelDraft` and `readAllocation`; buyer projections omit `buyerCanonicalPersonId`, `idempotencyKey`, `candidateId`, `verifiedAliasId` and `paymentComponentId`, and recipients are never looked up as accounts. Both Group switches stay off (`GROUP_PLAN_ENABLED` false at `wrangler.jsonc:101`, `VITE_GROUP_PLAN` false at `.github/workflows/deploy-pages.yml:136`); live `https://skipwait.me/api/health/ready` answers 200 `{state: "ready"}` and `/api/health` `schemaReconciled: true`, and `/api/group-plans/orders`, `/api/group/claim/x` and `/api/group-plans` answer 404. Not part of this row's acceptance: the composed Group journey (`e2e/group-plan.e2e.ts`, GROUP-qa) and release activation (GROUP-release) remain open; no runtime, payment, provider, email, schema or switch change. Prior implementation evidence (GPT-6.1 Sol · 5dee, 2026-12-06): takeover `98a52d669`, integration `e5c03709f`; 198 focused tests, six MySQL journeys, focused source/test typecheck and build pass.
- GROUP-quote: done — ca9a97e11 — verified 2026-12-22 (verification re-sync, D-986) by new-provider-19/deepseekv4.1-flash-1214 · 6be8 against main `6598c4b2f` — [PR #2716](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2716) (head `ba542ebdb`) is merged as `ca9a97e11`, both ancestors of main and of the live API `e623838a9` and web `a1ab409da`; its exact-head required CI run [49862401786](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/49862401786) concluded success. On current main `6598c4b2f`, `server/groupPlanQuote.test.ts` passes 46/46 (catalog-derived INR/USD prices, integer-only 10% largest-remainder allocation, safe-integer overflow, 500/501 recipients, stale catalog/policy, outside-band/application restrictions, explicit policy fixtures and `group_terms_unconfirmed` before any payable intent). Code read on main: `server/groupPlanQuote.ts` exports `quoteGroupPlan`, `priceGroupPlanLine`, `allocateGroupPlanDiscount`, `GROUP_PLAN_APPROVED_POLICY` and `GROUP_PLAN_CATALOG_WITNESS`; `shared/groupPlanQuote.ts` holds the quote request/line/fingerprint schemas; `server/groupPlanRoutes.ts` calls `quoteGroupPlan` on `POST /api/group-plans/orders/:orderId/quote`. Both Group switches stay off (`GROUP_PLAN_ENABLED` false at `wrangler.jsonc:101`, `VITE_GROUP_PLAN` false at `.github/workflows/deploy-pages.yml:136`); live `https://skipwait.me/api/health/ready` answers 200 `{state: "ready"}` and `/api/health` `schemaReconciled: true`, and `/api/group-plans/orders`, `/api/group-plans/orders/1/quote`, `/api/group/claim/x` and `/api/group-plans` answer 404. Not part of this row's acceptance: the composed checkout/QA and release activation (GROUP-checkout, GROUP-release) remain open; no runtime, payment, provider, email, schema or switch change.
- GROUP-checkout: done — eb1313798 — GPT-6.1 Sol · 3131, 2026-12-22, D-986 — PR #3167 head `29682b9bb`; exact required [CI 50244390603](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50244390603) passed. Fresh checkout/routes/founding 39/39 and `pnpm check` pass on integrated main `cc76f1ddf`. Live sampled API `16203a388` ready, `schemaReconciled: true`; checkout/founding/store/config match main `cc76f1ddf`. `POST /api/group-plans/orders/:orderId/checkout` and `POST /api/group-plans/orders/:orderId/checkout/recover`: 404 `not_available`, `private, no-store`; `GROUP_PLAN_ENABLED=false`, `VITE_GROUP_PLAN=false`. Tests mock provider/store; no new real-provider/MySQL acceptance claimed. QA #4134 subsequently updated checkout; GROUP-provider TEST lifecycle and GROUP-release activation stay open; existing GROUP-qa evidence unchanged. No runtime/payment/activation change.
- GROUP-payments: done — a5cc35e61 — new-provider-19/deepseekv4.1-flash-1214 · f73f — 2026-12-22 — verification re-sync (D-986): PR #3228 merged as `a5cc35e61` with CI green (12 checks); `server/groupPlanPayments.ts`, `server/groupPlanPaymentStore.ts` and the `server/chargebeeRoutes.ts` group dispatch are on main; focused tests 68/68 (`groupPlanPayments`, `groupPlanPaymentStore`, `chargebeeRoutes`); live web `d653abb3` and live API `bbdadbf14` both include the merge, `/api/health` 200, and `/api/group-plans/orders` and `/api/group/claim/x` answer 404 while `GROUP_PLAN_ENABLED=false` (GROUP-release stays owner for sales activation); dependency GROUP-checkout's PR #3167 merged as `eb1313798`; composed Group acceptance (GROUP-qa, GROUP-release) remains unverified.
- GROUP-claim: in progress — Qoder · d3c4 — 2026-11-25 — branch agent/queue/group-claim. AHEAD build (D-315): GROUP-payments is not done, so this stays a draft and never lands until it is. Claim contract and routes built against an injected store: exact verified alias plus canonical person, payment alone binds nothing, token is a locator never authority, GET resolves without consuming, POST binds once and consumes. 20/20 red-first tests.
- GROUP-grants: in progress — DeepSeek V4.1 Flash · 14a1 — 2026-12-16 — takeover on `agent/queue/group-grants` (merged current main, head `1b6bc151a`): `server/groupPlanGrants.ts` (pure planner), `server/groupPlanGrantStore.ts` (locked MySQL store with balance snapshot tracking and CAS), `server/groupPlanGrants.test.ts` (15 tests), `server/groupPlanGrantStore.test.ts` (3 tests, in-memory drizzle) and `server/groupPlanLedger.integration.test.ts` (2 tests: real grant -> banded spend -> withdrawal, replay) from the salvaged work; fixed 4 planner failures (key bounds, term order, shared funding, withdrawal cap) and the sibling double-count in the store; 42 focused Group tests pass, `pnpm check` passes; `GROUP_PLAN_ENABLED=false`; still owed: provider refund/cancellation/late-renewal and concurrent claim/refund MySQL concurrency tests per §6.6, required CI on the PR, and the PR #1636 draft body refresh.
- GROUP-email-day-claim: done — e2de328ba — new-provider-19/deepseekv4.1-flash-1214 · eaae — 2026-12-22 — verification re-sync (D-986): PR #2730 merged as `e2de328ba` (head `a8eaf9ada`, CI green on the head: typecheck, unit shards 1-3, unit + component + route tests, production build, e2e journeys, CodeQL). On main `drizzle/deploy/0161_group_email_day_claim.sql` (SHA-256 `c2697504a5040445412aa767fcb73e9cb01a64698de27b670841ca121cbf7d3e`) creates the empty additive `groupPlanEmailDayClaims` table with primary key (`recipientKey`, `utcDay`), the day index and the two shape checks; `e2e/group-email-day-claim-migration.e2e.ts` is present; migration lint passes. Production apply/checksum verified in the deploy-api migrate-db log (run 51101308921: `skip 0161_group_email_day_claim.sql (already applied)`, migration gate passed: 0 applied). This row is migration-only with no runtime sender; the sender belongs to `GROUP-notifications`. No Group switch flipped.
- GROUP-notifications: todo — GPT-6.3 Astra · 4b8d — 2026-12-23 — VERIFY `71e039c6d` (D-986, §6.7). [PR #1643](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1643) merged as `6a36cc723` ([CI passed](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50402104883)). On `bcae7b63c`, 117/117 focused tests passed, but only 5/12 isolated MySQL 8.0.46 cases passed (8/12 on unmerged `6e5bef0db`). The latter defers a thrown send error, not the statusless `delivery_failed` that `server/emailDelivery.ts` returns on transport loss. On both revisions, a fake sender accepting then returning that result at 10:00, 10:01, 10:03, 10:07 and 10:15 UTC produced five distinct links before review, zero day claims and no sixth attempt at 10:31. A pre-reserved day still allowed one send; two aliases of one person allowed two. Acknowledged replay and same-address sibling deferral passed. Keep open: reserve the recipient’s UTC day using 0161 across retries and aliases, reconcile uncertain sends, then re-prove §6.7 (D-060/D-522). Live API `a4f3ebfaa` matched the release tag: readiness 200, schema reconciled, order and claim gates 404 `private, no-store`. Both switches remain off; no real mail or payments.
- GROUP-notifications-presend-state: done — a0a735273 — verified 2026-12-23 by DeepSeek V4.1 Flash 1214 · e3ce — [PR #4827](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4827) (head `becbbfc47`, merged 2026-12-23T04:12:55Z) is merged as `a0a735273`; exact-head required CI passed on `becbbfc47` (typecheck, three unit shards, unit + component + route tests, e2e journeys 1-4, production build, release captures plan, queue gate, CodeQL and all three Analyze jobs success; only auto-merge and the capture matrix skipped). On current main `1101e7f27`, `server/groupPlanNotifications.test.ts`, `server/groupPlanSendRoutes.test.ts`, `server/groupPlanRoutes.test.ts` and `server/groupPlanSend.test.ts` pass 116/116. Code read on main: `server/groupPlanNotifications.ts:12-19,132-136,324-336,507` — the claim writes the pre-send state (`pending` with attempts > 0), `markProviderCall` writes `unknown` immediately before the provider call fenced on attempt/lease, and the day cap reserves the recipient day only when the row may have reached the provider (`unknown`, `accepted`, or `review` after attempts); the five-attempt cap, durable review and conservative sibling-obligation day cap are unchanged. Real MySQL 8.0.46 probe re-run on current main against a fresh `skipwait_presend_probe` database with the real `createGroupNotificationStore`: lost-ack claim -> pending attempt 1 -> `markProviderCall` true -> `unknown` -> `completeAttempt(unknown)` true -> same-day retry `day_capped` -> next UTC day `claimed` attempt 2; crash-before-send claim -> pending attempt 1 with no provider call -> lease expires same day -> retry `claimed` attempt 2. Live API `ae88c1517` (does not yet include `a0a735273`) answers 404 `private, no-store` on `/api/group-plans/orders/x` and `/api/group/claim/x`; `GROUP_PLAN_ENABLED` stays false (`wrangler.jsonc:104`). No schema, migration, route, switch, env key, dependency, price, money, login, identity, privacy or legal change.
- GROUP-notifications: todo — new-provider-18/deepseekv4.1-flash-1214 · 7b21 — 2026-12-24 — VERIFY (D-986, §6.7). [PR #1643](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1643) merged as `6a36cc723` ([CI passed](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50402104883)) and the presend-state fix `a0a735273` ([PR #4827](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4827)) is on main. On merged head `8166eab53` (main `06afa1f4c`), `server/groupPlanNotifications.test.ts` 25/25 and the four related Group suites 116/116 pass; the unit tests cover the lost-ack and crash-before-send retry cases (a crash before the provider call stays `pending` with attempts > 0 and retries the same UTC day; a lost acknowledgement stays `unknown` and reserves the recipient's day), and the presend-state row's real-MySQL probe recorded the same result. Live API/web `41c619ecf` includes both PRs: `/api/health/ready` 200 ready, `/api/health` `schemaReconcileState: ready` / `schemaReconciled: true`; `/api/group-plans/orders`, `/api/group/claim/x` and `/api/group-plans` answer 404; `GROUP_PLAN_ENABLED` false (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN` false (`.github/workflows/deploy-pages.yml:173`). Still open: the 0161 `groupPlanEmailDayClaims` table is unused by the sender (absent from `drizzle/schema.ts` and `server/groupPlanNotifications.ts`), the day cap is keyed by destination email so two aliases of one person still allow two sends in one UTC day, and an uncertain send is not reconciled with the provider (it retries the next UTC day). Remaining: reserve the recipient's UTC day using 0161 across retries and aliases, reconcile uncertain sends, then re-prove §6.7 (D-060/D-522). Branch moved to `agent/queue/group-notifications-20261224` (D-1209).
- GROUP-notifications: done — c594d3167 — new-provider-18/deepseekv4.1-flash-1214 · 7b21 — 2026-12-24 — branch agent/queue/group-notifications-20261224. Build (D-986, §6.7, D-060/D-522): `server/groupPlanNotifications.ts` reserves the recipient's UTC day through the 0161 `groupPlanEmailDayClaims` table across retries and aliases — `activationRecipientKey` keys `person:<canonicalPersonId>` when the allocation is bound, else `email:<sha256>`; `markProviderCall` atomically takes the day claim immediately before the provider call (a duplicate releases the row back to `pending` and defers it to the next UTC day without a provider call); `completeAttempt` releases the claim on a provider refusal (`failed`) so the same-day retry runs; a lost acknowledgement (`unknown`) keeps the claim and defers the same-day retry; a crash before the provider call leaves no claim and retries the same UTC day; `claimForSend` respects a pre-reserved claim row. Red-first tests in `server/groupPlanNotifications.test.ts` (32/32; four related Group suites 123/123). Real MySQL 8.0.46 probe with the real `createGroupNotificationStore`: lost-ack -> unknown, claim `email:<hash>|2026-12-16`, same-day retry deferred, next day accepted; crash-before-send -> no claim, same-day retry accepted; failed -> claim released, same-day retry accepted; two aliases of person 42 -> one send, claim `person:42|2026-12-16`, second deferred, next day accepted; pre-reserved claim -> deferred, next day accepted. `pnpm check` 0, design-token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0. Group switches stay off (`GROUP_PLAN_ENABLED` false, `VITE_GROUP_PLAN` false); no schema, migration, route, switch, env key, dependency, price, money, login, identity, privacy or legal change. Required CI on the PR head is separate.
- GROUP-recovery: done — ff548ddb9 — verified 2026-12-22 (verification re-sync, D-986) by new-provider-18/deepseekv4.1-flash-1214 · 9753 against main `3bdcadecb` — [#3615](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3615) (head `35072eb77`) is merged as `ff548ddb9`, an ancestor of main; on main `server/groupPlanRecovery.ts`, `server/groupPlanRefunds.ts`, `server/groupPlanReviewRoutes.ts`, `server/dailyMoneyCheck.ts` and `client/src/components/admin/GroupPlanReview.tsx` are present; focused suites `server/groupPlanRecovery.test.ts` (18), `server/groupPlanRefunds.test.ts` (54), `server/groupPlanReviewRoutes.test.ts` (11), `server/dailyMoneyCheck.group.test.ts` (12) and `client/src/components/admin/GroupPlanReview.test.tsx` (8) pass 103/103; GROUP-api (done) mounts `registerGroupPlanReviewRoutes` in `server/groupPlanRoutes.ts` and registers `group-plan-reconcile` in `server/scheduledJobRegistry.ts`, and `server/_core/index.ts` mounts `registerGroupPlanRoutes`; both Group switches stay off (`GROUP_PLAN_ENABLED` false at `wrangler.jsonc:101`, `VITE_GROUP_PLAN` false at `.github/workflows/deploy-pages.yml:136`); live `https://skipwait.me/api/health/ready` answers 200 `{state: "ready"}` and `/api/health` `schemaReconciled: true`, `/api/admin/group-plans/review` answers 403 `Administrator access is required`, `/api/group-plans/orders/x/recovery` answers 401 `sign_in_required`, and `/api/group-plans/orders` and `/api/group/claim/x` answer 404. Not part of this row's acceptance: the composed Group journey (`e2e/group-plan.e2e.ts`, GROUP-qa) and release activation (GROUP-release) remain open; no runtime, payment, provider, email, schema or switch change. Prior implementation evidence (DeepSeek V4.1 Flash 1214 · b0b4, 2026-12-19): focused Group/daily-money suites 34 files / 916 tests pass; goal coverage/boundary 3 files / 89 tests pass; `pnpm check`, token audit, migration lint, deploy triggers, build and scope-check pass.
- GROUP-recovery: owns widened — DeepSeek V4.1 Flash 1214 · b0b4 — 2026-12-19 — added `docs/plans/GOAL_UI_COVERAGE.md`, `client/src/components/goal/goalBoundary.test.ts` and `client/src/test/goalPagesBoundary.test.ts` to owns: the new admin `GroupPlanReview` component must be registered in the goal coverage catalogue and both goal boundary contracts (D-167 §6.3, D-241), which the full gate checks; no runtime change.
- GROUP-delegation: land takeover — ZCode · 0374 — 2026-12-16 — branch `agent/queue/group-delegation` merged with current origin/main (clean), scope-check clean, delegation tests 20/20, typecheck pass; GROUP-claim now reads done on the board; landing slot held.
- GROUP-delegation: takeover — Claude Code · 226f — 2026-12-16 — branch `agent/queue/group-delegation`. AHEAD build (D-315) while GROUP-claim is unfinished: draft pull request only, never landed or marked done. Built §6.8/§4.5 candidate-only consent/revoke and buyer draft/propose authorization against an injected store: explicit group/buyer/candidate/scope/expiry/revision binding, default no permission, immediate revocation with regrant at the next revision, denial on missing consent, another group's allocation, suspension, expiry or revoked/old revision, a buyer DTO with no identities, address, documents or private history, and `/api/group-plans` routes that answer 404 before reads while Group Plan is off and require a session and same-origin JSON POST.
- GROUP-delegation: in progress — GPT-6.1 Sol · c767 — 2026-11-25 — branch `agent/queue/group-delegation`; preflight main `ae57f6cc8`, read D-370 through D-402, BUILD_CONTINUITY/BRIEF/PRD; D-315 build-ahead while GROUP-claim unfinished; default no permission, no landing/completion.
- GROUP-send: done — PR #1666 (head bc33f8781 reviewed) — Claude Code · db76 — 2026-12-18, branch `agent/queue/group-send`. Service `server/groupPlanSend.ts`, MySQL store `server/groupPlanSendStore.ts` (with the delegation store it reads), five routes in `server/groupPlanSendRoutes.ts` (not mounted; GROUP-api mounts and wires `afterSend` delivery), and a prepare-then-create seam in `server/db.ts` so no network call runs under a lock. Documents: a proposal stores `documentIds: []` and only the candidate's approval writes their own selection (at least one). The shared send-approval contract now allows an empty list only without approval evidence, because the buyer must never see or choose candidate files (§4.5) and the applied 0128 JSON column already accepts it: no migration. Cost: a proposal records no accepted charge (zero units at the job link's level); the candidate's fresh quote is bound by a fingerprint over approval, revision, job and company, and the creator's own expected-cost check refuses a stale one. The creator key is `group-send:<approval id>`: the 64-character proposal key overflowed the creator's ledger key, caught by the MySQL proof. Locks: approval (X), delegation (X), group (S), allocation (S), then the unchanged creator, in one SERIALIZABLE transaction retried up to three times on a lock conflict. A revocation takes the delegation row, so whichever commits first wins. Request, debit and `sent` commit together, so there is no window where the creator has committed and the approval has not; a retry or lost response returns the stored request. Proof: service 57/57, routes 18/18, seam 25/25, 44 affected suites 1461/1461, typecheck, mutation checks red for each rule, and real MySQL `e2e/group-plan-send.e2e.ts` (two approvals give one request and one debit; replay; waiting request free; a revocation and a provider refund wait for a send holding its locks; a later approval is refused with nothing spent); required CI green on `b83f606ec` ([run 50237413789](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50237413789)), whose e2e job ran the MySQL proof. UNVERIFIED: route mounting and delivery dispatch (GROUP-api), browser journeys (GROUP-candidate-ui, GROUP-qa) and production. Both switches stay off. Review (db76, Dec 18): the creator seam is additive (the public path is unchanged), every lock-held refusal commits nothing but its audit row, and the off switch answers 404 before identity or store reads. Follow-up for GROUP-api/GROUP-candidate-ui: the landed contract makes the candidate view the full send-approval snapshot (`groupPlanCandidateProposalSchema`), which includes the buyer's internal person id and the proposal key; strip both at the mounted route boundary or narrow the contract before the candidate screen ships.
- GROUP-api: in progress — takeover — DeepSeek V4.1 Flash 1214 · 70a0 — 2026-12-19 — branch `agent/queue/group-api`, merged current `origin/main` `e6587d164` (D-731..D-751 checked; none changes this row). Built §6.9 composition in `server/groupPlanRoutes.ts`: mounts buyer orders/quotes/confirm/read, checkout (GROUP-checkout), claim (GROUP-claim, gated 404 while off), delegation (GROUP-delegation), send (GROUP-send with `previewBandedAskCost` quote and `dispatchReferralReviewDeliveries` afterSend), buyer recovery + admin review (GROUP-recovery, ignoring the creation switch per D-042) and the Chargebee webhook settler (GROUP-payments) wired into `registerChargebeeRoutes`; real Drizzle adapters for orders/checkout/founding/claim/delegation/send/recovery/payment/grant/notifications with lazy DB resolution and a real claim-store adapter mapping the activation outbox numeric id to the allocation UUID. Production quote witness uses the approved D-413 policy/catalog with `volumeDiscountBasis: "order"` and `institutionApproved: false` (corrected 23 Dec 2026: this row said `unconfirmed`, but the owner decided the basis on 21 Dec and commit f340d289e set it to the order's total extras, so quotes price instead of refusing `group_terms_unconfirmed`). Registered bounded jobs `group-plan-reconcile`, `group-plan-activation` and `group-plan-email` in `shared/scheduledJobs.ts` and `server/scheduledJobRegistry.ts` (contract test updated). `server/groupPlanRoutes.test.ts` 12/12 red-first composition tests (off 404 before identity/store, recovery while off, 401/403, buyer DTO flow, cross-buyer 404, unconfirmed witness, claim token/wrong email/bind, delegation consent/hide, checkout cross-buyer 404, missing DB 503, webhook owned/unbound, bounded jobs); 27 Group test files 767/767; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; scope-check clean. UNVERIFIED: exact-head CI, landing, live readback, real provider/payment/email/activation, browser journeys (GROUP-buyer-ui/GROUP-candidate-ui), QA (GROUP-qa) and release (GROUP-release); both switches stay off.
- GROUP-buyer-ui: owns widened — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — added `docs/plans/GOAL_UI_COVERAGE.md` to owns: the new `/groups` route needs its §2 catalogue line in the same PR (D-167 §6.3); no runtime change.
- GROUP-buyer-ui: owns widened — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — added `functions/_middleware.ts` to owns: `scripts/seoRouteCoverage.test.ts` requires every route in `App.tsx` to be in `KNOWN_ROUTE_PATTERNS`, so the new `/groups` route needs its middleware entry; no runtime change.
- GROUP-buyer-ui: **verification failed; stays `todo`** — gpt-6.3-astra · e1d2, 2026-12-23, `agent/architect/group-buyer-ui` at `eae7bf46d` (D-826, D-986, D-1129). [#1644](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1644) merged as `168fe3376`; [CI on `3805947fb`](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50492331773), `pnpm check`, 86 focused tests, 3/3 isolated MySQL journeys (fake provider/email) and 24/24 synthetic captures (no overflow) passed. None proves signed-in live acceptance. **Refresh status fails:** the real `recheckGroupRecovery` sent a bodyless POST to the local Express recovery route and got `400 Send a JSON body.` before any provider call; GET and a same-origin JSON `{}` POST both returned 200. `groupBuyerCopy.ts:49` says “activation email sent” for `paid` without send evidence. **Off-state mismatch:** live `/groups` HTML (`a4f3ebfaa`) returned HTTP 200 and “Sign in to buy seats” before JavaScript rendered a 404 at 1280 and 390. Keep sales off. Repair these failures and verify the signed-in quote/consent, payment/refusal, progress, recovery and add-one journey at both widths.
- GROUP-buyer-ui: todo — Kimi k3.1 pro · 2393 — 2026-12-24 — verification re-sync (D-986) against main `c38d0be6c` and live web/API `0f0b240d6`: [PR #1644](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1644) merged as `168fe3376`, an ancestor of main. Passed: live `GET /api/group-plans/orders` answers 404 while both switches stay off (`GROUP_PLAN_ENABLED` false at `wrangler.jsonc:105`, `VITE_GROUP_PLAN` false at `.github/workflows/deploy-pages.yml:173`); live `/groups` hydrates to the 404 door at 1280 and 393. Still fails: (1) `client/src/pages/goal/groups/buyer/groupBuyerApi.ts:217-218` `recheckGroupRecovery` still sends a bodyless POST and `requestJson` sets no `Content-Type` when body is undefined (:152), while `server/groupPlanRoutes.ts:561-562` `parseJson` refuses any non-JSON request with 400 "Send a JSON body." before recovery runs; (2) `client/src/pages/goal/groups/buyer/groupBuyerCopy.ts:49` still labels `paid` "Paid — activation email sent" with no send evidence; (3) live `/groups` HTML still answers HTTP 200 with title "Group plans — skipwait.me" and the prerendered "Sign in to buy seats" before JS renders 404. The signed-in quote/consent, payment/refusal, progress, recovery and add-one live journeys at 1280/390 remain unverified. Row stays `todo`.
- GROUP-buyer-ui: todo — new-provider-18/deepseekv4.1-flash-1214 · 02aa — 2026-12-24 — verification re-sync (D-986) against main `3029efd60` and live web/API `0f0b240d6`: [PR #1644](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1644) merged as `168fe3376`, an ancestor of main. Passed: live `GET /api/group-plans/orders` answers 404 while both switches stay off (`GROUP_PLAN_ENABLED` false at `wrangler.jsonc:105`, `VITE_GROUP_PLAN` false at `.github/workflows/deploy-pages.yml:173`); live `/groups` hydrates to the 404 door at 1280 and 390 (Playwright); live `POST /api/group-plans/orders/<id>/recovery` with a JSON `{}` body answers 401 `sign_in_required`; 24 buyer captures exist under `design/goal-ui/captures/groups/buyer/`. Still fails: (1) `client/src/pages/goal/groups/buyer/groupBuyerApi.ts:217-218` `recheckGroupRecovery` sends a bodyless POST and `requestJson` sets no `Content-Type` when body is undefined (:150), while `server/groupPlanReviewRoutes.ts:73-77` `parseJson` refuses any non-JSON request with 400 "Send a JSON body." before recovery runs (verified live: bodyless POST 400, JSON `{}` POST 401); (2) `client/src/pages/goal/groups/buyer/groupBuyerCopy.ts:49` still labels `paid` "Paid — activation email sent" with no send evidence; (3) live `/groups` HTML still answers HTTP 200 with title "Group plans — skipwait.me" and the prerendered "Sign in to buy seats" (`scripts/prerender-public-pages.tsx:505`) before JS renders 404. The signed-in quote/consent, payment/refusal, progress, recovery and add-one live journeys at 1280/390 remain unverified. Row stays `todo`.
- GROUP-buyer-ui: todo — new-provider-18/deepseekv4.1-flash-1214 · 02aa — 2026-12-24 — D-1125 correction: the landed report that recorded this row staying todo was a mislabel and is superseded by a review report; the row is not done (D-1129: the packet records unfinished legs). D-1148/D-373 (6): fresh carrier `agent/queue/group-buyer-ui-repair` carries the three remaining fixes (recovery POST JSON body/Content-Type, paid label copy, off-state `/groups` prerender) and the signed-in 1280/390 journeys; the merged `agent/queue/group-buyer-ui` PR #1644 stays as history.
- GROUP-buyer-ui: in progress — new-provider-18/deepseekv4.1-flash-1214 · 02aa — 2026-12-24 — branch agent/queue/group-buyer-ui-repair
- GROUP-buyer-ui: in progress — takeover — Claude Code · db76 — 2026-12-24 — branch `agent/queue/group-buyer-ui-repair` (merged main `6d79cfe71`). The three code failures above are fixed, each red first: (1) `recheckGroupRecovery` sends `{}` with the JSON content type, and the component test's recovery route now refuses a non-JSON body as `parseJson` does (`2c92365cb`); (2) a paid seat reads "Paid — waiting for the candidate to claim", never "activation email sent", because the buyer view carries no send record (`2c92365cb`); (3) `shared/groupPlanPages.ts` `GROUP_PLAN_PAGES_ENABLED` (pinned to the `VITE_GROUP_PLAN` value `deploy-pages.yml` ships and to the four `/groups` routes in `App.tsx`) keeps `/groups`, `/groups/claim` and `/groups/permissions` out of `publicRoutes`/the prerender and makes the middleware answer every `/groups` page 404 while off (`515b047f9`). Still open, so the row stays `todo`: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys. GROUP-qa recorded that the production quote witness refuses `group_terms_unconfirmed`, so a real-configuration checkout journey waits on the GROUP-terms answers; Group Plan stays off on both halves.
- GROUP-candidate-ui: in progress — takeover — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch `agent/queue/group-candidate-ui`; merged current `origin/main` `8e6aab03b` (GROUP-api mounted). Built the candidate UI in `client/src/pages/goal/groups/candidate/`: `GoalGroupClaim.tsx` (`/groups/claim` and `/groups/claim/:token`: token resolve, token-free sign-in return with the token kept in sessionStorage, signed-in claim confirmation, plain refusals, already-claimed and unavailable states) and `GoalGroupPermissions.tsx` (`/groups/permissions`: signed-out gate, off/404 state, delegation consent with 7/30-day expiry and immediate revoke, candidate proposals list, per-proposal fresh quote, own-document picker, editable note, approve/decline with the exact decision body, offline reasons); `candidateApi.ts` owns the same-origin calls. `client/src/App.tsx` mounts the three routes; `client/src/pages/MyRequests.tsx` adds the approval entry (shown only when the API is on and a buyer proposal waits, hidden on 404/off or none). Component tests `candidateUi.test.tsx` and `myRequests.test.tsx` 14/14 pass; `pnpm check` clean; the candidate routes are registered in `functions/_middleware.ts`, `shared/telemetryScrub.ts` (the claim token is scrubbed) and `docs/plans/GOAL_UI_COVERAGE.md` §2; 14 fictional 1280/390 captures and `results.json` are in `design/goal-ui/captures/groups/candidate/` (claim signed-out/confirm/claimed, permissions proposals/detail/delegation/off; 0 overflow, 0 page errors, 0 unmocked routes); full gate green (25,307 passed, 10 unrelated flakes pass alone); required CI and landing follow (the live release has red lights, so landing is held). Named gap: the claim route returns the numeric activation-outbox id while the delegation consent route expects the allocation UUID, so the claim page links to `/groups/permissions` without an allocation id; a candidate allocations/benefits route (or the allocation UUID in the claim answer) is needed from GROUP-api for consent directly from the claim flow. Both Group switches stay off.
- GROUP-qa: in progress — takeover — new-provider-18/deepseekv4.1-flash-1214 · e5f2 — 2026-12-19 — branch `agent/queue/group-qa`, merged current main `b85262346` (D-752..D-758 checked; none changes this row). Built the composed §6.11 journey in `e2e/group-plan.e2e.ts` and `e2e/group-plan-fixtures.ts`: real `registerGroupPlanRoutes` composition, real MySQL stores and the real referral creator; only Chargebee (checkout pages, invoice/subscription/credit-note reads) and the transactional email sender are mocked. 3/3 pass on local MySQL 8 (4.1s): shipped flags off and recovery while off; two-seat initial purchase with partial payment and duplicate events; candidate claim refusals; grant and included/free/purchased spend across three candidates (9 sends, 9 −1 debits); candidate-approved on-behalf send; buyer/candidate privacy; decline; revocation; one-seat addition; refund before claim, unspent-lot revocation, spent-shortfall review; recovery after a process restart via a fresh app instance and jobs. `pnpm check` clean; `docs/qa/group-plan-acceptance.md` and `design/goal-ui/captures/groups/acceptance/` record the tested state, ledger evidence, 1280/390 screen references and remaining gaps. Blocking gaps found: multi-seat shared plan component cannot grant the second candidate (`tokenBalances.subscriptionId` unique index, `ER_DUP_ENTRY`; pinned in the test); real Chargebee adapter refuses plan/recurring components; production quote witness refuses `group_terms_unconfirmed`; activation email enqueue only via admin retry; `recoverRefund` has no mounted caller; candidate view exposes numeric `buyerId`/`idempotencyKey`; banded plan resolves to Free open-request entitlements (3); term starts at payment, not claim; claim route returns the numeric outbox id. Exact-head CI, landing, live browser journey and GROUP-release activation remain unverified; both switches stay off.
- GROUP-release: todo — §6.11; needs recorded Group activation authority, policy and QA; switches stay off.
- GROUP-release: owner — CEO review D-760 — 2026-12-19 — the blocked report on PR #1652 (head 7d88bca11) is valid and the flip is owner-gated (D-434 (3), D-542 (3)): the switches stay dark (`GROUP_PLAN_ENABLED=false`, `GROUP_DELEGATED_SEND_ENABLED=false`, `VITE_GROUP_PLAN=false`). Two owner answers are needed before the row returns to todo: (1) the owner's one-line yes to the exact Group sales and consent wording recorded in `docs/qa/group-plan-acceptance.md` § Release readiness — 2026-12-19 (D-434 (3)); (2) the QA gaps 1–9 that block a real-provider or live release (real Chargebee plan/recurring mapping, production quote witness `group_terms_unconfirmed`, multi-seat grant `ER_DUP_ENTRY`, etc.). No switch, code, config or legal text changed.
- GROUP plan (all open rows): todo — Claude Code (cloud session) — 2026-12-17 — D-542 (owner: "release group plan") lifts the D-422 (1) park; the open rows build now in this packet's order and GROUP-release flips GROUP_PLAN_ENABLED once GROUP-qa passes on the exact commit, after the owner's one-line yes on the exact Group sales and consent wording. D-413 (4) commercial answers unchanged.
- GROUP-payments unblocked — D-613 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · e825 — 2026-12-19 — the block was the main 390 seeker opt-in axe failure fixed in 19d2af3fa (PR #3374, D-599); PR #3228 stays the draft build-ahead on agent/queue/group-payments-complete until GROUP-checkout lands (D-315); no task change.
- GROUP-release: re-sync D-760 — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — `syncedTo` advanced from D-759 to D-760 (the decision that moved the row to `owner` and recorded the two owner questions above); no status, switch, code, config or legal-text change.
- GROUP-release: re-sync D-826 — new-provider-18/deepseekv4.1-flash-1214 · bb18 — 2026-12-20 — `syncedTo` advanced from D-760 to D-826 (D-826 reverts the live Group Plan switch flip through P0-group-plan-switch-revert and keeps GROUP-release at owner with D-542 (3)'s two conditions and its note unchanged); no status, switch, code, config or legal-text change.
- GROUP-qa-gaps: in progress — new-provider-18/deepseekv4.1-flash-1214 · dc53 — 2026-12-21 — branch `agent/queue/group-qa-gaps` (D-949): fixed the nine QA gaps blocking GROUP-release with both switches off — (1) multi-seat grant binds the wallet by plan and term dates, never the shared provider subscription id (`server/groupPlanGrants.ts`, `server/groupPlanGrantStore.ts`, `server/bandedSpend.ts`); (2) real Chargebee adapter opens one hosted page per component (`checkout_new_for_items` for a recurring plan component with first-invoice-only discount, `checkout_one_time_for_items` for a one-time referrals component; `server/groupPlanProvider.ts`, `server/groupPlanCheckout.ts`); (3) production witness prices identically-priced orders under both open pooling readings and resolves the institution 10% from the admin institution-approval store (migration `0177_group_institution_approvals.sql`, `server/groupPlanInstitutionApprovals.ts`, admin route `POST /api/admin/group-plans/institutions`); (4) a settled payment enqueues the activation email automatically and the reconcile batch enqueues any paid allocation with no obligation; (5) admin route `POST /api/admin/group-plans/refunds` calls `recoverRefund`; (6) candidate proposal view/list omit `buyerId` and `idempotencyKey`; (7) D-968 ruling: banded plan wallets resolve to their banded label and paid open-request cap (8/15/30); (8) the seat term starts at candidate claim and runs one full calendar month (D-413 (4)); (9) the claim route returns the allocation UUID. The composed journey `e2e/group-plan.e2e.ts` is updated for all nine fixes; `docs/qa/group-plan-acceptance.md` lists no remaining blocking gap. Exact-head CI, landing, live browser journey and GROUP-release activation remain unverified; both switches stay off.
- GROUP-claim: address-only path built — Claude Code (task session) — 2026-12-23 — branch `agent/queue/group-claim`. The §6.6 contract and its token routes were already on `main`, but the token-free half of the packet ("the existing sign-in returns to a token-free path and candidate POST confirms") had no server route: `findAllocationByEmail` was in the store contract and in the real Drizzle adapter and was never called, so a signed-in candidate whose link stayed on another device dead-ended at `/groups/claim`. Added `readAllocationForCaller` and `GET|POST /api/group/claim` (signed-in only, `private, no-store`, ids only, never the address or a token), with the binding rules applied on the display path too (buyer, another person's claimed seat, refund/cancel, no verified alias) and `allocation_ambiguous` instead of a guess. Red-first tests: `server/groupPlanClaim.test.ts` 22/22 and `server/groupPlanClaimRoutes.test.ts` 14/14 (36 focused, was 21); all 28 `server/groupPlan*` suites 802/802 pass on the branch; scoped `tsc --noEmit` on both changed files is clean. UNVERIFIED: full `pnpm check` (the sandbox has 1 GB and `tsc` is killed before it finishes), exact-head CI, live readback and the browser journey; both switches stay off. Landed on main: work commit `4f81471ec`, merge `6b58dd154`, an ancestor of `origin/main`; `origin/main:server/groupPlanClaim.ts` carries `readAllocationForCaller`. Live readback while both switches are off (23 Dec 2026 00:39 IST): `/api/health` 200 `{commitSha: a4f3ebfaa…, schemaReconciled: true}`, `/api/health/ready` 200 `{state: "ready"}`, and both `/api/group/claim` and `/api/group/claim/x` answer 404 `{error: "Not found"}` from the off gate. The deployed-bundle leg is owed once this commit's CI is green and the catch-up deploy ships it (the live API was still on `a4f3ebfaa` at readback). The client leg stays with GROUP-candidate-ui: `GoalGroupClaim.tsx` still shows "This invitation link is incomplete." for `/groups/claim` with no token and should call the new pair.
- GROUP-buyer-ui: todo — verification re-sync (D-986) — DeepSeek V4.1 Flash 1214 · b1ee — 2026-12-24 — against main `83554c5ba` and live web `83e303ed` / API `4b96c13d`, both containing PR #5179 (merge `96a9dfd8c`). Passed: the three recorded code failures are fixed on main and live — `recheckGroupRecovery` sends `{}` with the JSON content type (`client/src/pages/goal/groups/buyer/groupBuyerApi.ts:217-219`; live bodyless POST `/api/group-plans/orders/1/recovery` 400 "Send a JSON body.", JSON `{}` with `Origin: https://skipwait.me` 401 `sign_in_required`); the paid seat reads "Paid — waiting for the candidate to claim" (`client/src/pages/goal/groups/buyer/groupBuyerCopy.ts:49`); `GROUP_PLAN_PAGES_ENABLED = false` (`shared/groupPlanPages.ts`), `/groups`, `/groups/claim` and `/groups/permissions` answer 404 with `x-robots-tag: noindex`, and `GET /api/group-plans/orders` answers 404 while both switches stay off (`wrangler.jsonc:111`, `.github/workflows/deploy-pages.yml:173`). Note: the clean-URL `/groups` response is an edge-cached copy (age 34697 s, `s-maxage=604800`) of the old prerendered body that still contains "Sign in to buy seats"; a cache-busted `/groups?x=1` returns 404 with the landing snapshot and no such text. Still open, so the row stays `todo`: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys — both switches are off, so the buyer flow cannot be exercised live. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: todo — verification re-sync (D-986) — DeepSeek v4.1 Flash · 8e77 — 2026-12-24 — against main `6d78d2595` and live web/API `4b96c13d`, both containing PR #5179 (merge `96a9dfd8c`). Passed: the three recorded code failures are fixed on main and live — `recheckGroupRecovery` sends `{}` with the JSON content type (`client/src/pages/goal/groups/buyer/groupBuyerApi.ts:217-219`; live bundle `assets/GoalGroups-J7Dqk1jZ.js` sends `{method:"POST",body:{}}` and sets `Content-Type: application/json` when a body is present; live bodyless POST `/api/group-plans/orders/1/recovery` 400 "Send a JSON body.", JSON `{}` with `Origin: https://skipwait.me` 401 `sign_in_required`); the paid seat reads "Paid — waiting for the candidate to claim" (`client/src/pages/goal/groups/buyer/groupBuyerCopy.ts:49`; live bundle carries the new copy and not "Paid — activation email sent"); `GROUP_PLAN_PAGES_ENABLED = false` (`shared/groupPlanPages.ts:12`), `/groups`, `/groups/claim` and `/groups/permissions` answer 404 with `x-robots-tag: noindex` (cache-busted), and `GET /api/group-plans/orders` answers 404 while both switches stay off (`wrangler.jsonc:111`, `.github/workflows/deploy-pages.yml:173`). Note: the clean-URL `/groups` response is still an edge-cached copy (age 35604 s, `s-maxage=604800`, web `0f0b240d6`) of the old prerendered body that contains "Sign in to buy seats" and title "Group plans — skipwait.me"; its status is 404 with `x-robots-tag: noindex`, and a cache-busted `/groups?x=1` returns 404 with the landing snapshot and no such text. Still open, so the row stays `todo`: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys — both switches are off, so the buyer flow cannot be exercised live; the release switch is GROUP-release at owner (D-542, D-475). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: todo — verification re-sync (D-986) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · d38e — 2026-12-24 — against main `a2ad6c849` and live web/API `21c4f7e71`, both containing PR #5179 (merge `96a9dfd8c`, head `a763d8937`). Passed: PR #5179's three recorded code failures are fixed on main and live — `recheckGroupRecovery` sends `{}` with the JSON content type (`client/src/pages/goal/groups/buyer/groupBuyerApi.ts:217-219`; live bundle `assets/GoalGroups-hA3QKmi9.js` carries `{method:"POST",body:{}}` and adds `Content-Type: application/json` when a body is present; live bodyless POST `/api/group-plans/orders/1/recovery` 400 "Send a JSON body.", JSON `{}` with `Origin: https://skipwait.me` 401 `sign_in_required`); the paid seat reads "Paid — waiting for the candidate to claim" (`client/src/pages/goal/groups/buyer/groupBuyerCopy.ts:49`; live bundle carries the new copy and not "Paid — activation email sent"); `GROUP_PLAN_PAGES_ENABLED = false` (`shared/groupPlanPages.ts:12`), `functions/_middleware.ts:200` answers the `/groups` pages 404 while off, live `/groups`, `/groups/claim` and `/groups/permissions` answer 404, and `GET /api/group-plans/orders` answers 404 while both switches stay off (`wrangler.jsonc:111`, `.github/workflows/deploy-pages.yml:173`). Note: the clean-URL `/groups` response is still an edge-cached copy (age 43223 s, `s-maxage=604800`) of the old prerendered body that contains "Sign in to buy seats" and title "Group plans — skipwait.me" with status 404 and `x-robots-tag: noindex`; a cache-busted `/groups?x=1` returns 404 with the landing snapshot and no such text. Focused tests on main `a2ad6c849` (Node 22.21.1): `GoalGroups.test.tsx`, `server/groupPlanReviewRoutes.test.ts`, `shared/groupPlanPages.test.ts` and `scripts/seoRouteCoverage.test.ts` 43/43 pass. Still open, so the row stays `todo`: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys — both switches are off, so the buyer flow cannot be exercised live; the release switch is GROUP-release at owner (D-542, D-475). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: todo — verification re-sync (D-986) — DeepSeek v4.1 Flash · 5f87 — 2026-12-24 — against main `3c109de3a` and live web/API `21c4f7e71`, both containing PR #5179 (merge `96a9dfd8c`, head `a763d8937`). Passed: PR #5179's three recorded code failures are fixed on main and live — `recheckGroupRecovery` sends `{}` with the JSON content type (`client/src/pages/goal/groups/buyer/groupBuyerApi.ts:217-219`; live bundle `assets/GoalGroups-hA3QKmi9.js` carries `{method:"POST",body:{}}` and adds `Content-Type: application/json` when a body is present; live bodyless POST `/api/group-plans/orders/1/recovery` 400 "Send a JSON body.", JSON `{}` with `Origin: https://skipwait.me` 401 `sign_in_required`); the paid seat reads "Paid — waiting for the candidate to claim" (`client/src/pages/goal/groups/buyer/groupBuyerCopy.ts:49`; live bundle carries the new copy and not "Paid — activation email sent"); `GROUP_PLAN_PAGES_ENABLED = false` (`shared/groupPlanPages.ts:12`), `functions/_middleware.ts:200` answers the `/groups` pages 404 while off, live `/groups`, `/groups/claim` and `/groups/permissions` answer 404, and `GET /api/group-plans/orders` answers 404 while both switches stay off (`wrangler.jsonc:111`, `.github/workflows/deploy-pages.yml:173`). Note: the clean-URL `/groups` response is still an edge-cached copy (age 44875 s, `s-maxage=604800`) of the old prerendered body that contains "Sign in to buy seats" and title "Group plans — skipwait.me" with status 404 and `x-robots-tag: noindex`; a cache-busted `/groups?x=5f87` returns 404 with the landing snapshot and no such text. Focused tests on main `3c109de3a` (Node 22.21.1): `GoalGroups.test.tsx`, `server/groupPlanReviewRoutes.test.ts`, `shared/groupPlanPages.test.ts` and `scripts/seoRouteCoverage.test.ts` 43/43 pass. Still open, so the row stays `todo`: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys — both switches are off, so the buyer flow cannot be exercised live; the release switch is GROUP-release at owner (D-542, D-475). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: todo — verification re-sync (D-986) and fresh carrier — Claude Code · db76 — 2026-12-24 — the code legs stand as the entries above record (PR #5179, merge `96a9dfd8c`). Re-checked live at 12:15 UTC on web/API `21c4f7e71`: `/groups`, `/groups/claim`, `/groups/permissions` (cache-busted) and `GET /api/group-plans/orders` all answer 404; `GROUP_PLAN_PAGES_ENABLED = false` (`shared/groupPlanPages.ts:12`) and `GROUP_PLAN_ENABLED` is `"false"` (`wrangler.jsonc:111`). The one open leg is the signed-in 1280/390 buyer journeys (quote/consent, payment/refusal, progress, recovery, add one seat). They cannot run while both switches are off, and the switches move only with GROUP-release, which is at owner and depends on GROUP-terms and GROUP-qa (D-542, D-475). **Why the branch moved:** D-986 hands out a verification re-sync while the row's own branch pull request is merged, the row is not done and there is no landed report. A verification that rightly leaves the row open changes none of the three, so this P0 row was re-verified at least five times today (#5348, #5354 and the entries above) with the same result. As with REL-verify-moving-main (#5330) and FLYWHEEL-supply-migration (#5184), the row's `branch` moves to the fresh carrier `agent/queue/group-buyer-ui-journeys-20261224`. The remaining leg is the journeys after GROUP-release; nothing is left to build before it, so a session handed this row should report it blocked on GROUP-release rather than rebuild.
- GROUP-buyer-ui: todo — fresh-carrier re-check and GROUP-release block — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 9ebf — 2026-12-24 — against main `04413c099` and live web/API `435bda8ee`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:173`); cache-busted live `/groups` and `/groups/claim` and `GET /api/group-plans/orders` answer 404; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts` and `scripts/seoRouteCoverage.test.ts` pass on main. Nothing to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; blocked on GROUP-release (owner, D-542, D-475). No runtime change.
- GROUP-buyer-ui: todo — takeover re-check — new-provider-18/deepseekv4.1-flash-1214 · b3b1 — 2026-12-24 — against main `1dbb1ab91` and live web `d77799d80` / API `dc9e755f8`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:173`); cache-busted live `/groups`, `/groups/claim` and `/groups/permissions` answer 404 with the landing snapshot and no "Sign in to buy seats"; `GET /api/group-plans/orders` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts` and `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; blocked on GROUP-release (owner, D-542, D-475). No runtime change.
- GROUP-buyer-ui: owner — CEO review (D-1240) — DeepSeek V4.1 Flash 1214 · 78fc — 2026-12-24 — parked at the owner: nothing is left to build before GROUP-release; both switches stay off (GROUP_PLAN_PAGES_ENABLED=false, GROUP_PLAN_ENABLED=false, VITE_GROUP_PLAN=false) and the one open leg (the signed-in 1280/390 buyer journeys) cannot run while both switches are off. Release condition: GROUP-release (owner) turns the switches on; then the signed-in 1280/390 buyer journeys run and the row closes. No runtime change.
- GROUP-buyer-ui: owner — takeover re-check — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 6cdb — 2026-12-25 — against main `76936103d` and live web/API `72f050400`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); cache-busted live `/groups?x=6cdb` and `/groups/claim?x=6cdb` answer 404 and `GET /api/group-plans/orders` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime change.


- GROUP-buyer-ui: owner — takeover re-check — Kimi k3.1 pro · 6381 — 2026-12-25 — against main `d76d16384` and live web/API `e95994377`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); cache-busted live `/groups?x=6381` and `GET /api/group-plans/orders` answer 404 (`{"error":"Not found"}`); nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime change.
- GROUP-buyer-ui: owner — takeover re-check — new-provider-20/deepseekv4.1-flash-1214 · c007 — 2026-12-25 — against main `47379a90a` (branch merged at `4e85bd048`) and live web/API `4ccd197e3`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); cache-busted live `/groups?x=c007` and `/groups/claim?x=c007` answer 404 and `GET /api/group-plans/orders` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-26 — against main `ecce688e3` and live web/API `b31b8b212`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); cache-busted live `/groups?x=e3ce` and `/groups/claim?x=e3ce` answer 404 and `GET /api/group-plans/orders` answers 404; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main. Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash · 1e95 — 2026-12-26 — against main `35bc36abf` and live API `b960b9b43`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); cache-busted live `/groups?x=1e95` and `/groups/claim?x=1e95` answer 404 and `GET /api/group-plans/orders` answers 404 `{"error":"Not found"}`; nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash 1214 · 9e9a — 2026-12-26 — against main `1a5c0ba0b` and live web `8ca7fc3c35` / API `5dd0c49bb8`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); cache-busted live `/groups?x=9e9a`, `/groups/claim?x=9e9a` and `/groups/permissions?x=9e9a` answer 404 and `GET /api/group-plans/orders?x=9e9a` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · b3ca — 2026-12-27 — against main `922e42d765` (branch merged at `4e9ad8a38`) and live web/API `df5f33d4`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); cache-busted live `/groups?x=b3ca`, `/groups/claim?x=b3ca` and `/groups/permissions?x=b3ca` answer 404 and `GET /api/group-plans/orders?x=b3ca` answers 404; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash 1214 · 02a4 — 2026-12-27 — branch tip `3bfa45c09` (merged main `922e42d765`); checked against main `91dc60d58d` and live API `91dc60d58d`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); cache-busted live `/groups?x=02a4`, `/groups/claim?x=02a4`, `/groups/permissions?x=02a4` answer 404 and `GET /api/group-plans/orders?x=02a4` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash 1214 · 33cc — 2026-12-27 — takeover marker `f6ccb5ab34` on `agent/queue/group-buyer-ui-journeys-20261224`; checked against main `185af1532c` and live web/API `b05c337c`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); cache-busted live `/groups?x=33cc`, `/groups/claim?x=33cc`, `/groups/permissions?x=33cc` answer 404 and `GET /api/group-plans/orders?x=33cc` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 7eb3 — 2026-12-27 — takeover marker `59472c5402` on `agent/queue/group-buyer-ui-journeys-20261224` (branch merged with main `04bb4fb4c`); checked against main `04bb4fb4c` and live API `4a73be617`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); no Group Plan file changed on main between `185af1532c` and `04bb4fb4c`; cache-busted live `/groups?x=7eb3`, `/groups/claim?x=7eb3`, `/groups/permissions?x=7eb3` answer 404 and `GET /api/group-plans/orders?x=7eb3` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · f7a8 — 2026-12-27 — takeover marker `9de211741e` on `agent/queue/group-buyer-ui-journeys-20261224` (branch merged with main `69e9f617a`); checked against live API `b4b86312d`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); no Group Plan file changed on main between `04bb4fb4c` and `69e9f617a`; cache-busted live `/groups?x=f7a8`, `/groups/claim?x=f7a8`, `/groups/permissions?x=f7a8` answer 404 and `GET /api/group-plans/orders?x=f7a8` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · f3f3 — 2026-12-27 — takeover marker `c149dd470c` on `agent/queue/group-buyer-ui-journeys-20261224`; checked against main `261464352` and live web/API: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); no Group Plan file changed on main between `69e9f617a` and `261464352`; cache-busted live `/groups?x=f3f3`, `/groups/claim?x=f3f3`, `/groups/permissions?x=f3f3` answer 404 and `GET /api/group-plans/orders?x=f3f3` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash 1214 · 2c0e — 2026-12-27 — takeover marker `29ea6ed786` on `agent/queue/group-buyer-ui-journeys-20261224` (branch merged with main `0e84d2928`); checked against live web/API `d0864f95`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:176`); no Group Plan code changed on main since `261464352` (the only `prerender-public-pages.tsx` change adds an unrelated boot-timing script; the `/groups` snapshots stay guarded by `GROUP_PLAN_PAGES_ENABLED`); cache-busted live `/groups?x=2c0e`, `/groups/claim?x=2c0e`, `/groups/permissions?x=2c0e` answer 404 and `GET /api/group-plans/orders?x=2c0e` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash 1214 · 1ecc — 2026-12-27 — takeover marker `d2ebda737e` on `agent/queue/group-buyer-ui-journeys-20261224` (branch merged with main `d2616234d`); checked against main `d2616234d` and live web/API `d0864f95`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:180`); no Group Plan code changed on main between `0e84d2928` and `d2616234d` (the only `deploy-pages.yml` change leaves `VITE_GROUP_PLAN` untouched); cache-busted live `/groups?x=1ecc`, `/groups/claim?x=1ecc`, `/groups/permissions?x=1ecc` answer 404 and `GET /api/group-plans/orders?x=1ecc` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash 1214 · 05bd — 2026-12-27 — takeover marker `b09357505` on `agent/queue/group-buyer-ui-journeys-20261224`; checked against main `6dce03456` and live web/API `2af99eadf`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:180`); no Group Plan file changed on main between `d2616234d` and `6dce03456`; cache-busted live `/groups?x=05bd`, `/groups/claim?x=05bd`, `/groups/permissions?x=05bd` answer 404 and `GET /api/group-plans/orders?x=05bd` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash · bacd — 2026-12-28 — takeover marker `cb49a9808` on `agent/queue/group-buyer-ui-journeys-20261224` (branch merged with main `94de74f1d`); checked against main `94de74f1d` and live API `2c68f324f`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:180`); no Group Plan file changed on main between `6dce03456` and `94de74f1d` (the only `functions/_middleware.ts` change is the unrelated asset-404 cache rule; the `/groups` guards are untouched); cache-busted live `/groups?x=bacd`, `/groups/claim?x=bacd`, `/groups/permissions?x=bacd` answer 404 and `GET /api/group-plans/orders?x=bacd` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 1413 — 2026-12-28 — takeover marker `39edb70d8` on `agent/queue/group-buyer-ui-journeys-20261224` (branch merged with main `837917ca7`); checked against main `837917ca7` and live API `cd84fd42c`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:180`); no Group Plan code changed on main between `94de74f1d` and `837917ca7` (the only `functions/_middleware.ts` change is the signed-in hint cookie and the `deploy-pages.yml` changes are the purge fixes; the `/groups` guards and `VITE_GROUP_PLAN` are untouched); cache-busted live `/groups?x=1413`, `/groups/claim?x=1413`, `/groups/permissions?x=1413` answer 404 and `GET /api/group-plans/orders?x=1413` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, product, price or legal-text change.
- GROUP-notifications: done — 6c83b2ed2 — verification re-sync (D-986, §6.7, D-060/D-522) — new-provider-14/deepseek-v4.1-flash-1214-free · b068 — 2026-12-28 — against main `2dd31f0b5` and live web/API `ec9e09781acb4f5981090faf7d53c9fff3fce324`: [PR #5394](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5394) (head `42bc82799`, merge `6c83b2ed2`) is merged and an ancestor of main and of live web/API; its exact-head required CI run [51605272198](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51605272198) concluded success (typecheck, unit shards 1-3, unit + component + route, e2e journeys shards 1-4, production build, release captures plan, queue gate, CodeQL, Analyze). On main `2dd31f0b5`, `server/groupPlanNotifications.test.ts` 32/32 and the related Group suites 116/116 pass. Real MySQL 8.0.46 probe with the real `createGroupNotificationStore` on the migrated 0128 + 0161 tables passed 42/42 assertions: lost-ack -> `unknown`, claim `email:<hash>|2026-12-16`, same-day retry deferred with no second provider call, next UTC day accepted; crash-before-send -> no claim, same-day retry accepted; provider refusal -> claim released, same-day retry accepted; two aliases of canonical person 42 -> one accepted send, claim `person:42|2026-12-16`, second deferred, next day accepted; pre-reserved claim -> deferred, next day accepted; duplicate payment/enqueue -> one outbox row and one accepted send. Live `/api/health/ready` 200 ready, `/api/health` `schemaReconciled: true`; `/api/group-plans/orders`, `/api/group/claim/x` and `/api/group-plans` answer 404; both switches off (`GROUP_PLAN_ENABLED` false at `wrangler.jsonc:111`, `VITE_GROUP_PLAN` false at `.github/workflows/deploy-pages.yml:180`). No runtime, schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — new-provider-14/deepseek-v4.1-flash-1214-free · f86a — 2026-12-28 — takeover marker `a59c8d08e` on `agent/queue/group-buyer-ui-journeys-20261224` (branch merged with main `53d27e4e5`); checked against main `53d27e4e5` and live API `ec9e09781`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:180`); no Group Plan file changed on main between `837917ca7` and `53d27e4e5`; cache-busted live `/groups?x=f86a`, `/groups/claim?x=f86a`, `/groups/permissions?x=f86a` answer 404 and `GET /api/group-plans/orders?x=f86a` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 2b57 — 2026-12-28 — takeover marker `20752634a` on `agent/queue/group-buyer-ui-journeys-20261224` (branch merged with main `c9e581c35`); checked against main `c9e581c35` and live web/API `f6ed86889`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:180`); no Group Plan files changed on main between `53d27e4e5` and `c9e581c35`; cache-busted live `/groups?x=2b57`, `/groups/claim?x=2b57`, `/groups/permissions?x=2b57` answer 404 and `GET /api/group-plans/orders?x=2b57` answers 404 `{"error":"Not found"}`; focused `GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
- GROUP-buyer-ui: owner — takeover re-check — DeepSeek V4.1 Flash 1214 · 29e5 — 2026-12-28 — takeover marker `60d8a7e35` on `agent/queue/group-buyer-ui-journeys-20261224` (branch merged with main `f14fc7825` as `eeb6faf6a`); checked against main `f14fc7825`: switches stay off (`GROUP_PLAN_PAGES_ENABLED = false` at `shared/groupPlanPages.ts:12`, `GROUP_PLAN_ENABLED = "false"` at `wrangler.jsonc:111`, `VITE_GROUP_PLAN: "false"` at `.github/workflows/deploy-pages.yml:180`); no Group Plan files changed on main between `c9e581c35` and `f14fc7825`; cache-busted live `/groups?x=29e5`, `/groups/claim?x=29e5`, `/groups/permissions?x=29e5` answer 404 and `GET /api/group-plans/orders?x=29e5` answers 404 `{"error":"Not found"}`; focused `client/src/pages/goal/groups/buyer/GoalGroups.test.tsx`, `shared/groupPlanPages.test.ts`, `scripts/seoRouteCoverage.test.ts`, `server/groupPlanReviewRoutes.test.ts` 43/43 pass on the branch merged with main (Node 22.21.1). Nothing left to build before GROUP-release: the signed-in 1280/390 quote/consent, payment/refusal, progress, recovery and add-one journeys stay unverified while both switches are off; row stays parked at owner (D-1240, D-542, D-475), release condition GROUP-release turns the switches on and the journeys run. No runtime, switch, price, money, login, identity, privacy or legal-text change.
