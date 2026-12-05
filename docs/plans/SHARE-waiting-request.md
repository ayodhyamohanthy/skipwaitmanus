# SHARE-waiting-request: a seeker shares one request with their network

> Read `docs/BRIEF.md` first. This executable v1 packet registers work; it does not implement or activate sharing. Every child needs its own official picker claim.

| Field | Value |
|---|---|
| Parent / status | `SHARE-waiting-request`, shared §3b `ROADMAP`; each row records one Status line here |
| Source audit | Main `55f7eaab0b323752104822cae17e947865ec2f8a`, December 1, 2026; architect claim `1ddba9368`, Cline GPT-6 · 1d9a |
| Prior outcome | Re-sync PR #1870, head `5af49f88d`, merged; D-428–D-430 requirements survive this split. No sharing implementation was found. |
| Decisions | Through D-430; D-019(e), D-030/D-057/D-245, D-034/D-047, D-055, D-087/D-089, D-097, D-147, D-153/D-173/D-180, D-200/D-223, D-323, D-393, D-414/D-415, D-426–D-430 |
| Goal / loop | L2: a seeker's own network brings verified employees into the existing private referral flow |
| Tier / branches | Privacy/storage/API/UI/QA/release Tier 1; branches and exact owned files in §5 |
| Switch | Shared `REQUEST_SHARING_ENABLED = false`; no new environment variable, provider, dependency or secret |

## 1. Goal and binding owner text

A seeker with a sent request prepares an honest post and copies its link or opens their device's share sheet. The seeker decides whether and where to publish. An employee follows it, verifies their company's work email, then continues through normal private review. A share neither promises a referral nor changes queue order.

D-427: “the seeker's own post from the seeker's own account, never posted by SkipWait”; the link is “revocable” and “only verified employees of that company can act”. D-019(e): “Your name and resume stay private until they accept”. D-034: “An ask costs no credit until a referrer can see it”. D-055: “Referrers never pay and are never paid”. D-153: “promise only what works today”. No name/resume disclosure option is added in this first slice: company and a safe role label are the entire public projection.

D-430: “The Base and v1 `architect` rows get full packets now” and “every search ends in an action”. Founder pitching waits for its complete first-experience bar; seeker-owned sharing/building continues. The outreach checkpoint is 14 days after that bar passes. D-428 permits building before a paid prerequisite, never spending; this design uses existing MySQL/crypto/browser capabilities. D-370 requires exact green CI and protected merge-commit auto-merge without an independent-review or model gate; older template wording does not reinstate one.

## 2. Current behavior verified in source

Find named symbols before trusting these audit line numbers.

| Source | Verified boundary and consequence |
|---|---|
| `shared/askInvites.ts:16-37,59-73` | BYOR has a seven-day, one-time token/reservation and five-create weekly cap; its public view also includes function/location/work mode. Public sharing needs its own projection. |
| `server/askInvites.ts:155-186,255-294,307-374` | BYOR accepts only waiting requests; its claim reserves an employee then calls delivery. Reuse would exclude visible requests and alter routing. |
| `server/db.ts:3317-3351,3444-3476` | Existing delivery enforces reconfirmation, capacity, reservation and pair rules; enrollment receives oldest-first requests. Sharing never jumps this queue. |
| `server/db.ts:2776-2799,3668-3714`; `server/privateReferralRoutes.ts:1646-1699` | Normal preview/claim exclude waiting requests, first-look outsiders, other assignees and prior passes; routes apply block/privacy projection. Claim grants no document access. |
| `server/ownEmployerGuard.ts:45-52,59-95` | Canonical-person work-email/domain reads exist. Its creation replay exception cannot authorize public sharing of an old own-employer request. |
| `client/src/pages/MyRequests.tsx:88-112` | Request rows have Track, reconfirmation and BYOR; sharing adds a secondary action and preserves them. |
| `client/src/pages/explore/AskDrawer.tsx:124-128,164-172`; `useAskComposer.tsx:731-733` | Sent state tracks the returned request ID; Track stays the black commit. Sharing never constructs another request. |
| `client/src/pages/AskInviteLink.tsx:63-91,142-175` | Work-email and in-session step-up patterns exist; do not copy its actionless claimed-success state. |
| `shared/telemetryScrub.ts:33-48`; `client/src/lib/clarity.ts:8-18` | New token routes and nested sign-in returns need scrub/exclusion coverage before release. |
| `functions/_middleware.ts:22-100`; `client/src/App.tsx:138` | Add landing to both router and edge route/security lists; runtime meta alone is insufficient. |

