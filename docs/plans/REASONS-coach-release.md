# REASONS-coach-release: useful questions, durable free-only admission

> Execution packet under D-200/D-223, not a new owner ruling or activation.
> Read BRIEF, current decisions and the exact child assignment before building.

## 0. Read receipt and Status
Status: GPT-6.1 Sol · 7ba1 — December 1, 2026 — [claim bee3d1731](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/bee3d1731a59ae4dc262992c212b3def217fa6e2), packet/five-child split on `agent/session/7ba1-reasons-coach-release`; 257 local tests pass (18 coach, 56 BRIEF, 183 picker), registry/preservation/append-only/whitespace checks pass and docs unchanged during tests; runtime, migration, funding, required CI and live release unverified.

Original source audit: main `e3818548e61c99c898bf8dce2d5c90fb3caf8434`, integrated
at `264cdf89d105f1b0ada56ad2375f6bff0f6e6b38`. Recovery base is
`95c532a326d5ea8afacf15c97d5c79763cd21f31`, integrating main `04c2da37f`.
This isolated authoring uses reviewed requirements, not the preserved predecessor.
Cited source blobs match the original audit; no live configuration was inspected.
Read BRIEF/PRD/AGENTS, D-094 packet, roadmap, delegation/collaboration and
TURN-CAPPED-CLIENTS; primary completed continuity/ownership/gate preflight.
Checked D-094/D-200/D-204/D-223/D-264/D-314/D-393/D-421 and D-426–D-431.
Primary verified PR #1407's dark build and PR #1881 (`6429e1a14`), re-sync only.
Neither is durable-budget implementation. Do not reopen completed baseline work.
Coordination/recovery: PR #811 comment 7317899727. No source claims arise here.

## 1. Goal, users and measurement
Loop **L6, saved progress**: help seekers improve their own reasons while keeping
existing drafts and Send; help referrers understand authentic supporting evidence.
Seeker mental model: optional help, not an AI exam. Referrer mental model: the
seeker's facts, not invented achievements. Use progressive disclosure and user
control already demonstrated by the click-only baseline, not mandatory coaching.
Hypotheses, not measured gains: useful questions reduce drafting abandonment and
improve review clarity. Baseline/post-release numbers are **unmeasured**.
Consent-respecting existing telemetry counts opened/questions-shown/dismissed/
unavailable and same-session send completion; aggregate refusal/latency buckets
come from the server. No prompt, reasons, questions, company/role or person/key
in analytics. Report denominators, unavailable rate and drafting-to-send time;
compare existing first-response measures without claiming causal uplift.
Strongest counterargument: coaching adds delay and suggests the seeker's own
words are insufficient. Preserve optionality, static help and immediate Send;
no score, coercion, rewrite, referral guarantee or employee pressure.

## 2. Binding authority and boundaries
- D-094: “asks the seeker targeted questions, never writes facts for them”;
  label “Coach suggests - your words, your facts”; fallback is today's help line.
- D-204: “Free means it cannot charge a card”; “One tool per job, the wired one first.”
  Prefer confirmed Azure OpenAI startup-credit access; Bedrock is an alternative
  requiring separate proof, never runtime failover. No provider is selected here.
- D-264 identifies process caps and Forge fallback as enablement gaps; requires
  a proven budget guard, sole permitted provider, confirmed data terms and owner word.
- D-421: “Not released, by the owner's choice” includes `REASONS_COACH_ENABLED`.
  D-426 makes this v1; D-427 approves roadmap building, not arbitrary activation.
- D-428: “Building never waits for that answer”; build/test before a paid
  prerequisite, then owner receives exact item, public price/source/date and action.
- D-430: “The Base and v1 `architect` rows get full packets now”; its blanket
  approvals do not establish existing funding, data terms or scoped switch authority.
  Pitching waits for the full first-experience bar; D-429's checkpoint follows it.
- D-431 changes company search/jobs/request release, not the coach's gates.
  D-370 removes independent-review/model gates, not required CI/release proof.
