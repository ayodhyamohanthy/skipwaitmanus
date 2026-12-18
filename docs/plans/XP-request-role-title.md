# XP-request-role-title: display the role without changing price or privacy

## 1. Goal, authority and current state

Base / loop L4: a referrer can identify the requested role immediately; the seeker sees the same title in My referrals and the conversation. Implements D-430 and the finding in [XP-first-experience](XP-first-experience.md), not a new product decision. This packet is implementation-ready; implementation, migration and live acceptance are not completed by writing it.

Binding rules: D-430 requires a complete first experience before any pitch; D-019(e) keeps name/files private until the employee accepts; D-034/D-047 charge only at first visibility; D-147 keeps employee declines charged. D-153 permits no invented title. D-370 retains protected PRs and green required CI, without an independent-review requirement. D-393 confines live mutation QA to demo accounts. Preserve D-400, D-414/D-415's own-employer guard, verified-email scope, blocks and the current login methods. No price, legal, money-rule or feature-switch change.

Source audit on main `90ac25c43d30401a17f08d9e3539780d22cbc2be`:

| Boundary | Current evidence |
|---|---|
| Private URL target | `server/db.ts:2035-2037` always writes `jobs.title = "Role from shared job link"` and the private description. |
| Other creators | `server/db.ts:2067-2123` copies a picked catalog title and snippet; `2126-2186` preserves an opportunity title plus the private description; `2189-2199` has a linkless company-request label/description. Every company request inserts its own job row at `2402`, with its supplied idempotency key on the request at `2403`. |
| Existing public-job reference | `server/db.ts:2018-2023` creates a referral to an existing job and does not set a company-request idempotency key; it must not make that public job private. |
| Private-job exclusion | `server/db.ts:1948-1949,1979-1986,2001-2007` and `server/privateReferralRoutes.ts:408-417` use exact title/description sentinels. A copied catalog snippet and the distinct linkless description are not those sentinels. Do not rely on a better-looking title as proof of visibility. |
| Money input | `server/db.ts:2118-2123,2181-2186,2230-2235` classifies the old job fields; `2421-2439` uses those fields/level for charging and stored cost. Replacing the sentinel title could change the quote. |
| Replay | `server/db.ts:2320-2323` serializes duplicate handling under the wallet lock. The authoritative duplicate check stays there. |
| Title metadata | `server/jobLinkPreview.ts:173-197` extracts from an already allowed/fetched page, bounds preview titles to 120 characters, and owns URL normalization, destination safety, cache and in-flight deduplication. Some reviewed links intentionally have no fetched title. |
| Readers | `server/db.ts:2013-2015,2710-2716,2790-2799,3161-3184,3994-4009` project `jobs.title`; the list/detail clients already render `title` or `jobTitle`. Other existing title projections include consented impact/thank-you output, admin support/approval and the intentional BYOR token landing. |
| Review email | `server/db.ts:2555-2578` prepares eligible recipients, not a title. `server/referralReviewDispatch.ts:13-19,34-39`, `server/reviewDeliveryRetry.ts:40-48,127` and `server/poolReviewEmail.ts:37-48,136` pass company/link only. `server/referrerReviewEmail.ts:4-18` currently contains no role line. |

The reported Live QA run `46585235290` is prior evidence recorded in the parent packet, not a new run or a screenshot inspected by this architect.

## 2. Technical rulings (decided under D-200; changeable)

### 2.1 Separate display metadata, privacy and billing

Add exactly two columns to `jobs` through the migration child:

- `referralRoleTitle VARCHAR(180) NULL`: a bounded server-owned presentation snapshot, never a pricing, routing, identity, deduplication or job-function input.
- `isPrivateReferral BOOLEAN NOT NULL DEFAULT FALSE`: explicit visibility for synthetic company-request targets, independent of their title and description.

