# Packet TOP-ten-ten-gaps: four 10/10 moats to make SkipWait the #1 job referral platform (D-475)

> Read `docs/BRIEF.md`, `docs/MAGIC_GAUGE.md`, `docs/AGENT_READY.md`, `docs/PSYCHOLOGY.md` and `docs/DECISIONS.md` (D-179, D-442, D-443, D-445, D-454, D-475) first. Approved by the owner on Dec 5 2026 ("all the planned features should be built by agents keeping nothing pending or in todo. should stick to our goal making skipwait a #1 platform for job referrals. i auto approve 10/10 recommended features or solutions which we are lacking or not built yet"). Every slice builds behind its own default-`false` switch and keeps every frozen price, money, privacy and login rule untouched.

---

## Feature 1: Pre-accept anonymous 1-question micro-clarification (`CLARIFY-*`, D-475)

### Why it is a 10/10 gap
`FOR_AI_BUILDERS.md` §3 ("Referrer decisions: Accept, **Ask one question (anonymous)**, Pass") and `client/src/content/guides.ts:218` ("accept and pass your application on, ask you one question, or pass") both describe this core trust mechanic, yet in runtime a referrer reviewing a request can only **Accept** (revealing identities and unlocking the resume) or **Pass** (`not_enough_context` closes the referrer's review permanently!). Busy referrers hesitate to accept when one key fact is unclear (e.g., *"Are you open to relocating to Hyderabad?"* or *"Do you have hands-on Rust in production?"*), causing preventable passes.

- **Human (`docs/PSYCHOLOGY.md`):**
  1. **Who & when:** a verified referrer on the fence while reviewing an anonymous request, and the seeker waiting on an answer.
  2. **Want, fear, expect:** the referrer wants one quick factual answer before staking their work reputation, and fears getting trapped in an awkward back-and-forth chat; the seeker wants a chance to clarify instead of a silent rejection.
  3. **Principle:** autonomy & effort reduction (Ryan & Deci 2000; Fogg B = MAP) + uncertainty reduction (Hirsh et al. 2012) — **strictly 1 question (max 280 chars) and 1 reply (max 500 chars)** per claim, completely anonymous on both sides until acceptance.
  4. **Would they thank us?** Yes: rescues borderline requests into real referrals without opening an unaccepted DM thread (`dmReferrerGate` stays untouched).
- **Invariants:**
  - Switch `PRE_ACCEPT_QUESTION_ENABLED = true` (`shared/preAcceptQuestion.ts`; `false` is the one-line rollback; released by `CLARIFY-release`, D-497).
  - Only the currently claiming/reviewing verified employee on a `pending` request may send **at most one** question; both identities and documents stay 100% hidden (D-019(e)), and a regex/PII guard warns against sharing emails/phones/URLs in the pre-accept reply.
  - Asking pauses or extends no D-038 48-hour claim clock beyond a single bounded 24-hour answer grace (or runs strictly inside the existing claim window so credits are never locked longer), moves zero credits, and triggers one transactional notification + D-060 daily-capped email to the seeker; the seeker's reply notifies the referrer once so they can Accept or Pass with confidence.
- **Rows:**
  1. `CLARIFY-contracts` (Tier 1, `todo`, dependsOn: `[]`) — `shared/preAcceptQuestion.ts`, `shared/preAcceptQuestion.test.ts`.
  2. `CLARIFY-migration` (Tier 1, `todo`, dependsOn: `["CLARIFY-contracts"]`) — `drizzle/deploy/*_pre_accept_questions.sql`, `e2e/pre-accept-question-migration.e2e.ts`.
  3. `CLARIFY-backend` (Tier 1, `todo`, dependsOn: `["CLARIFY-contracts", "CLARIFY-migration"]`) — `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/preAcceptQuestionStore.ts`, `server/preAcceptQuestionRoutes.ts`, `server/preAcceptQuestion.test.ts`, `server/privacyErasureSteps.ts`, `server/privacyErasureSteps.test.ts`, `server/_core/index.ts`, `AGENTS.md`.
  4. `CLARIFY-ui` (Tier 1, `todo`, dependsOn: `["CLARIFY-contracts"]`) — `client/src/components/requests/PreAcceptQuestionPanel.tsx`, `client/src/components/requests/preAcceptQuestionPanel.test.tsx`, `client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/conversation/ReferrerConversation.tsx`, `client/src/pages/conversation/SeekerConversation.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`.
  5. `CLARIFY-release` (Tier 1, `todo`, dependsOn: `["CLARIFY-backend", "CLARIFY-ui"]`) — flips `PRE_ACCEPT_QUESTION_ENABLED = true`, composed MySQL + 1280/390/320 captures + 24 h Sentry.

### CLARIFY contract handoff (D-475; default off)

`shared/preAcceptQuestion.ts` freezes the ask/reply bodies, identity-free read and
mutation unions, fixed error messages and advisory `preAcceptQuestionContactWarnings`.
Text is trimmed plain text, limited to 280/500 JavaScript string units; no arrays,
unknown fields or authority/document fields are admitted. Both composers show
`PRE_ACCEPT_QUESTION_PRIVACY_LINE`; warnings cover recognizable email/phone/link
patterns, never return matches and are not anonymization or a guarantee that names
or obfuscated contact details are absent. Render text as text, never HTML.

**10/10 precheck:** one factual question rescues uncertainty without a DM thread,
identity disclosure, extra spend or a longer claim. Backend/UI/release must prove
current work-code authority, seeker ownership, blocks and own-employer exclusion,
replay/conflict/concurrent writes, claim changes and exact deadline boundaries;
keyboard/screen-reader and 1280/390/320 flows; translated text and slow/offline/error
recovery without duplicate sends. No score or completed journey is claimed by this
contract child (L4/L6); the existing release row owns those proofs.

**Backend/UI boundary:** request id is route-bound. An ask contains the expected
`claimEventId`, a UUID `idempotencyKey` and `question`; only the currently claiming
verified work-code session may receive `can_ask` and that event id. The seeker may
reply once using the opaque UUID `questionId`, its own UUID key and `reply`.
`awaiting_reply`/`answered` expose only that opaque id, plain text and UTC timestamps;
no actor/account ids, names, employer emails, documents or claim event id. `unavailable`
has no other fields. An output parser is not authorization or a text anonymizer.

**No answer grace:** `replyDeadlineAt` is exactly `claimLapseAtMs` for the locked
current claim event, never derived from the question time. Asking/replying changes
no lifecycle, ledger, allocation, grant or D-038 timer. Admit at `now < deadline`;
at the deadline deny. Re-authorize the current request, company, claim and both
participants before every read/write/receipt replay; no old exchange follows a
new claimer. The shared exchange parser also refuses reversed/over-48-hour windows
and replies before the question or at/after the deadline.

**Migration/storage handoff:** additive `preAcceptQuestions` rows have an opaque
unique UUID `questionId`, `referralRequestId`, the authoritative `claimEventId`,
the two server-derived canonical participant owners, question text/ask time/existing
deadline and nullable reply text/time. `UNIQUE(referralRequestId, claimEventId)`
enforces one question. Lock the request then exchange, recheck authority/state and
set the previously-null reply atomically; reply text/time are both null or both set.
Each operation retains a durable owner/request/claim/operation-bound UUID key and
normalized-body fingerprint: same key/body replays once, changed body conflicts,
and a new key cannot replace an existing question/reply. Exactly one transactional
notice/outbox obligation per operation, with existing D-060 preferences/daily email
cap and retry recovery; no text or contact match in telemetry. Erasure removes the
owned exchange and associated private receipts/outbox contents. Migration owns the
next free SQL number, real-MySQL uniqueness/replay/drift proof and production apply;
backend owns the matching models, stores, authorization, routes and delivery.

No route, schema, migration number, UI mount, message, public agent capability or
feature activation is added by this child. All client/server consumers import the
one source switch, released (`true`) by `CLARIFY-release` (`false` is the rollback).

### CLARIFY migration storage blueprint (0162; D-475)

`drizzle/deploy/0162_pre_accept_questions.sql` (SHA-256 `5ec19d865aee39af9e44c82682fd4c5dafbe1f55bd1273e12086d877e3db0331`) adds two empty additive InnoDB `utf8mb4_bin` tables, guarded byte-for-byte before any DDL and replayed as a no-op. Number 0162 was free on main `14deeb1f4` (main ended at 0161) and in every open pull request's deploy paths at claim. `PRE_ACCEPT_QUESTION_ENABLED` stays false; no `schema.ts`, `schemaReconcile`, route, store or erasure code is in this child.

**`preAcceptQuestions`** — one row per `(referralRequestId, claimEventId)`:
- `questionId` CHAR(36) ascii_bin primary key: opaque UUID, `z.uuid()` shape (versions 1-8, variant 8-9-a-b, nil, max, either letter case).
- `referralRequestId` INT NOT NULL → `referralRequests.id` ON DELETE CASCADE ON UPDATE RESTRICT; `claimEventId` INT NOT NULL → `referralTransitionEvents.id` ON DELETE CASCADE ON UPDATE RESTRICT (the authoritative claim action event).
- `referrerCanonicalPersonId`, `seekerCanonicalPersonId` INT NOT NULL → `canonicalPeople.id` ON DELETE RESTRICT ON UPDATE RESTRICT; both > 0 and distinct. The server derives both owners and rechecks the current request, company, claim, blocks and own-employer exclusion; the key proves only that the person row exists.
- `questionText` VARCHAR(280) NOT NULL (1..280 characters); `replyText` VARCHAR(500) NULL (1..500 when present). Trimming plain text is the contract's job; the column bounds protect storage.
- `askedAt`, `replyDeadlineAt` DATETIME(3) NOT NULL; `replyDeadlineAt` > `askedAt` and at most 48 h after it. `replyDeadlineAt` is the locked current claim event's exact `claimLapseAtMs`, never a new grace deadline.
- `questionIdempotencyKey` CHAR(36) ascii_bin NOT NULL and `questionFingerprint` CHAR(64) ascii_bin NOT NULL (lowercase SHA-256 hex binding owner, request, claim, operation and normalized body); `replyIdempotencyKey` CHAR(36) ascii_bin NULL and `replyFingerprint` CHAR(64) ascii_bin NULL.
- `replyText`, `repliedAt`, `replyIdempotencyKey`, `replyFingerprint` are all null or all set; `repliedAt` lies in `[askedAt, replyDeadlineAt)`.
- UNIQUE `pre_accept_questions_claim_uq (referralRequestId, claimEventId)` — at most one question per claim event, so the seeker replies at most once. UNIQUE `pre_accept_questions_ask_replay_uq (referrerCanonicalPersonId, questionIdempotencyKey)` and UNIQUE `pre_accept_questions_reply_replay_uq (seekerCanonicalPersonId, replyIdempotencyKey)` bind each operation's UUID key to its own owner (MySQL permits multiple NULL reply keys). KEY `pre_accept_questions_claim_event_idx (claimEventId)`.

**`preAcceptQuestionOutbox`** — exactly one durable notice/email obligation per operation:
- `id` INT AUTO_INCREMENT primary key; `questionId` CHAR(36) ascii_bin NOT NULL → `preAcceptQuestions.questionId` ON DELETE CASCADE ON UPDATE RESTRICT (erasing the exchange removes its private receipts and outbox rows).
- `operation` ENUM('ask','reply') NOT NULL: ask notifies the seeker, reply notifies the referrer. Always bind it explicitly — an omitted NOT NULL ENUM defaults to its first member `ask`.
- `recipientCanonicalPersonId` INT NOT NULL > 0 → `canonicalPeople.id` ON DELETE RESTRICT ON UPDATE RESTRICT; ask recipient is `seekerCanonicalPersonId`, reply recipient is `referrerCanonicalPersonId`.
- `status` ENUM('pending','leased','sent','failed','unknown') NOT NULL DEFAULT 'pending'; `attemptCount` INT UNSIGNED NOT NULL DEFAULT 0; `leaseOwner` VARCHAR(64) NULL and `leaseExpiresAt` DATETIME(3) NULL (both set iff `status='leased'`); `nextAttemptAt` DATETIME(3) NOT NULL (caller-supplied retry due time); `sentAt` DATETIME(3) NULL (set iff `status='sent'`); `providerMessageId` VARCHAR(255) NULL; `failureCode` VARCHAR(80) NULL (closed code only — never message text, contact-warning result or recipient address); `createdAt`, `updatedAt` DATETIME(3) NOT NULL (caller-supplied, no database clock).
- UNIQUE `pre_accept_question_outbox_operation_uq (questionId, operation)`; KEY `pre_accept_question_outbox_recipient_idx (recipientCanonicalPersonId, createdAt)` for the D-060 daily email-cap lookup; KEY `pre_accept_question_outbox_claim_idx (status, nextAttemptAt, leaseExpiresAt)` for the retry sweep.

**Store obligations (`CLARIFY-backend`).** In one transaction lock the referral request row, then the exchange, recheck the current claim event and both participants. Map `ER_DUP_ENTRY` on the claim key to `question_already_sent` (or `idempotency_conflict` when the same key carries a different fingerprint) and on the ask/reply replay keys to `idempotency_conflict` (also when the same key arrives with a changed body). A replay with the same owner-bound key and identical fingerprint returns the stored exchange with `replayed: true`; a new key never replaces an existing question or reply. Insert the outbox row and the one in-app notice (unique `notifications.eventKey` per operation) in the same transaction as the write; sweep `pending`/`failed`/`unknown` rows through the claim index with a bounded lease and retry recovery; honour existing D-060 preferences and at most one email per person per UTC day using the recipient/created index. Erasure deletes every exchange where either canonical owner is erased (`referrerCanonicalPersonId IN (owned)` or `seekerCanonicalPersonId IN (owned)`), which cascades its outbox rows and leaves no exchange text or contact warning in telemetry.

**Proof (this child).** `e2e/pre-accept-question-migration.e2e.ts` on real MySQL 8.0.46 (55/55 local): discovery and SHA-256 pin, fresh schema exact metadata, byte-identical replay over stored rows in another session time zone, no default-supplied field plus the omitted-ENUM pin, exact text limits and byte-exact utf8mb4, one question per claim with a three-worker concurrent race, owner-bound ask/reply replay keys, `z.uuid()`-shape and lowercase-hex fingerprint checks, reply all-null/all-set and half-open window boundaries, participant distinctness and RESTRICT/CASCADE foreign keys, outbox one-per-operation/lease/sent invariants and cascade, exact partial-install resume, 33 existing-table drifts, partial drift, interrupted install, switched-off FK/unique checks and 6 parent drifts refusing before any DDL. `node scripts/e2e-server.mjs prepare` on base `14deeb1f4`: 92 deploy migrations applied on run 1, 0 on run 2, drift gate passed with only the expected `schema.ts`/reconcile warning (models stay with `CLARIFY-backend`); `bash scripts/lint-deploy-migrations.sh` exit 0. Exact-head CI, protected landing and production `migrate-db` application/checksum remain unverified.

---

## Feature 2: Instant deterministic resume-to-profile & 3-reasons autofill (`AUTOFILL-*`, D-475)

### Why it is a 10/10 gap
`docs/MAGIC_GAUGE.md` ("In 30 seconds they should get the dopamine wow; know the intent before they type") and `docs/AGENT_READY.md` §3 ("wherever AI/software can do the work for the person, it does, labelled as a suggestion they approve"): today a seeker uploads their PDF resume on `/onboarding`, `/start` or `/ask`, and then has to manually type their job function, level band, skills, years of experience and pitch from scratch. Meanwhile `pdf-parse` is already installed (`package.json`) and used in `server/skippieSeekerDeps.ts`.

- **Human (`docs/PSYCHOLOGY.md`):**
  1. **Who & when:** a first-time seeker uploading their resume on `/onboarding` or `/ask`.
  2. **Want, fear, expect:** wants the product to immediately recognize their craft, seniority and strongest factual highlights in under 2 seconds; fears hallucinated claims or losing control of their words; expects editable suggestions they confirm in one tap.
  3. **Principle:** endowed progress (Nunes & Drèze 2006) + labour illusion (Buell & Norton 2011) + IKEA effect (Norton et al. 2012) — extracting real facts deterministically (zero paid LLM needed, $0 cost under D-031; optional `modelRouter` polish when configured) gives an instant 30-second win while keeping every field 100% user-approved.
  4. **Would they thank us?** Yes: saves 3 minutes of typing on a phone keyboard and never invents a metric, employer or degree not in the uploaded PDF.
- **Invariants:**
  - Switch `RESUME_AUTOFILL_ENABLED = true` since `AUTOFILL-release` (`shared/resumeAutofill.ts`, D-497); rollback is setting it back to `false`.
  - `POST /api/profile/resume-autofill` (authenticated, owner-checked against the user's own uploaded `resumeUploadSessions` / `referralAttachments`, 20/hour per user, `private, no-store`) extracts plain text from the owned PDF via `pdf-parse` (bounded size/timeout, untrusted-data parser) and deterministically derives suggested `{ jobFunction, levelBand, yearsExperience, topSkills, suggestedHighlights }` — never auto-saving to `profiles` or `referralRequests` without the user's explicit click!
- **Backend-only 10/10 acceptance (`AUTOFILL-contracts-backend`):**
  - Scope: the implemented backend reuses the existing function and referral-level contracts; no new product policy.
  - [x] Strict typed, validated suggestion-only request/response contracts; invalid/unknown input refused.
  - [x] Authenticated owned-attachment evidence before file reads/parsing; missing/unowned evidence refused.
  - [x] `RESUME_AUTOFILL_ENABLED = false`; disabled endpoint returns `404` before reads, parsing or side effects.
  - [x] PDF byte/page/text/time bounds, killable parsing, malformed/over-limit refusal and cancellation.
  - [x] Conservative factual suggestions; uncertain fields and unsupported claims omitted.
  - [x] Durable 20/account/UTC-hour admission before costly work; private/no-store success and errors, closed telemetry.
  - [x] No external model, caller-controlled fetch, profile/referral/identity write, migration or activation.
  - Proof: [exact CI 47679838090](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47679838090) passes on integrated `7392e9dae` (typecheck, production build, all unit shards, aggregate gate and E2E). Local native reruns timed out under host saturation; direct actual-Node worker checks and Node-target bundling passed. `AUTOFILL-ui`/`AUTOFILL-release` still own real upload-to-apply journeys, 1280/390/320 captures, canonical checks and the 24 h watch. Two-second wall-time usefulness and typing-time savings are **UNVERIFIED**; the controlled-clock deadline check proves termination, not speed. Manual entry is unchanged.
- **Backend contract:** strict `{ attachmentId }` input refers to a completed owned `referralAttachments` row, including an upload finalized by the existing session flow. Output has nullable `jobFunction`/`levelBand`/`yearsExperience`, up to 12 stated skills and three original factual highlights (240 characters each); `levelBand` reuses `early | mid | senior | executive`. Unknown fields and caller URLs/text/owner IDs are refused. The endpoint never stores suggestions or changes any profile/request.
- **Bounds and recovery:** 5 MiB, 10 total pages and 100,000 extracted characters; killable heap-limited parsing with a two-second deadline, client-disconnect cancellation and at most two concurrent parser children per API process. Durable admission uses the existing MySQL limiter, 20 checks per signed-in account per UTC hour; failures consume an attempt. Admission/storage/parser failure leaves manual entry intact. Missing/unowned files share 404; unsupported PDFs and limits have closed, private errors. No raw resume, filename or parser exception is sent to telemetry.
- **Rows:**
  1. `AUTOFILL-contracts-backend` (Tier 2, `todo`, dependsOn: `[]`) — `shared/resumeAutofill.ts`, `shared/resumeAutofill.test.ts`, `server/resumeAutofill.ts`, `server/resumeAutofillRoutes.ts`, `server/resumeAutofill.test.ts`, `server/_core/index.ts`, `AGENTS.md`.
  2. `AUTOFILL-ui` (Tier 2, `todo`, dependsOn: `["AUTOFILL-contracts-backend"]`) — `client/src/components/onboarding/ResumeAutofillBanner.tsx`, `client/src/components/onboarding/resumeAutofillBanner.test.tsx`, `client/src/pages/goal/onboarding/GoalOnboarding.tsx`, `client/src/pages/explore/useAskComposer.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`.
  3. `AUTOFILL-release` (Tier 2, `todo`, dependsOn: `["AUTOFILL-contracts-backend", "AUTOFILL-ui"]`) — flips `RESUME_AUTOFILL_ENABLED = true`, 1280/390/320 phone & desktop proof, 24 h Sentry.

---

## Feature 3: Bounded user-scoped agent payment & spend grants (`AGENT-PAY-*`, D-443 §5, D-475)

### Why it is a 10/10 gap
`docs/AGENT_READY.md` §5 explicitly names this missing gap from the owner's Dec 2 mandate (*"agents should be able to pay and use our platform"*):
> *"5. Pay: no agent payment path is open. Banded checkout is a hosted page for a person, and agent spend of a paid balance waits on the D-178 grant work. This needs queued work: a bounded agent payment grant on the existing checkout and spend paths, plus a test-mode proof."*

- **Human & Agent (`docs/AGENT_READY.md`, `docs/PSYCHOLOGY.md`):**
  1. **Who & when:** a seeker delegating job-referral outreach to their AI assistant (Claude, ChatGPT, OpenCode, MCP client) under a `/agents` grant.
  2. **Want, fear, expect:** wants their agent to quotereferral costs, spend from an explicitly authorized allowance budget, and prepare a one-tap hosted Chargebee checkout link when out of referrals — while **fearing** surprise charges, runaway loops or card exposure.
  3. **Principle:** autonomy & bounded delegation (D-141, D-178, D-443) — the user sets an explicit `maxPaidReferrals` / `allowedBands` budget on the grant, can pause or revoke in one tap, and card entry / 3-D Secure always stays on Chargebee's hosted page with the human present.
  4. **Would they thank us?** Yes: makes SkipWait genuinely AI-native (`Agent: read 2 · act 2 = 4/4`) with ironclad financial safety.
- **Invariants:**
  - Switch `AGENT_PAYMENT_GRANTS_ENABLED = false` (`shared/agentPaymentGrants.ts`).
  - Never stores or touches card numbers; never auto-charges a saved card off-session.
  - Two capabilities under an explicit `spend:referrals` / `checkout:prepare` scope on `seekerAgentGrants` (additive columns in migration):
    1. **Bounded balance spend:** when the seeker explicitly enables `allowPaidBalanceSpend` with `maxReferralsPerGrant` (`0..10`) on `/agents`, the agent's approved/auto-send request path (`SKIPPY-6`/`SKIPPY-7`) may spend up to that exact count under a `FOR UPDATE` grant counter lock, matching the quoted `acceptedAskCostSchema` (`409 cost_changed` on any mismatch).
    2. **Checkout link preparation:** `POST /api/agent/v1/checkout-intent` creates a recoverable banded plan or in-band extra-referral checkout proposal (`bandedCheckout.ts` hosted page URL, idempotency-keyed) and surfaces it in the seeker's approval card + returns the hosted checkout URL for the human to complete with 3DS.
- **Rows:**
  1. `AGENT-PAY-contracts` (Tier 1, `todo`, dependsOn: `[]`) — `shared/agentPaymentGrants.ts`, `shared/agentPaymentGrants.test.ts`.
  2. `AGENT-PAY-migration` (Tier 1, `todo`, dependsOn: `["AGENT-PAY-contracts"]`) — `drizzle/deploy/*_agent_payment_grants.sql`, `e2e/agent-payment-grants-migration.e2e.ts`.
  3. `AGENT-PAY-backend` (Tier 1, `todo`, dependsOn: `["AGENT-PAY-contracts", "AGENT-PAY-migration"]`) — `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/agentPaymentGrants.ts`, `server/agentPaymentGrants.test.ts`, `server/seekerAgentRoutes.ts`, `AGENTS.md`.
  4. `AGENT-PAY-ui` (Tier 1, `todo`, dependsOn: `["AGENT-PAY-contracts"]`) — `client/src/pages/goal/agents/AgentSpendGrantControls.tsx`, `client/src/pages/goal/agents/agentSpendGrantControls.test.tsx`, `client/src/pages/goal/agents/GoalAgents.tsx`, `client/src/PublicLlmsTxt.test.ts` (updates `llms.txt` only at release), `docs/plans/GOAL_UI_COVERAGE.md`.
  5. `AGENT-PAY-release` (Tier 1, `todo`, dependsOn: `["AGENT-PAY-backend", "AGENT-PAY-ui", "AGENT-release"]`) — Chargebee TEST-site sandbox proof, 1280/390 captures, flips `AGENT_PAYMENT_GRANTS_ENABLED = true`, updates `client/public/llms.txt` to document the live agent capability truthfully (D-153).

### AGENT-PAY contracts handoff (D-443/D-475)

10/10 precheck: a seeker explicitly chooses what an assistant may spend, at which
referral levels and within the existing grant's lifetime, without enabling checkout
or paid spending by accident. Keyboard/screen-reader, translated, phone/desktop,
empty/error/offline and signed-in journeys remain the UI/release rows' proof;
this shared foundation has no mounted interface or public endpoint. Human basis:
autonomy and bounded delegation (Ryan & Deci 2000, `docs/PSYCHOLOGY.md`). Loop L6;
measure successful delegated requests and denied over-budget attempts, not a
fabricated conversion baseline.

`shared/agentPaymentGrants.ts` exports `AGENT_PAYMENT_GRANTS_ENABLED = false`,
`AGENT_PAYMENT_SCOPES`, `MAX_AGENT_PAID_REFERRALS_PER_GRANT = 10`, the strict
schemas below and their inferred types. Nothing adds a payment scope to the
currently live parent grants or turns on an existing route.

- `agentPaymentGrantSettingsSchema`: explicit `scopes`, `allowPaidBalanceSpend`,
  `maxReferralsPerGrant` (integer 0–10), `allowedBands` (existing referral levels)
  and `allowedPlanIds` (existing plan-family IDs). All arrays are unique and
  bounded. Paid spending needs both consent and `spend:referrals`, a positive
  count and at least one level. Disabled paid spending requires a zero count.
  `checkout:prepare` is independent, needs at least one permitted plan or extra
  referral level, and never implies paid-balance consent. No scopes means empty
  allowlists. No field silently defaults to enabled or widens a permission.
- `agentPaymentSpendInputSchema`: positive 32-bit `draftId`, UUID
  `idempotencyKey` and the unchanged `acceptedAskCostSchema` as `acceptedCost`.
  Zero-cost waiting allocations and exact source/cycle evidence survive the wire;
  account IDs, grant IDs, caller-authorized consent and invented prices do not.
- `agentCheckoutIntentInputSchema`: strict `kind: "plan" | "referrals"` union
  extending the existing banded checkout schemas, including their `IN`/`INTL` billing-region selector,
  idempotency, unique cart lines and total-quantity rules. No caller-supplied
  amount, currency, customer, item price, coupon, redirect or payment instrument.
  The paid-send count is not a new purchase-quantity or price-book limit: checkout
  still requires the person's own hosted completion under the existing rules.
- `agentCheckoutIntentResultSchema`: `status: "awaiting_human_checkout"`,
  positive 32-bit `approvalId`, existing bounded `hostedPageId` and HTTPS
  `checkoutUrl` on a single Chargebee tenant host, without credentials, a
  non-default port or fragment. A provider-looking URL is not ownership proof:
  the backend must validate the configured site and its durable checkout intent.
  Preparation never represents paid/approved state or a successful charge.

Migration/backend closing obligations remain in their existing rows: durable
user/grant/request-bound idempotency and payload conflict refusal; no counter
reset when settings change, pause or revoke; serialize lifetime paid-spend
admission with the existing grant and referral transaction; recheck expiry,
revocation, pause, parent send/auto-send consent and allowlists on every execution,
including deferred first visibility. Compare the fresh exact accepted allocation
and answer `409 cost_changed` before effects on mismatch. Current quote/spend,
in-band extras, by-application and sale-state rules remain authoritative. Use
the existing provider idempotency/recovery path, surface the seeker's own approval
card and never charge a saved card off-session. Schemas alone provide none of
these durable authorization, transaction, migration or provider guarantees.

Local contract proof (2026-12-06): `pnpm vitest run shared/agentPaymentGrants.test.ts
shared/acceptedAskCost.test.ts --maxWorkers=1` passes 2 files / 135 tests. A scoped
TypeScript program using the project's compiler options, both new files and their
imports passes without a shared incremental cache. `git diff --check` passes.
The repository-wide `pnpm check` exceeded 300 seconds without diagnostics and
remains unverified. The scope/queue scripts reported `spawnSync git ENOBUFS`;
their permissive exit is not successful scope proof. Required CI remains the
independent full-project/queue gate; no browser, migration or provider test is
claimed for this unmounted contract-only slice.

### AGENT-PAY release handoff (D-544; D-399 build-ahead, 2026-12-18)

**State verified on main `ae2658122` (2026-12-18).** `AGENT-release` is live: `wrangler.jsonc` carries `SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_AUTOSEND_ENABLED=true` and `SKIPPIE_AGENT_USER_IDS=all`, and signed-out `GET https://skipwait.me/api/agent/v1/drafts` answers 401. The payment-grant feature is merged behind its switch: `server/agentPaymentGrants.ts`, the `/api/seeker/agents/:id/payment-grant` and `POST /api/agent/v1/checkout-intent` routes, and `AgentSpendGrantControls` mounted by `GoalAgents` exist on main, while `AGENT_PAYMENT_GRANTS_ENABLED = false` (`shared/agentPaymentGrants.ts:11`) and signed-out `POST https://skipwait.me/api/agent/v1/checkout-intent` answers 404. No further code, schema, migration or dependency work is pending before the owner's yes.

**Owner gate (D-544, D-434 (3), D-065).** Two answers are still required; no agent clears them:
1. Does the owner authorize enabling bounded real-money agent referral spending and Chargebee hosted-checkout preparation (`AGENT_PAYMENT_GRANTS_ENABLED = true`)?
2. Does the owner authorize the Chargebee `skipwait-test` TEST-site sandbox proof (`docs/PAYMENTS_TEST_RUNBOOK.md` §1 and §4; the separately vaulted TEST-site key/provider action)? No real payment in QA.

**Exact release steps after the owner's yes (Tier 1; none of this happens before it):**
1. Run the Chargebee TEST-site sandbox proof per `docs/PAYMENTS_TEST_RUNBOOK.md` §1/§4 with `skipwait-test`, test mode only: prove `checkout_prepare` approval → `awaiting_human_checkout` with a hosted Chargebee checkout URL, stopping before any real charge; record sanitized run evidence (no keys, card data or personal data).
2. Flip `AGENT_PAYMENT_GRANTS_ENABLED = true` in `shared/agentPaymentGrants.ts` (`false` is the one-line rollback). Update the three constant pins that assert the off state: `shared/agentPaymentGrants.test.ts:31`, `server/agentPaymentGrants.test.ts:164`, `client/src/pages/goal/agents/agentSpendGrantControls.test.tsx:48` (the component test should keep explicit `enabled={false}` rollback coverage). The route tests that inject `enabled: () => false` (`server/agentPaymentGrants.test.ts:279-280,632,637`) are rollback tests and stay.
3. Capture the signed-in seeker `/agents` payment controls at 1280 and 390 into `design/goal-ui/captures/agent-payment-grants/`: default off, paid-spend on with cap, checkout link on, saved state and stop state; check 0px overflow and accessible names.
4. Update `client/public/llms.txt` (and check the mirrored `client/public/llms-full.txt`) line 65, which today truthfully says "never reaches checkout or a purchase". After the flip, replace it with the live truth (draft; not applied while the switch is off): "With the person's explicit per-agent payment settings on `/agents`, an agent may spend referrals from the person's balance up to a lifetime cap of at most 10 and/or prepare a hosted Chargebee checkout link (`POST /api/agent/v1/checkout-intent`) for the person to complete; card entry and 3-D Secure stay on the hosted page, the agent never sees or stores card data, never charges a saved card, and one tap stops it. An agent still never acts as a referrer and never gets more access than the person it acts for." Keep `scripts/llmsTxt.test.ts` green: no price or currency, and only public markdown links (the `/agents` mention is inline text, not a link).
5. Update `docs/AGENT_READY.md` §5 item 5 ("no agent payment path is open") to the shipped truth, sync `AGENTS.md` where it states the switch state, and update `scripts/llmsTxt.test.ts` pins if any change.
6. Verify live on the exact release SHA: signed-out `POST /api/agent/v1/checkout-intent` answers 401 (not 404), `/agents` renders the payment controls for a signed-in demo seeker, and the rollback (constant false) returns 404. Start the 24 h Sentry watch as monitoring (D-497).
7. Only after the above: set `AGENT-PAY-release` to `done` in `docs/plans/assignments.json` and record the evidence. Never flip the switch, capture release proof or edit `llms.txt` to claim it live before the owner's yes.

---

## Feature 4: Company-specific WhatsApp/LinkedIn link unfurling for `/refer/:company/:alias`, `/fast/:code` & `/r/:token` (`UNFURL-invite-links`, D-028, D-445, D-475)

### Why it is a 10/10 gap
`docs/GROWTH_STRATEGY.md` §v3.1 ("Every public page is shareable with a preview that states the fact") and Move 6 ("verified live, `/fast/...` unfurls as the generic homepage card, which looks like an ad or phishing on WhatsApp"): company pages `/explore/:slug` got edge HTML in `AGENT-READ-company-pages`, but **referrer personal links** (`/refer/:companySlug/:vanityAlias`, `/fast/:linkCode`) and **seeker BYOR invite links** (`/r/:token`) still serve the generic landing `index.html` `<title>` and `og:description` to WhatsApp, iMessage, Slack, LinkedIn and X crawlers!

- **Human (`docs/PSYCHOLOGY.md`):**
  1. **Who & when:** a verified employee posting their `/refer/stripe/priya` link in their LinkedIn bio or DM, or a seeker texting a `/r/<token>` invite link on WhatsApp to an acquaintance at the company.
  2. **Want, fear, expect:** wants the link preview card to look trustworthy, specific and crisp (*"Request a referral at Stripe · SkipWait — Verified employee link, private until accepted"*); fears generic/spammy previews that recipients ignore, AND fears leaking private seeker names, resumes or referrer work emails in the preview!
  3. **Principle:** social currency (Berger 2013, *Contagious*) + trust from the first interaction (`docs/MAGIC_GAUGE.md` check 3).
  4. **Would they thank us?** Yes: raises click-through on every shared link (loops L2 & L4) while revealing **zero** seeker identity, resume or private employee email.
- **Invariants:**
  - Switch `INVITE_UNFURL_ENABLED = false` (`shared/inviteUnfurl.ts`).
  - Edge Pages Functions (`functions/refer/[companySlug]/[vanityAlias].ts`, `functions/fast/[linkCode].ts`, `functions/r/[token].ts`) call a read-only, rate-limited public metadata endpoint on the API Worker via the `API` service binding (never consuming a single-use token, never recording a view, and never exposing seeker names, notes, resumes or referrer emails — strictly public company name + screen name where already public on `/refer/:company/:alias`, or generic neutral fallback on expired/invalid tokens with `X-Robots-Tag: noindex`).
  - Any failure falls back to `context.next()` (the SPA shell) just like `functions/explore/[slug].ts`.
- **Rows:**
  1. `UNFURL-invite-links` (Tier 2, `todo`, dependsOn: `[]`) — `shared/inviteUnfurl.ts`, `shared/inviteUnfurl.test.ts`, `server/inviteUnfurlRoutes.ts`, `server/inviteUnfurlRoutes.test.ts`, `server/_core/index.ts`, `functions/refer/[companySlug]/[vanityAlias].ts`, `functions/fast/[linkCode].ts`, `functions/r/[token].ts`, `scripts/inviteUnfurlEdge.test.ts`, `AGENTS.md`.
  2. `UNFURL-invite-release` (Tier 2, `todo`, dependsOn: `["UNFURL-invite-links"]`) — flips `INVITE_UNFURL_ENABLED = true`, `curl` + crawler unfurl proof on `/refer/...`, `/fast/...` and `/r/...` verifying `noindex`, zero token consumption and zero PII leakage, 24 h Sentry watch.

### Integration and verification (December 8, D-480 checked)

The build also owns `shared/inviteUnfurlPage.ts`, `server/inviteUnfurlStore.ts`
and its SELECT-only query tests, `functions/_middleware.ts`, and the existing
server/client Sentry modules and privacy tests. These integrate the three Pages
handlers with the mounted API, preserve `no-referrer` through outer middleware,
and remove descriptor queries from captured exception/extra text. They add no
provider, schema, environment variable or activation.

The metadata reader returns listed company slug/name only. The original private
link remains solely in the canonical and `og:url` destinations; preview text
contains no participant, request, file or screen-name fields. Pages uses the
fixed `API` service binding without visitor credentials, caps metadata at 4 KiB,
and falls back within 2.5 seconds with private/no-store/noindex/no-referrer.
`INVITE_UNFURL_ENABLED=true` after `UNFURL-invite-release` (D-475; setting it back to `false` is the rollback and retains the existing browser flow); the release row owns enabled canonical crawling, claimability and its 24-hour watch, with the live curl proof recorded in its landing report.

Red-first regressions reproduced middleware overriding `no-referrer` and descriptor
secrets reaching actual server/client SDK transports. The 121-test focused run
covers those repairs, route rate limits, malformed/oversized/slow dependencies,
unchanged SPA scripts, strict projections, hashed invite lookup and SELECT-only
SQL with no writes. `pnpm check`, `pnpm build`, migration lint, deploy-trigger
coverage and token audit pass. The full local suite was stopped after failures in untouched picker-lock,
clone-tidy and reasons-coach tests; it is not a passing gate. The two tooling
suites were rerun separately to retain concrete diagnostics. Exact required CI
must pass before landing; canonical enabled acceptance remains with the release.


---

## Feature 5: Privacy-safe ATS referral-confirmation proof via candidate-received ATS acknowledgement (`ATS-CONFIRM-*`, D-179, D-475)

### Why it is a 10/10 gap
In D-179 (`docs/plans/D-179-ats-referral-validation.md`), the founder asked to technically validate completed referrals without employer-admin keys or over-broad HR access. D-475 adds optional candidate-uploaded receipt evidence. No universal acknowledgement format, delivery or provider coverage is established: a generic application email or an ATS-domain link does not prove a referral. Unsupported or insufficient evidence stays self-reported. The product must distinguish **"Reported submitted by referrer"** from **"Confirmed from ATS referral receipt"**, without changing any lifecycle or money rule.

- **Human (`docs/PSYCHOLOGY.md`):**
  1. **Who & when:** a seeker wondering whether their accepted referral was actually entered into the employer's ATS, and an honest referrer who wants clean proof they completed it.
  2. **Want, fear, expect:** wants truthful, tamper-evident distinction between self-reported and ATS-evidenced referrals; fears giving SkipWait inbox read access or employer credentials; expects optional, zero-credential verification that never penalizes honest self-reports at employers whose ATS sends no candidate email.
  3. **Principle:** labour illusion & certainty (`docs/PSYCHOLOGY.md`, Buell & Norton 2011; Hirsh et al. 2012) — showing truthful provenance (*"Reported by referrer"* vs *"Confirmed from ATS referral receipt"*) deepens trust without touching money/credit rules (D-179: zero money coupling).
- **Invariants:**
  - Switch `ATS_RECEIPT_PROOF_ENABLED = true` (`shared/atsReferralProof.ts`; `false` is the one-line rollback) — released by `ATS-CONFIRM-release`, December 17 2026.
  - Zero employer API keys, zero OAuth inbox read access, zero money/ledger coupling (D-038 / D-219 unchanged).
  - The proposed `.eml` path verifies the original message in memory against the five packet-approved ATS sender roots (`greenhouse.io`, `hire.lever.co`, `ashbyhq.com`, `myworkday.com`, `smartrecruiters.com`). Confirmation also needs recognized signed referral content matching the request's company, verified candidate alias, job and accepting referrer. Only the boolean verdict, provider enum, signed header timestamp and SHA-256 message-id replay digest may persist; no raw message/body, address, URL, header or signature. Runtime verification and coverage remain unimplemented/unverified by the contracts row.
- **Rows:**
  1. `ATS-CONFIRM-contracts` (Tier 1, `todo`, dependsOn: `[]`) — `shared/atsReferralProof.ts`, `shared/atsReferralProof.test.ts` (DKIM header + ATS domain + company/recipient match schemas, zero raw-body storage).
  2. `ATS-CONFIRM-backend-ui` (Tier 1, `todo`, dependsOn: `["ATS-CONFIRM-contracts"]`) — `drizzle/deploy/*_ats_referral_proofs.sql`, `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/atsReferralProof.ts`, `server/atsReferralProof.test.ts`, `server/privacyErasureSteps.ts`, `client/src/components/requests/AtsProofBadge.tsx`, `client/src/components/requests/atsProofBadge.test.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`, `AGENTS.md`.
  3. `ATS-CONFIRM-release` (Tier 1, `todo`, dependsOn: `["ATS-CONFIRM-backend-ui"]`) — flips `ATS_RECEIPT_PROOF_ENABLED = true` after MySQL apply-twice, DKIM fixture verification (valid Greenhouse/Lever/Ashby/Workday `.eml` passes, forged/wrong-company `.eml` rejected), 1280/390 captures and 24 h Sentry watch.

### ATS contract handoff (`ATS-CONFIRM-contracts`, D-179/D-475)

- `shared/atsReferralProof.ts` exports the default-off switch, five provider/domain roots, truthful provenance copy, strict DKIM/evidence/request-context/decision/storage/status schemas and inferred types, plus `assessAtsReferralReceipt`. There are no existing runtime callers. The function is a pure match/projection over **trusted, parsed verifier output**, not a signature verifier, endpoint or write authority. Never accept its evidence/context objects from an upload JSON body or trust an incoming `Authentication-Results` claim.
- The backend verifies the original bytes and DNS key, binds the exact parsed fields to that same signature, accepts only RSA-SHA256 or Ed25519-SHA256, verifies the complete body, refuses any `l=` body-length tag and requires singular signed From/To/Subject/Date/Message-ID fields. Repeated names in `h=` for oversigning remain allowed. [RFC 6376 §§8.2 and 8.15](https://www.rfc-editor.org/rfc/rfc6376#section-8.2) explain partial-body and extra-header attacks; schema fixtures are not cryptographic proof.
- A provider-specific, tested parser must recognize referral submission, not just keywords or an application acknowledgement, and extract company, canonical job URL and credited referrer from protected content. It binds only exact directory domains and the authorized request participants' verified email aliases. Only email domains fold case; local parts, dots and plus tags remain exact. If any fact cannot be established, leave the referral self-reported. Receipts must fall between that request's acceptance and the server's current time.
- Only `atsReferralProofRecordSchema` is eligible for durable receipt payload: `{ verified: true, provider, headerTimestamp, messageIdDigest }`. Refusals contain a closed non-PII reason and create no proof. Conversation status omits the digest and all participant/message data, and renders only after actual reported submission through the existing participant/access gate. No receipt changes completion, grant, timer, wallet, refund or reward state.
- `ATS-CONFIRM-backend-ui` owns authenticated owner/request binding, bounded binary upload and parsing, original-header ambiguity checks, DNS/crypto deadlines, real signed/forged template fixtures, canonical job matching, and a transactionally globally unique digest. Compute SHA-256 from the signed Message-ID after unfolding/outer whitespace removal, never from an arbitrary uploaded header. Same-request retries return the existing proof; another request/person cannot reuse it. Own the migration-before-runtime, erasure, uncertain-response recovery and accepted-thread badge there; no raw bytes or parsed identity may reach storage, logs, telemetry or errors. Candidate-uploaded email verification is distinct from public job crawling; D-469's Workday crawler prohibition is unchanged.
- Contract tests exercise match/refusal, schema privacy, serialization, protected-header/body rules, domain suffixes, all five providers and time boundaries. They do not verify `.eml` signatures, provider templates, database uniqueness, mounted UI or a live release. No dependency, schema, provider, money, legal or activation change belongs to this child. The retained backend/UI and release rows still owe those proofs; `ATS_RECEIPT_PROOF_ENABLED` remains false.

## Status

- ATS-CONFIRM-contracts: done — 748a0e9ff — verified 2026-12-24 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce — [PR #2256](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2256) merged as `748a0e9ff` (branch `agent/queue/ats-confirm-contracts`); the merge is an ancestor of `origin/main` and of live release `348742f87`. `shared/atsReferralProof.ts` exports the five provider/domain roots, strict DKIM/evidence/context/decision/storage/status schemas and `assessAtsReferralReceipt`; `ATS_RECEIPT_PROOF_ENABLED` is `true` because `ATS-CONFIRM-release` flipped it (Dec 17 2026, `false` is the one-line rollback). `shared/atsReferralProof.test.ts` and `server/atsReferralProof.test.ts` 59/59 pass; live `/api/company-referrals/1/ats-proof` answers 401 signed out (route exists, auth checked). Every acceptance leg passed.
- CLARIFY-release: done — 36c77ea23 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · bc03 — 2026-12-18 — branch agent/queue/clarify-release — flipped `PRE_ACCEPT_QUESTION_ENABLED = true` in `shared/preAcceptQuestion.ts` (`false` is the one-line rollback) and updated the shared and server switch pins. Composed real-server/MySQL journey `e2e/pre-accept-question.e2e.ts` passes at 1280, 390 and 320: anonymous ask, contact warning, one reply, replays and refusals, no identity on the wire, unchanged credits/claim, one row plus two outbox/notice rows; 18 captures with 0 overflow and 0 axe WCAG 2.2 AA findings in `design/goal-ui/captures/pre-accept-question/PROOF.md`. Full gate and required CI recorded in PR #3223; canonical live check follows the landing.
- ATS-CONFIRM-release: done — 87450502f — DeepSeek V4.1 Flash · 1f72 — 2026-12-17 — branch agent/queue/ats-confirm-release — flips `ATS_RECEIPT_PROOF_ENABLED = true` (`false` is the one-line rollback: routes answer 404 and the badge is hidden) and updates the shared pin and `AGENTS.md`. Proof: signed RSA/Ed25519 DKIM fixture suite and route tests in `server/atsReferralProof.test.ts` (16/16), shared contracts, badge, goal-boundary, erasure and configContract suites 197/197 focused; `0163_ats_referral_proofs.sql` + `e2e/ats-referral-proofs-migration.e2e.ts` landed in PR #2803; synthetic `AtsProofBadge` captures in `design/goal-ui/captures/ats-confirm/` at 1280/390/320 (15 PNGs, 5 states, manifest passed, 0 overflow, 0 unexpected requests). Canonical live check and the 24 h Sentry watch follow the deploy (D-497).
- AGENT-PAY-release: waiting for owner — DeepSeek V4.1 Flash · 1f72 — 2026-12-17 — D-544: the reported block is valid; AGENT-release is not live (PR #2311 changed only ROADMAP-versions.md; SKIPPIE_AGENT_* absent from wrangler.jsonc; live /api/agent/v1/* 404; llms.txt says the agent API is not open) and returns to fresh carrier agent/queue/agent-release-live. Enabling AGENT_PAYMENT_GRANTS_ENABLED turns on real-money agent spend/checkout (D-434 (3), D-538 (3)) and needs the Chargebee TEST-site sandbox proof/provider action (PAYMENTS_TEST_RUNBOOK, D-065). Release condition: AGENT-release is live; the owner authorizes enabling real-money agent grants and the TEST-site proof path; then flip, capture 1280/390 and update llms.txt. Switch stays false.
- AUTOFILL-release: done — `4ad1c8cf7` — DeepSeek V4.1 Flash · d7a7 — 2026-12-17 — branch `agent/queue/autofill-release`. `RESUME_AUTOFILL_ENABLED = true` in `shared/resumeAutofill.ts` (rollback false); shared test pins true and `server/resumeAutofill.test.ts` proves the shipped-on default route answers an owned PDF with suggestions only while the explicit-false rollback keeps 404 before identity/body/file work. Local built app (Node 22 + MySQL 8.0.46 scratch DB, 93 migrations applied twice) + real browser at 1280/390/320 on `/onboarding` and `/ask`: synthetic PDF upload -> `POST /api/profile/resume-autofill` 200 `private, no-store` -> Job function Engineering / Level Senior / 8 years / 3 skills / highlight -> `Use suggestions` (onboarding saved roles `["Software Engineer"]` + level `Senior`; ask reason 1 `Reduced build time by 40%.`) -> `Dismiss` hides the panel; 0px overflow in every state. 136 focused autofill tests + 115 related onboarding/ask tests pass, `pnpm check` clean; captures + `PROOF.md` in `design/goal-ui/captures/resume-autofill/`; exact-head CI and live capture/Sentry watch follow the deploy, switch rollback is false.
- AUTOFILL-ui: done — e8354c5ca — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · cdcf — 2026-12-17 — branch agent/queue/autofill-ui. Built `client/src/components/onboarding/ResumeAutofillBanner.tsx` (bounded `POST /api/profile/resume-autofill` hook, labelled editable-suggestion panel, conservative onboarding role/level and Why-me highlight mapping that never overwrites typed answers) and mounted it after a PDF upload on `/onboarding` (`GoalOnboarding.tsx`) and `/ask` (`useAskComposer.tsx` + `AskFields`), gated by `RESUME_AUTOFILL_ENABLED` (false; `AUTOFILL-release` flips it). Banner tests 11/11 (component, helpers, fetch validation, hook, onboarding integration), related onboarding/ask/goal-boundary suites pass, `pnpm check` 0, token audit OK, build 0, measured 0px overflow at 320/390/1280; exact-head CI/landing pending.
- AGENT-PAY-release: takeover — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · bc03 — 2026-12-18 — branch agent/queue/agent-pay-release — nothing left to build without the owner: AGENT-release's release PR #2836 is merged and SKIPPIE_AGENT_ENABLED, SKIPPIE_AGENT_AUTOSEND_ENABLED and SKIPPIE_AGENT_USER_IDS=all are in wrangler.jsonc (live GET /api/agent/v1/drafts answers 401, not 404), while AGENT_PAYMENT_GRANTS_ENABLED stays false. Owner question: do you authorize (a) enabling bounded real-money agent referral spend and hosted-checkout preparation (AGENT_PAYMENT_GRANTS_ENABLED = true) and (b) running the Chargebee skipwait-test sandbox proof (PAYMENTS_TEST_RUNBOOK §1 §4; D-544; D-065)? Then the row flips the switch, captures 1280/390 and updates llms.txt. Switch stays false.
- AGENT-PAY-release: takeover — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7c02 — 2026-12-18 — branch agent/queue/agent-pay-release; draft [PR #3277](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3277) (owner hold: never land or mark done). Verified on main `ae2658122`: AGENT-release live (SKIPPIE_AGENT_* true in wrangler.jsonc; signed-out GET /api/agent/v1/drafts 401), `AGENT_PAYMENT_GRANTS_ENABLED=false`, signed-out POST /api/agent/v1/checkout-intent 404, backend and UI merged. Added the owner-gated release handoff to Feature 3 (Chargebee TEST-site proof, switch pins, 1280/390 captures, llms.txt/AGENT_READY copy, live check). Owner questions unchanged: authorize (a) enabling bounded real-money agent spend/checkout and (b) running the skipwait-test sandbox proof? No switch flipped; no runtime change.
- AGENT-PAY-migration: built — new-provider-9/deepseek-v4.1-flash-1214-free · 2506 — 2026-12-16 — branch agent/queue/agent-pay-migration — `drizzle/deploy/0158_agent_payment_grants.sql` (six default-off `seekerAgentGrants` payment columns, `assistantApprovals.kind` gains `checkout_prepare` at the end, two empty tables `agentCheckoutProposals` and `agentReferralSpends`, all guarded/refusable and replay-safe) and `e2e/agent-payment-grants-migration.e2e.ts`. Real MySQL 8.0.46: 20/20 tests pass (fresh apply, byte-identical replay, incompatible column/enum refusal, partial-apply resume, checks/FKs/indexes/cascade); `node scripts/e2e-server.mjs prepare` against main `a8da22a48`: 88 applied on run 1, 0 on run 2, only the expected drift warnings (schema.ts and `server/schemaReconcile.ts` stay with `AGENT-PAY-backend`); `bash scripts/lint-deploy-migrations.sh` exit 0. Exact-head CI, protected landing and production migration apply/checksum remain unverified.
- UNFURL-invite-links: GPT-6.1 Sol · e3cf — 2026-12-08 — [PR #2346](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2346), main `2241271122` integrated; 7 focused files / 92 tests, token audit, migration lint and deploy-trigger checks pass; local typecheck stopped without diagnostics and build stopped at 60 s, both unverified; [CI 48119751102](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48119751102) on takeover `f5bc573894`: typecheck, all unit shards/aggregate and production build pass, E2E fails unchanged `0137` line 313 / MySQL 3141 ([prerequisite #2366](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366), active owner ZCode GPT-6.1 Sol · 4c83); post-merge required CI and canonical release pending; switch off.
- UNFURL-invite-release: done — ZCode DeepSeek V4.1 Flash · c138 — 2026-12-17 — `7d8c5c55d` flips `INVITE_UNFURL_ENABLED = true` (false is the rollback), `6a30a24ad` updates the release expectations in `shared/inviteUnfurl.test.ts`, `server/inviteUnfurlRoutes.test.ts` and `scripts/inviteUnfurlEdge.test.ts` (touched test/edge files added to this row's owns) and `docs/SYSTEM_MAP.md` records the released switch; 73 focused tests and `pnpm check` pass; live curl/OG proof on `/refer/...`, `/fast/...` and `/r/...`, noindex/no-PII/no-token-consumption verification, exact deployed SHA, required CI and the 24 h Sentry watch follow the deploy and are recorded in the landing report; no new PII, token consumption or money path.
- UNFURL-invite-release: live-verification repair — ZCode DeepSeek V4.1 Flash · c138 — 2026-12-17 — `f925aed91` aligns `shared/inviteUnfurlPage.ts` Pages fetches with the working `/explore` function (plain API binding fetch with headers+signal, plain ASSETS `/app-shell` fetch with signal; no redirect/cache/credentials modes): live API on `e1418c832` was returning the enabled neutral 200 JSON, but `/refer`, `/fast` and `/r` still fell back to the SPA shell because the edge fetch options made `ASSETS.fetch` fail; `shared/inviteUnfurlPage.ts` added to this row's owns; 73 focused tests and `pnpm check` pass; live curl/OG proof re-run after deploy.
- Packet authored and 15 file-owned build/release rows registered across `CLARIFY-*`, `AUTOFILL-*`, `AGENT-PAY-*`, `UNFURL-*` and `ATS-CONFIRM-*` (D-475) — Claude Code — 2026-12-05. Every switch starts `false`.
- `ATS-CONFIRM-contracts`: MAKE GREEN takeover — GPT-6.1 Sol · b697 — 2026-12-08 — [PR #2256](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2256), current-main merge `2077258f44`; typecheck, unit shards, production build and CodeQL pass on exact CI run [48072833995](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48072833995), while E2E remains red before ATS code at inherited migration `0137_board_discovery.sql` (BUG-2366, owned by GPT-6.1 Sol · 5415). Switch stays off; backend/UI/release proof remains separate.
- `AGENT-PAY-contracts`: landing pending — GPT-6.1 Sol · 2b29 — 2026-12-07 — [PR #2257](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2257), integration with main `42316d21e`; focused 3 files / 195 tests pass; full typecheck timed out at 300 s without diagnostics; protected CI/landing pending. Switch stays off.
- `AGENT-PAY-contracts`: done — 7cb113ecb — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — verification re-sync (D-986): PR #2257 merged as `7cb113ecb` (head `2282f16f0`, CI green on the head: typecheck, unit shards 1-3, production build, e2e journeys, CodeQL). On main `shared/agentPaymentGrants.ts` exports `AGENT_PAYMENT_GRANTS_ENABLED = false`, `AGENT_PAYMENT_SCOPES = ["spend:referrals", "checkout:prepare"]`, `MAX_AGENT_PAID_REFERRALS_PER_GRANT = 10` and the four strict schemas (`agentPaymentGrantSettingsSchema`, `agentPaymentSpendInputSchema`, `agentCheckoutIntentInputSchema`, `agentCheckoutIntentResultSchema`); `shared/agentPaymentGrants.test.ts` is present. Focused contract proof on main: `shared/agentPaymentGrants.test.ts` + `shared/acceptedAskCost.test.ts` pass 167/167. The switch stays false and this shared foundation has no mounted interface or public endpoint (per the packet), so there is no live endpoint leg for this row; the live proof belongs to `AGENT-PAY-release`.
- AUTOFILL-contracts-backend: backend verified — GPT-6.1 Sol · 83c7 — 2026-12-06 — [PR #2262](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2262), integrated `7392e9dae`, [exact CI green](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47679838090); protected landing and UI/timing/canonical release acceptance pending. Picker report attempts failed; latest returned `STOP: authoritative ref refresh failed`, with no marker written; PR comments carry the delivered evidence.
- CLARIFY-contracts: done — 04d15b386 — DeepSeek V4.1 Flash 1214 · f8e0 — 2026-12-24 — verification re-sync (D-986): PR #2255 merged as `04d15b386` (head `0cbc30e8`, CI green on the head: typecheck, unit shards 1-3, production build, e2e journeys, CodeQL). On main `shared/preAcceptQuestion.ts` exports the strict 1-question/1-reply contracts (280/500 plain-text limits, `claimEventId` binding, UUID `questionId`, identity-free `can_ask`/`awaiting_reply`/`answered`/`unavailable` unions, closed error codes and advisory `preAcceptQuestionContactWarnings`) and `shared/preAcceptQuestion.test.ts` is present; focused contract proof on main `32ab6cb7f`: `shared/preAcceptQuestion.test.ts` passes 71/71. `PRE_ACCEPT_QUESTION_ENABLED = true` since `CLARIFY-release` (`36c77ea23`; false is the one-line rollback). Live on build `922ef22b4`: `GET https://skipwait.me/api/company-referrals/1/pre-accept-question` answers 401 `not_found` and an anonymous empty POST answers 403 `invalid_input`, so the route is mounted and the switch is on. This contract child owns no mounted interface or public endpoint (per the packet); the composed journey/UI proof remains `CLARIFY-release`'s (done, `36c77ea23`).
- AUTOFILL-contracts-backend: done — 2733c2791 — DeepSeek V4.1 Flash 1214 · cf9c — 2026-12-24 — verification re-sync (D-986): PR #2262 merged as `2733c2791` (head `7392e9dae`, exact CI run [47679838090](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47679838090) success). On main `shared/resumeAutofill.ts` exports `RESUME_AUTOFILL_ENABLED = true` (flipped by AUTOFILL-release; false is the rollback), and `shared/resumeAutofill.test.ts`, `server/resumeAutofill.ts`, `server/resumeAutofillPdf.ts`, `server/resumeAutofillRoutes.ts` plus the route registration in `server/_core/index.ts` are present. Focused proof on main: `shared/resumeAutofill.test.ts`, `server/resumeAutofill.test.ts`, `server/resumeAutofill.facts.test.ts` and `server/resumeAutofillPdf.test.ts` pass 125/125. Live (API `922ef22b4`): `POST /api/profile/resume-autofill` with trusted origin and no session answers 401 `sign_in_required` with `private, no-store`; without a trusted origin it answers 403 `forbidden_origin`; the explicit-false rollback 404 is pinned by the route tests. The UI/release legs (upload-to-apply journey, 1280/390/320 captures, 24 h watch) belong to the already-done `AUTOFILL-ui`/`AUTOFILL-release` rows; two-second wall-time usefulness and typing-time savings remain UNVERIFIED (controlled-clock termination only).
- CLARIFY-contracts: GPT-6.1 Sol · 6bf5, 2026-12-06 — takeover `40ecf8c7c`, main integration `f534cdf30`; 83 focused/config tests and scoped TypeScript passed (71 contract cases rechecked after the final code edit); full `pnpm check` timed out without diagnostics, exact required CI and backend/migration/UI/release unverified.
- AGENT-PAY-ui: done — 2e5d4a0b3 — new-provider-19/deepseekv4.1-flash-1214 · eaae — 2026-12-22 — verification re-sync (D-986): PR #2689 merged as `2e5d4a0b3` (head `8e9c460bd`, CI green on the head: typecheck, unit shards, production build, e2e journeys, CodeQL). On main `client/src/pages/goal/agents/AgentSpendGrantControls.tsx` (281 lines), `GoalAgents.tsx` mounting it per agent, `agentSpendGrantControls.test.tsx` and the `GOAL_UI_COVERAGE.md` §6.5a entry are present. Focused tests on main: `agentSpendGrantControls.test.tsx` 8/8, `seekerAgents.test.tsx` 13/13 and `goalPagesBoundary.test.ts` 83/83 pass (104/104). Live: `AGENT_PAYMENT_GRANTS_ENABLED = false`; `GET /api/seeker/agents/1/payment-grant` answers 404 and the /agents page renders without the controls (the section is mounted only while the switch is true); the live proof (1280/390 captures, Chargebee TEST-site sandbox proof, switch flip, llms.txt) belongs to `AGENT-PAY-release`. The §6.5a routed items (Goal contract, draft-only copy, server event detail) stay outside this row's owns.
- AGENT-PAY-backend: MAKE GREEN takeover — DeepSeek v4.1 Flash · fc3d — 2026-12-17 — branch agent/queue/agent-pay-backend — merged latest main (`8e8d39d7b`, behind 0), `pnpm check`, token audit, migration lint, deploy triggers, scope-check, focused 195 pass; prior red CI was Docker Hub `toomanyrequests`, not code; exact-head CI running, landing pending.
- AGENT-PAY-backend: done — PR #2727 — DeepSeek V4.1 Flash · 7189 — 2026-12-16 — branch agent/queue/agent-pay-backend — `drizzle/schema.ts` + `server/schemaReconcile.ts` models/readiness for 0158 (`seekerAgentGrants` payment columns, `checkout_prepare` kind, `agentCheckoutProposals`, `agentReferralSpends`); `server/agentPaymentGrants.ts` owns strict settings read/write, `FOR UPDATE` lifetime paid-spend admission with replay/conflict, pause/revoke/expiry/consent/band/cap checks, deferred first-visibility recheck in `deliverWaitingAskTx`, and idempotent recoverable banded checkout-intent preparation (`POST /api/agent/v1/checkout-intent`) with `checkout_prepare` approval rows; `server/seekerAgentRoutes.ts` mounts `GET/POST /api/seeker/agents/:id/payment-grant` and the checkout-intent route; `server/agentSendApproval.ts` enforces the budget on SKIPPY-6/7 sends and passes the fresh accepted cost (`409 cost_changed` on mismatch, release on failure). Local proof: `pnpm check` passes; `server/agentPaymentGrants.test.ts` 39/39; schemaReconcile 121/121, schemaDeployGuard 21/21, neighboring agent/assistant suites pass; delivery/askCostStored/coverage/heldAsk suites 67/67. Switch stays `false`; exact-head CI, protected landing, sandbox proof and live verification remain unverified.
- CLARIFY-migration: built — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 8cc1 — 2026-12-17 — branch agent/queue/clarify-migration, [PR #2772](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2772), main `7f3ee260a` merged cleanly — `drizzle/deploy/0162_pre_accept_questions.sql` (SHA-256 `5ec19d865aee39af9e44c82682fd4c5dafbe1f55bd1273e12086d877e3db0331`; empty additive `preAcceptQuestions` and `preAcceptQuestionOutbox` per the storage blueprint above, guarded/refusable and replay-safe) and `e2e/pre-accept-question-migration.e2e.ts`. Real MySQL 8.0.46: 55/55 pass (exact metadata, byte-identical replay, no default-supplied field with omitted-ENUM pin, text/UUID/fingerprint/reply-window checks, one question per claim with three-worker race, owner-bound replay keys, RESTRICT/CASCADE keys, outbox lease/sent invariants, partial-install resume, 33 table drifts, 6 parent drifts and switched-off checks refusing before DDL); `node scripts/e2e-server.mjs prepare` on base `14deeb1f4`: 92 applied on run 1, 0 on run 2, only the expected `schema.ts`/reconcile drift warnings; `pnpm check`, migration lint, deploy triggers and token audit pass. Exact-head CI, protected landing and production `migrate-db` apply/checksum remain unverified.
- CLARIFY-backend: MAKE GREEN takeover — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 997d — 2026-12-17 — branch agent/queue/clarify-backend, [PR #2838](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2838) — merged latest main `c3254be37` (includes `05ec4caff`, the e2e 0139 deploy-owned base fix that caused the red migration gate) and resolved the `server/privacyErasureSteps.ts` import conflict (kept both `preAcceptQuestion*` and `referralCircle*`); focused CLARIFY 20/20 + erasure 33/33 pass; exact-head CI pending.
- CLARIFY-backend: done — 4f0ceda31 — DeepSeek V4.1 Flash · e619 — 2026-12-17 — branch agent/queue/clarify-backend, [PR #2838](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2838). Exact 0162 Drizzle models and read-only readiness; `server/preAcceptQuestionStore.ts` locks the request then exchange, rechecks current claim, both canonical participants, two-way blocks, own-employer exclusion, sandbox isolation and current work-email proof, enforces exact deadline/replay/idempotency/one-question/one-reply rules with no credit, document or claim-clock movement; `server/preAcceptQuestionRoutes.ts` mounts GET/POST ask and POST reply behind `PRE_ACCEPT_QUESTION_ENABLED=false` (404 before body parsing/identity/store) with strict shared schemas, work-email session proof and closed error codes; one in-app notice and durable outbox row per operation with bounded-lease sweep, D-060 daily email cap/preference and retry recovery; erasure removes exchanges and outbox rows for either canonical owner. Local: 20 new CLARIFY tests + 298 schema/erasure/gate tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 21,718 passed except the 3 local macOS path-only script tests and flakes that pass alone. Unverified: exact-head CI, protected landing and production deploy.
- CLARIFY-ui: done — PR #2773 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · d3b1 — 2026-12-17 — branch agent/queue/clarify-ui — new `PreAcceptQuestionPanel` mounted on `/queue` and both `/conversation` pages behind `PRE_ACCEPT_QUESTION_ENABLED = false`; client route family for CLARIFY-backend: `GET/POST /api/company-referrals/:requestId/pre-accept-question` and `POST .../reply` with the `shared/preAcceptQuestion.ts` schemas/unions; per-claim/question UUID idempotency keys, deadline blocking, privacy line, advisory contact warnings, fixed error text, goal tokens only and no primary commit. Local proof: `pnpm check` 0, token audit OK, migration lint 0, deploy triggers 0, build 0; panel 12/12, goalPagesBoundary 72/72, goalUiCoverage 4/4, goalBoundary 3/3; full vitest 20,910 passed after the boundary fix except 3 script tests that fail identically on clean main (macOS temp-dir assumptions) and one flaky uploadRoutes test passing isolated. Switch stays `false`; exact-head CI, landing, 1280/390/320 captures and the composed journey remain `CLARIFY-release`'s proof.
- ATS-CONFIRM-backend-ui: done — [PR #2803](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2803) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0a5b — 2026-12-17 — branch agent/queue/ats-confirm-backend-ui — additive `0163_ats_referral_proofs.sql` + `atsReferralProofs` model/readiness, `server/atsReferralProof.ts` in-memory DKIM/Ed25519 verifier + strict provider templates + private status/upload routes, `AtsProofBadge` on both accepted conversations and erasure cleanup, all behind `ATS_RECEIPT_PROOF_ENABLED = false`; focused server/component/erasure/schema tests pass; exact-head CI, migration MySQL e2e and release capture/watch remain unverified.
- UNFURL-invite-links: done — 99e712621 — DeepSeek V4.1 Flash 1214 · 4ea2 — 2026-12-24 — verification re-sync (D-986): [PR #2346](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2346) merged as `99e712621` (head `80c311e20`, all reported checks green on the head: typecheck, unit shards 1-3, production build, e2e journeys, CodeQL); the merge is in live web and API `6473eda` (`/build-info.json` and `/api/health/live`). Focused proof on main `2ca6c4d26`: `shared/inviteUnfurl.test.ts`, `server/inviteUnfurlRoutes.test.ts`, `server/inviteUnfurlStore.test.ts`, `server/inviteUnfurlShare.test.ts` and `scripts/inviteUnfurlEdge.test.ts` pass 89/89. Live 24 Dec 2026 06:16-06:30 UTC: `GET /api/invite-unfurl` answers enabled 200 `{"available":false,"company":null}` for unknown refer, fast, invite and malformed queries with `cache-control: private, no-store`, `x-robots-tag: noindex, nofollow, noarchive` and `referrer-policy: no-referrer`; 62 requests on one reused client connection return 60×200 then 2×429; `/refer/stripe/helpful-person`, `/fast/abcdef` and `/r/<43-char>` return 200 neutral `Private referral link — skipwait.me` HTML with noindex/private/no-referrer headers and meta robots, canonical and `og:url` holding only the original path, a private query parameter not echoed, and the app scripts and root preserved. The available-company preview branch was not exercised live because no active public link exists to an unauthenticated probe; it is covered by the merged tests (listed-company projection, SELECT-only store with no write/PII column, 4 KiB/2.5 s fallback, escaping), and enabled canonical crawling remains with the already-done UNFURL-invite-release.