No money/credit-ledger, login/identity rules, legal/privacy wording, pricing,
employer fairness, provider signup/settings, secret publication or spending change.
Every build child remains dark; only the retained release can propose activation.

## 3. Verified source baseline
| Source | Evidence, not future acceptance |
|---|---|
| `shared/reasonsCoach.ts:4–23,25–55` | False flag; 5/user and 200/global; strict allowed context; question schema and syntactic, not semantic, output filter |
| `server/reasonsCoachRoutes.ts:22–31,33–70` | Process counters reset across replicas/restarts; off 404 before parsing/auth; configured router then cap/call |
| `server/reasonsCoachRoutes.test.ts:23–79`, `shared/reasonsCoach.test.ts` | Sequential existing controls, not distributed monetary proof |
| `client/src/pages/explore/ReasonsCoach.tsx:18–71`, lowercase `reasonsCoach.test.tsx:29–78` | Click-only/no retry, edit-key stale discard, help/dismissal; not both real mount journeys |
| `client/src/pages/explore/AskDrawer.tsx:289–297`, `client/src/pages/Ask.tsx:235–242` | Both existing reasons-field mounts |
| `client/src/pages/explore/useAskComposer.tsx:537–544,599–648` | Send eligibility/body independent of coaching |
| `server/_core/modelRouter.ts:25–66`, `server/_core/llm.ts:276–344` | Configured failure/empty falls through to Forge; legacy retry loop |
| `server/aiCostLog.ts:24–39`, `shared/aiCost.ts:6–29`, `drizzle/schema.ts:1356–1369` | Fail-open post-call diagnostics/unknown rates are not admission or hard-stop storage |
| `drizzle/schema.ts:15–31,59–69`, `server/ownEmployerGuard.ts:59–81` | Canonical-person/alias records and unlinked-account fallback exist |
| `server/bandedCheckoutStore.ts:26–61` | Locking pattern only; its release/refund behavior must not be copied |
| `server/schemaReconcile.ts:559–616`, `server/schemaDeployGuard.test.ts:152–202` | Read-only validation and deploy-migration/schema-definition guards |
| `.env.example:210–218`, `src/worker.ts:5–52`, `server/configContract.test.ts:39–98` | Existing generic AI keys and explicit container forwarding; no live entitlement proof |

## 4. Proposed technical contracts and data flow
These are explicit changeable implementation rulings within §2, not new exports today.
Proposed signatures, with all named input/result types derived from strict shared schemas:
```ts
reserveReasonsCoachAttempt(input: CoachAdmissionInput): Promise<CoachAdmission>;
consumeReasonsCoachAdmission(capability: CoachCapability, binding: CoachBinding): CoachDispatch | null;
coachQuestions(capability: CoachCapability, input: ReasonsCoachInput): Promise<ReasonsCoachResponse>;
changeReasonsCoachFunding(input: CoachFundingChange): Promise<CoachFundingResult>;
```
Only the store can mint capabilities. Consumption is an internal provider seam,
not a public route; funding operations require authorized operator context.

### 4.1 Wire, ownership and replay
Keep `POST /api/ask/reasons-coach`, strict 4,096-byte body, three ≤140-character
reasons, optional role ≤120/company ≤200, and response `{ questions: string[] }`
(≤3 questions, ≤160 characters each). No extra body identity/resume/URL/billing field.
Require validated UUID-v4 `Idempotency-Key` for a call. Missing legacy-client key
gets `200 { questions: [] }` with zero admission; invalid key 400. Off is 404
before parsing/auth/store/provider; signed out 401, oversize 413; `private, no-store`.
Resolve `users.canonicalPersonId` server-side; unlinked accounts use a distinct
tagged account namespace, never a colliding person ID. Lock/revalidate canonical
identity rows in ascending ID order. Aliases share counts. Changed/unresolved
historical bindings deny; no business-state merge, new identity rule or quota reset.
Receipt lookup is canonical-owner/key bound. Persist opaque internal owner
references and secret HMAC digests only: input canonicalization/HMAC version,
never raw keys/reasons/questions, profile PII or provider errors. Keep replay-key
digest derivation fixed for receipt lifetime. Missing/changed HMAC root must
fail the control-row namespace check until matching/tombstone proof exists;
never silently start a fresh replay namespace. Analytics never receives these IDs.
Same owner/key/input returns empty questions, no second call/count; changed input
409; cross-owner receipts inaccessible. New deliberate presses use new keys.
Exhausted allowance/budget is 429 with existing plain limit line/UTC Retry-After;
unfunded, revoked, unknown config/schema/storage or key uncertainty is 503/help.
Funding states: `disabled | unfunded | authorized | expired | revoked`;
admission: `admitted | replay | key_conflict | exhausted | unavailable`;
receipt: `reserved | succeeded | failed | unknown`; reject unknown fields/states.