Keep `jobs.title`, `description`, URL and all existing classifier/quote/spend inputs byte-identical to their current creator's values. Do not change `resolveAskJobContext`'s quote semantics to obtain the display title. Every `createCompanyReferralRequest` job insert sets `isPrivateReferral=true`, including catalog, opportunity and linkless requests. A normal published job keeps false, including when the legacy existing-job referral creator references it.

Extend the existing private-job predicate to reject explicit private rows **or either old sentinel**, and include the linkless private-description variant. Use one small server-side predicate shared by the DB list/saved-role guard and REST defense-in-depth; avoid importing the large DB module merely for a route predicate. Keep the existing exported DB helper compatible for callers/tests. tRPC, sitemap and search adapters that use `listJobs` inherit the same exclusion. Public responses omit both new internal columns; their public job shape and genuine published results stay unchanged. A private target can never be saved as a public role; old saved private targets are not listed.

### 2.2 Title source and trust

Use the authoritative selected catalog title first for a catalog request. Preserve an employee opportunity's existing authoritative role title on its separate path. For an ordinary pasted job link, use `previewJobLink`'s roleTitle only when its normalized canonical URL and successfully resolved company agree with this request's validated target/company. A preview is metadata, never authority to route to another employer or change the accepted price. Ignore client-supplied title/HTML and any preview for another URL/company. No extra crawler, provider, dependency, AI inference or guessed title from a URL slug.

Normalize string metadata with bounded work: trim/collapse whitespace, remove control characters and markup, bound the raw input before cleanup, cap the snapshot at 180 characters without splitting a surrogate pair, and treat blank as absent. The preview's existing 120-character extraction cap stays intact; catalog/opportunity titles may use their existing 180-character bound. Never render raw HTML. A linkless request retains `Open referral request`; unknown titles retain the old placeholder. A metadata timeout/failure does not refuse an otherwise valid request: use that fallback and emit a scrubbed, countable failure reason, never the URL/title/email in logs or Sentry.

Resolve optional preview metadata outside wallet/request transactions using the existing preview/cache/safety boundary, with a bounded overall wait of at most five seconds for this optional enrichment. On timeout, do not start another fetch or disable destination checks. No optional preview fetch on quotes, GET readers, delivery/retry jobs, migration or historical backfill. A read-only same-user/same-key replay preflight may skip optional enrichment; it never authorizes a replay or replaces the locked duplicate/fingerprint check. A replay returns the original stored snapshot even if metadata changes; competing same-key creates still produce one request, job, debit and notification set. Leave the request fingerprint unchanged by derived display metadata.

Suggested small seams, not a new framework: `normalizeReferralRoleTitle(value)` in `shared/referralTitle.ts`; private visibility predicate in `server/privateReferralJob.ts`; optional source resolution/projection helpers in `server/referralTitle.ts`. Shared types derive from the existing contracts. No new request input field or endpoint is needed.

### 2.3 Read and notification cutover

For every existing authorized request-title projection, return `referralRoleTitle` when nonblank, otherwise the old `jobs.title`, under the **existing output key** (`title`, `jobTitle` or `roleTitle`). Apply in the query or one common mapper, not per-screen fallbacks that disagree. Keep the existing ownership, company, acceptance, first-look, sandbox, block and waiting/held predicates exactly in place. Include generic referral lists, queue enrichment, preview, seeker list, claimed/accepted detail, admin support/approval/list output, and already-consented thank-you/impact and BYOR views; do not introduce a new public disclosure or bypass token/consent checks.

Carry the same optional display title from `prepareReferrerReviewEmailNotifications` through initial dispatch, retry and pool delivery to `ReferrerReviewEmailInput`. Read it only after the existing recipient eligibility/sandbox refusals; preserve delivery keys, leases, caps, preferences and grant checks. Add one optional role line in text and HTML bodies, escaping HTML metacharacters. Keep it out of email subjects, URLs, Slack, audit/error metadata and provider idempotency keys. Legacy missing-title inputs still send the existing valid message; no duplicate delivery or extra email. Sandbox QA still sends no real email: inspect the fake transport envelope in tests.