This source audit establishes no new live journey or funnel uplift.

## 3. Target contracts (technical choices under D-200)

### 3.1 Publication and safe facts

Use `/request-share/:token`, separate from BYOR. Only the request's canonical owner may create/read metadata/revoke; use existing person resolution, never client IDs or identity merging. Creation requires an existing pending request, waiting or visible. Refuse suspension, historic own-employer requests, private referrals or missing authoritative company identity. No allowance or notification moves.

Backend depends on `XP-request-role-title`'s title/private-job contract. Read its completed source: company name plus a trusted catalog/presentation role label, never `jobs.title` blindly, private-target URL, note, reasons, location, identity, files or sequential request ID. Without a trusted role label use `an open role`, never a URL guess. No editable public free text. Preview the exact public text before creating the link: `Anyone at {Company} who can refer me for {role}? I'm on SkipWait.`

**Unresolved storage eligibility boundary.** At `b1d332edf`, `createCompanyReferralRequest` in `server/db.ts` writes `isPrivateReferral: true` for every backing job. `XP-request-role-title.md` §2 explicitly requires this for catalog, opportunity, URL and linkless requests; `server/privateReferralJob.ts` excludes that bit and the exact legacy witnesses from public job discovery. In contrast, this section refuses private referrals and `requestSharePublicationSchema` requires `isPrivate: false` derived from the title/private-job authority (§3.5). `referralRequests` has no separate publication-privacy discriminator. Applying the job-directory predicate directly therefore excludes the normal company-request flow, including catalog requests. Required technical ruling: does the directory-only privacy marker permit a separately consented company/safe-role publication, and what authoritative evidence distinguishes an excluded private referral? Until that boundary is explicit, preserve the existing privacy predicates and sharing contracts; do not clear private bits, manufacture a false marker, or treat an always-denied flow as implemented. This holds the affected eligibility/storage implementation; the separate migration-before-landing requirement remains unchanged.

### 3.2 Lifetime, idempotency and limits

One active public token per request, valid for seven days; link expiry never expires the request. Revoke is idempotent and effective at the next authoritative read/action. A terminal/private/own-employer/suspended request is unavailable on every subsequent read even if its token row remains. A new link requires revoking/expiring the old one; sharing never closes a request or an existing BYOR reservation. Existing external posts and cached social previews cannot be erased; say so before publishing. Never put private facts in link previews.

Generate 32 random bytes, unpadded base64url (43 chars), store only SHA-256, return raw token/URL once in the create response, never a metadata/list read. No local/session storage of the token. Create receives a UUID operation ID: durable uniqueness binds retries to owner, request and generation. A committed retry returns `already_created` metadata without the raw URL; if the response was lost, explain revoke/create-new instead of minting another active link or storing plaintext for replay. A revoked/expired generation cannot be resurrected by its old operation ID. A second operation while active returns `link_active` without spending a cap slot. Race errors re-read and return the winner, never an unconditional retry insert.

Changeable abuse default: five new links per canonical person per rolling seven days (all statuses/rotations count). Lock a dedicated per-person quota row, then request, then share row; aliases/different requests/processes share that durable cap. Existing BYOR cap remains separate. No process-memory-only create limit. Public/resolve paths additionally use existing bounded per-IP abuse rails: 60/minute, maximum 5,000 entries, transient IP only; 429 includes Retry-After. Guessing malformed tokens reaches no store; rate/error paths reveal no token existence.

### 3.3 APIs and privacy

Contracts use strict shared Zod schemas, reject extra fields and parse DB/output values. All paths gate `REQUEST_SHARING_ENABLED` first: off gives 404 before identity/store/provider work; no UI or browser fetch. Same shared source governs client/server; release flips it only after QA. No changes to BYOR switches.

- `POST /api/company-referrals/:id/share-link` takes exactly `{operationId:UUID}`; owner, same-origin JSON guard. New success: 201 `{state:'created',url,expiresAt,companyName,roleTitle,text}`; replay: 200 `{state:'already_created',expiresAt}`. Missing/non-owned: neutral 404; ineligible: 409; cap: 429 `{error:'weekly_link_cap',nextSlotAt}`. No request creation/charge on any path.
- `GET /api/company-referrals/:id/share-link` returns owner-only `{state:'none'|'active'|'revoked'|'expired',expiresAt:ISO|null,canCreate:boolean}`; never token/hash/URL/other-person identity. UI derives no authorization from this hint.
- `POST /api/company-referrals/:id/share-link/revoke`, strict empty JSON, returns `{revoked:boolean}`. Missing/non-owned 404; repeating revoke succeeds without another effect.
- `GET /api/request-shares/:token`: either `{state:'open',companyName,roleTitle}` or neutral unavailable 404; no requester/assignee IDs, note, files, job URL, counts or eligibility facts. HTML/JSON carry `private, no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow, noarchive` on error too. Initial HTML has generic metadata; no token page in sitemap/prerender/service-worker runtime caches. Do not fetch external content from this route.
- `POST /api/request-shares/:token/resolve`, strict empty JSON and trusted JSON origin, needs current work-email-code proof and same-company verified account. A token is never that proof. Signed-out: 401; step-up needed: 403 existing `work_email_code_required`; other-company: generic `not_available` with ordinary `/referrer` setup action, no target/request data. A valid same-company result is one of `{state:'review',nextHref:'/queue?request=<id>'}`, `{state:'waiting'}`, `{state:'awaiting_reconfirm'}`, `{state:'held'}`, `{state:'not_available'}`. Only this authenticated, fully authorized response may carry the existing local queue target; validate its exact numeric-path contract. Never put it in public landing JSON, prepared text or outbound share URL. The existing `/queue` selection code reads this private target and still rechecks inbox membership/preview. Replace the token page in local navigation when continuing.

Every public read repeats current request/private/own-employer/suspension/token checks. With a supplied session, resolve its identity and deny known blocked pairs and sandbox crossover; a failed identity/block read is 503, never anonymous fallback. Anonymous views contain only the explicitly published company/role, never a proof of private access. Create/resolve repeat owner canonical-company and suspension checks, pair-block denial, current request/first-look/assignment/pass and sandbox rules, and fresh token validity. Authorization-read failures deny with sanitized 503; reuse the authoritative strict block reader, not BYOR's fail-open convenience. Same-company does not mean entitled: preserve another employee's allocation/reservation and all native preview/claim guards. Revoke can remove the public pointer, never already-granted normal review rights. No new login method, DM or document grant.

### 3.4 Normal flow, never a second delivery path

Landing and resolve do not invoke delivery, spend, claim, accept, send messages or allocate. Work-email enrollment already invokes the bounded oldest-first handoff; existing delivery retry handles later availability. Resolve reads authoritative post-enrollment state: an accessible normal preview means `review`; unconfirmed old waiting request means `awaiting_reconfirm`; insufficient-funded held request means `held`; other waiting/capacity/reservation state means `waiting`. Never label one of those states delivered or reserved for the viewer. Repeated resolve is side-effect free apart from best-effort consented event occurrences, which may repeat. Before a native claim/accept, the existing handler rechecks every guard; do not add token authentication to native handlers. No bypass of poster first look, prior pass, allocation, BYOR, D-038 timers, reconfirmation or banded charging.

In `waiting`, say the request still waits and normal company delivery decides what becomes available; offer the existing company inbox, never an auto-refresh loop. In `held`/`awaiting_reconfirm`, tell the employee the seeker has a next step without exposing money amounts or a balance. Owner view links to existing Plans or reconfirmation only when the current request response says it is appropriate. Terminal/unavailable offers ordinary company search; wrong-company viewers get generic referrer setup. No dead-end success screen or promise of immediate delivery.

### 3.5 Minimal persistence and measurements

Contracts row locks this prospective DDL before SQL; no migration number is reserved here. Two new InnoDB tables, no changes to existing BYOR/ledger tables:

- `requestShareQuotas`: `canonicalPersonId INT PRIMARY KEY` FK to `canonicalPeople` RESTRICT, `createdAt DATETIME(3) NOT NULL`. Its row is the serializing lock, never a stored rolling balance. Owner resolution must supply an existing canonical person; missing/ambiguous identity is a retryable denial, never a fallback per-user quota.
- `requestShareLinks`: `id INT UNSIGNED AUTO_INCREMENT PK`; `requestId INT NOT NULL` FK to referrals RESTRICT; `canonicalPersonId INT NOT NULL` FK RESTRICT; `operationId CHAR(36) ASCII BINARY NOT NULL`; `tokenHash CHAR(64) ASCII BINARY NOT NULL UNIQUE`; `activeRequestKey VARCHAR(64) ASCII BINARY NULL UNIQUE` (`share:<requestId>` only while active); `state ENUM('active','revoked','expired') NOT NULL`; `createdAt,expiresAt DATETIME(3) NOT NULL`; `revokedAt DATETIME(3) NULL`. Unique `(canonicalPersonId,operationId)`; indexes `(canonicalPersonId,createdAt,id)`, `(requestId,id)`, `(state,expiresAt,id)`. Check expiry after creation and consistent active-key/state/revokedAt. No raw URL/token, share text, identity display, job URL, arbitrary metadata or document content.

No mutation path other than share management takes a quota/share lock. Public reads dynamically reject changed request state; no integration into payment/referral transition transactions is required. Resolve is a read decision, not a durable access grant. Under create's quota→request→share locks, expire a stale active generation before the cap/insert; rollback all writes on failure. Revoke takes request→share (never quota), avoiding a reverse lock path. Person merge is outside scope; aliases resolve existing canonical ownership, and an identity change cannot silently transfer a link/cap. Preserve restrictive FKs and fail safely pending normal operator handling.

Expired links are denied on every read without waiting for cleanup. Retain token hashes/operation receipts while the associated request exists; no deletion/backfill or new retention promise in this slice. The migration is additive, guarded/re-runnable, detects incompatible definitions and preserves existing rows on replay. Migration apply/checksum proof precedes any schema-dependent model, readiness or runtime landing. Rollback disables the shared switch and retains tables/receipts; no raw SQL repair.

#### Locked SHARE-contracts blueprint

The migration child uses these exact definitions, with guarded creation and
incompatible-definition refusal around them. No migration number or production
application is allocated by the contracts row. Existing parent IDs are signed
positive `INT`; the new link ID is positive unsigned `INT`. All dates represent
UTC with millisecond precision. Application boundaries require canonical lowercase
UUIDs and lowercase SHA-256 hex; SQL keys use binary ASCII comparison.

```sql
CREATE TABLE requestShareQuotas (
  canonicalPersonId INT NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (canonicalPersonId),
  CONSTRAINT requestShareQuotas_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestShareQuotas_person_ck CHECK (canonicalPersonId > 0)
) ENGINE=InnoDB;

