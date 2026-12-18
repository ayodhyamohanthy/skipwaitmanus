# OUTCOME-tracking: private reports after a real referral

> Read `docs/BRIEF.md` first. This v1.1 packet defines six build children and retains the parent as release. Registration is not implementation, migration or activation.

| Field | Value |
|---|---|
| Parent / status | `OUTCOME-tracking`, shared §3b `ROADMAP`; one Status line per child here |
| Verified source | Main `04c2da37f95fb1351c4d3f00f80da9482710844e`, December 1, 2026; claim `44d58c359`, Cline GPT-6 · ef30 |
| Prior outcome | Roadmap specification only; architect branch had no implementation or PR before this claim |
| Decisions | D-019(e), D-030/D-057/D-245/D-408, D-034/D-038/D-055, D-060, D-097/D-104, D-153/D-173/D-180, D-200/D-223/D-370, D-323, D-393, D-426–D-431 |
| Loop / tier | L3: truthful private progress supports the next request; Tier 1 privacy and persistence |
| Switch | Shared `REFERRAL_OUTCOMES_ENABLED = true` since `OUTCOME-tracking` (D-426/D-497); `false` is the one-line rollback; no dependency, provider, secret or environment variable |

## 1. Goal and binding rules

After a real referral, either participant can record what they know without overwriting the other's report. The seeker controls whether their report contributes to company statistics. A report changes no request lifecycle, hiring decision, money, document access or messaging right.

D-426: “v1.1 (days 30-60): OUTCOME-tracking”; “nothing here turns a switch on by itself.” The approved roadmap says: “after ‘Referred’, the seeker and the referrer each may record interview, offer, hired or no news; private by default; per-company counts shown only at 3 or more distinct outcomes”. D-323: “Public copy never says or implies that a referral, an employee's yes, a rank or an outcome is bought”. D-097: “Every new feature ships behind a flag that is off until QA verifies it”. D-104: “Never per person, never ranked, sortable, filterable or for sale.”

D-430 requires functional audience journeys, every affected screen at 1280/390, search → sent request and work-email code → first referrer decision each under two minutes, no journey live-QA bug/10/10 gap, exact-release proof and all seven lights. Admin demo access is sandbox-only. D-431 changes discovery/release work, not outcome authority. D-370 requires green exact required CI and protected merge-commit auto-merge, with no independent-review/model gate; older template wording cannot reinstate one.

## 2. Current behavior, verified in source

Find symbols again before implementation; line numbers are audit coordinates.

| Source | Existing boundary and gap |
|---|---|
| `shared/referral.ts:6,20-31` | Lifecycle contains interview/offer/closed but no independent report or no-news value. These enums serve billing/access and are not outcome storage. |
| `server/db.ts:4165-4183`, `authorizeApprovedReferralConversation`, `updateReferralProgress` | Both participants advance one shared lifecycle after approval. Request lock and `progress:<user>:<status>` deduplicate that transition, not independent reports. |
| `server/privateReferralRoutes.ts:1514-1536` | `/progress` mutates lifecycle and preserves reference-ID rules. Reporting needs a separate route. |
| `server/db.ts:3888-3890` | `seeker_confirmed_referred` records referral bound to an acceptance; this and referrer progress events can prove referral. |
| `drizzle/schema.ts:583-625` | Requests and transition events exist; no report table. `closed` is not an unambiguous hired fact. |
| `client/src/components/thread/threadModel.ts:16-25`; `ThreadDecisionPanels.tsx:15-18` | Some closed requests display as Hired. Never backfill hiring from that presentation. |
| `client/src/pages/conversation/SeekerConversation.tsx:118-154` | Seeker has shared milestone controls; preserve their handlers. |
| `client/src/pages/conversation/ReferrerConversation.tsx:77-103` | Native referred/extend/step-back controls exist, not independent reports. |
| `server/db.ts:1353-1386` | Private impact derives counts from current lifecycle. Leave it unchanged. |
| `server/companyDemand.ts:13-48`; `client/src/pages/ExploreCompany.tsx:218` | Canonical counting and sandbox exclusion are patterns; demand is not an outcome substitute. |

## 3. Target contracts: technical choices under D-200

### 3.1 Eligibility and truth

Only the request's seeker or referrer of the relevant accepted referral may report. Resolve canonical people/aliases server-side. Under the request lock, prove an acceptance followed by a real `intro_made` progress or `seeker_confirmed_referred` event in that acceptance epoch, using increasing event IDs. A lifecycle label, old acceptance, claim or company membership is insufficient. Ambiguous legacy provenance stays unavailable with an ordinary conversation/back action; never invent history.

Reject suspension, either-way blocks, unavailable authorization reads and sandbox crossover. Referrer access also requires existing fresh work-email session proof, including the released passkey policy where applicable; no new login method. Recheck authorization for reads, writes, replay and before commit. Step-back/reassignment closes the former partner's access and excludes that epoch from counts, never transfers reports. Unknown company binding excludes public counts, never guesses a domain.

### 3.2 Private, independent and correctable

Values: `referred`, `interview`, `offer`, `hired`, `no_news`; `referred` is a report, never another mark-as-referred action. Participants see their own latest report and the partner's only when explicitly shared. Default `shareWithPartner=false`, `includeInCompanyCounts=false`. Only the seeker can enable company contribution. A referrer cannot publish the seeker's result; neither edits the other's report. No free text, salary, attachment, reason, contact detail or employer-confirmation claim.