Clients continue to consume their existing title properties and render text, with no redesign or terminology rewrite. Fix only a demonstrated local truncation/wrapping defect necessary to make the actual title usable; preserve goal tokens and the current shell.

### 2.4 Existing rows and rollback

There is **no historical title backfill and no remote fetch of old job links**. Legacy null snapshots display their existing title, including the placeholder where the title was never stored; do not claim to have recovered it. The migration only backfills the explicit privacy bit from the unambiguous local witnesses described in its packet. It never rewrites old title/description/price, referral status, wallet, attachment, timestamp or fingerprint data.

Rollback keeps both additive columns and the monotonic privacy marks. Revert optional title production/projection if necessary, not the public-exclusion protection or private markers. A failing privacy check is a stop/repair condition, never permission to expose rows or fall back to an unfiltered listing.

## 3. Execution rows and migration order

1. New `XP-request-role-title-migration`: Tier 1, lane `xp-request-title-migration`, branch `agent/queue/xp-request-role-title-migration`, [packet](XP-request-role-title-migration.md). Migration SQL + isolated MySQL proof only; allocate the next free number at implementation, not in this architecture PR. Done only after the normal production migration runner records successful apply/checksum and readiness.
2. Existing `XP-request-role-title`: remains Tier 1 on `agent/queue/xp-request-role-title`, changes from architect to todo, points here and depends on the migration row. Owns models/readiness, producer/readers/notifications, privacy regressions and composed QA. It may build ahead on its own branch; **schema-dependent code cannot land or deploy until the production migration is verified**. This is not a new switch or a separate activation.

Insert the child immediately before the existing Base parent, retaining every existing row's relative order, branch, holder and unrelated fields. Both sync to D-430. Registering them creates no source claim, acceptance, migration reservation or completion of the product.

## 4. Exact implementation scope

- `@drizzle/schema.ts`, `@server/schemaReconcile.ts`, `@server/schemaReconcile.test.ts`, `@server/schemaDeployGuard.test.ts`: the two matching columns and readiness only; never runtime DDL/backfill as a substitute for the migration.
- `@shared/referralTitle.ts`, `@shared/referralTitle.test.ts`, `@server/referralTitle.ts`, `@server/referralTitle.test.ts`, `@server/privateReferralJob.ts`, `@server/privateReferralJob.test.ts`: bounded display and visibility helpers.
- `@server/db.ts`: only the audited creation, public/saved-job exclusion, eligible-review preparation and request display-title projections, plus `@server/privateReferralRoutes.ts`'s predicate/dependency contract. Existing money/classifier inputs and transitions are untouched.
- `@server/adminSupport.ts`, `@server/askInvites.ts`: their existing authorized title projections only.
- `@server/referralReviewDispatch.ts`, `@server/referrerReviewEmail.ts`, `@server/reviewDeliveryRetry.ts`, `@server/poolReviewEmail.ts`: optional role propagation/body escaping only; no Slack or delivery policy change.
- Existing behavioral tests `@server/askFromJob.test.ts`, `@server/jobExplorerRoutes.test.ts`, `@server/jobFunctionRoutes.test.ts`, `@server/askNoteProjection.test.ts`, `@server/privateReferralRoutes.integration.test.ts`, `@server/referrerOneClickReview.test.ts`, `@server/reviewDeliveryRetry.test.ts`, `@server/poolReviewEmail.test.ts`, `@server/askInviteRoutes.test.ts`; new `@server/db.referralTitle.test.ts`, `@server/referrerReviewEmail.test.ts` as needed for uncovered consumer-visible cases. CI recovery also owns `@server/savedRoleState.test.ts`, `@server/db.landedJourney.test.ts`, `@server/db.referralPassReopen.test.ts` and `@server/opportunityTargetUrl.test.ts`: adapt existing fixtures/source boundaries to the shared display SQL and privacy predicate, retaining their access, idempotency and money assertions.
- `@server/inMemoryDrizzle.testkit.ts`: generic scalar `COALESCE(NULLIF(TRIM(column), ''), fallback)` semantics for real email/reader fixtures; no hardcoded job field or altered eligibility. Obsolete column-identity assertions are removed, not pinned to the new implementation.
- Existing transaction fixtures `@server/db.askCostStored.test.ts`, `@server/db.askPinnedWork.test.ts`, `@server/db.askOutOfCredits.test.ts`, `@server/db.companyCap.test.ts`, `@server/db.openAskSlots.test.ts`, `@server/db.opportunityFirstLook.test.ts` and `@server/privateReferralRoutes.requestInboxLink.test.ts`: mock only optional external title resolution, retaining actual SQL projection, wallet, ownership and delivery assertions.
- Existing render tests for `MyRequests`, `MyCompanyInbox` and both conversation views; `@e2e/referral-title.e2e.ts`; `@design/goal-ui/captures/xp-request-role-title/` (fictional local/demo data only). Production credential handling stays inside the existing Live QA workflow; no workflow, account or secret changes.
- This packet, the migration packet, `@docs/plans/XP-first-experience.md`, `@docs/plans/assignments.json`; update `@AGENTS.md`'s concise system map only when the implementation changes it. The architecture PR also updates `@docs/DECISIONS.md` and `@docs/plans/ROADMAP-versions.md`.