### 4.2 Five-table schema and monetary authority
Contracts child freezes exact SQL types/defaults/checks/FKs/ordered indexes first:
| Table | Required fields and keys |
|---|---|
| `reasonsCoachBudgetControl` | Dedicated singleton PK, active-pool FK, policy revision, root-key verifier/HMAC namespace revision, UTC high-water timestamp; disabled/null pool initially; never a sentinel daily row |
| `reasonsCoachFundingPools` | PK, unique stable opaque funding-account reference, state, lifetime ceiling/consumed micro-USD, expiry, exact endpoint/model, terms/rate revision, safe proof reference; zero/disabled seed only |
| `reasonsCoachGlobalDays` | UTC-day PK independent of pool/model/policy; count, consumed liability, daily monetary ceiling fixed when created and only tightened later |
| `reasonsCoachUserDays` | Unique `(UTC day, tagged canonical principal)`, count and liability; same principal as receipt binding, no profile payload |
| `reasonsCoachReceipts` | Unique `(tagged canonical principal, key digest)` across days/pools; funding-pool FK, UTC day, input HMAC/version, reserved liability, policy revision, bounded outcome/timestamps |
Validate foreign keys and amount/state/time constraints; add no authorized funds
at migration/startup. No pool, unknown free entitlement, expired terms/funding or
missing proof means zero calls. Account/credential/model rotations reuse lifetime
authority, never create a reset; pool-account uniqueness prevents duplicate funds.
Global 200/day and canonical-user 5/day survive pool/policy changes. Existing
daily monetary ceilings may tighten, never grow when funding/model rotates.
Use micro-USD integer decimal contracts/BigInt arithmetic and bounded SQL unsigned
BIGINT; reject negative, null, overflowing or unsafe-number representations.
`R = ceil((TinMax * Pin + ToutMax * Pout) / 1_000_000) + fixedChargeMicros`.
Rates are conservatively rounded integer micro-USD per million tokens. Input
bound covers prompt/framing/overhead; output bound includes hidden reasoning and
every billable token, not just the 240 visible-token cap. Unknown rate, tokenizer
bound, fixed fee or currency conversion denies. Zero rate requires official
free-entitlement proof; no guessed discounts or actual-usage refund authority.

All admission/policy/rotation/revocation operations lock in this deterministic order:
**control → sorted canonical identity rows → funding pool → global UTC day →
user UTC day → receipt**. Control serializes active pool, policy, replay namespace
and midnight/high-water decisions. Create day rows atomically under unique keys;
check duplicate receipt before increments; commit counts plus full `R` before I/O.
Check lifetime/day ceilings without overflow; never perform network inside a DB
transaction. Only a confirmed inserting commit grants one attempt. Unique races
reread under the same locks; prelookup/replay grants no dispatch authority.
Use one app UTC sample, not DB NOW(); clock rollback/untrusted time denies.
Prove forward-skew bounds/conservative expiry; never reset clock on policy change.
Recheck flag/revision/expiry before dispatch. Cancellation retains the reservation.
Full liability remains permanently consumed on provider failure, timeout, crash,
completion-write failure or lost response. DB/commit uncertainty means zero I/O.
Crash-held reservations become diagnostic unknown, never refunded or lease-retried;
no negative reservation, reclaim sweeper or actual-usage credit-back. Keep minimal
receipt tombstones/spent totals; retention/identity deletion obey existing approved
privacy policy. Any incompatible retention requirement holds release, not new law.
An app cap alone cannot protect a shared provider account: prove the account-wide
hard stop covers other consumers, or isolate funds with enforceable expiry/stop
and conservative headroom. Alerts or a Boolean claiming “free” are not authority.