`Save update`, `Correct update` and `Remove update` are explicit. Removal appends a tombstone and clears both booleans. Corrections can go backward; reports are not the lifecycle ladder. Label reports “Reported by you” or “Shared by your referral partner”. Conflicts remain separate. `no_news` is explicit, not rejection/expiry; absence means unknown. No email, reminder, pressure prompt or new pending action; D-060 notification paths stay unchanged.

### 3.3 API contracts

Strict shared Zod schemas reject unknown fields and validate request IDs, output and stored data. Shared switch gates every new endpoint before identity/storage work; off = 404 and no client fetch. New routes use the existing authentication/origin/error machinery. All private responses and failures are `private, no-store`; no service-worker persistence.

- `GET /api/company-referrals/:id/outcomes`: authenticated participant response `{own:Report|null, partner:SharedReport|null, revision:nonnegativeInteger, canReport:boolean}`. `Report` has only `value`, `revision`, `updatedAt` (UTC ISO), and the two booleans. `SharedReport` has only `value`, `updatedAt`; no identity, operation ID, event ID or private consent. Unshared/removed partner reports are indistinguishable from no report.
- `PUT /api/company-referrals/:id/outcomes`: exact `{operationId:UUID,expectedRevision:nonnegativeInteger,value:enum|null,shareWithPartner:boolean,includeInCompanyCounts:boolean}`. Null is removal and requires both booleans false. A referrer requesting company inclusion gets 400. New success 200 `{report:Report|null,revision, replayed:false}`; exact replay returns the original private result with `replayed:true` after current authorization. UUID binds the entire canonical input, account/person, request and acceptance epoch. Changed-body reuse is 409 `operation_conflict`; stale revision is 409 `revision_conflict` with only the caller's current revision. Preserve the same operation on network retry; explicit correction uses a new one.
- `GET /api/companies/:slug/outcomes`: fixed all-time eligible company projection `{counts:[{value,count}],asOf:UTCDate}`. `count` is integer >=3, or row absent. Missing/hidden company = 404; unavailable store = 503, never fabricated zero. No query filters, dates, totals, rate, denominator, identities, request IDs, reporter role, breakdown, ranking or export. Validate outputs and use no-store; UI hides the optional module on failure while jobs/request actions work.

Signed out private calls = 401; wrong participant, revoked epoch and blocked pair = neutral 404; fresh referrer proof needed = existing 403 code; eligible participant without referred proof = 409 `not_referred`; invalid body = 400; authorization/store outage = sanitized 503. 429 uses existing bounded abuse rails, Retry-After and no partial write. Do not add outcome paths to a blanket referrer-only middleware: seekers must retain their path; apply the proof only to the referrer actor.

### 3.4 Company counts and consent

Reduce to the latest seeker report per request/current epoch, including tombstones and nonconsenting reports, then choose the greatest server event ID across those records for each canonical seeker/company. Only that selected record may contribute, if nonremoved, explicitly consenting and currently eligible. Never filter for consent/value before either reduction: removal or nonconsent must not resurrect an older report on the same or another request. One canonical seeker contributes at most once per company; aliases, both reporters and retries cannot inflate it. Consent revocation removes that contribution on the next authoritative read; a new later explicit consent is required to contribute again. No import from old statuses and no inferred higher/lower milestones. Interview/offer/hired are separate exact reports, not overlapping cumulative buckets. `no_news` stays private and contributes to no public category.

For every displayed bucket require >=3 distinct canonical seekers and >=3 distinct actual accepted referrer people. The additional referrer floor conservatively preserves D-104's existing privacy guard. The self-reported label, fixed all-time period and source/as-of date sit beside counts; source is consenting SkipWait reports, not employer verification. Never expose suppressed values, zeros, complementary totals, hidden-bucket markers or counts through HTML, SEO, analytics or APIs. No adjustable windows allow subtraction. No exact report timestamps in public responses, per-referrer metrics, ordering of companies or paid placement. Thresholding does not promise anonymity against outside knowledge: consent text must say these are public aggregate counts.

Exclude all sandbox/demo/operator fixtures and suspended, deleted, unlisted/private or ambiguous records at query time. Stable server company identity spans known directory domains; no fuzzy grouping. Revocation/block/eligibility changes invalidate inclusion on every read. Do not cache raw counts or attach them to existing demand, impact, billing or SEO contracts.

### 3.5 Persistence, concurrency and recovery

Contracts first lock one append-only table, `referralOutcomeReports`, before a migration is allocated. Columns: `id INT AUTO_INCREMENT PK`, `requestId INT NOT NULL`, `acceptEventId INT NOT NULL`, `reporterPersonId INT NOT NULL`, `actorUserId INT NOT NULL`, `reporterRole ENUM('seeker','referrer') NOT NULL`, `operationId CHAR(36) ASCII BINARY NOT NULL`, `bodyHash CHAR(64) ASCII BINARY NOT NULL`, `revision INT NOT NULL`, `value ENUM('referred','interview','offer','hired','no_news') NULL`, both sharing booleans NOT NULL DEFAULT false, `createdAt DATETIME(3) NOT NULL`. References use existing signed INT IDs. FKs: request → referralRequests CASCADE; acceptance → referralTransitionEvents CASCADE; reporter person → canonicalPeople CASCADE; actor → users CASCADE, matching existing account/request deletion behavior. No changes to existing tables or ENUMs.