Out: prices/plans, ledger/askCosts values, source classifications, money or auth rules, shared marketing/money/legal copy, global styles, other XP rows, source-board permissions, generic public-job editing, migrations already applied, manual production SQL, paid tools and any message in the owner's name. If another exact path is required, inspect and state it before editing; preserve concurrent work.

## 5. Build sequence

1. Read current main/decisions, prior packet/PR outcome and ownership; claim normally. Integrate the verified migration before landing. Recheck the source map: line numbers are evidence on the audited SHA, not stable edit addresses.
2. Write the behavioral regressions below against the current implementation before changing logic. Preserve existing money/privacy assertions; replace source-text-only assertions with observable behavior only if their implementation becomes obsolete, never weaken the contract.
3. Add the two model/readiness fields, the safe visibility predicate and title normalization. Cut over the company-request writer and every named read/notification consumer coherently. No new title is used in pricing, and no network access occurs in a DB lock.
4. Run the targeted suites, typecheck and runtime build, plus token/migration/deploy-trigger audits and the applicable full gate. Show actual failing/red-first and passing output, with branch/head, not assumed results.
5. Complete fictional local real-MySQL + browser proof; open a protected PR and turn on merge-commit auto-merge only once ready. Exact-head required CI and main CI must be green. D-370 adds no review wait.
6. After rollout, verify canonical expected web/API SHAs and readiness, dispatch the existing signed-in demo navigate/journeys runs, inspect the affected captures, and attach a sanitized text receipt. Titles in the feature test must be known (catalog or a controlled valid preview), not inferred from a live posting that may change. Preserve the sandbox and cleanup only what the run created.

## 6. Required behavioral proof