CREATE TABLE requestShareLinks (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  requestId INT NOT NULL,
  canonicalPersonId INT NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  tokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  activeRequestKey VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  state ENUM('active','revoked','expired') NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  revokedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY requestShareLinks_tokenHash_uq (tokenHash),
  UNIQUE KEY requestShareLinks_activeRequest_uq (activeRequestKey),
  UNIQUE KEY requestShareLinks_operation_uq (canonicalPersonId, operationId),
  KEY requestShareLinks_person_created_idx (canonicalPersonId, createdAt, id),
  KEY requestShareLinks_request_idx (requestId, id),
  KEY requestShareLinks_expiry_idx (state, expiresAt, id),
  CONSTRAINT requestShareLinks_request_fk FOREIGN KEY (requestId)
    REFERENCES referralRequests (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestShareLinks_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestShareLinks_ids_ck
    CHECK (requestId > 0 AND canonicalPersonId > 0),
  CONSTRAINT requestShareLinks_expiry_ck
    CHECK (expiresAt = DATE_ADD(createdAt, INTERVAL 7 DAY)),
  CONSTRAINT requestShareLinks_lifecycle_ck CHECK (
    (state = 'active' AND activeRequestKey IS NOT NULL
      AND activeRequestKey = CONCAT('share:', requestId) AND revokedAt IS NULL)
    OR (state = 'revoked' AND activeRequestKey IS NULL
      AND revokedAt IS NOT NULL AND revokedAt >= createdAt)
    OR (state = 'expired' AND activeRequestKey IS NULL AND revokedAt IS NULL)
  )
) ENGINE=InnoDB;
```

The pure shared schemas lock this row shape and seven-day duration; they do not
prove uniqueness, foreign keys, locking, quota enforcement or authorization.
Those require the migration/storage children's real-MySQL and request guards.
`requestSharePublicationSchema` accepts a pending waiting/visible request only,
an explicit false private marker and a role witness tagged `catalog`,
`presentation` or `missing`; missing means `an open role`. A tag is not proof:
the storage row must derive it from the title/private-job authority, not a body.
Labels are 1–200 characters, trimmed, without markup, controls, format characters,
URLs or email addresses. Only canonical HTTPS skipwait.me share URLs and positive
signed-INT `/queue?request=<id>` targets validate; token output is canonical
43-character unpadded base64url. No public target contains a request ID.

Error payloads have a closed `error` code: `not_available`, `not_shareable`,
`link_active`, `invalid_input`, `sign_in_required`, `work_email_code_required`,
`temporarily_unavailable` or `rate_limited`; `weekly_link_cap` alone also carries
`nextSlotAt`. HTTP status and Retry-After remain the API row's contract above.
Activity DTOs carry only `action`, numeric share-row `resourceId` and `outcome`:
prepared/created, opened/opened, verified/verified, or continued with one of the
five resolve states. These are repeatable occurrences, never unique conversions.

#### SHARE-migration receipt (December 2, 2026)

`drizzle/deploy/0134_request_sharing.sql` is reserved for this child after checking
main `b8db2ac20`, all 101 open PRs and plan reservations. PR #1909 owns 0133 for
SEO; the prior unpublished 0133 sharing draft and dirty worktree are untouched.
SQL SHA-256: `76cfc691f88d97a46d6bee461b74219fd83d8edb438b8ff522d1c3bd868c2dab`.
Both complete target definitions are preflighted before either CREATE; drift
fails read-only with MySQL 3141 rather than altering existing definitions.
Rollback retains both tables/receipts and leaves sharing off. Production
application and guarded checksum receipt remain unverified; runtime children
must not land schema-dependent changes before that proof.

Precheck (D-437): all audiences/devices/languages and slow/offline paths keep
their existing behavior because this child adds storage only. Trust requires
hash-only receipts, restrictive parent FKs, independent active/hash/operation
uniqueness, exact seven-day/millisecond lifecycle checks, populated replay
preservation and refusal of partial/changed definitions without target writes.
Real MySQL tests provide this child's proof, not a signed-in feature journey,
canonical UI acceptance or a measured L2 gain.

Loop L2 events: `request_share.prepared`, `request_share.opened`, `request_share.verified`, `request_share.continued`; fixed-name client copy/native-share events require existing analytics consent. `prepared` means link preparation, never publication. Count opens/verified/continued as best-effort event occurrences, explicitly including retries and bots; never call them unique people, once-only conversions or a complete census. Existing operational activity rows carry only a closed action, numeric share-row resource ID and outcome, no actor ID or arbitrary metadata. Share-row ownership stays private in its dedicated store. No fingerprint, raw token/URL, text or identity enters analytics. Associate request outcomes through the share row and existing referral events only in count-only sandbox/admin analysis; this is association, never causality or public per-person metrics. No extra receipt table or dashboard/export build. Telemetry failure does not fail a referral action and produces only sanitized closed-code diagnostics; QA verifies both consent and this loss/repeat limitation.

## 4. Existing-flow UI contract

Follow `DESIGN.md` and native Goal buttons/dialogs; no redesign, new vendor component or automatic external post. In sent drawer and My Requests add secondary `Share this request` for server-eligible requests, preserving Track as the primary commit. Preview before creation; explain only company/role are public and deleting the link cannot erase external posts. Create on explicit `Create share link`, then show prepared text, Copy text/link and optional `navigator.share`. Do not call social APIs or open their pages automatically. Platform-labeled choices may copy the same content for the seeker to paste; never imply publication succeeded. Cancellation is neutral; clipboard failure offers selectable text. No identity toggle, auto-share or prechecked consent.

Owner metadata shows an active link after reload but never recovers its secret. Explain one-time display; revoke/create-new is explicit. Repeated clicks retain operation ID. Account change/sign-out clears the sheet/private query cache. Mutation retries never rotate silently. Revocation failure leaves status possibly active with safe retry, never false success. Loading, cap, unavailable, terminal, offline and response-loss states have plain next actions.

Landing uses React Query, `referrerSignInHref` and existing `GoalWorkEmailStepUp`; no password/social for employee actions. Preserve an allowlisted local return through sign-in; no token in external redirect, telemetry, title, persisted draft or caches. Exclude replay tracking on the token route and nested/encoded returns. Generic initial HTML, accessible company/role panel, one current commit, visible ink focus and 44px phone targets. `review` leads to `/queue` with an actual permitted decision; generic empty inbox is not a successful target handoff. Other states use §3.4. Capture every state at 1280/390 with long-label, keyboard, offline and 320px stress checks.

## 5. Runnable file-owned rows

Insert six children immediately before the retained parent at its existing v1 position in this order. All use this packet, row/epic `ROADMAP`, `syncedTo:D-430`, initial `todo`. Preserve unrelated objects/order and parent ID/branch/lane. Common docs: this packet and assignments status only. Dependencies express outputs; filenames alone create no gate. Keep other holders' changes on integration.

| Row / branch / tier | Output dependencies | Owned files and output |
|---|---|---|
| `SHARE-contracts` / `agent/queue/share-contracts` / 1 | none | `shared/requestSharing.ts`, `shared/requestSharing.test.ts`, `server/requestSharingContracts.test.ts`; strict API/persistence/state schemas, pure prepared text and off switch. No runtime. |
| `SHARE-migration` / `agent/queue/share-migration` / 1 | SHARE-contracts | `drizzle/deploy/*_request_sharing.sql` (allocate exact free number against main/open reservations before editing), `e2e/request-sharing-migration.e2e.ts`, `docs/KIT_V4_BUILD_PLAN.md` migration/status; additive SQL, real apply-twice/drift and production checksum/application proof. |
| `SHARE-storage` / `agent/queue/share-storage` / 1 | SHARE-migration, XP-request-role-title | `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/requestShareStore.ts`, `server/requestShareEligibility.ts`, their `.test.ts` peers, `e2e/request-sharing-store.e2e.ts`; canonical cap, hash-only lifecycle and safe projection. Existing identity/title/block helpers are read-only inputs. |
| `SHARE-api` / `agent/queue/share-api` / 1 | SHARE-storage | `server/requestSharing.ts`, `server/requestShareRoutes.ts`, their `.test.ts` peers, `server/_core/index.ts`, `shared/telemetryScrub.ts`, `shared/telemetryScrub.test.ts`, `server/referrerSessionGate.ts`, `server/referrerSessionGate.test.ts`, `AGENTS.md`, `docs/PRD.md`; owner/public/resolve routes, native work-code gate and safe observability. No delivery fork. |
| `SHARE-ui` / `agent/queue/share-ui` / 1 | SHARE-api | `client/src/components/requests/RequestShareSheet.tsx`, `requestSharingApi.ts` and their test peers in that folder; `client/src/pages/RequestShare.tsx`, `requestShare.test.tsx`, `MyRequests.tsx`, `myRequests.share.test.tsx`; `client/src/pages/explore/AskDrawer.tsx`, `useAskComposer.tsx`, `askDrawer.share.test.tsx`; `client/src/App.tsx`, `client/src/lib/clarity.ts`, `client/src/lib/clarity.test.ts`, `functions/_middleware.ts`, `scripts/seoRouteCoverage.test.ts`, `vite.config.ts`, `design/goal-ui/captures/request-sharing/`; mounted flow and token-page security/cache exclusion, still off. |
| `SHARE-qa` / `agent/queue/share-qa` / 1 | SHARE-ui | `e2e/request-sharing.e2e.ts`, `scripts/live-qa-request-sharing.mjs`, `.github/workflows/live-qa.yml`, `docs/qa/request-sharing.md`, `design/goal-ui/captures/request-sharing/`; local/MySQL and D-393 demo-only QA; no production activation/post. |
| Existing `SHARE-waiting-request` / `agent/queue/share-waiting-request` / 1 | SHARE-qa | `shared/requestSharing.ts` (switch only), `shared/requestSharing.test.ts` (release expectation), packet, assignments, `docs/plans/ROADMAP-versions.md`, `docs/PRD.md`, `docs/BRIEF.md`, `AGENTS.md`, `docs/BUGFREE_GATE.md`, `docs/qa/request-sharing.md`, captures folder; release and exact canonical/24h acceptance. |

Out of scope: prices/allowances/refunds/charging, legal pages, identity merging, login methods, ranking, posts/messages, arbitrary profile publication, old designs, employer approval claims, new dependencies/secrets/settings or paid capacity. This authoring PR creates no runtime, migration reservation, child branch or child claim.

## 6. Steps and red-first verification

Each row is one protected PR; install pinned dependencies in a fresh worktree. Re-read targets/current decisions before edits. Add behavioral tests, observe missing behavior fail, then implement; no skipped/loosened assertions, source-string wiring tests, placeholder handlers or runtime stubs.

1. **Contracts**: strict request/response unions, lifecycle types, cap/token/operation constants, persistence invariants and pure post formatter. `pnpm vitest run shared/requestSharing.test.ts server/requestSharingContracts.test.ts`; valid waiting/visible cases round-trip. Reject extra identity/text fields, markup/control characters, invalid UUID/date/URL, private-job source and impossible lifecycle. Commit `feat(sharing): lock private request-share contracts`.
2. **Migration**: allocate free SQL number, pin path/checksum here and plan §5. Real MySQL applies the actual guarded file twice, proves unique hash/active key/operation, FKs, binary collation and UTC checks; populated replay preserves rows, incompatible definitions fail. Production application/checksum precedes schema-dependent code. Commit `feat(sharing): add additive public-link storage`.
3. **Storage**: typed Drizzle/readiness and transaction/eligibility seams, no routes. `pnpm vitest run server/requestShareStore.test.ts server/requestShareEligibility.test.ts`; real MySQL tests same-request concurrent create, six different requests/person, aliases, rollback at each write, lost response/replay after rotation and exact time cutoffs. One active link and at most five new generations even across processes. Nonowner, private/own-employer, missing identity/source and suspension deny. Commit `feat(sharing): persist owner-bound revocable links`.
4. **API**: off-gated routes, code-session enforcement, origin guard, projections, rate rails and scrubbers. `pnpm vitest run server/requestSharing.test.ts server/requestShareRoutes.test.ts server/referrerSessionGate.test.ts shared/telemetryScrub.test.ts`. Raw-token/email/note/file/job-URL canaries never enter errors, spans/logs, metadata or responses except one create URL. Denial/error paths have security headers. Token GET/prefetch cannot create/consume/charge/notify/reserve. Mutations require owner/auth+origin. After revoke commits, subsequent resolution denies. Changed employer/private/closed state, two-way block/block-read failure, stale proof, wrong domain, self/alias, pass/first look/other allocation and sandbox crossover deny without effects. Commit `feat(sharing): expose guarded public-link navigation`.
5. **UI**: owner/sent/landing tests use real response contracts; actual before/after 1280/390 captures. Prove explicit create, retained operation, reload one-time-display explanation, revoke/recreate, cap/clipboard/cancel/offline recovery, account switching and malicious nested return. Public DOM/network excludes private fields/tracking including initial HTML/service-worker replay. Off means no action/fetch. Track/BYOR/reconfirm/composer controls stay functional. Commit `feat(sharing): connect sent requests to verified review`.
6. **QA**: real app/isolated MySQL via `docs/LOCAL_E2E_DATABASE.md`, then D-393 demo-only sandbox when source is deployed. Force sharing on only in isolated QA until release. Public landing → work-code session → inbox → native decision; documents locked until acceptance and after access revocation. Public reads/resolve move no ledger; normal delivery debits once under its existing key. Existing decline/withdraw amounts stay exact. Include waiting/held/reconfirm/capacity, competing employee/queue delivery, denials and cleanup. Commit `test(sharing): verify composed privacy and recovery journeys`.

Real MySQL: normal `node scripts/e2e-server.mjs prepare`, then `pnpm exec playwright test -c e2e/playwright.config.ts e2e/request-sharing-migration.e2e.ts e2e/request-sharing-store.e2e.ts e2e/request-sharing.e2e.ts` for current-step files. Existing BYOR, coverage-delivery, first-look, auth/login/privacy suites remain green. Runtime children run `pnpm check`, focused tests, `pnpm build` and BRIEF gate on the integrated candidate; green exact-head required CI is mandatory. Planning runs queue/preservation/doc checks, never invented product QA.

## 7. Release acceptance, rollback and recovery

- Parent stays `todo` until each child supplies actual evidence. Missing local MySQL/browser/packages have documented local solutions, not owner blocks. Migration proof precedes runtime landing. QA uses real clicks and images, not source screenshots or DOM counts alone.
- Before activation, composed scenarios pass at 1280/390 with readable screens and working next actions. Record search→sent under two minutes and work-email-code→first decision under two minutes against the full D-430 bar; sharing proof alone never certifies that global bar. Employer journeys remain required by the global launch owner, not a sharing-only employer build.
- Flip only the shared switch/release pin. Verify canonical web/API expected SHAs independently, readiness/active revision, public headers/cache exclusions, signed-out/nonowner/action denials and actual demo share→review plus owner revoke. No external post, real employee contact or real-money QA. Demo admin is QA-only, never production; retain the owner's own production-admin check if needed without publishing private data.
- Record exact runs/captures and 24 hours of scoped Sentry from the deployed identities. No open journey bug/10-of-10-gap, sensitive payload or money/identity regression. A push/build is not release proof; pitching stays held until all D-430 acceptance passes.
- Rollback disables the shared switch and retains schema/receipts. Native work and BYOR continue; copied share links return unavailable. No deletion/reassignment/refund or migration rollback. Exposure/money defect is P0: disable, preserve safe evidence and repair through normal gates.
- Lost create response: owner metadata explains one-time token; explicit revoke/new create. DB unavailable: 503, no false empty/closed/success; same-operation retry. Lost revoke response: repeat revoke. Mid-transaction error: full rollback. Missing block/identity/source evidence: safe denial and fixed-code diagnostics, never raw SQL/URL/token. Native delivery recovery stays in its existing reconciliation/outbox.

## 8. Review questions and owner-only boundary

Can a crawler/token-only caller mutate state? Is the public projection independent of the DB row? Can aliases evade quota or replay revive a revoked link? Can changed private/own-employer state leak? Is work-code proof checked here rather than only at a later inbox? Are first look/passes/blocks/BYOR/capacity/reconfirmation/charging unchanged? Are encoded sign-in returns/initial HTML/error spans safe? Do all error/terminal screens have working actions? Do actual MySQL races and sandbox ledger rows prove the assertions? Are unrelated queue objects/holders preserved?

Recommendation **9/10** for L2 reach under D-427, not a measured gain. Strongest downside: public posting reveals a seeker's search through their social account and outside copies cannot be revoked. Explicit preview, no auto-post, minimal facts and honest revocation text reduce surprise; adoption, verified-employee conversion and annoyance reports are needed before claiming 10/10. No new owner decision is requested. Prices/legal/founder-locked rules or unavoidable paid/secret/account actions remain owner-only. Report specific conflicts and hold only that action; continue default-off work. Missing screenshots or routine dependencies are not permission questions.

## Status

SHARE-waiting-request: packet/queue verified — Cline GPT-6 · 1d9a — 2026-12-01 — claim `1ddba9368`, prior re-sync #1870 preserved; 239 picker/brief tests pass, 547-row validator/order/540-unrelated-row preservation and isolated normal contracts BUILD pass; protected PR pending; runtime, migration, activation and live acceptance unimplemented/unverified.
SHARE-migration: in progress — GPT-6.1 Sol · 13ce — 2026-12-02 — draft PR #1928, head `b9b48ac96`; migration 0134 SHA `76cfc691`; MySQL 8.0.46 E2E 13/13, `pnpm check`, design-token, migration-lint, deploy-trigger and scope checks pass. Full local Vitest timed out at 1,800s with failures in unmodified suites; build/CI and production application/checksum remain pending/unverified.

SHARE-contracts: implemented — GPT-6.1 Sol · e707 — 2026-12-01 — `agent/queue/share-contracts`; strict public/owner/persistence schemas and locked DDL, 103 contract tests plus typecheck/build/guards pass; migration, runtime integration and feature release remain unverified/off.
SHARE-storage: blocked — ZCode GPT-6.1 Sol · ef4b — 2026-12-06 — source audit on `b1d332edf` confirms the §3.1 publication/private-job conflict; eligibility ruling required before implementation. Existing privacy/sharing suites pass 118 tests; storage, production migration proof and activation remain unverified/off.