Unique `(reporterPersonId,operationId)` and `(requestId,acceptEventId,reporterPersonId,revision)`; read index `(requestId,acceptEventId,reporterPersonId,id)`. Shared parsers enforce positive signed IDs/revision; the compatible SQL checks and cascading FKs are locked below. Removal has both booleans false; company inclusion implies seeker and value not null/no_news. DB FKs alone cannot prove the event belongs to that request or that the actor belongs to that person; store revalidates both under locks. Contracts document exact canonical JSON hashing order and lowercase UUID/hex; timestamps come from the app UTC clock, never DB NOW for decisions. Retain receipts with the parent request; no new retention promise or bulk backfill.

One transaction: request row lock → current acceptance/provenance and canonical authorization → exact operation replay → own latest revision check → append one event. Request lock serializes first writes without a missing-row race and shares existing transition lock order. A unique-operation loser rolls back and rereads binding. Same operation/body after lost response returns its immutable result, never reactivates older sharing or resets a correction. UI applies only responses with revision >= the currently shown revision and refetches current state after replay. Read permissions are current even for replay; revoked actors cannot use receipts as access grants. Actor-specific revision lets both participants update independently. Rollback leaves no event on failure.

No write touches referral status/revision, grants, ledger, notification outbox, employment or identity links. Read latest report per actor/epoch first, then apply tombstones/consent; filtering consenting historical rows first would resurrect revoked data. Company grouping happens only after that reduction. Migration must apply twice unchanged, reject incompatible schemas and preserve data; real MySQL proves unique/FK/check behavior. Verify production migration/checksum before schema-dependent code lands. Rollback disables the shared switch and retains receipts, never drops tables.

### 3.6 Measurement

Loop L3: optional consented client events `referral_outcome.opened`, `referral_outcome.saved`, `referral_outcome.removed`, no IDs, values, company, note or personal data. Server diagnostics use closed error/action codes and counts, no report body. A telemetry failure cannot fail a saved report. No event occurs when the switch is off.

Measure the D-426 30% goal privately from durable distinct request reports against accepted requests, excluding demo/operator/suspended data. Define the cohort and observation window in QA before comparing to v1; report missing/unreferred cases separately. No public completion rate or denominator. Preserve the existing admin boundary; this slice adds no analytics dashboard. The implementation reports actual evidence, never an invented baseline or causal conversion claim.

## 4. Existing-flow UI

Follow `DESIGN.md`, existing Goal components and React Query. Add secondary `Record an outcome` in both private conversation variants only when server eligible. Preserve native milestone, message, confirmation, deadline and thank-you controls. Show the independent report as a separate labeled section; it must not recolor the lifecycle/status or make old closed rows look verified hired.

Use one GoalSheet with enum choices, unchecked partner-sharing and seeker-only company-count consent, clear public-aggregate explanation, one save commit and Cancel. No consent coupled to saving. Correct/remove remain reachable. Offline retains form in memory without sending; account switch/sign-out clears form, operation and private query cache. Loading, empty, 403 step-up, 404 unavailable, stale revision, 429, 503 and response loss have useful next actions. Never optimistic success or silently retry with a new operation. Partner data disappears after sharing removal/refetch.

On the existing company page add an optional factual line for returned buckets, source/as-of date and self-reported qualification. No request CTA displacement, percent, badge, ranking or employer endorsement. Under threshold/failure/off, render no count module and leave jobs/search/request actions working. Capture each changed state at 1280/390; include keyboard, 320px stress, long names, offline and no sideways scroll. New UI source reuse requires the repository's normal component/license/accessibility audit; this packet installs nothing.

## 5. Runnable file-owned rows

Insert these six children immediately before the existing parent at its v1.1 position, in the order below. Every row: Tier 1, epic/row `ROADMAP`, this packet, `syncedTo:D-431`, initial `todo`; unique lane matches lowercase ID. Each owns `docs/plans/OUTCOME-tracking.md` and `docs/plans/assignments.json` for its own status as well as the listed paths. The UI row's exact existing tests are `client/src/pages/conversation/SeekerConversation.goal.test.tsx` and `client/src/pages/conversation/ReferrerConversation.goal.test.tsx`. QA and release capture ownership is `design/goal-ui/captures/referral-outcomes/`; parent documentation paths are `docs/plans/ROADMAP-versions.md`, `docs/PRD.md`, `docs/BRIEF.md`, `AGENTS.md`, `docs/BUGFREE_GATE.md` and `docs/qa/referral-outcomes.md`. Preserve all unrelated objects/order/holders. Dependencies represent required output, not shared filenames. Schema/publication parents retain ordinary deployment gates.

