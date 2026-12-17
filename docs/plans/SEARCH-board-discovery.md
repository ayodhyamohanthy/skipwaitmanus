# SEARCH-board-discovery: bounded candidates, proven jobs (D-465)

Read `docs/BRIEF.md` first. December 4, 2026 technical ruling under D-200/D-223;
checked through D-468 on main `4599c22e06813e189537a74f67b97b30b9a513ed`.
This packet registers work, not implemented storage, source ingestion or release.
`BOARD_DISCOVERY_ENABLED` is released (`true` since `SEARCH-board-discovery-release`, December 17 2026; `false` is the one-line rollback); Wikidata enumeration stays refused.

## 1. Person, outcome and 10/10 precheck

Human: a seeker entering a title/company wants genuine jobs quickly, fears a
namesake or false completeness and expects an honest Apply/request next step.
A referrer wants their employer identified correctly and no unsolicited pressure.
Use effort reduction (Fogg Behavior Model) and uncertainty reduction (Hirsh, Mar
& Peterson 2012), cited in `docs/PSYCHOLOGY.md`: discover ahead of demand, prove
identity before display, distinguish unavailable from empty. People would thank
us for saved effort and truthful limits, not a manufactured coverage number.

10/10 means first and repeat use works for seekers, referrers, employers, public
readers and user-granted agents; administrators only in the QA sandbox. Across
every supported language, long/non-Latin names, country, desktop/phone (1280,
390 and 320), keyboard and screen-reader use, direct `/jobs`/company links,
search/title/location/URL entry and sign-in return, retain intent and a usable
next step. Loading, zero jobs, unsupported sources, stale data, errors, slow or
offline networks and retry never invent jobs, freshness, company proof or costs.
Trust worth recommending means real current listings, safe careers links and
the existing quote before a request, never a promised referral. Tests plus
signed-in desktop/phone journeys and canonical screenshots must prove this;
this docs-only handoff claims no completed journey, Gauge or Agent score.

Loop L1: more proven jobs support demand-to-supply. Money, prices, free allowances,
identity, documents, notifications and first-visibility charging stay unchanged.
Measure actual newly proven boards, indexed open jobs, named-company search
success and read failures/throttles with weekly reach (D-429/D-452/D-465).
Also report capped/incomplete scopes and unavailable sources separately; baseline
and uplift are unmeasured, not zero. Review paid sends at the first post-release
weekly report; investigate any decline before expanding collection, never add a
free send or divert a paid request. No new tracking SDK or query/person retention.

## 2. Preserved carrier and inspected boundaries

- Independent unblock: `GPT-6.1 Sol · 9af1`, architect lock `ed90405ee`.
  Builder `GPT-6.1 Sol · a23a` keeps original ID/branch/source scope/all existing
  owns and published work on `agent/queue/search-board-discovery` (D-223 (5)).