### 4.3 Guarded provider and existing UI
New coach-scoped `server/reasonsCoachProvider.ts` uses a runtime opaque one-use
capability registered privately by the store and bound to input/receipt/policy/
endpoint/model/deadline. Registry validation/consumption rejects forged, reused,
mismatched or stale objects before I/O; TS branding alone is insufficient.
Export no unguarded provider adapter. No `routeChat`, Forge, discovery, fallback,
retries, redirects, tools, files or streaming completion; other router callers unchanged.
One pinned HTTPS endpoint/model; 8 KiB request, 32 KiB bounded response reading,
10-second whole-call deadline, one attempt, 240 visible tokens. Strict output
parse plus existing question guard; semantic/injection review still required.
Future provider child owns blank private config `REASONS_COACH_PROVIDER_URL`,
`REASONS_COACH_PROVIDER_API_KEY`, `REASONS_COACH_MODEL`,
`REASONS_COACH_FUNDING_POOL_ID`, `REASONS_COACH_HMAC_KEY`, validation, explicit
Worker passthrough and exact config-contract tests. Missing values deny; none
is `VITE_*` or live funding evidence. Protected secret transport only; no values here.
Explicit press only, stable key per attempt, no automatic retry or typing/Send call.
Edit-key remount discards stale answers. Dismiss/help keep words/focus unchanged.
Slow/empty/429/503/offline coaching never blocks Send; genuine offline sending
keeps its existing connection rule. No composer business-logic/send-body rewrite.

## 5. File-owned children and exclusions
Exact owns live in the registry; each child is Tier 1, `todo`, D-431 synced,
epic `REASONS-coach-release`, branch/lane matching its ID under `agent/queue/`.
Place exactly five immediately before retained v1 parent, preserving all others:
| Child | Output dependency and owned work / acceptance |
|---|---|
| `REASONS-coach-contracts` | None; existing shared coach/test plus new budget schemas/test, table manifest, strict replay and conservative cost contracts; flag false |
| `REASONS-coach-migration` | Contracts; one unallocated deploy SQL pattern and migration e2e, KIT §5 allocation only; verified production migration before dependent runtime landing |
| `REASONS-coach-durable-store` | Contracts + migration; schema/read-only reconcile/guards, new store/schema-validation tests and real-MySQL concurrency e2e; §4 invariants |
| `REASONS-coach-provider-route` | Contracts + store; route/test, new provider/test, minimal index wiring, blank config/Worker/config-contract test; zero fallback and uncertainty I/O |
| `REASONS-coach-ui-qa` | Contracts + provider-route; existing component/lowercase test, actual AskDrawer/Ask integration tests and e2e/captures; unchanged real Send |
Parent keeps ID/branch/lane/ROADMAP epic, becomes Tier 1 `todo`, depends on all
five; owns only shared flag/assertions, current docs and release evidence.
Shared flag is sequential contracts→release handoff; shared docs follow D-314.
Out: generic router/LLM, billing/credits/auth, composer logic, dependencies,
legal text, provider signup/settings, secret publication or build-child activation.

## 6. Execution and operator/migration actions
1. Contracts tests red first, then strict manifest/types and compatibility; dark only.
2. Migration builder checks current main/open allocations before choosing **one**
   next-free `drizzle/deploy/NNNN_reasons_coach_budget.sql`; reserve no number now.
   Apply twice to fresh/compatible fixtures, refuse incompatible shape; exact
   constraints/defaults/ordered keys and approved production migration proof belong
   to this row. No raw production SQL, runtime DDL or destructive rollback.
3. Schema-dependent store may land only after migration is verified. Add exact
   read-only type/key/state validation, not name-only checks; never add the new
   requirements to historical schema-deploy BASELINE. Real MySQL races required.