| ID / branch | Dependencies | Owned paths and output |
|---|---|---|
| `OUTCOME-contracts` / `agent/queue/outcome-contracts` | none | `shared/referralOutcomes.ts`, `shared/referralOutcomes.test.ts`, `server/referralOutcomeContracts.test.ts`; strict API/storage schema, pure projection rules, off switch and locked DDL blueprint in packet. |
| `OUTCOME-migration` / `agent/queue/outcome-migration` | OUTCOME-contracts | `drizzle/deploy/*_referral_outcomes.sql`, `e2e/referral-outcomes-migration.e2e.ts`, `docs/KIT_V4_BUILD_PLAN.md`; allocate next free number against main/open reservations, real apply-twice/drift and production checksum proof. |
| `OUTCOME-storage` / `agent/queue/outcome-storage` | OUTCOME-migration | `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/referralOutcomeStore.ts`, `server/referralOutcomeEligibility.ts`, `server/companyOutcomeCounts.ts`, each new module's `.test.ts`, `e2e/referral-outcomes-store.e2e.ts`; durable authorization/replay/projections. Existing lifecycle/identity/block helpers are read-only inputs. |
| `OUTCOME-api` / `agent/queue/outcome-api` | OUTCOME-storage | `server/referralOutcomeRoutes.ts`, `server/referralOutcomeRoutes.test.ts`, `server/_core/index.ts`, `server/referrerSessionGate.ts`, `server/referrerSessionGate.test.ts`, `AGENTS.md`, `docs/PRD.md`; mounted owner/partner/company routes, actor-specific proof, origin/errors and scrubbed diagnostics. |
| `OUTCOME-ui` / `agent/queue/outcome-ui` | OUTCOME-api | `client/src/components/outcomes/`, `client/src/pages/ReferralConversation.tsx`, `client/src/pages/conversation/SeekerConversation.tsx`, `client/src/pages/conversation/ReferrerConversation.tsx`, their existing `.goal.test.tsx` files, `client/src/pages/referralConversation.outcomes.test.tsx`, `client/src/pages/ExploreCompany.tsx`, `client/src/pages/explore/companyOutcomes.test.tsx`, `design/goal-ui/captures/referral-outcomes/`; real mounted report and count flows, still off. |
| `OUTCOME-qa` / `agent/queue/outcome-qa` | OUTCOME-ui | `e2e/referral-outcomes.e2e.ts`, `scripts/live-qa-referral-outcomes.mjs`, `.github/workflows/live-qa.yml`, `docs/qa/referral-outcomes.md`, captures folder; real MySQL and D-393 sandbox journeys with privacy/ledger invariance, no activation. |
| Existing `OUTCOME-tracking` / `agent/queue/outcome-tracking` | OUTCOME-qa | `shared/referralOutcomes.ts` (switch only), `shared/referralOutcomes.test.ts`, this packet, assignments, roadmap, `docs/PRD.md`, `docs/BRIEF.md`, `AGENTS.md`, `docs/BUGFREE_GATE.md`, QA document and captures; protected release after all acceptance. |

Read-only: `server/db.ts`, `server/privateReferralRoutes.ts`, existing transition/privacy/auth/ledger functions, `shared/referral.ts`, `shared/companyDemand.ts`, `docs/LOCAL_E2E_DATABASE.md`, `docs/DEPLOY.md`, `docs/PAYMENTS_TEST_RUNBOOK.md` for unchanged-money controls. Out of scope: pricing/refunds, lifecycle/status changes, legal text, founder rules, identity merging, old designs, provider calls, external posts/emails, new dependencies/settings and any migration execution by this authoring PR.

### Locked migration blueprint (OUTCOME-contracts)

The migration child allocates the next free filename and wraps this fresh-table
DDL with the repository's exact-schema/drift guard. This is a blueprint only:
no migration is allocated, executed or certified by this child.