- **T1 sources/fallback:** catalog title wins over disagreeing preview; opportunity title survives; a matching fresh preview supplies a URL request; wrong URL/company, blank, unreachable and timeout use the existing fallback. Linkless requests remain `Open referral request`. Metadata calls are bounded and skipped for quotes/reads/known replay. Unicode, hostile HTML/control characters and oversized input render as bounded text.
- **T2 transaction/replay/money:** actual creator stores a snapshot and private bit on each URL/catalog/opportunity/linkless branch. Same-key retry and concurrent creates preserve one snapshot/job/request/debit/notice set. A different fingerprint still conflicts. Compare quoted/charged band, cost sources, stored askCosts, delivery/reconfirmation and refund behavior before/after title enrichment; changing only display metadata cannot change them.
- **T3 public isolation:** actual DB `listJobs`, REST `/api/jobs`, tRPC jobs, sitemap/search adapters and save/read-saved controls exclude explicit private rows with a real title and ordinary-looking description, both legacy sentinels, and linkless private rows. Verify genuine public rows remain searchable/saveable, even if a generic existing-job referral references them. Assert neither internal column enters a public job payload. Include a catalog-created private clone, not only a hand-built sentinel fixture.
- **T4 authorized consumers:** the same known title appears in queue, locked preview, claimed view, both accepted conversation sides and seeker list through the real projection path. Null legacy snapshots keep their old title. Cross-user, wrong company, blocked pair, first-look, waiting/held and document-before-acceptance controls still refuse or redact as before. Keep consent/token gates on impact/BYOR/admin reads.
- **T5 delivery:** a fake email transport sees the same escaped role in initial, retry and pool message bodies; no header/markup injection, name/file disclosure, title in telemetry, extra recipient, lease bypass or second send. Waiting, opted-out, passed, revoked, blocked and sandbox cases send nothing as before.
- **T6 composed proof:** the CI MySQL/browser journey sends a known-title request, opens the employee queue/preview, claims and accepts, checks both conversation sides and My referrals at 1280/390, then performs existing cleanup. Before accept, name/files stay locked. Test public isolation against that actual request target. Sandbox mail remains suppressed. Inspect captures for wrapping, clipping, usable controls and the displayed title; DOM-only proof does not certify layout.

Run the existing money/identity/privacy focused suites in addition to new title tests. CI journeys use the local-only E2E database guard and actual migration, never production credentials. [LOCAL_E2E_DATABASE](../LOCAL_E2E_DATABASE.md) supplies the existing local recipe.

## 7. Definition of done and handoff

The migration child has a production acceptance receipt; the coherent runtime PR has green exact-head required CI and a protected merge; canonical releases/readiness are verified; the affected demo journeys/captures pass; scrubbed title-resolution failures are observable. No open live-QA bug or 10/10-gap against this journey may be silently closed without a later passing run. Record time-to-request/decision where the existing harness measures it; this row alone does not certify the entire D-430 bar or authorize outreach.

### 7.1 10/10 precheck (D-437)

- **Seeker:** an official pasted job link supplies the verified role title before sending; the same title appears in My referrals and both conversation views. Unknown, mismatched, unavailable or timed-out metadata stays honestly labeled, including the existing placeholder; an offline retry creates no duplicate request.
- **Referrer:** the title is clear before deciding, while seeker identity and documents remain hidden until acceptance. Existing list, preview, accepted detail and email paths agree without changing access, routing, or delivery eligibility.
- **Every supported device, entry path and language:** the existing title fields remain readable on desktop and phone (1280/390), with no clipping and normal keyboard/screen-reader text exposure. Localized surrounding copy never translates or invents the employer's title.
- **Trust and failure states:** title enrichment cannot alter the target company, job classification, quote, charge or request fingerprint. Public search and saved-role paths exclude private request jobs even when their title looks ordinary. Preview failure uses bounded fallback behavior, with no URL, title or email in telemetry.
- **Proof before handoff:** red-first behavior tests cover source precedence, privacy, replay, pricing invariance, every authorized projection and email delivery; local MySQL/browser journeys and inspected 1280/390 captures pass; migration 0130 has production apply/checksum/readiness proof; exact-head CI and canonical live journeys pass.


Review checklist (not an independent-review gate): no title-driven pricing change; no private clone in public jobs or saved roles; no fetch under locks or on replay/read; all title consumers cut over; every email path escaped and idempotent; actual migration applied before runtime; no secrets/private screenshots or new dependencies; exact-head CI/live proof linked. Unknown historical titles remain honestly unknown.

Stop/report only a genuine unresolved owner/external prerequisite under D-407. New price/legal/login/settings/spending decisions remain the owner's. Local setup, missing acceptance or the unfinished migration are not global blocked reports: build ahead or use the picker's session-local avoid route as appropriate. Report the real outcome and continue under D-235.