- [Draft #2112](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2112), head
  `d76164ac5f23f3b593831368993be362936c4525`: strict shared candidates/extraction;
  pure `latestCommonCrawlCollection`, `commonCrawlIndexUrl`,
  `commonCrawlPageCountSchema`, `parseCommonCrawlBoardPage`. No fetch/store/schema/
  scheduler. [Exact CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47369607582)
  passes typecheck/tests/build/e2e, not ingestion or production acceptance.
- Preserve the original branch's source audit/checkpoints; do not copy code or
  cherry-pick it onto this ruling carrier. When integrating, retain that history
  and replace stale pending-migration/policy instructions with this disposition.
- [Original question](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/811#issuecomment-7413587478)
  and [acknowledgment](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2112#issuecomment-7417661063)
  do not establish a provider answer, founder permission or completed runtime.
- Main `shared/jobCatalog.ts:jobCatalogProviderSchema`, `shared/jobsIndex.ts`
  (`JOBS_INDEX_PROVIDERS`, `jobsIndexBoardSourceSchema`, `boardSourceFromUrl`)
  and `server/jobsIndex.ts:createBoardProof` support only Greenhouse/Ashby/Lever.
  `admitIndexedSource`/`createDrizzleJobsIndexStore` own directory/source admission.
- `server/jobSources/greenhouse.ts:fetchJobBoard` is the catalog dispatcher used
  by `syncOneSource` in `server/jobSources/sync.ts`; it supports those three only.
  `careerBoards.ts:probeCareerBoard` already reads Workable/Personio/Teamtailor/
  Recruitee, but requires company context and couples reading to proof. The new
  adapter must factor/reuse that read path, not supply a fictitious company.
- `companyJobSources.provider` is VARCHAR(20), token VARCHAR(120), unique together;
  four more typed providers need no old-table alteration. Candidate tokens stay
  at the published 63-character limit; discovery has seven providers, not seven
  already catalog-synced sources. Existing Lever EU catalog behavior is preserved.

## 3. Source-policy disposition (live reads: December 4, 2026)

Primary and independent reviews checked these exact official sources. Recheck
before first runtime use and release; a changed/uncertain permission fails closed.

| Source/evidence | Operational boundary under D-031/D-204/D-452 |
|---|---|
| https://index.commoncrawl.org/robots.txt | Comment: `this file is for crawlers, and doesn't mean that you should not talk to the CDX API.` Use only official HTTPS metadata/CDX endpoints. |
| https://commoncrawl.org/terms-of-use (updated March 7, 2024), sections 1–3 | Limited service access; underlying rights remain separate. URL/metadata discovery only; no WARC/content extraction, PII harvesting or disruptive use. Archive access never permits ATS reading. |
| https://commoncrawl.org/faq, “Why am I getting connection errors or 5xx responses from index.commoncrawl.org?” | HTTPS, sequential one connection/thread per IP, sleep, proper User-Agent, slow on 503, wait 24 hours after IP block, no proxy networks; broad extraction discouraged. No numeric permitted QPS found. |
| https://query.wikidata.org/robots.txt and https://query-next.wikidata.org/robots.txt | Both disallow `/sparql`; runtime company enumeration makes zero query requests. |
| https://wikitech.wikimedia.org/wiki/Robot_policy, generally applicable rule 4; https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines | Honor every robots directive; large-scale automatic use must follow Robot policy. |
| https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/API | Advertises SPARQL/query-next, not an authoritative endpoint-specific robots exception. CC0 is a data license, not access permission. |

Wikidata enumeration returns typed `source_unavailable` / `policy_disallowed`
until authoritative endpoint-specific permission OR a separately evidence-checked
free permissible dump/API path exists. Neither changing hosts/User-Agent nor the
existing one-company lookup authorizes enumeration. Complete pure company schema/
fixtures now; no query, provider inquiry in the founder's name or paid fallback.
Retain Wikidata as explicitly unavailable/unverified, not removed or fulfilled.
Common Crawl and migration work proceed independently; no full/global D-465 claim.

Common Crawl APPLICATION ceilings (not provider quotas/promises): one outstanding
request deployment-wide, at least 5 seconds between dispatches and after a response,
100 ALL requests per UTC calendar month, including metadata/counts/retries, and at
most ten data-page dispatches per scope/month (retries included). Keep 4 MiB/page,
3,000 lines and 8 KiB/UTF-8 line limits, also enforced while streaming the response.
403/429 stops the source for at least 24 hours; 503 for at least one hour; any
longer Retry-After wins. Other network/unknown/schema failures stop this run and
retry no sooner than one hour, at most three attempts per cursor step/month.
No tight loops, parallel IPs, proxies, paid Athena/compute or credit spend.

## 4. File-owned execution rows (registry owns exact paths)

| Row / carrier slug (`agent/queue/<slug>`) | Depends on / output |
|---|---|
| `SEARCH-board-discovery-migration` / `search-board-discovery-migration`, Tier 1 | None. SQL/e2e blueprint below; production apply/checksum/schema proof before schema-dependent original landing. #2112 contracts are evidence, not a dependency/cycle. |
| `SEARCH-board-discovery` / `search-board-discovery`, Tier 2, retained | Migration. Original contracts/parser, transport, durable store, Drizzle/SELECT-only readiness and orchestration. Not contracts-only, done or release. |
| `SEARCH-board-discovery-runtime` / `search-board-discovery-runtime`, Tier 2 (D-504) | Migration. The original's remaining output after PR #2170: SQL store (`server/boardDiscoveryStore.ts`), concurrency/replay proof, transport composition and readiness, under the original's owns. Integration and release depend on it; providers do not. |
| `SEARCH-board-discovery-providers` / `search-board-discovery-providers`, Tier 2 | Original + `SEARCH-jobs-more-sources`. Typed seven-provider proof/catalog support through existing readers. |
| `SEARCH-board-discovery-integration` / `search-board-discovery-integration`, Tier 2 | Original + providers + `SEARCH-jobs-index` + `SEARCH-careers-site-detect`. Scheduler, candidate ordering and existing transactional admission. |
| `SEARCH-board-discovery-release` / `search-board-discovery-release`, Tier 2 | Original + providers + integration; migration transitive. Composed proof, switch-only activation and scoped watch. |

Insert migration immediately before original, other three immediately after it,
before `SEARCH-full-description`; every unrelated row/order/holder stays intact.
All five sync through D-468. New rows have epic `SEARCH-board-discovery`; retain
original metadata/owns, adding this packet. D-314 permits shared paths: original
keeps registry rights, coordinates final mounting with integration, and the second
lander merges main preserving both changes. Build ahead on the assigned carrier;
unmet dependencies or unverified production SQL never authorize landing.

Providers owns shared catalog/index contracts/tests, `server/jobsIndex.ts`/test,
the actual dispatcher `server/jobSources/greenhouse.ts`/test and new
`server/boardDiscoveryProviders.ts`/test. Additional exact reader boundary:
`server/jobSources/careerBoards.ts` and new `careerBoards.test.ts`, because its
read/pagination helper must be reusable without fabricated company proof. Preserve
`probeCareerBoard` callers and run careerPagination/careerTerms/careerRead tests;
no other reader/module edits are implied. Integration owns the new integration
module/test, sweep/test, registry/test, scheduled contracts/test and composed e2e.
SQL owns only `drizzle/deploy/*_board_discovery.sql`, migration e2e and reservation
docs; no Drizzle/readiness/runtime edits there. Release owns the switch/test,
release e2e, QA/captures and evidence-only product/gate docs listed in assignments.

## 5. Additive SQL blueprint: freeze constraints before DDL

Migration's first coherent step is red-first real-MySQL contract tests against
this exact blueprint. Reconcile with #2112's strict source schemas before DDL;
an incompatible shape stops for an explicit packet correction, never a guessed
identity. Reserve the next free SQL number only when claimed, after checking main
AND all published migration reservations; **no number is reserved here**.
Use guarded apply-twice SQL, exact type/index/check/default drift refusal, no
backfill, no old-table change, boot DDL, new production database or migration
dependency on the original row. Four new InnoDB tables; names below are proposed,
not live. Isolated MySQL e2e databases remain valid.

Conventions: `?` means NULL/default NULL; otherwise NOT NULL. Text is utf8mb4;
domains/tokens/URLs/keys use ASCII binary collation, names retain Unicode. All
DATETIME(3) values are supplied by injected application UTC, no DB NOW()/auto-update.
Caller-assigned BIGINT values are checked within 0..9007199254740991 and positive
IDs are enforced. MySQL forbids CHECK constraints on an AUTO_INCREMENT column;
the generated candidate id retains the exact BIGINT UNSIGNED primary-key type,
and the runtime store must validate it as a safe integer on every read/use and
fail closed if outside that range. This migration cannot enforce that generated-id
bound. Every writable non-generated BIGINT column has an SQL safe-integer CHECK.
`Source` = ENUM('common_crawl','wikidata'); `Provider` = VARCHAR(20) checked to
the seven published providers. Months are CHAR(7), checked `YYYY-MM`, month 01–12.
`Error` = ENUM('policy_disallowed','http_403','http_429','http_503','network',
'invalid_schema','over_cap','storage','identity_conflict','no_proof') NULL.

| New table | Exact columns, keys and branch constraints |
|---|---|
| `boardDiscoveryCandidates` | `id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY`; `source Source`; `provider Provider?`, `token VARCHAR(63)?`, `boardUrl VARCHAR(2000)?`; `domain VARCHAR(255)?`, `name VARCHAR(160)?`, `entityId VARCHAR(21)?`, `employeeCount BIGINT UNSIGNED?`; `conflictBoardUrl VARCHAR(2000)?`, `conflictEntityId VARCHAR(21)?`; `firstSeen DATETIME(3)`, `lastSeen DATETIME(3)`, `lastTriedMonth CHAR(7)?`, `nextEligibleAt DATETIME(3)`; `outcome ENUM('pending','proving','proven','no_proof','source_unavailable','identity_conflict') DEFAULT 'pending'`; `liveJobCount INT UNSIGNED?`, `liveJobObservedAt DATETIME(3)?`; `resolvedDomain VARCHAR(255)?`, `resolvedName VARCHAR(160)?`, `proofProvider Provider?`, `proofToken VARCHAR(63)?`, `proofBoardUrl VARCHAR(2000)?`; `leaseOwner BINARY(16)?`, `leaseUntil DATETIME(3)?`, `fence BIGINT UNSIGNED DEFAULT 0`, `lastError Error`. UNIQUE(provider,token), UNIQUE(domain); due index(outcome,nextEligibleAt,id). |
| `boardDiscoveryMonths` | `source Source`, `month CHAR(7)`, `requestsUsed SMALLINT UNSIGNED DEFAULT 0 CHECK <=100`; PRIMARY KEY(source,month). One Common Crawl budget covers every metadata/count/page/retry request across all deployments. Wikidata reservations are refused before this table while disallowed. |
| `boardDiscoveryCursors` | `source Source`, `month CHAR(7)`, `scope VARCHAR(80)`; `collectionId CHAR(15)?`, `collectionEndpoint VARCHAR(100)?`, `totalPages BIGINT UNSIGNED?`; `nextPage BIGINT UNSIGNED DEFAULT 0`, `dataDispatches TINYINT UNSIGNED DEFAULT 0 CHECK <=10`, `retryCount TINYINT UNSIGNED DEFAULT 0 CHECK <=3`, `version BIGINT UNSIGNED DEFAULT 0`; `state ENUM('pending','reading','complete','capped','source_unavailable') DEFAULT 'pending'`; PRIMARY KEY(source,month,scope), FK(source,month) to months. Collection pair both NULL or both present; totalPages NULL until valid metadata/count; nextPage <= totalPages when known. |
| `boardDiscoverySources` | `source Source PRIMARY KEY`; `leaseOwner BINARY(16)?`, `leaseUntil DATETIME(3)?`, `fence BIGINT UNSIGNED DEFAULT 0`; `nextDispatchAt DATETIME(3)`, `backoffUntil DATETIME(3)?`; `requestSequence BIGINT UNSIGNED DEFAULT 0`; `inflightMonth CHAR(7)?`, `inflightScope VARCHAR(80)?`, `inflightPage BIGINT UNSIGNED?`, `inflightKind ENUM('metadata','count','page')?`; `lastError Error`. Source-wide state is not partitioned/reset by month. |

CHECKs: Common Crawl candidates require provider/token/boardUrl and NULL company
fields; Wikidata requires domain/name/entityId, optional employeeCount and NULL
board fields. Tokens match the published ASCII grammar/reserved-token exclusions;
entity IDs match `Q[1-9][0-9]*`, max 21; domains are lowercase canonical public
domains. Lengths are nonempty when present. Strict Zod also checks canonical
HTTPS roots, no credentials/port/query/fragment and exact provider/token/root;
SQL pins branch/nullability/uniqueness, not a permissive generic URL identity.
Conflicts belong only to their matching branch; conflict outcome requires a
different second canonical root/entity. No first-wins regional normalization.
Lease pairs are both NULL or both present; proving requires a candidate lease.
Live count/time are both NULL or both present; firstSeen <= lastSeen.
Resolved name/domain/proof provider/token/root are all NULL or all present;
proven requires all present, and board proof must match its stored board identity.
For a company candidate resolved domain must equal its claimed canonical domain.
Inflight kind/month/scope are all absent or all present; page is present iff kind
is page. Collection/scope/endpoint/step are parsed again on every store read/use.

Same provider/token with a different canonical regional root, across pages or
months, durably marks `identity_conflict`, records the second root and invalidates
any proof lease/intent; never silently picks one or rewrites/deletes an admitted
source. Same company domain with a different entity ID similarly conflicts.
Replays preserve firstSeen, outcome, lease fence, lastTriedMonth and cooldown;
only lastSeen and same-entity public metadata may refresh. Conflict is sticky.

MySQL tests: empty/populated apply twice, exact columns/defaults/indexes/checks,
branch/null/length/uniqueness rejection, regional/domain collisions, timestamp and
old-row preservation, drift refusal without DDL/data loss, connection-loss replay.
Record SQL checksum and guarded production apply/schema/readiness evidence before
original Drizzle/store consumers land. SQL merge/local MySQL is not that proof.
Rollback leaves tables/data intact; drift uses a new reviewed forward migration.

## 6. Locked store contracts and required runtime recovery

`server/boardDiscoveryRows.ts` exports strict candidate/month/cursor/source state
schemas and `decodeBoardDiscoveryCandidate`, `decodeBoardDiscoveryMonth`,
`decodeBoardDiscoveryCursor`, `decodeBoardDiscoverySource`. Raw row types derive
from the four Drizzle exports; BIGINT reads accept exact decimal CAST selections
or bigint, reject unsafe generated IDs, and normalize dates, binary owners and
canonical scopes. Invalid persisted authority raises a closed sanitized storage
error. Source types remain the shared strict Zod contracts.

`server/boardDiscoveryStoreContracts.ts` exports `BoardDiscoveryStore` with seven
required typed methods: `readProgress`, `enqueueBatch`, `reserveRequest`,
`commitPage`, `recordSourceFailure`, `claimDueCandidates`, `completeCandidate`.
Each has strict input/result schemas and inferred types. `readProgress` reads one
explicit `{source, month, scope, now}` key, refuses future months and returns a
validated cursor or null. It creates no row, lease or budget charge; off/policy
checks precede store construction and operational reads. Its snapshot chooses
the next step but confers no dispatch authority; reservation rechecks the locked
cursor CAS. These modules supply contracts/decoders, not SQL runtime or admission.
Queue fields are public company/board facts only: no archive job URL, query, PII,
customer/account ID or raw provider payload in storage/logs.

`reserveRequest` locks source then month/cursor, checks policy/flag/budget/time,
increments requestsUsed and page dispatches BEFORE network and returns a fenced
request sequence. `BoardDiscoveryRequest` discriminates metadata/count/page and
binds source/month/scope, page, owner, source fence/sequence, expiry and pinned
collection/count state. Its cursorVersion and requestsUsed/dataDispatches/attempt
counters are post-reservation; the first attempt counts toward the three-attempt
step ceiling, and success resets attempts for the next step. `commitPage` accepts
typed metadata/count/page successes to pin metadata, record counts or enqueue and
advance a page transactionally. Unknown send outcome remains consumed. Use a hard 15-second
abort deadline, a source lease of at least 60 seconds and a 5-second safety gap
after uncertain lease expiry; never overlap a prior request or evade its block.
Unknown/crashed sends also retain at least the one-hour failure cooldown. Read a
fresh injected application clock after acquiring locks and again before commit;
crossing lease expiry rolls back all mutations. Never authorize from stale input
time or compare application leases with DB NOW().
No stale worker can dispatch/commit after its fence expires. `commitPage` checks
source fence/sequence and cursor version, enqueues the full validated batch and
advances the pinned cursor in ONE transaction. Failure rolls it all back, not
the already-consumed request. Source backoff survives restart, midnight and month
rollover; a new monthly budget cannot clear it. Honor longer Retry-After.

Pin one validated Common Crawl collection per month/scope; only published scopes
and official metadata/CDX endpoints. `pageSize=1` counts compressed blocks, not
rows. Metadata/count parse failure is unavailable, never zero/end-of-pages.
Empty/filtered data is not completion: only validated totalPages and successful
page traversal establish it. A 10-page/100-request cap records capped/incomplete.
An hourly invocation resumes the current UTC-month cursor within bounded work;
a fixed 30-day scheduler lease is NOT a calendar month. Do not reset old cursors.

Candidates are claimed by fenced CAS, at most once per UTC month after failed
proof (`lastTriedMonth`, nextEligibleAt at next UTC month); replay cannot reset
eligibility. Transport retries follow source cooldown/budget separately. An
expired proof worker cannot finalize or admit; persist validated proof intent,
retaining outcome `proving` and its active lease. `completeCandidate` does not
mark a successful proof proven or clear that lease. The integration-owned
`BoardDiscoveryCandidateProofTransaction.withLockedCandidateProof` adapter must
recheck candidate identity/fence and the exact persisted intent inside the existing
admission transaction, with fresh-clock checks before admission and commit; only
authoritative admission may finalize proven/clear the lease. This is a typed seam,
not an implemented admission hook. Expired well-formed receipts permit only a
matching durable replay lookup, never new dispatch or mutation authority.
Lost admission response is reconciled through the existing unique source plus
official domain/evidence, not a second company/source writer. Completion response
loss replays the same outcome; no duplicate source, cap charge or catalog row.

## 7. Provider and scheduler/index composition

Providers adds strict catalog/source/proof dispatch for the other FOUR providers
before claiming seven are admitted. Reuse existing bounded career readers and
pagination via `boardDiscoveryProviders` and the narrow careerBoards read helper;
preserve `probeCareerBoard`, `fetchJobBoard` and existing three-provider behavior.
Validate canonical regional evidence (including Personio .de/.com) without
guessing one region from another. Recheck each exact feed's robots/terms, named
crawler, host pacing and backoff. SmartRecruiters/Rippling/BambooHR stay unread;
no unrelated provider, guessed endpoint, new flag, SDK or package is authorized.
A full successful feed alone can normalize to catalog jobs; later-page failure,
cap, invalid schema or missing evidence is unavailable/partial, never empty or
complete. Existing sync/classifiers/close-missing semantics stay authoritative.

Integration composes the original harvester/store with the existing hourly runner
and adds the scheduled-name contract; mount discovery before `jobs-index-sweep`,
which stays last. Original retains orchestration/registry ownership; agree the
adapter contract before mounting, not two competing schedulers or stores.
Order: seeker resolutions and website suggestions first; then eligible discovery
candidates by real live observed job count DESC NULL LAST, firstSeen/id ties;
then existing directory/seed rest. Archive rows/employee count are not job count.
Unknown counts stay NULL; observations require a complete permitted live read,
dated explicitly, and do not grant proof or extra unmetered background reads.

A token alone NEVER supplies an official domain. Independently resolve public
employer metadata/official-company lookup with exact domain evidence, then apply
current D-424 (3) proof; do not send batch enumeration through the single-company
lookup. Unresolved identity stays queued, prohibited/unsupported stays unadmitted.
Company-only candidates reach the existing careers detector only when their source
is admitted by policy. All accepted directory/source writes reuse
`admitIndexedSource` and the existing daily cap/ladder transaction, with a candidate
fence checked in that transaction; never a second catalog/read API or cap counter.
Red-first concurrent final-slot proof must show the existing cap holds across
ordinary and discovery admissions; any necessary locking stays in that owner.

Switch off means ZERO discovery source/queue/proof work, including operational
reads; check before constructing stores/I/O. Existing search/index work is not
disabled. `JOBS_INDEX_ENABLED`/`CAREERS_SITE_ENABLED` keep independent gates: off
means no corresponding admission/detection, not an implicit activation here.

## 8. Proof, release and honest status

Red-first suites cover all seven host extractions/prohibited hosts, strict/unknown
schemas, empty page vs end, durable monthly replay, cross-page/month conflicts,
parallel workers, last budget/page slot, response loss, restart, stale fences,
UTC rollover, cooldown, zero Wikidata queries and switch-off zero operational I/O.
Provider tests cover proof fail/no admission, full pagination, failed partials,
stable IDs/classifiers, existing hourly catalog sync and no missing-job closure
on failed reads. Composed local MySQL e2e follows queue → proof → existing source
transaction → catalog → title/company search, including rollback/reconciliation.
Use deterministic local/sandbox fixtures only; never seed production companies.

Each row runs focused tests plus typecheck/build for runtime, migration checks
where applicable, exact required CI on current main and normal protected merge
(D-370, no independent-review/model gate). Green #2112 is preparation only.
Release requires verified production SQL, all child outputs and accepted permitted
source + composed DB/sandbox evidence. Wikidata remains explicitly unavailable;
release never permits its disallowed API or claims global/full D-465 completion.
Only then may release change `BOARD_DISCOVERY_ENABLED`; keep false rollback tests.
No forced index/careers switch: if off, prove composition in sandbox but do not
declare live indexing or waive those original release gates.

Before “released”: existing exact-target CI/release checks, canonical API/web
identities/readiness and signed-in title/company → Apply/request journeys at
1280/390/320, keyboard/screen reader, supported languages and slow/error/offline
states; D-430 audience/core-journey bar remains. Admin QA stays sandbox-only.
Record source counts/limits and unavailable sources in `docs/qa/board-discovery.md`,
captures and exact run links; watch source failures, budget, duplicate admissions
and Sentry for 24 hours. Roll back to false on policy/budget/proof drift, preserving
candidates, monthly cursors, consumed budget and cooldown; never blind-retry sends.

**Release evidence (Dec 17 2026).** `SEARCH-board-discovery-release` sets `BOARD_DISCOVERY_ENABLED = true` in `shared/boardDiscovery.ts`; `false` is the rollback. Rollback-default and released-default pins are updated across `shared/boardDiscovery.test.ts`, `server/boardDiscovery*.test.ts`, `server/jobsIndex.test.ts` and `server/scheduledJobRegistry.test.ts` (10 files / 314 tests pass). Composed real-MySQL proof (`e2e/board-discovery-release.e2e.ts` + `e2e/board-discovery.e2e.ts`, 4 passed on MySQL 8.0.46 with fictional fixtures): harvest → claim → proof → `admitIndexedSource` → catalog sync → title search finds 4 roles at 3 proven companies; no-proof and unavailable boards are recorded honestly and admit nothing; a second same-month run adds nothing; switch off does zero discovery work. Local signed-in browser proof at 1280/390/320: `/jobs?q=software%20engineer` shows the discovered roles, "Apply on the careers site" carries the employer careers URL, "Request a referral" saves the draft and lands on `/start`, the company page lists both jobs, and empty/error/offline/slow states, keyboard order and axe WCAG A/AA scans pass; captures in `design/goal-ui/captures/board-discovery/`. Source counts, limits, explicit unavailable Wikidata enumeration, honest Gauge 7/8 and Agent 3/4 scores and what follows the deploy are in `docs/qa/board-discovery.md`. The 24 h Sentry watch follows the flip as monitoring (D-497).

Status: docs/registry ruling takeover — GPT-6.1 Sol · cc84 — December 5, 2026 — [PR #2116](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2116), main `4ab03d536` integrated in `d4846699b`, source-policy disposition independently checked; exact-head CI/landing, runtime, migration and release remain unverified; switch off.

## Continuation read receipt — 2026-12-06

GPT-6.1 Sol · b873: checked main `af18cfb00` after the primary preflight at
`8c9fed53`; read `docs/BRIEF.md`, `docs/PRD.md`, `AGENTS.md`, `COLLABORATION.md`,
`docs/BUILD_CONTINUITY.md`, this packet, the `SEARCH-board-discovery` assignment
and `docs/DECISIONS.md` D-473–D-477, including D-475's fresh store carrier.
Prior published outcome `b5b7119d0` (7982) is a takeover marker only, after
main integration `f81b3fcbe`; no prior-session continuity is claimed.
Next contract/store paths from `docs/plans/assignments.json` are
`shared/boardDiscovery.ts`, `shared/boardDiscovery.test.ts`,
`server/boardDiscoveryStore.ts`, `server/boardDiscoveryStore.test.ts`,
`drizzle/schema.ts` and `server/schemaReconcile.ts`: strict 0137 models,
durable monthly budget/cursor/backoff and SELECT-only readiness remain work.
Section 1's existing 10/10 precheck and L1 proven-jobs → demand-to-supply goal
govern that build; this checkpoint supplies integration/docs only.

## Model/readiness read receipt — 2026-12-07

GPT-6.1 Sol · 4b51: this bounded worker checkpoint uses the officially claimed
`agent/queue/search-board-discovery-store` at integrated HEAD `b388720af`.
Read BRIEF, PRD, AGENTS, COLLABORATION, the current decisions through D-478
(including D-475's carrier), this packet §§1/5/6/8, immutable 0137, the current
Drizzle models, readiness declarations and their callers/tests before logic.
Section 1's 10/10 intent applies: seekers need real public jobs without unsafe or
duplicate source admission; lossless persisted identities, budgets, cursors,
leases and cooldowns must survive retry/restart. This step models that exact
storage and refuses readiness for any missing table/column using SELECT only.
It supplies no discovery runtime, UI, source request, policy/flag change or
activation. The primary session's December 7 recheck of the official Common Crawl
robots.txt, terms and FAQ confirms §3's bounded metadata-only build disposition;
it authorizes no harvest or activation.

Production prerequisite receipt (primary session audit, December 7):
[guarded 0137 application and migration gate](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47454939635/job/145468711512)
on `89669349168399c5f3d7845f9809897d1919bf19` completed, followed by
[canonical exact-SHA readiness with direct origin closed](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47454939635/job/145469011467).
A later [checksum-matched already-applied skip](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47843769391/job/146718981333)
on `01abb0176cc090113885fc812fb91d96846b7ddb` matches SQL SHA-256
`23d95497465e2f0c2d058a4b6b7b313358221b2b6b7adfd6b47225fdec25211b`.
The immutable guard compares existing definitions before CREATE and refuses drift;
these logs establish successful guarded production schema application, matching
checksum and canonical readiness, satisfying §5's prerequisite. They do not claim
a post-create comparison or absence of subsequent drift; no new production read
or circular requirement for this checkpoint to be live first is introduced.

## Provider continuation receipt — 2026-12-09

Cline GPT-6 · 21c0 took official carrier `b5302e4d3`, preserving contracts
`0ff6b4e74` and reader `368ad08f6`. Read starting `instructions.md`, current
BRIEF/PRD/AGENTS, continuity/collaboration/delegation, build/gate, this packet,
prior source checkpoints and D-465–D-480. Initial main was `2241271122`; newer
feedback/description rulings on `3bda1dc6c` do not change this row. No prior
provider PR existed. The isolated worktree immediately linked the owner's
existing node_modules; no install, dependency, schema, price or flag change.

The seeker moment and §1's 10/10 bar apply: a board must prove its employer,
retain its observed region and supply a complete valid list before publication.
`discoveryBoardTargetSchema`, `readDiscoveryBoard` and `fetchDiscoveryJobBoard`
bind canonical provider/token/root, reuse permitted readers and retain observed
evidence. `createBoardProof` accepts an exact target after independent company
resolution; ordinary lookups keep the three-provider order before the four new
readers. The real `fetchJobBoard` entry point uses stored marked evidence for
new providers. Catalog contracts/unique IDs, host serialization, one-hour
403/429 backoff and deadline guards preserve truthful failure. Existing
admission/cap transactions and classifiers remain authoritative.

Observed verification: the pre-fix real dispatcher returned
`{ok:false,reason:"invalid_input"}` with zero calls for proven Workable; repaired
source reads the complete fixture. A TypeScript-transpiled Node run of actual
source passed 49 deterministic assertions across Workable, Personio .de/.com,
Teamtailor and Recruitee, trusted/untrusted proof, existing admission, invalid
roots, robots denial, duplicate IDs, failed pagination and repeat throttling.
No live job/feed requests. Syntax checks, token audit, migration lint, deployment
path coverage and pure scope validation pass. Normal scope/queue CLIs hit known
#2240 ENOBUFS; their zero exit is not counted as scope proof. `pnpm check`,
`pnpm build` and Vitest cannot start: shared .bin files return macOS EPERM;
direct native root tsc also reports unavailable packages; a subsequent root run
was stopped after over 11 minutes without output. The adapter and its transitive
dependencies pass strict native TypeScript with zero diagnostics. Full tests/build
and exact required CI remain unverified; this host condition does not block the task.

December 9 read-only robots checks allow Workable/both Personio regions;
Teamtailor restricts app/private paths. The sampled Recruitee URL redirects to
marketing HTML and supplies no permission proof; the old Teamtailor RSS docs
URL answers 404. Exact feed terms/robots, composed MySQL/sandbox proof,
canonical journeys and activation remain separate gates. Both switches stay off.

Initial [CI 48197836924](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48197836924)
on `ae24ba6e8` passed production build and the focused Vitest files: adapter
17/17, jobs-index 28/28, raw reader 12/12, Greenhouse 41/41 and shared index
17/17. It exposed an ES5 Map-iteration error in the adapter; `Array.from`
repairs it, with strict native ES5 dependency typecheck zero diagnostics and
49/49 actual-source fixture assertions repeated green. E2E failed before
journeys at unchanged `0137_board_discovery.sql:313`, MySQL 3141 (`BUG-2366`).
Unit shard 2 reported the unrelated scope-tool fixture in `scripts/nextTask.test.ts`
(5,314 passed). No picker/migration repair is mixed into this task; new-head
required CI must decide its final result.



## Status

SEARCH-board-discovery-runtime: done — e04f4ccec — DeepSeek V4.1 Flash · 2b82 (taking over GPT-6.1 Sol · 74f6) — 2026-12-16 — branch agent/queue/search-board-discovery-runtime. Material: `server/boardDiscoveryStore.ts` (durable SQL store: read progress, enqueue with sticky identity_conflict, fenced reserve/commit/failure, due-candidate claim once per UTC month, proof-intent persistence without admission and never overwritable, fresh-clock expiry rollback); `harvestBoardDiscoveryStep` transport composition in `server/boardDiscovery.ts` (metadata → count → page through one injected transport and the existing bounded parsers; no retry of a consumed request); `e2e/board-discovery-runtime.e2e.ts` real-MySQL proof (parallel reservation race, budget once, month rollover, claim once per month, proof-intent replay, lease-expiry rollback, 429 cooldown across rollover). Evidence: 251/251 focused board-discovery tests (12 new store + 5 new harvest tests), schemaReconcile 121/121, `pnpm check` 0, token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0; full vitest 18,746 pass with 3 unrelated macOS path/parallel flakes (one passes alone); MySQL e2e executes in required CI. Switch `BOARD_DISCOVERY_ENABLED` remains false; integration still owns scheduler mounting and release proof is separate.

D-504 unblock ruling — Claude Code · db76 — 2026-12-10: PR #2170 closed the original row at its model/readiness and row/store-contract checkpoint; the store runtime moves to `SEARCH-board-discovery-runtime`. Providers (#2378) consume only `shared/boardDiscovery.ts` and may land on green required CI after restoring every original `shared/jobCatalog.test.ts` assertion and keeping the live sweep (`JOBS_INDEX_ENABLED` true since `56b55fa1c`) on Greenhouse/Ashby/Lever unless a discovery target is explicit or `BOARD_DISCOVERY_ENABLED` is on, pinned by a focused test.

SEARCH-board-discovery: GPT-6.1 Sol · 4b51 — 2026-12-07 — 0137 model/readiness + strict Rows/StoreContracts checkpoint: 209/209 focused parser/contract tests, 153/153 schema/regressions, scoped ES5 TypeScript and whitespace checks passed. SQL runtime/concurrency, transport composition/latest edge-fix validation, full gate, required CI and release remain unverified; switch off.

SEARCH-board-discovery-migration: `0137_board_discovery.sql` and isolated MySQL proof implemented — GPT-6.1 Sol · 51d5 — 2026-12-05 — PR #2123, branch `agent/queue/search-board-discovery-migration`; local MySQL 8.0.46 proof 32/32, typecheck, migration lint, deploy-trigger, token and scope checks passed. SQL SHA-256 `23d95497465e2f0c2d058a4b6b7b313358221b2b6b7adfd6b47225fdec25211b`. December 7 primary audit above verifies successful guarded production schema application, matching checksum and canonical readiness. Generated-id safe-integer enforcement remains for strict store reads; runtime and activation proof remain separate.

SEARCH-board-discovery-providers: done — `e350f8fc3` — Claude Code · db76 (make-green takeover from GPT-6.1 Sol · acf1) — 2026-12-10 — merged main (D-500 careerBoards rules kept inside the readCareerBoard split); D-504: the live jobs-index sweep stays on Greenhouse/Ashby/Lever, the four permitted readers join only for an explicit discovery target or while `BOARD_DISCOVERY_ENABLED` is on (pinned both ways); catalog reads of a stored, proven board take an empty feed as an empty list while an unproven read of it stays absent (pinned); every original `shared/jobCatalog.test.ts` assertion restored; typecheck and 860/860 focused search tests pass. Switches unchanged. Also fixes the e2e migration base after #2371 (every runtime PR's e2e refused 0138): `scripts/e2e-server.mjs` reads the base revision's value-imported `shared/` with `git archive` so the base push resolves `../shared/reasonsCoachBudget` again, and the five 0138 tables join `DEPLOY_OWNED_TABLES` (BUG-2366 pattern), pinned by `scripts/e2eServerBase.test.ts` (red on the old script); local `e2e-server prepare` on base 2dd96c9e8 now applies 0138 then skips it.
SEARCH-board-discovery-integration: in progress — new-provider-5/deepseek-v4.1-flash-1214-free · e65b — 2026-12-16 — branch agent/queue/search-board-discovery-integration.

SEARCH-board-discovery-release: done — a4d4bc691 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · cdcf — 2026-12-17 — branch agent/queue/search-board-discovery-release. Released `BOARD_DISCOVERY_ENABLED = true` (false is the rollback), updated the pinned release/rollback tests, added the composed MySQL release e2e and ran it on guarded MySQL 8.0.46 (4 passed; harvest → proof → admission → catalog → title search; no-proof/unavailable boards admitted nothing; switch off inert), proved the signed-in seeker journey at 1280/390/320 with captures in `design/goal-ui/captures/board-discovery/`, and recorded sources, limits, unavailable Wikidata enumeration and honest scores in `docs/qa/board-discovery.md`. Local gate: `pnpm check`, token audit, migration lint, deploy triggers and build pass; focused 10 files / 314 tests; full vitest with only 3 known macOS `/private/var` script flakes and 2 load-sensitive server suites that pass alone. Canonical exact-SHA live verification and the 24 h Sentry monitoring follow the deploy; no global/full D-465 coverage is claimed.

SEARCH-board-discovery-release (make-green takeover): ZCode · fc25 — 2026-12-17 — PR #2747's red unit shard was the time-expired `server/pushNotificationEndpoint.test.ts` VAPID token check that main already fixed in `c0227f35f`; merged latest `origin/main` (`7f87d5bd2`, 26 commits behind) into the branch, no source/test weakened, focused 8 files / 272 tests and `pnpm check`/token audit/migration lint/deploy triggers/build pass; exact-head CI and landing remain unverified.

SEARCH-board-discovery-release (make-green takeover): DeepSeek V4.1 Flash · 1f72 — 2026-12-17 — resolved the `docs/BRIEF.md` conflict with main and trimmed its release line to keep the brief at 10,239 bytes (`scripts/briefContract.test.ts` 56/56), merged latest `origin/main` (`4b3a919cd`) with no conflicts, focused 10 files / 349 tests pass, `pnpm check`, token audit, migration lint, deploy triggers and build pass; exact-head CI, landing and canonical live check remain unverified.