```sql
CREATE TABLE referralOutcomeReports (
  id INT NOT NULL AUTO_INCREMENT,
  requestId INT NOT NULL,
  acceptEventId INT NOT NULL,
  reporterPersonId INT NOT NULL,
  actorUserId INT NOT NULL,
  reporterRole ENUM('seeker','referrer') NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  bodyHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT NOT NULL,
  value ENUM('referred','interview','offer','hired','no_news') NULL,
  shareWithPartner TINYINT(1) NOT NULL DEFAULT 0,
  includeInCompanyCounts TINYINT(1) NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY outcome_operation_uq (reporterPersonId, operationId),
  UNIQUE KEY outcome_revision_uq (requestId, acceptEventId, reporterPersonId, revision),
  KEY outcome_latest_idx (requestId, acceptEventId, reporterPersonId, id),
  KEY outcome_accept_idx (acceptEventId),
  KEY outcome_actor_idx (actorUserId),
  CONSTRAINT outcome_request_fk FOREIGN KEY (requestId)
    REFERENCES referralRequests (id) ON DELETE CASCADE,
  CONSTRAINT outcome_accept_fk FOREIGN KEY (acceptEventId)
    REFERENCES referralTransitionEvents (id) ON DELETE CASCADE,
  CONSTRAINT outcome_person_fk FOREIGN KEY (reporterPersonId)
    REFERENCES canonicalPeople (id) ON DELETE CASCADE,
  CONSTRAINT outcome_actor_fk FOREIGN KEY (actorUserId)
    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT outcome_revision_ck CHECK (revision > 0) ENFORCED,
  CONSTRAINT outcome_flags_ck CHECK (
    shareWithPartner IN (0,1) AND includeInCompanyCounts IN (0,1)
  ) ENFORCED,
  CONSTRAINT outcome_removal_ck CHECK (
    value IS NOT NULL OR (shareWithPartner = 0 AND includeInCompanyCounts = 0)
  ) ENFORCED,
  CONSTRAINT outcome_counts_ck CHECK (
    includeInCompanyCounts = 0 OR
    (reporterRole = 'seeker' AND value IS NOT NULL AND value <> 'no_news')
  ) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

All referenced IDs are the existing signed INT primary keys. MySQL prohibits a
CHECK on an AUTO_INCREMENT column; cascading FK columns also retain MySQL's
referential-action restrictions. Positivity is enforced by the shared strict
record/binding parsers and parent foreign keys, not an illegal CHECK on `id`.
The migration child must prove the four CHECKs, all keys/FKs, collation/defaults,
apply-twice preservation and incompatible/partial-schema refusal on real MySQL.
No database default supplies time, UUID, hash or report value; consent defaults
false. No existing column, ENUM, backfill, wallet, grant or outbox changes.

Canonical hashing: SHA-256 over UTF-8 bytes returned by
`canonicalReferralOutcomeBody`, with outer key order `requestId`,
`acceptEventId`, `reporterPersonId`, `actorUserId`, `reporterRole`, `input`;
inner order `operationId`, `expectedRevision`, `value`, `shareWithPartner`,
`includeInCompanyCounts`. No whitespace, lowercase UUID/hex, strict rejection
before serialization; actor/epoch binding is mandatory even for aliases.
Storage rechecks current authority and returns the immutable record's revision
on replay, never writing old sharing back. The schema gives no authorization.

Projection input is a complete, validated report history plus current facts,
including removed/nonconsenting/ineligible rows. Reduce greatest server ID per
request/epoch/person, then greatest ID per seeker/company **before** consent or
current eligibility. An old epoch cannot contribute, but its later withdrawal
of consent cannot resurrect an older request. Missing referrer proof, unknown
company, self-referral or failed authorization cannot count. Contradictory
copies of the same event ID throw a closed `outcome_projection_conflict` rather
than using input order. Exact identical rows deduplicate. Public buckets use
fixed value order and require both distinct-person floors; no-news stays out.
No cache, store access, ambient time, mutable input or client crypto is used.

## 6. Atomic implementation steps

Each child gets its own picker claim and protected PR. Install pinned dependencies, read current decisions/targets, observe the §7 missing behavior fail, implement, then run focused tests plus `pnpm check`; runtime children also build and run the BRIEF gate. Never weaken controls. One coherent validated commit is pushed immediately.

1. Contracts: strict schemas and pure latest-report/count reduction. Commit `feat(outcomes): define private reporting contracts`.
2. Migration: allocate and pin actual filename/hash; guarded additive SQL and live schema/checksum evidence before models. Commit `feat(outcomes): add durable participant report storage`.
3. Storage: scoped Drizzle/readiness, request-locked reports, actor/epoch proof and safe counts. Commit `feat(outcomes): persist independent private reports`.
4. API: off-gated mounted routes and actor-specific session/origin controls. Commit `feat(outcomes): expose authorized report and count endpoints`.
5. UI: mounted GoalSheet and company facts with privacy/retry states. Commit `feat(outcomes): connect private updates to conversation flows`.
6. QA: local then sandbox composed journeys, captures and unchanged billing/access proof. Commit `test(outcomes): prove privacy and recovery journeys`.
7. Parent: only after all evidence and version gates, flip shared switch through protected PR; exact canonical UI/API readback and 24-hour watch. Rollback is switch off; preserve records and existing flows.

## 7. Tests to write first and unchanged controls

New suites initially fail because contracts/table/store/routes/components do not exist; never create stubs returning expected fixtures. Assertions exercise owning code or the actual database/browser.

- `shared/referralOutcomes.test.ts`, `server/referralOutcomeContracts.test.ts`: five values/tombstone round-trip; reject unknown fields, invalid IDs/revisions/UTC/UUID/hash, null with sharing, no-news public inclusion and referrer public inclusion. Latest report wins before consent filtering; zero/one/two people suppressed, three seekers AND three accepted referrers visible. Multiple requests/aliases, both reporters, old epochs and removed reports cannot inflate/resurrect counts. No cumulative inference/private fields.
- `e2e/referral-outcomes-migration.e2e.ts`: actual SQL applied twice to scratch MySQL preserves populated data. Unique operation/revision, FK/check and incompatible-schema tests fail correctly; parent deletion removes dependent reports only. Separate production checksum/application proof precedes schema code.
- `server/referralOutcomeEligibility.test.ts`: aliases authorized only as existing participants; outsider, same-company nonparticipant, former partner, blocks either way, suspension, sandbox mismatch and stale work proof deny. Approval alone/fabricated closed status deny; a real referred event in the current epoch permits. Permission read failures fail closed.
- `server/referralOutcomeStore.test.ts`, `e2e/referral-outcomes-store.e2e.ts`: two clients same actor/revision yield one write/one conflict; both actors succeed independently. Same operation/body after response loss replays; changed body/request/person/epoch denies. Correct/remove then replay cannot restore consent. Fault injection rolls back. Concurrent lifecycle revocation serializes against request lock; subsequent reads/counts deny old epoch. Assert lifecycle status/revision, ledger, grants and notification rows unchanged by every report mutation.
- `server/companyOutcomeCounts.test.ts`: all exclusions/domain mappings, tombstones before consent reduction, either threshold suppresses, 3→2 after revocation, corrections without duplicate totals. Latest nonconsenting report excludes its request; old consent cannot revive. Public payload excludes totals, hidden markers, fine timestamps, IDs and zero buckets. Store failure means unavailable, not zero.
- `server/referralOutcomeRoutes.test.ts`: mount real handlers with controlled dependencies; off makes zero identity/store calls, writes require authenticated JSON/origin, actor-specific proof, exact neutral denials, 409 binding/revision, bounded rate response and sanitized failures. Canary identity/resume/value never enters logs/public responses. Unshared partner and missing report are indistinguishable. Replays and reads grant nothing.
- UI suites in §5 mount real conversation/company consumers: save/correct/remove, unchecked defaults, no referrer public consent, hidden partner, conflict refresh, stale replay, offline/429/503, no-news, keyboard, account switch and switch-off no-fetch. Native referred/confirmation/milestone/message/step-back/withdraw/company request handlers remain intact.
- `e2e/referral-outcomes.e2e.ts`: real app + isolated MySQL with >=25 deterministic synthetic records covering aliases, both actors, long labels, missing identity, consent and thresholds. Independently report after real acceptance/referred; partner sees opted-in value only; company changes only after eligible seeker consent; correction/removal/retry work. Assert money/access/timer/notification invariance and cross-user/company/sandbox denial. Never customer records/payment.

Per child: `pnpm vitest run <its named .test.ts/.test.tsx files>`; `node scripts/e2e-server.mjs prepare`, then `pnpm exec playwright test -c e2e/playwright.config.ts <its named .e2e.ts files>`. Use `docs/LOCAL_E2E_DATABASE.md`. Controls: `server/referralConversation.test.ts`, `shared/referral.test.ts`, `server/referrerDocumentAccess.test.ts`, `server/referralBlockAvailability.test.ts`, `server/referrerSessionGate.test.ts`, both conversation goal suites, login-rule tests and current D-038/banded ledger suites. Run `pnpm check`, runtime build, token/deploy/migration audits and applicable full BRIEF gate; no real-money QA.

## 8. Definition of done, recovery and review checklist

Planning: queue validates, children have exact file ownership/output dependencies, unrelated objects/order stay unchanged, source citations/links resolve and scoped checks run. Planning sets no feature row done and supplies no runtime/migration proof.

Each build: red-first behavioral proof, current-main integration, green exact required CI, scoped status/doc updates and protected PR. Migration proof precedes schema landing. QA inspects all 1280/390 captures and executes success/denial/offline/retry journeys. Release requires D-430 audience/timing/seven-light bar, exact canonical web/API behavior, privacy/rollback checks and a 24-hour Sentry watch without introduced regressions. Until then flag false. Record real outcome/reporting rates with cohort definitions; never claim the 30% target from fixtures.

Review asks: can an actor overwrite/publish the other's report; can approval/closed imply hired; can duplicates/small cohorts expose a person; can stale replay restore consent; do blocks/reassignment/deletion/suspension invalidate reads/counts; does a report touch status/money/access/email; do existing flows work with flag on/off? Sanitized errors reach existing observability and recovery actions work. Disable on regression, retain receipts, repair through protected forward fix. Source-string tests do not certify transactions or browser behavior.

## 9. Escalation and owner questions

No owner question is needed for this disabled build. Defaults are technical choices under D-200/D-426, not new hiring/privacy guarantees. Report and hold the affected action if source/identity/provenance cannot establish eligibility, migration compatibility fails, new paid capacity/settings are needed, or behavior would change money/legal/founder rules/retention promises. Use existing picker coordination, preserve work and continue eligible tasks under D-235. Never enable ambiguous history, weaken tests or fabricate authorization.

## Contract build precheck and read receipt — December 6, 2026

`Cline GPT-6.1 Sol · 1886` took over `331d7129f`, preserving predecessor
`48fc7d91d`'s two test suites. Current main `760b554e9` was integrated at
`7a399fc8f`; instructions, BRIEF/PRD/AGENTS, continuity, collaboration, gate,
this packet, prior published tests and decisions D-432–D-477 were checked.
No newer entry changes this child's reporting scope. The previous carrier has
no implementation or PR. Red-first execution: both suites fail to import the
missing `shared/referralOutcomes.ts`; no assertion was weakened.

Human: a seeker after a real referral wants to remember progress without
broadcasting a job search; the referrer wants to record only what they know,
without pressure or an employer-confirmation claim. Autonomy (Ryan & Deci 2000,
`docs/PSYCHOLOGY.md`) means explicit independent sharing, reversible consent and
no reminders. Either person should thank us for keeping private updates private.

10/10 contract precheck: strict, typed, language/device-independent JSON;
real UTC dates and bounded IDs; explicit booleans; no receipt/identity in public
output; latest tombstones/nonconsent precede filtering; both privacy floors;
no mutable input, clock-order inference, fabricated zero on invalid facts or
implicit lifecycle/money/access/notification effect. Retry bytes bind the
whole person/account/request/epoch/body. Loading, offline, keyboard/screen-reader,
phone/desktop, real database and canonical journeys remain the named API/UI/QA
children's acceptance, not proof delivered by this pure contract build.

Planned edits: `shared/referralOutcomes.ts`, the two inherited suites (additive
edge coverage only), this packet, target-only assignment metadata,
`docs/plans/DECISION-REVIEW.md`, `.env.example`'s source-constant documentation,
and scoped OUTCOME entries in `AGENTS.md`, `docs/BRIEF.md`, `docs/PRD.md` and the
register execution receipt so the published build is not mislabeled planning.
Exports cover strict wire/storage schemas and inferred types,
`canonicalReferralOutcomeBody(binding): string`,
`projectReferralOutcomes(records, context): ReferralOutcomeState`, and
`projectCompanyOutcomes(candidates, context): CompanyOutcomes`. Authoritative
eligibility/company/accepted-referrer facts are supplied by future storage,
never inferred by the projections. No dependency, route, SQL execution,
configuration activation or release change.


## OUTCOME-migration reconciliation — December 8, 2026

D-432–D-480 leave this child's migration shape and scope unchanged; D-478
scoring remains in the separate `TRUST-scoring-*` chain. Advance only
`OUTCOME-migration.syncedTo` from D-431 to D-480; the parent and other child
stamps stay unchanged. Preserve the locked §5 DDL: 13 columns, 6 indexes
(including the primary key), 4 foreign keys and 4 enforced CHECKs, with no
DDL expansion.

Contracts merged in [PR #2238](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2238)
at `00c8584a8c8d9cb2d3d2b6684090a07fd0387d56`. The
[0143 reservation](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7524918780)
allocates `drizzle/deploy/0143_referral_outcomes.sql` against main `2241271122`
(deploy ends at 0140), after 0141 in [PR #2357](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2357)
and 0142 in [PR #2347](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2347).
This is a source reservation only: SQL authoring/hash, real-MySQL validation
and production application/checksum proof remain unverified; the switch stays off.

## OUTCOME-migration build — December 10, 2026

Claude Code · db76 took over the quiet carrier through the picker and wrote
[`drizzle/deploy/0145_referral_outcomes.sql`](../../drizzle/deploy/0145_referral_outcomes.sql)
(sha256 `5f3f22fa96cb17fa0edcb5f814f7d52344ab7a73aeb9ed12f26b48509d915dce`) and
[`e2e/referral-outcomes-migration.e2e.ts`](../../e2e/referral-outcomes-migration.e2e.ts).

- **Number.** 0145 follows the published OUTCOME reconciliation
  ([comment 7542493450](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7542493450)),
  which released OUTCOME's earlier, unimplemented 0143 claim. PUSH keeps 0143,
  ALERTS 0144; on December 10 the only SQL at 0143 or above on any origin
  branch was RSEARCH's open `0143_referrer_candidate_search.sql`. Main ends at 0142.
- **DDL.** The §5 blueprint unchanged in shape: 13 columns, 6 indexes, 4
  `ON DELETE CASCADE` foreign keys (update rule `NO ACTION`), 4 enforced
  CHECKs. Two representation-only differences: `CREATE TABLE IF NOT EXISTS`
  (the deploy lint requires it), and an explicit `_utf8mb4` introducer on the
  two literals in `outcome_counts_ck`, because MySQL stores a literal with the
  client's charset, so a latin1 client would otherwise store `_latin1'seeker'`
  and a byte-exact guard would refuse a later utf8mb4 replay.
- **Guard.** Before any DDL the file compares an existing table byte for byte
  (engine, collation, options, every column's type/nullability/default/extra/
  charset/collation/precision, every index, foreign key and rule, constraint
  and canonical CHECK text, no trigger or partition) and requires key checks
  on. Any difference refuses through a read-only JSON error (errno 3141); it
  never ALTERs.
- **Proof (MySQL 8.0.46).** 22 isolated scenarios pass: exact metadata on a
  fresh schema with parents untouched; byte-identical replay, including twice
  over stored reports in another session time zone; consent defaults false and
  no default for time, operation, hash, revision or actor; each CHECK refuses
  its cases and accepts valid rows; both unique keys; unknown parents refused
  and each parent's deletion removing only its own reports; refusal with
  nothing changed for 13 drifted tables, a partial install and disabled key
  checks. Three CLI passes under latin1 and under utf8mb4 clients exit 0. The
  e2e prepare runner applies 73 deploy migrations including 0145 on the real
  base schema, records this sha256, and applies 0 on its second run.
- **For OUTCOME-storage.** MySQL gives a `NOT NULL` ENUM its first member when
  an insert omits it, so an omitted `reporterRole` stores `seeker`; the test
  pins this. Storage must always bind `reporterRole` from the verified actor.
- **Decisions.** D-481–D-503 name no OUTCOME child; D-497 names only the
  parent release. `syncedTo` moves to D-503 with scope unchanged.
- **Remaining.** Production application and checksum readback happen in the
  Deploy API `migrate-db` job after merge. Storage, API, UI, QA and release
  stay with their rows, and `REFERRAL_OUTCOMES_ENABLED` stays false.

## Status

OUTCOME-qa: done — ZCode DeepSeek V4.1 Flash · 849c — 2026-12-17 — `a9f6ce7a2`: `e2e/referral-outcomes.e2e.ts` (3 composed HTTP/MySQL tests on throwaway MySQL 8 with 0145 applied as shipped: private actors/aliases/share/correct/remove/replay/block and unchanged lifecycle/ledger/grant/notification rows; company counts across 29 deterministic reports with 3-seeker AND 3-referrer floors, consent revocation, suspension, block, old epoch, D-393 sandbox exclusion, alias dedup, hidden/missing 404, filters 400, sanitized 503 and no public leakage; switch-off zero-read 404, trusted JSON/origin, strict body, missing identity and bounded 429 no partial write), `scripts/live-qa-referral-outcomes.mjs` (manual `referral-outcomes` mode: D-393 demo sign-in, off-gate private/public probes, signed-in pages at 1280/390 with zero outcome requests/panels, read-only enabled shape check), workflow job and `docs/qa/referral-outcomes.md`; 3 e2e tests, 260 control/outcome tests, `pnpm check` and scope-check pass locally; required CI, live dispatch, enabled-state 1280/390/320 captures and release remain pending; `REFERRAL_OUTCOMES_ENABLED` stays false.
- OUTCOME-ui: done — ZCode · 7a9f — 2026-12-17 — code head `02a343aa9`: `client/src/components/outcomes/OutcomePanel.tsx` mounted in both moved conversations for accepted requests, `CompanyOutcomesLine.tsx` on the moved `ExploreCompany`, goal audit/coverage/SYSTEM_MAP entries; 167 focused tests across 9 suites (17 panel, 4 conversation consumer, 9 company line, 137 boundary/coverage/existing conversation controls), `pnpm check`, token/migration/deploy audits and `pnpm build` pass; `REFERRAL_OUTCOMES_ENABLED` stays false; required CI, 1280/390 captures and real-MySQL/sandbox acceptance remain unverified with OUTCOME-qa/OUTCOME-release.
- OUTCOME-contracts: make-green — GPT-6.1 Sol · d8a4, December 7, 2026 — takeover `6371183f7`, [PR #2238](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2238); main `b0ed2ff157` integrated with all contract source/tests and both branches' receipts preserved; checked through D-478, replacement-head CI and migration/API/UI/release acceptance remain unverified, switch off.

- OUTCOME-migration: done — `a497682cd`, Claude Code · db76 (picker takeover), December 10, 2026 — `0145_referral_outcomes.sql` and its 22-scenario MySQL proof (see the build section above); production application/checksum follows the Deploy API `migrate-db` job after merge; switch off.

- OUTCOME-api: done — `ff152bcf2` — DeepSeek V4.1 Flash · d7a7 — 2026-12-17 — branch `agent/queue/outcome-api`. `server/referralOutcomeRoutes.ts` mounts `GET|PUT /api/company-referrals/:id/outcomes` and `GET /api/companies/:slug/outcomes` behind `REFERRAL_OUTCOMES_ENABLED=false`: early 404 gate before parsers/identity/store, `private, no-store`/`no-store`, actor-specific referrer proof only after the store establishes the referrer (seekers untouched; stays off `REFERRER_ACTION_ROUTES`), strict shared error bodies (400/401/403/404/409 incl. `revision_conflict`, 429 + `Retry-After`, 503), 60/min per-route rails and closed-code diagnostics; `_core/index.ts` wiring and `referrerSessionGate.test.ts` pin. 39 route tests + 65 gate tests + 139 outcome/control tests pass, `pnpm check` clean; UI, QA and release acceptance remain unverified, switch false.

- OUTCOME-storage: done — `518de3eb8` — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 4193 — 2026-12-17 — branch `agent/queue/outcome-storage`. Drizzle `referralOutcomeReports` model + exact `schemaReconcile` readiness metadata; `server/referralOutcomeEligibility.ts` (canonical-person aliases, current approval epoch, intro_made/seeker_confirmed_referred proof, either-way blocks, suspension, sandbox crossover, fresh-referrer-session denial); `server/referralOutcomeStore.ts` (request-lock transaction, whole-body SHA-256 operation binding, actor-independent revisions, tombstones clearing sharing, bounded duplicate/deadlock retry, sanitized errors); `server/companyOutcomeCounts.ts` (complete-history latest-before-consent projection, 3-seeker AND 3-referrer floors, sandbox/demo/operator/suspended/blocked/old-epoch/unlisted exclusions, hidden 404 and unavailable 503). Production 0145 was already applied in the deploy-api migrate-db job `149868671131` (log line `skip 0145_referral_outcomes.sql (already applied)`, Dec 11). Local: 45 focused unit tests and 3 real-MySQL 8.0.46 e2e proofs pass, schema/contracts suites 233 pass, `pnpm check`, production build, token/migration/deploy-trigger audits pass; full local vitest 20,944 passed with the 3 known macOS `/private/var` script flakes. Exact-head required CI, protected landing and live acceptance remain; `REFERRAL_OUTCOMES_ENABLED` stays false.

- OUTCOME-tracking: done — ZCode · 58db — 2026-12-17 — branch agent/queue/outcome-tracking; [PR #2987](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2987) merged `1e4dc8ee4` (flip `712136ae0`) with exact required CI green: `REFERRAL_OUTCOMES_ENABLED = true` with explicit-false rollback/released production gate tests; focused outcome suites 9 files/169 tests, conversation/company regression cluster 48 files/632 tests, `pnpm check`, `pnpm build`, composed MySQL 8.0.46 e2e 3/3 and 21 enabled captures at 1280/390/320 (0 px overflow, 0 scoped axe findings; PROOF.md). Live flip verified Dec 17 2026 on API/web `a35d33a3` (contains merge `1e4dc8ee4`): public `GET /api/companies/stripe/outcomes` 200 `no-store` `{"counts":[],"asOf":"2026-12-17"}`, signed-out private 401 `private, no-store`, `llms.txt` carries the read; manual `referral-outcomes` Live QA run [50134516216](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50134516216) success ([live verification](../../design/goal-ui/captures/referral-outcomes/live-verify-20261217/README.md)); 24 h Sentry watch follows as monitoring (D-497).