4. Provider/route and UI compose from those outputs with synthetic schema/funding/
   provider fixtures first. Build fully through paid prerequisites with flags false.
5. Release operator obtains dated official pricing, credit expiry, data/no-training
   terms and account-wide/isolated zero-cash stop proof; retain private balances,
   IDs and credentials privately. Public evidence is safe source/date/references.
   Dry-run provisioning/expiry/revocation procedure first; zero/disabled defaults.
6. Missing payment, secret or scoped activation authority is a release action,
   not a dark-build blocker. Give owner exact paid item/current public price/source/
   date and one action when needed; no agent signup/spend/card input or cash QA.

## 7. Red-first verification requirements
- Contracts: strict valid/invalid/unknown fields, missing/invalid/reused key,
  backward wire compatibility, integer overflow, all-token cost and unknown-price denial.
- Store: last user/global/count/monetary/lifetime unit across independent instances,
  restart, principal alias/namespace collision/link changes, HMAC loss/rotation,
  pool/credential/model rotation and non-increasing existing-day cap, midnight,
  UTC rollback/forward skew, expiry/revocation, changed-input/cross-owner replay.
  DB rollback/commit uncertainty, crash before/after dispatch, response/completion
  loss consume exactly once; assert one capability/call, no reclaim/redispatch.
- Migration/schema: apply twice, fresh/compatible/incompatible definitions,
  unsigned types/check/null/default/state/FK/ordered unique indexes. Real MySQL
  tests cannot be skipped as acceptance; deploy/schema-definition guards stay strict.
- Provider: forged/reused/wrong input/policy/deadline capability zero I/O; Forge
  configured yet zero legacy calls on HTTP/network/DNS/empty/malformed/injection,
  oversize/deadline/redirect failures; bounded payload/output and privacy-safe logs.
- Route: off 404 before parsing/auth/store/provider, no key/funding/config or
  uncertain DB means zero calls; replay/conflict/caps/errors correctly serialized.
- UI: actual signed-in/out drawer and `/ask`, real Send while pending plus
  slow/empty/429/503/offline/dismiss/edit scenarios, unchanged text/body/eligibility;
  useful questions, no rewrite; clean browser clicks/captures at 1280 and 390.
- Per child: focused tests/typecheck; runtime build and deploy/migration guards;
  UI token audit. This docs change uses registry/preservation checks, existing
  coach/BRIEF/picker controls and whitespace, not new-runtime certification.

## 8. Release done/review checklist and rollback
- [ ] Five children accepted with exact-green required CI; verified migration
  precedes schema-dependent runtime; no skips, baseline hiding or unexplained races.
- [ ] Dated sole-provider/rate/token/funding/expiry/data-term proof, account-wide
  stop covering other consumers or isolated funds; no fake free flag or cash QA.
- [ ] Explicit scoped switch word recorded if absent; D-430 blanket approval is
  not proof. Missing authority/evidence keeps `REASONS_COACH_ENABLED=false`.
- [ ] Composed real-store/routes sandbox click-through, then permitted zero-cash
  provider check; both mounts/help/Send intact, readable 1280/390 captures.
- [ ] D-430 live demo seeker/referrer/employer journeys: search→sent request and
  work-code→first decision each <2 minutes; every search has an action; no dead
  ends or open relevant live-QA bug/10/10 gap. Admin demo only in QA; preserve
  owner's production sign-in/look. Founder pitching remains behind this bar.
- [ ] Exact candidate/main required CI, all seven lights, canonical API/web
  expected SHAs/readiness/active revision; upload/local tests are not live proof.
- [ ] Semantic/injection/privacy review, rotation/replay/clock/failure proof,
  safe aggregate metrics and 24-hour post-release Sentry watch recorded.
Rollback via protected false-flag/assertion change: stop new admissions and
undispatched calls, preserve in-flight liabilities/receipts/spent totals and
normal help/Send. Never refund uncertain spend, delete tables or replay calls;
read-only reconcile, forward-fix, repeat release proof before re-enabling.
Stop affected work on ownership/decision drift, unknown liability or wider scope;
primary handles queue reporting. No gate weakening or production side effect here.