## Recovery verification, December 2

Cline GPT-6 · b18d read current main `e0822aa93`, instructions, BRIEF/PRD/AGENTS,
continuity, collaboration, delegation, the queue and decisions through D-448.
The official claim is `96ec09a1d`. Preserve the existing implementation
`1d8f7a631` from PR #1955 rather than duplicate it; its off-queue carrier and
four failing CI tests were independently checked. The local reproduction was
4 failed / 84 passed. The repaired final focused run is 15 suites / 286 tests
passing, including consented-title fallback and the restored projection
assertion. Token audit, migration lint, deploy-trigger coverage, the 603-row
assignment validator, test-integrity and diff checks pass. Typecheck, runtime
build, isolated browser proof, exact-head CI and canonical acceptance are
separate pending checks until their actual results are recorded.

The existing D-437 precheck above remains the acceptance target. Gauge target:
intent 2 + win 2 + trust 2 + return 1 = 7/8 for identifying an existing request;
this work adds no return notification or promise. Agent target: read 2 + act 2
= 4/4 within existing signed-in access; unchanged public readers must exclude
private targets. These are design targets, not completed live evidence.

## Recovery verification, December 3

On 2026-12-03, GPT-6.1 Sol · 8f2f continued official takeover `d82d1738b` against main `2407974ec`, preserving the carrier history and merging main cleanly. The packet was checked through D-449. Commit `9f08e23b0` had already fixed the two sandbox preview-title failures. The remaining projection-contract failure was independently reproduced (1 failed / 54 passed); strengthened raw-selection, exact public-response and sandbox-isolation cases now pass (63 tests / 5 suites), and `pnpm check` passed. This recovery makes no new production edits or price, access or UI changes. Exact-head full CI and canonical acceptance remain pending; red live-light 4 forbids normal landing.

## Status

- XP-request-role-title: landed — Claude Code · 1a50 — 2026-12-03 — merged main `bdabd48e6` into the carrier as `0b6fc7254`; exact-head required CI passed, including e2e journeys (`e2e/referral-title.e2e.ts` at 1280 and 390), and PR #1984 merged as `465888991`. The earlier red on `54fc4fc9e` (run 46958766407: Send stayed `aria-disabled` at 390, so no request was posted) did not reproduce. Its runtime matched the green run of `d82d1738b` on `2407974ec` (main between them changed only the live-QA workflow, its scripts and one doc). Local real-MySQL runs passed both widths 15 times, including a 2-CPU limit, and the full 170-journey suite passed. Root cause not proven: treated as a timing flake. The failed run kept no trace because the upload step excludes the hidden `e2e/.results` folder (`include-hidden-files: false`). No code or test changed. Canonical release/readiness, live demo journeys and the 0130 production receipt remain unverified (§5 step 6, §7).
- XP-request-role-title — GPT-6.1 Sol · 8f2f — 2026-12-03 — [PR #1984](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1984): 5 focused suites/63 tests and typecheck passed; full CI/live acceptance pending.
- XP-request-role-title: takeover repair — Cline GPT-6 · b18d — 2026-12-02 — claim `96ec09a1d`, preserving c9cd's implementation `1d8f7a631` and PR #1955; repairing four reproduced CI fixture/source-contract failures on the official task carrier. Required CI and canonical runtime acceptance remain unverified.
- GPT-6.1 Sol · c9cd — 2026-12-02 — implementation `1d8f7a631` supplied 22 focused suites/385 tests, build and 2/2 local MySQL/browser journeys; PR #1955 exact-head CI failed. Migration PR #1860 production receipt is linked in the migration packet; no parent live acceptance claimed.

- GPT-6.1 Sol · a581 — 2026-12-01 — architecture packet and migration-first child specified on `agent/architect/xp-request-role-title` (claim `58ef5c3a0`); runtime, production migration and live acceptance unverified.
