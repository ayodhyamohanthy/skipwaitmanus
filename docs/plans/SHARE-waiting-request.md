# SHARE-waiting-request: a seeker shares one request with their network

> Read `docs/BRIEF.md` first. This executable v1 packet registers work; it does not implement or activate sharing. Every child needs its own official picker claim.

| Field | Value |
|---|---|
| Parent / status | `SHARE-waiting-request`, shared §3b `ROADMAP`; each row records one Status line here |
| Source audit | Main `55f7eaab0b323752104822cae17e947865ec2f8a`, December 1, 2026; architect claim `1ddba9368`, Cline GPT-6 · 1d9a |
| Prior outcome | Re-sync PR #1870, head `5af49f88d`, merged; D-428–D-430 requirements survive this split. No sharing implementation was found. |
| Decisions | Original packet through D-430; December 7 SHARE-storage execution ruling checked through D-478 (§3.1.1); December 10 preview and publication-binding ruling D-507 (§3.1.3). D-019(e), D-030/D-057/D-245, D-034/D-047, D-055, D-087/D-089, D-097, D-147, D-153/D-173/D-180, D-200/D-223, D-323, D-393, D-414/D-415, D-426–D-430 remain binding. |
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

Use `/request-share/:token`, separate from BYOR. Only the request's canonical owner may create/read metadata/revoke; use existing person resolution, never client IDs or identity merging. Creation requires an existing pending native company request, waiting or visible, with the stored provenance in §3.1.1. Its private backing job stays excluded from public jobs and saved roles while the owner explicitly confirms only the dedicated company/safe-role projection. Refuse noncompany/custom private-job sources, ambiguous legacy provenance, suspension, historic own-employer requests, missing listed directory identity or any independently established confidentiality veto. Sharing never clears/backfills private bits, relaxes the private-job predicate or public indexes/saves, or reuses a whole job/request DTO. No allowance or notification moves.

Backend depends on `XP-request-role-title`'s title/private-job contract. After eligibility, extract only the directory company name and an independently proven exact catalog title or XP server-owned presentation snapshot tied to the validated request/company. XP clones use `presentation`; the request has no persisted `catalogJobId`, so a similar title/URL never proves a catalog source. Never fall back to raw `jobs.title`, private-target URL, note, reasons, location, identity, files or sequential request ID. Missing, generic (`Open referral request`), sentinel, unsafe or unproven role text becomes `an open role`; an unproven request itself is denied. No editable public free text. Preview the exact public text before creating the link: `Anyone at {Company} who can refer me for {role}? I'm on SkipWait.`

#### 3.1.1 December 7 execution ruling and required proof

Under D-200/D-427/D-430, independent unblock `GPT-6.1 Sol · 3e60`, architect
claim `eb422ff0c`, checks main `1de16ae7ea0a13b4161af8f8ec745b6ba21df70d`
and current entry docs/packet/source through D-478. Preserve the December 6
`ZCode GPT-6.1 Sol · ef4b` block in draft
[PR #2158](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2158), head
`1226c2c8b77a031c94117c8a13817cc7190a461a`, as dated prior evidence;
[CI 47556794446](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47556794446)
was green on that prior head, not on this docs ruling. Reconcile its unresolved
boundary paragraph with this ruling when integrating; do not import it as an
active block or claim its passing suites prove a storage implementation.

| Source on this baseline | Consequence |
|---|---|
| `XP-request-role-title.md` §2.1; `server/db.ts:2420-2421` | Every native company-request insert has a private synthetic job and a request idempotency key, including catalog/opportunity/URL/linkless branches. Job-directory privacy is independent of the owner-confirmed minimal share. |
| `drizzle/deploy/0130_referral_role_title.sql:29-39`; legacy existing-job creator | The migration already uses the exact request→job join and non-null request idempotency key as a company-request witness. A legacy existing-job referral lacks this witness; its public job stays public. |
| `server/privateReferralJob.ts`; `shared/requestSharing.ts:37-44,64,85`; `drizzle/schema.ts` `referralRequests` | The private predicate remains intact; contract step A replaces the former internal `isPrivate:false` requirement with strict `kind:'company_request'`, absent from POST/public DTOs. There is no separate durable publication-privacy discriminator or persisted request `catalogJobId`. |

**Required storage witness, before extracting any public fact:**

1. Read the requested referral through the exact
   `referralRequests.jobId = jobs.id` join. Require non-null
   `referralRequests.idempotencyKey` and the expected
   `jobs.isPrivateReferral = true` backing-job marker together; neither the bit,
   a legacy sentinel nor an attractive title alone proves native provenance.
2. Resolve `referralRequests.jobSeekerId` through the existing canonical-person
   authority; create must belong to the caller, and each public read/resolve
   must still bind the request to the link's canonical owner. Resolve stored
   `jobs.company` through the authoritative directory/domain relationships to
   one current listed company. No client company, guessed name or URL match
   replaces this chain.
3. Require current pending status, waiting/visible state and applicable token
   validity; recheck suspension, own-employer, strict two-way blocks and sandbox
   isolation under §3.3. Missing/inconsistent/legacy-ambiguous evidence denies;
   failed authorization reads return sanitized 503, never an anonymous fallback.
   No independent confidentiality-veto column was found: do not invent one or
   default a veto to false; any real independent veto encountered still denies.

The same storage builder must document its exact query, selected witnesses,
canonical/directory resolution and recheck boundaries and prove them with tests
before runtime implementation. First correct `requestSharePublicationSchema`
to replace internal `isPrivate:false` with strict server-derived
`kind:'company_request'`. Parse a fresh allowlisted company/role object only
after eligibility; the kind tag and a raw private-job parameter are never
eligibility shortcuts. POST still accepts exactly `{operationId}` and public
DTOs stay unchanged. This adds no privacy flag, column, migration or default.
Exact owner preview/consent, hash-only revocable links and dynamic rechecks
remain required; a share grants no review, delivery, claim, document access,
charge, notification or rank change.

The builder owes these contract/consumer and storage regressions, including
actual query results rather than only hand-built tagged projections:

| Case | Required result |
|---|---|
| Marked native catalog clone, pending waiting and visible | Complete witness permits only directory company/safe role; XP snapshot is `presentation`, never an inferred `catalog` tag. Backing job remains private. |
| Marked native opportunity request, pending waiting and visible | Same minimal projection from the validated request/company snapshot; first look, allocation and native review remain unchanged. |
| Marked native pasted-URL request, pending waiting and visible | Only its validated XP snapshot may supply the role; no URL/raw-title/notes fallback, new fetch or public job exposure. |
| Marked native linkless request, pending waiting and visible | Only company and a proven safe snapshot, otherwise `an open role`; generic `Open referral request` is treated as missing. |
| Public existing job or legacy existing-job referral | Unsupported without the complete native company-request witness above; public visibility/title never authorizes a share and the original public job remains unchanged. |
| Custom private job, sentinel-only row, missing key/join/marker, mismatched company or ambiguous legacy source | Deny even with a safe title or fabricated kind/source tag. No private bit is cleared/backfilled. |
| Eligible request with blank/missing/generic/sentinel/unsafe role, wrong-company or otherwise unproven role source | Use `missing` → `an open role`; cover markup, controls/format characters, URL/email and oversized labels. Never fall back to raw `jobs.title`. An independently proven exact catalog source alone may use `catalog`. |
| Cross-owner/alias mismatch, unresolved canonical identity, missing/unlisted directory, suspension, own employer, two-way block or sandbox crossover | Deny; failed identity/directory/block reads stay closed with sanitized 503. Alias cap/ownership checks remain canonical. |
| Revoke/expiry or later lifecycle, owner, source/company, marker, suspension, block or sandbox change | Every public read/resolve rechecks the stored chain and current guards; unavailable means no stale facts or private target. |
| Sharing off; sharing on in isolated QA | Off has no UI/fetch/store/identity effect. In QA, whole private jobs remain excluded from all public/search/sitemap/save paths; sharing itself never grants review or changes native delivery, claim, grants, ledger, notifications or rank. |

**Human:** at the sent-request moment the seeker wants reach without exposing
identity/files or pressuring an employee; the referrer wants to choose freely.
Social currency (Berger 2013) and autonomy (Ryan & Deci 2000), cited in
`docs/PSYCHOLOGY.md`, support exact preview and the user's choice to post; no
automatic publication or promise of a referral. The user should thank us even
after seeing the exact projection and what outside copies retain.

**10/10 precheck (D-437; target, not achieved):** every audience, including
visitors, seekers, referrers, employers/admins and agents, keeps the same access
ceiling on every device/entry path, in every country and supported language.
Prove readable exact preview and revocation at 1280/390/320 with long/Unicode
labels, keyboard and screen-reader controls; explicit loading, empty,
unavailable, error, slow-network and offline recovery must never imply
publication/revocation succeeded. Trust requires one-time link display,
response-loss recovery, honest outside-copy limits and no private fact in a
cache, error or public DTO. Contract/query and real-MySQL proof belongs to
SHARE-storage; API/UI/QA children still owe their composed signed-in journeys,
captures and canonical release proof. This docs ruling supplies none of that
runtime evidence or a measured L2 gain.

**Historical December 6 block:** PR #2158 recorded the backing-job/publication conflict on `b1d332edf`. The December 7 ruling in §3.1.1 resolves it without changing job privacy: only proven native company requests may publish the owner-confirmed company/safe-role projection. Runtime/query and MySQL proof remain required.

#### 3.1.2 SHARE-storage query and recheck specification (December 7, contract step A)

This is the narrow query contract for the later storage implementation, not an
executed query or a claim of real-MySQL coverage. Bind the requested ID; select
only the internal witnesses and potential safe facts below, never a whole job,
request or user DTO:

```sql
SELECT r.id AS requestId, r.jobId, r.jobSeekerId, r.idempotencyKey,
       r.status, r.createdAt, r.coverageVisibleAt, r.coverageHeldAt,
       j.id AS backingJobId, j.company AS companyDomain,
       j.isPrivateReferral, j.referralRoleTitle,
       u.id AS ownerUserId, p.id AS canonicalPersonId,
       u.suspended AS ownerSuspended, p.suspended AS personSuspended,
       c.id AS companyId, c.name AS companyName, c.status AS companyStatus
FROM referralRequests AS r
JOIN jobs AS j ON r.jobId = j.id
JOIN users AS u ON r.jobSeekerId = u.id
JOIN canonicalPeople AS p ON u.canonicalPersonId = p.id
JOIN companyDomains AS d ON d.domain = j.company
JOIN companies AS c ON d.companyId = c.id
WHERE r.id = ?
  AND r.idempotencyKey IS NOT NULL
  AND j.isPrivateReferral = TRUE
  AND r.status = 'pending'
  AND c.status = 'listed';
```

The exact domain equality is the existing stored-company relationship, not a
name, suffix or URL guess. Missing, ambiguous or inconsistent request/job,
canonical-person or listed-company evidence denies. Resolve the caller through
the existing canonical authority and require the same `p.id` for owner actions;
aliases share that owner and the quota row. Public reads/resolve additionally
require this request/person pair to match the hash-selected link's stored owner,
current active state and unexpired generation. Never substitute a user ID for a
missing canonical person or transfer a link after an ownership change.

Apply the existing suspension/alias, own-employer, strict two-way block and
sandbox guards before extracting facts. With a supplied session, failed identity
or strict block reads stay closed with sanitized 503, never anonymous fallback;
query/directory/guard-read failures likewise never become a missing-row success
or a publishable default. Derive waiting/visible and held/reconfirmation state
from the existing delivery authority. Recheck the chain and applicable guards
inside create's quota → request → share transaction and on every subsequent
public read/resolve; retain the existing first-look, allocation, reservation,
prior-pass, work-code and native preview/claim checks for private continuation.
No share query invokes delivery, charging, allocation, notification or a document
grant. Any independently established confidentiality veto still denies; this
step adds no veto flag or default.

Only after those checks build a fresh `kind:'company_request'` projection from
the directory name and the exact joined job's validated XP `referralRoleTitle`.
XP catalog clones, opportunity, pasted-URL and linkless snapshots are
`presentation`, never inferred `catalog`; that tag needs independently proven
exact catalog evidence. Missing, generic, sentinel, unsafe, wrong-company or
unproven role evidence becomes `missing` → `an open role` after request
eligibility. Neither raw `jobs.title` nor a URL supplies a fallback or prompts a
fetch. The strict schema continues to reject unsafe tagged labels and any raw
fields rather than silently stripping or sanitizing them. The source tags and
kind are contract values, not proof that this query or its guards ran; actual
query-result/source-matrix regressions remain future storage work.

**Original-publication and preview limitation:** the locked link rows retain
request/person/lifecycle receipts, not the original company/role projection or
a preview version. POST still carries only `{operationId}`, and owner metadata
contains no preview facts or consent receipt. Consequently this contract change
cannot prove which exact facts the owner previewed or bind a generation to its
original published facts if the request/company/role later changes. Re-reading
current facts alone does not supply that proof. Exact preview transport and
original-publication binding remain API/UI/storage integration acceptance work;
this step introduces no policy, column, DTO change or claimed consent mechanism.
The Human and 10/10 precheck in §3.1.1 remain unchanged and unachieved.
This limitation is resolved by D-507 (§3.1.3): a server preview route, a
versioned publication digest echoed on create and a separate additive
`requestSharePublications` table.

Local contract-step evidence on HEAD `f4c10a0ee` with main `636ccfc9` prepared
for merge: `pnpm vitest run shared/requestSharing.test.ts
server/requestSharingContracts.test.ts --maxWorkers=1` first failed with the
unchanged source (12 failed, 117 passed; exit 1), then passed after the one-line
kind correction (2 files, 129 passed; exit 0). Post-change `pnpm check` exited 0
in 189.908 seconds. Each command had a 900-second bound and none timed out.
These are local contract/typecheck results, not query, store or release proof.

#### 3.1.3 December 10 preview and publication-binding ruling (D-507)

Independent unblock `Claude Code · db76` (lock `agent/architect/share-storage-runtime`)
answers the SHARE-storage block by `Cline GPT-6 · fef1` (draft #2377, `1cddc7f8a`)
and the open question in [#2158 comment 7482803021](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2158#issuecomment-7482803021),
checked against main and decisions through D-506. The locked contract had no
server preview and kept no record of what a link published, while
`server/companyDirectoryAdmin.ts` `updateCompany` can rename a company or move a
secondary domain to another company. These contracts close that gap; they are
binding acceptance for the named rows, not an implementation.

1. **Preview route (SHARE-api).** `GET /api/company-referrals/:id/share-link/preview`,
   owner only, answers 200 `requestSharePreviewSchema`:
   `{companyName, roleTitle, text, publicationDigest}`, strict. It runs the same
   §3.1.2 chain and `prepareRequestShare` as create, under the same switch,
   owner, neutral 404, `not_shareable` 409, sanitized 503 and
   `private, no-store` rules as the metadata read. It creates nothing, takes no
   quota or share lock and uses no cap slot.
2. **Publication digest (SHARE-storage).** Lowercase hex SHA-256 of
   `JSON.stringify(["skipwait.request-share.publication.v1", companyId, companyName, roleSource, roleTitle])`,
   where `companyId` is the listed directory company the chain resolved,
   `companyName` and `roleTitle` are the prepared public facts and `roleSource`
   is `catalog`, `presentation` or `missing`. Only the server computes it; the
   client echoes it. A new version string is required for any change to the
   tuple. It is a dedicated receipt, never a reused operation UUID, token hash,
   request fingerprint, timestamp or activity row.
3. **Create (SHARE-storage contract, SHARE-api route).** The body becomes exactly
   `{operationId, publicationDigest}`; `publicationDigest` matches
   `^[a-f0-9]{64}$`. Inside quota → request → share, after the chain recheck,
   the server recomputes the digest. A mismatch answers 409
   `{error:'preview_changed'}` (new error code) with no link, publication row or
   cap slot. A replay of a committed `operationId` with the same digest stays
   `already_created`; with a different digest it is 400 `invalid_input` with no
   effect. The UI therefore mints a fresh `operationId` for each preview it shows
   and keeps it across retries of that preview.
4. **Binding table (SHARE-publication-migration).** Additive and separate, so
   0134 and its exact-column check stay untouched:

   ```sql
   CREATE TABLE requestSharePublications (
     linkId INT UNSIGNED NOT NULL,
     companyId INT NOT NULL,
     publicationDigest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
     createdAt DATETIME(3) NOT NULL,
     PRIMARY KEY (linkId),
     CONSTRAINT requestSharePublications_link_fk FOREIGN KEY (linkId)
       REFERENCES requestShareLinks (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
     CONSTRAINT requestSharePublications_ids_ck CHECK (companyId > 0),
     CONSTRAINT requestSharePublications_digest_ck CHECK (CHAR_LENGTH(publicationDigest) = 64)
   ) ENGINE=InnoDB;
   ```

   No FK to `companies`: no server path deletes a company today, and the schema
   cascades its domains if one ever does; an FK would turn that into a refusal.
   The stored id is a witness compared with the current chain, where a missing
   company already denies. Guarded creation,
   incompatible-definition refusal, apply-twice and populated replay follow the
   0134 pattern. The application validates lowercase hex at the boundary.
5. **Write and read (SHARE-storage).** The publication row is inserted in the
   same transaction as its link, by no other path; revoke and expiry never
   touch it; it is retained with its link. Every public read and resolve, after
   the full current chain and guards, requires the row and an equal current
   digest (which covers `companyId`); a missing row or any difference is the
   neutral unavailable 404, never stale or substituted facts.
6. **Owner metadata.** The `active` variant becomes
   `{state:'active', expiresAt, canCreate:false, publicationCurrent:boolean}`:
   `false` when the current projection's digest differs from the stored one.
   SHARE-ui then says the link stopped working because the company or role
   details changed, and offers revoke, then a new preview and create.
7. **QA (SHARE-qa).** Prove that a company rename or a secondary-domain move
   after publication closes the token page and shows `publicationCurrent:false`
   to the owner, that `preview_changed` takes no cap slot, and that the preview
   the owner saw is byte-for-byte the created post.

Strongest counter-argument: a harmless rename (a capital letter fixed) closes a
live link. Renames are rare and admin-only, the owner is told plainly, and
publishing a company name the owner never saw is worse. Storing the old text
instead was rejected: it would keep serving stale or retargeted facts and put
share text in storage, which §3.5 excludes. No price, money, login, legal,
identity, routing or switch change; sharing stays off.

#### December 8 API dependency recovery (D-373 (6))

Official `SHARE-api` claim `d77307463`, `GPT-6.1 Sol · d2e7`, inspected main
`27afc941d` and the actual [merged #2158](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2158)
head `60fc6f237`, merge `67f112bbb`. That PR's body explicitly preserves unfinished
eligibility queries, durable storage/models/readiness and real-MySQL runtime proof.
Current source contains the shared contracts and consumer tests, but neither
`server/requestShareStore.ts` nor `server/requestShareEligibility.ts`, no sharing
models/readiness and no service/routes. A merged contract correction is not the
existing API child's required runtime output.

Under `BUILD_CONTINUITY.md` checklist 13 / D-373 (6), only `SHARE-storage` moves
from its merged carrier to fresh `agent/queue/share-storage-runtime`, still `todo`.
Retain its ID, FIFO position, lane, owns and dependencies; preserve #2158 as history.
`SHARE-api` retains `agent/queue/share-api` and its existing output dependency.
Both packets were checked through D-480. This separate docs-only repair cannot
mark either runtime child done or hide the API behind another partial merge.

The exact-preview/original-publication-binding gap in §3.1.2 and
[#2158 comment 7482803021](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2158#issuecomment-7482803021)
remains an explicit technical integration requirement. No new field, schema,
UUID/hash/timestamp workaround or privacy waiver is authorized by this routing
repair. Keep all source/query, real-MySQL, composed journey, required-CI and
canonical release gates; sharing stays off. This records no runtime implementation,
new product decision, migration, post, money, identity or activation effect.

#### December 9 storage takeover: consent binding still requires a ruling

Official takeover `4d25880d8`, `Cline GPT-6 · fef1`, inspected main
`0cb3ad8206ef5347ade93098c515c6a88737ee27`, current instructions and decisions
through D-480, the December 7 publication ruling, merged #2158 and its
[unanswered technical question](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2158#issuecomment-7482803021).
The runtime carrier contains claim markers only; the completed contract correction
is retained. Neither storage/eligibility module, sharing models nor readiness
checks exist. This is the first task of this session; no prior same-session
implementation or release is claimed.

An executed Node 22 `--experimental-strip-types` probe imported the actual
`shared/requestSharing.ts` schemas without a transpiler or provider. Its strict
assertions established all of the following:

- The same pending native-request publication validates with `Example Labs` or
  `Other Labs`; `prepareRequestShare` returns different public text for each.
- Create accepts only `operationId` and rejects the original company label.
- Owner metadata rejects the prepared facts, so it cannot provide their exact
  server-owned preview through the locked response.
- An otherwise valid active generation parses, but adding either `companyName`
  or `publicationHash` to its receipt is rejected. Its retained keys are only
  `id`, `requestId`, `canonicalPersonId`, `operationId`, `tokenHash`,
  `activeRequestKey`, `state`, `createdAt`, `expiresAt` and `revokedAt`.

The probe exited 0 with `result: REPRODUCED`; this proves the contract gap,
not a working consent or storage implementation. The actual admin writer
`server/companyDirectoryAdmin.ts:updateCompany` can rename a company and
remove/reassign secondary domains. A fresh valid chain alone therefore cannot
establish that a generation still represents the company/role the owner approved.

Required technical disposition: preserve exact pre-create preview and deny a
changed original publication, then authorize a compatibility-safe preview
transport and durable generation/publication binding with its additive migration
prerequisite. Do not repurpose an operation UUID, token hash, request fingerprint,
timestamp or best-effort activity row as an undocumented consent receipt. Keep
0134 immutable and its existing evidence separate from any future migration.
No founder-only price, legal, login, identity or spending decision is requested.
The official blocked report carries this bounded integration question; it does
not substitute for an independent ruling or register a new prerequisite itself.

Human and 10/10 acceptance remain §3.1.1: an owner must recognize exactly what
will be public, and later reads must not silently replace that approval. This
handoff changes no public fields, APIs, schema, routing, money or activation;
`REQUEST_SHARING_ENABLED=false`. The shared dependencies remain symlinked, with
no install. Local Vitest execution returns `Operation not permitted`; that host
limitation is separate from the reproduced task contract gap and is not the
reason for the task-level report. Runtime, MySQL, required CI and live proof
remain unverified.

### 3.2 Lifetime, idempotency and limits

One active public token per request, valid for seven days; link expiry never expires the request. Revoke is idempotent and effective at the next authoritative read/action. A terminal/own-employer/suspended request, lost native provenance, unlisted company or independently established confidentiality veto makes every subsequent read unavailable even if its token row remains. The expected private backing-job bit is retained and is not itself a veto of the minimal share. A new link requires revoking/expiring the old one; sharing never closes a request or an existing BYOR reservation. Existing external posts and cached social previews cannot be erased; say so before publishing. Never put private facts in link previews.

Generate 32 random bytes, unpadded base64url (43 chars), store only SHA-256, return raw token/URL once in the create response, never a metadata/list read. No local/session storage of the token. Create receives a UUID operation ID: durable uniqueness binds retries to owner, request and generation. A committed retry returns `already_created` metadata without the raw URL; if the response was lost, explain revoke/create-new instead of minting another active link or storing plaintext for replay. A revoked/expired generation cannot be resurrected by its old operation ID. A second operation while active returns `link_active` without spending a cap slot. Race errors re-read and return the winner, never an unconditional retry insert.

Changeable abuse default: five new links per canonical person per rolling seven days (all statuses/rotations count). Lock a dedicated per-person quota row, then request, then share row; aliases/different requests/processes share that durable cap. Existing BYOR cap remains separate. No process-memory-only create limit. Public/resolve paths additionally use existing bounded per-IP abuse rails: 60/minute, maximum 5,000 entries, transient IP only; 429 includes Retry-After. Guessing malformed tokens reaches no store; rate/error paths reveal no token existence.

### 3.3 APIs and privacy

Contracts use strict shared Zod schemas, reject extra fields and parse DB/output values. All paths gate `REQUEST_SHARING_ENABLED` first: off gives 404 before identity/store/provider work; no UI or browser fetch. Same shared source governs client/server; release flips it only after QA. No changes to BYOR switches.

- `GET /api/company-referrals/:id/share-link/preview` (D-507, §3.1.3) returns the owner-only exact preview `{companyName,roleTitle,text,publicationDigest}`; it creates nothing and uses no cap slot.
- `POST /api/company-referrals/:id/share-link` takes exactly `{operationId:UUID,publicationDigest}` (D-507); owner, same-origin JSON guard. New success: 201 `{state:'created',url,expiresAt,companyName,roleTitle,text}`; replay: 200 `{state:'already_created',expiresAt}`. Missing/non-owned: neutral 404; ineligible: 409; changed since the preview: 409 `{error:'preview_changed'}` with no cap slot; cap: 429 `{error:'weekly_link_cap',nextSlotAt}`. No request creation/charge on any path.
- `GET /api/company-referrals/:id/share-link` returns owner-only `{state:'none'|'active'|'revoked'|'expired',expiresAt:ISO|null,canCreate:boolean}`, plus `publicationCurrent:boolean` on `active` (D-507); never token/hash/URL/other-person identity. UI derives no authorization from this hint.
- `POST /api/company-referrals/:id/share-link/revoke`, strict empty JSON, returns `{revoked:boolean}`. Missing/non-owned 404; repeating revoke succeeds without another effect.
- `GET /api/request-shares/:token`: either `{state:'open',companyName,roleTitle}` or neutral unavailable 404; no requester/assignee IDs, note, files, job URL, counts or eligibility facts. HTML/JSON carry `private, no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow, noarchive` on error too. Initial HTML has generic metadata; no token page in sitemap/prerender/service-worker runtime caches. Do not fetch external content from this route.
- `POST /api/request-shares/:token/resolve`, strict empty JSON and trusted JSON origin, needs current work-email-code proof and same-company verified account. A token is never that proof. Signed-out: 401; step-up needed: 403 existing `work_email_code_required`; other-company: generic `not_available` with ordinary `/referrer` setup action, no target/request data. A valid same-company result is one of `{state:'review',nextHref:'/queue?request=<id>'}`, `{state:'waiting'}`, `{state:'awaiting_reconfirm'}`, `{state:'held'}`, `{state:'not_available'}`. Only this authenticated, fully authorized response may carry the existing local queue target; validate its exact numeric-path contract. Never put it in public landing JSON, prepared text or outbound share URL. The existing `/queue` selection code reads this private target and still rechecks inbox membership/preview. Replace the token page in local navigation when continuing.

Every public read repeats the native request→private backing-job/canonical-owner/listed-company witness in §3.1.1 and current lifecycle, own-employer, suspension, token and any independent confidentiality-veto checks. With a supplied session, resolve its identity and deny known blocked pairs and sandbox crossover; a failed identity/block read is 503, never anonymous fallback. Anonymous views contain only the explicitly published company/role, never a proof of private access. Create/resolve repeat owner canonical-company and suspension checks, pair-block denial, current request/first-look/assignment/pass and sandbox rules, and fresh token validity. Authorization-read failures deny with sanitized 503; reuse the authoritative strict block reader, not BYOR's fail-open convenience. Same-company does not mean entitled: preserve another employee's allocation/reservation and all native preview/claim guards. Revoke can remove the public pointer, never already-granted normal review rights. No new login method, DM or document grant.

### 3.4 Normal flow, never a second delivery path

Landing and resolve do not invoke delivery, spend, claim, accept, send messages or allocate. Work-email enrollment already invokes the bounded oldest-first handoff; existing delivery retry handles later availability. Resolve reads authoritative post-enrollment state: an accessible normal preview means `review`; unconfirmed old waiting request means `awaiting_reconfirm`; insufficient-funded held request means `held`; other waiting/capacity/reservation state means `waiting`. Never label one of those states delivered or reserved for the viewer. Repeated resolve is side-effect free apart from best-effort consented event occurrences, which may repeat. Before a native claim/accept, the existing handler rechecks every guard; do not add token authentication to native handlers. No bypass of poster first look, prior pass, allocation, BYOR, D-038 timers, reconfirmation or banded charging.

In `waiting`, say the request still waits and normal company delivery decides what becomes available; offer the existing company inbox, never an auto-refresh loop. In `held`/`awaiting_reconfirm`, tell the employee the seeker has a next step without exposing money amounts or a balance. Owner view links to existing Plans or reconfirmation only when the current request response says it is appropriate. Terminal/unavailable offers ordinary company search; wrong-company viewers get generic referrer setup. No dead-end success screen or promise of immediate delivery.

### 3.5 Minimal persistence and measurements

Contracts row locks this prospective DDL before SQL; no migration number is reserved here. Two new InnoDB tables, no changes to existing BYOR/ledger tables:

- `requestShareQuotas`: `canonicalPersonId INT PRIMARY KEY` FK to `canonicalPeople` RESTRICT, `createdAt DATETIME(3) NOT NULL`. Its row is the serializing lock, never a stored rolling balance. Owner resolution must supply an existing canonical person; missing/ambiguous identity is a retryable denial, never a fallback per-user quota.
- `requestShareLinks`: `id INT UNSIGNED AUTO_INCREMENT PK`; `requestId INT NOT NULL` FK to referrals RESTRICT; `canonicalPersonId INT NOT NULL` FK RESTRICT; `operationId CHAR(36) ASCII BINARY NOT NULL`; `tokenHash CHAR(64) ASCII BINARY NOT NULL UNIQUE`; `activeRequestKey VARCHAR(64) ASCII BINARY NULL UNIQUE` (`share:<requestId>` only while active); `state ENUM('active','revoked','expired') NOT NULL`; `createdAt,expiresAt DATETIME(3) NOT NULL`; `revokedAt DATETIME(3) NULL`. Unique `(canonicalPersonId,operationId)`; indexes `(canonicalPersonId,createdAt,id)`, `(requestId,id)`, `(state,expiresAt,id)`. Check expiry after creation and consistent active-key/state/revokedAt. No raw URL/token, share text, identity display, job URL, arbitrary metadata or document content.
- `requestSharePublications` (D-507, §3.1.3, separate migration): `linkId INT UNSIGNED PK` FK to `requestShareLinks` RESTRICT, `companyId INT NOT NULL` (no FK), `publicationDigest CHAR(64) ASCII BINARY NOT NULL`, `createdAt DATETIME(3) NOT NULL`. Written with its link in create's transaction only; the publication receipt every public read compares. No share text.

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
The December 7 ruling requires SHARE-storage to correct the internal
`requestSharePublicationSchema`: pending waiting/visible request,
`kind:'company_request'` and a role witness tagged `catalog`, `presentation` or
`missing`, replacing the incompatible `isPrivate:false` requirement. The kind
is server-derived after §3.1.1's full eligibility checks, never a body field,
stored privacy default or authorization proof. An XP clone's server-owned
snapshot is `presentation`; `catalog` needs independent exact-source evidence,
never a similar URL/title. Missing/generic/sentinel/unsafe/unproven role labels
become `missing` → `an open role` after request eligibility; raw `jobs.title`
never supplies a fallback. Parse only allowlisted facts, never a whole private
job/request DTO. POST/public DTOs and the locked DDL remain unchanged.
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
Rollback retains both tables/receipts and leaves sharing off. The primary's
December 7 audit of guarded production run `47811326012`, job `146605717827`,
reports 0134 already applied with the expected SHA-256
`76cfc691f88d97a46d6bee461b74219fd83d8edb438b8ff522d1c3bd868c2dab`.
That receipt supersedes the dated December 2 production-unverified note and
status clause. Contract step A did not query production or perform a fresh
metadata/schema audit; the receipt is not storage-runtime, drift, activation or
release proof, and later schema-dependent landing still requires its applicable
current compatibility checks.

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

The original December 1 registration inserted six children immediately before the retained parent at its existing v1 position in this order, using this packet, row/epic `ROADMAP`, `syncedTo:D-430` and initial `todo`. Current statuses/stamps live in assignments; the December 7 ruling changes only SHARE-storage's three prerequisite contract/test paths, execution note and stamp to D-478. Preserve every row's carrier, dependencies, status/order and all unrelated objects. Common docs: this packet and assignments status only. Dependencies express outputs; filenames alone create no gate. Keep other holders' changes on integration.

| Row / branch / tier | Output dependencies | Owned files and output |
|---|---|---|
| `SHARE-contracts` / `agent/queue/share-contracts` / 1 | none | `shared/requestSharing.ts`, `shared/requestSharing.test.ts`, `server/requestSharingContracts.test.ts`; strict API/persistence/state schemas, pure prepared text and off switch. No runtime. |
| `SHARE-migration` / `agent/queue/share-migration` / 1 | SHARE-contracts | `drizzle/deploy/*_request_sharing.sql` (allocate exact free number against main/open reservations before editing), `e2e/request-sharing-migration.e2e.ts`, `docs/KIT_V4_BUILD_PLAN.md` migration/status; additive SQL, real apply-twice/drift and production checksum/application proof. |
| `SHARE-publication-migration` / `agent/queue/share-publication-migration` / 1 | SHARE-migration | `drizzle/deploy/*_request_share_publications.sql` (allocate the next free number against main and open reservations), `e2e/request-share-publications-migration.e2e.ts`, `docs/KIT_V4_BUILD_PLAN.md` migration/status; the D-507 table in §3.1.3 with guarded creation, incompatible-definition refusal, real apply-twice/populated-replay and production checksum/application proof. 0134 untouched. |
| `SHARE-storage` / `agent/queue/share-storage-runtime` / 1 | SHARE-migration, SHARE-publication-migration, XP-request-role-title | Continue the unfinished `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/requestShareStore.ts`, `server/requestShareEligibility.ts`, their `.test.ts` peers and `e2e/request-sharing-store.e2e.ts` output after partial #2158. Its internal publication-kind correction in `shared/requestSharing.ts` and contract/consumer tests is already merged; preserve it. Canonical quota, hash-only lifecycle, query/guard/source-change and real-MySQL proof remain, plus the D-507 contract change (preview schema, digest, create body, `preview_changed`, `publicationCurrent`), publication model, write and comparison (§3.1.3). Existing identity/title/block helpers are read-only inputs; no private-bit/predicate/public-job change. |
| `SHARE-api` / `agent/queue/share-api` / 1 | SHARE-storage | `server/requestSharing.ts`, `server/requestShareRoutes.ts`, their `.test.ts` peers, `server/_core/index.ts`, `shared/telemetryScrub.ts`, `shared/telemetryScrub.test.ts`, `server/referrerSessionGate.ts`, `server/referrerSessionGate.test.ts`, `AGENTS.md`, `docs/PRD.md`; owner/public/resolve routes, native work-code gate and safe observability. No delivery fork. |
| `SHARE-ui` / `agent/queue/share-ui` / 1 | SHARE-api | `client/src/components/requests/RequestShareSheet.tsx`, `requestSharingApi.ts` and their test peers in that folder; `client/src/pages/RequestShare.tsx`, `requestShare.test.tsx`, `MyRequests.tsx`, `myRequests.share.test.tsx`; `client/src/pages/explore/AskDrawer.tsx`, `useAskComposer.tsx`, `askDrawer.share.test.tsx`; `client/src/App.tsx`, `client/src/lib/clarity.ts`, `client/src/lib/clarity.test.ts`, `functions/_middleware.ts`, `scripts/seoRouteCoverage.test.ts`, `vite.config.ts`, `design/goal-ui/captures/request-sharing/`; mounted flow and token-page security/cache exclusion, still off. |
| `SHARE-qa` / `agent/queue/share-qa` / 1 | SHARE-ui | `e2e/request-sharing.e2e.ts`, `scripts/live-qa-request-sharing.mjs`, `.github/workflows/live-qa.yml`, `docs/qa/request-sharing.md`, `design/goal-ui/captures/request-sharing/`; local/MySQL and D-393 demo-only QA; no production activation/post. |
| Existing `SHARE-waiting-request` / `agent/queue/share-waiting-request` / 1 | SHARE-qa | `shared/requestSharing.ts` (switch only), `shared/requestSharing.test.ts` (release expectation), packet, assignments, `docs/plans/ROADMAP-versions.md`, `docs/PRD.md`, `docs/BRIEF.md`, `AGENTS.md`, `docs/BUGFREE_GATE.md`, `docs/qa/request-sharing.md`, captures folder; release and exact canonical/24h acceptance. |

Out of scope: prices/allowances/refunds/charging, legal pages, identity merging, login methods, ranking, posts/messages, arbitrary profile publication, old designs, employer approval claims, new dependencies/secrets/settings or paid capacity. This authoring PR creates no runtime, migration reservation, child branch or child claim.

## 6. Steps and red-first verification

Each row is one protected PR; install pinned dependencies in a fresh worktree. Re-read targets/current decisions before edits. Add behavioral tests, observe missing behavior fail, then implement; no skipped/loosened assertions, source-string wiring tests, placeholder handlers or runtime stubs.

1. **Contracts**: strict request/response unions, lifecycle types, cap/token/operation constants, persistence invariants and pure post formatter. `pnpm vitest run shared/requestSharing.test.ts server/requestSharingContracts.test.ts`; valid native waiting/visible minimal projections round-trip. Under §3.1.1, SHARE-storage corrects the internal kind contract first; reject extra identity/text/raw-job fields, old false-private shortcuts, unsupported source kinds, markup/control characters, invalid UUID/date/URL and impossible lifecycle. Native private backing jobs remain private while the dedicated safe projection is eligible; noncompany/custom/ambiguous sources deny. Commit `feat(sharing): lock private request-share contracts`.
2. **Migration**: allocate free SQL number, pin path/checksum here and plan §5. Real MySQL applies the actual guarded file twice, proves unique hash/active key/operation, FKs, binary collation and UTC checks; populated replay preserves rows, incompatible definitions fail. Production application/checksum precedes schema-dependent code. Commit `feat(sharing): add additive public-link storage`.
3. **Storage**: document the exact §3.1.1 query/witness and prove its source/consumer matrix before runtime logic; correct only the internal publication-kind contract, then typed Drizzle/readiness and transaction/eligibility seams, no routes. `pnpm vitest run shared/requestSharing.test.ts server/requestSharingContracts.test.ts server/requestShareStore.test.ts server/requestShareEligibility.test.ts`; real MySQL tests actual marked catalog/opportunity/URL/linkless rows, same-request concurrent create, six different requests/person, aliases, rollback at each write, lost response/replay after rotation and exact time cutoffs. One active link and at most five new generations even across processes. Nonowner, own-employer, noncompany/custom/ambiguous source, missing/inconsistent native witness/listed company, independent veto and suspension deny. Unsafe or missing role evidence on an eligible request uses `an open role`; public jobs/saves still exclude every private backing job. Commit `feat(sharing): persist owner-bound revocable links`.
4. **API**: off-gated routes, code-session enforcement, origin guard, projections, rate rails and scrubbers. `pnpm vitest run server/requestSharing.test.ts server/requestShareRoutes.test.ts server/referrerSessionGate.test.ts shared/telemetryScrub.test.ts`. Raw-token/email/note/file/job-URL canaries never enter errors, spans/logs, metadata or responses except one create URL. Denial/error paths have security headers. Token GET/prefetch cannot create/consume/charge/notify/reserve. Mutations require owner/auth+origin. After revoke commits, subsequent resolution denies. Lost/inconsistent native source/owner/listed-company evidence, independent confidentiality veto, changed employer/closed state, two-way block/block-read failure, stale proof, wrong domain, self/alias, pass/first look/other allocation and sandbox crossover deny without effects. The expected private backing-job marker alone never vetoes the minimal share or grants review. Commit `feat(sharing): expose guarded public-link navigation`.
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

Can a crawler/token-only caller mutate state? Does every share prove the exact native request→private backing-job/canonical-owner/listed-company chain before extracting only allowlisted facts? Do marked native catalog/opportunity/URL/linkless requests get only their owner-confirmed company/safe role while whole private jobs remain excluded from public discovery/saves? Do custom, noncompany and ambiguous legacy sources deny even with a plausible title or tag? Do XP snapshots use `presentation`, independently proven catalog sources alone use `catalog`, and missing/unsafe role evidence use `an open role` without a raw-title/URL fallback? Can aliases evade quota or replay revive a revoked link? Can loss of provenance, an independent confidentiality veto or own-employer state leak on later reads? Is work-code proof checked here rather than only at a later inbox? Are first look/passes/blocks/BYOR/capacity/reconfirmation/charging unchanged? Are encoded sign-in returns/initial HTML/error spans safe? Do all error/terminal screens have working actions? Do actual MySQL query/source races and sandbox ledger rows prove the assertions? Are unrelated queue objects/holders preserved?

Recommendation **9/10** for preserving L2 reach under D-427 with stronger privacy/source guards, not a measured gain. Strongest downside: public posting reveals a seeker's search through their social account and outside copies cannot be revoked; ambiguous historical sources also lose sharing eligibility. Explicit preview, no auto-post, minimal facts and honest revocation text reduce surprise; adoption, verified-employee conversion and annoyance reports are needed before claiming 10/10. No new owner decision is requested. Prices/legal/founder-locked rules or unavoidable paid/secret/account actions remain owner-only. Report specific conflicts and hold only that action; continue default-off work. Missing screenshots or routine dependencies are not permission questions.

## Status

SHARE-waiting-request: packet/queue verified — Cline GPT-6 · 1d9a — 2026-12-01 — claim `1ddba9368`, prior re-sync #1870 preserved; 239 picker/brief tests pass, 547-row validator/order/540-unrelated-row preservation and isolated normal contracts BUILD pass; protected PR pending; runtime, migration, activation and live acceptance unimplemented/unverified.
SHARE-migration: in progress — GPT-6.1 Sol · 13ce — 2026-12-02 — draft PR #1928, head `b9b48ac96`; migration 0134 SHA `76cfc691`; MySQL 8.0.46 E2E 13/13, `pnpm check`, design-token, migration-lint, deploy-trigger and scope checks pass. Full local Vitest timed out at 1,800s with failures in unmodified suites; build/CI and production application/checksum remain pending/unverified.

SHARE-contracts: implemented — GPT-6.1 Sol · e707 — 2026-12-01 — `agent/queue/share-contracts`; strict public/owner/persistence schemas and locked DDL, 103 contract tests plus typecheck/build/guards pass; migration, runtime integration and feature release remain unverified/off.

SHARE-storage: blocked — ZCode GPT-6.1 Sol · 7565 — 2026-12-11 — PR #2377; prior question [#2158 comment 7482803021](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2158#issuecomment-7482803021); verified missing exact-preview/durable original-publication binding; runtime/MySQL/live unverified, sharing off.

SHARE-api: prerequisite recovery — GPT-6.1 Sol · d2e7 — 2026-12-08 — official claim `d77307463`, branch `agent/queue/share-api`; separate docs-only recovery preserves #2158 and restores the unfinished storage carrier, no API/stub or runtime proof supplied; exact-preview/publication binding and complete storage remain required, sharing off.
SHARE-api: done — ZCode DeepSeek V4.1 Flash · c138 — 2026-12-17 — `agent/queue/share-api` commit `070591ea0`: `server/requestShareRoutes.ts` (off-gated owner preview/create/metadata/revoke, minimal public landing, work-email-code-gated resolve), `server/requestSharing.ts` (closed error mapping, bounded 60/min per-IP rail, token-path redaction, minimal activity rows), D-507 preview/digest create with `preview_changed`/400 mapping, early `REQUEST_SHARING_ENABLED` gate with token `private, no-store`/`no-referrer`/`noindex, nofollow, noarchive` headers, resolve in `REFERRER_ACTION_ROUTES` and telemetry scrub rules; 151 focused tests and `pnpm check` pass; sharing stays off; SHARE-ui, SHARE-qa, composed live journeys, full gate/CI and release remain unverified.

SHARE-storage: unblocked — Claude Code · db76 — 2026-12-10 — D-507 (§3.1.3) answers the fef1 block (#2377 `1cddc7f8a`) and #2158 comment 7482803021: server preview route, versioned publication digest echoed on create, additive `requestSharePublications` table via new row `SHARE-publication-migration`, `publicationCurrent` on owner metadata. Ruling only; no runtime, migration or activation; sharing off.

SHARE-publication-migration: done — ZCode · a987 — 2026-12-16 — `drizzle/deploy/0160_request_share_publications.sql` (SHA-256 `5973c58b345c3df453b838f92afb90d4a772885525081cc78a6512042c2ee1f8`; the D-507 §3.1.3 table verbatim, guarded creation, incompatible-definition refusal, no FK to companies) and `e2e/request-share-publications-migration.e2e.ts`; real MySQL 8.0.46 11/11 tests and `node scripts/e2e-server.mjs prepare` (89 applied on run 1, 0 on run 2, only expected schema-drift warnings) pass; `bash scripts/lint-deploy-migrations.sh` exit 0. 0134 untouched, sharing off. Production apply and checksum readback remain unverified.
SHARE-storage: done — DeepSeek V4.1 Flash · 94de — 2026-12-17 — agent/queue/share-storage-runtime: D-507 contract (strict preview, versioned publication digest, `preview_changed`, `publicationCurrent`), `drizzle/schema.ts` models + `server/schemaReconcile.ts` readiness for 0134/0160, `server/requestShareEligibility.ts` §3.1.1 native-request/directory/own-employer/block/sandbox/role matrix, `server/requestShareStore.ts` canonical quota, hash-only 7-day lifecycle, replay/response-loss, publication receipt write+comparison on every public read/resolve, revoke/expiry and resolve states; 239 focused tests, `pnpm check`, `pnpm build`, design-token, migration-lint and deploy-trigger checks pass; full Vitest 20,654 passed with only 3 pre-existing macOS-only script hook/path failures outside owns; `e2e/request-sharing-store.e2e.ts` real-MySQL proof added but local MySQL is unavailable, so CI e2e, required checks and production 0134/0160 application/checksum readback remain unverified; sharing stays off.

SHARE-ui: done — a11af353a — DeepSeek V4.1 Flash · 5849 — 2026-12-17 — branch agent/queue/share-ui — preview-before-create RequestShareSheet (retained operation id, one-time URL, explicit revoke, cap/clipboard/retry states), public /request-share/:token landing with work-email step-up and validated /queue handoff, secondary Share this request in MyRequests and the sent AskDrawer, route/security/Clarity/Sentry exclusions; focused 42/42, pnpm check, token audit and scope check clean; real 1280/390 captures, signed-in journey, full gate/CI and activation remain unverified; sharing off.

SHARE-qa: done — DeepSeek V4.1 Flash · b574 — 2026-12-17 — `agent/queue/share-qa`; `e2e/request-sharing.e2e.ts` 5/5 on isolated MySQL + prepared local DB (preview/create/public/resolve/revoke/cap/replay, D-507 `preview_changed` no cap slot + company rename/secondary-domain closure with `publicationCurrent:false`, waiting/held/reconfirm/pass/blocked/own-employer/missing role, work-email-code gate, real delivery debit once, inbox/claim/accept/decline/withdraw, documents locked until acceptance and after grant revocation, cleanup); 1280/390/320 captures in `design/goal-ui/captures/request-sharing/`; manual `request-sharing` live dark probe all green on api `609b9fa2`/web `49cf6451` (reads only); evidence `docs/qa/request-sharing.md`; sharing stays off, enabled D-393 live journey remains release acceptance.

SHARE-waiting-request: released — DeepSeek V4.1 Flash 1214 · 64b9 — 2026-12-18 — branch `agent/queue/share-waiting-request` — `REQUEST_SHARING_ENABLED = true` in `shared/requestSharing.ts` (`false` is the one-line rollback); `shared/requestSharing.test.ts` release expectation updated; the manual `request-sharing` Live QA mode runs the D-393 demo-only enabled journey once sharing is on (demo seeker creates a sandbox request, previews and creates its share link, the public landing shows only safe facts with token headers, the demo referrer resolves with a work-email-code session and accepts, the owner revokes and the link closes, then the run cleans up its own sandbox request); the dark probe remains when off. Evidence in `docs/qa/request-sharing.md`; the 24 h scoped Sentry watch follows as monitoring (D-497).
