# SEO-company-pages: one useful, crawlable company door

Read `docs/BRIEF.md`, this packet and current decisions before work. This is the executable v1 split under D-200/D-223/D-426/D-430, not a shipped feature.

| Field | Contract |
|---|---|
| Queue / status | `ROADMAP`; each child and the retained parent writes its own one-line Status entry here |
| Decisions | D-019(e), D-031, D-086/D-087, D-120/D-150/D-153, D-173/D-176/D-180, D-323, D-360/D-363, D-412 (3), D-423–D-431, D-437/D-439/D-443/D-445/D-452/D-454/D-469/D-470/D-475/D-477/D-478 |
| Tier | Contracts, edge, web and release: 2; migration and public-data backend: 1 |
| Verified base | Main `55f7eaab0b323752104822cae17e947865ec2f8a`, December 1, 2026; integrated in `7ed2e5ccd` |
| Prior outcome | PR #1867, `f91ecf71a`: D-430 roadmap re-sync only; no executable SEO packet or implementation |
| Authority | Changeable technical execution under existing decisions. No price, legal, login, super-administrator, spending or release-gate change |

## 1. Goal and user model

A visitor searching for referrals at a company lands on that company's actual jobs, understands whether verified employees have joined, and takes the existing private request or employee-invite path. The seeker expects the company and roles to be real, not an SEO doorway or a purchased outcome. The employee expects a work-email-only entry, no public identity and no pressure to accept. Loops: L1 demand-to-supply and L2 seeker invites referrer. Measure eligible company doors reached, request starts and successful existing sends; never promise a search-ranking or referral lift without observations.

## 2. Binding rules

The register wins. These short excerpts identify the load-bearing rules; read their full entries:

- D-426: “Base (go-live), v1 supply engine, v1.1 trust and return, v2 category leader”; nothing in the version plan turns a switch on by itself.
- D-430: “search to a sent request under 2 minutes” and “no dead ends”. Founder pitching waits for the complete first-experience bar, not this packet's merge.
- D-363: “Jobs still appear even if nobody at that company has joined as a referrer.” A waiting request keeps normal first-visibility spend and reconfirmation.
- D-176: “referrer availability is backend routing, never a browse gate or a visible status.” D-360/D-363 permit existence/presence, not capacity or response promises.
- D-086: public demand is real, distinct-person and k-anonymous. Reuse `PublicDemand`/`demandLine`; no numeric value below three, identity, request text or unlisted admin-demand projection.
- D-424: “only from a board that proves it is the company's”; degraded is not none. Preserve the 50-job pages, supported-board rules and existing source limits.
- D-087: “real counts only” and “no seeker details exposed”. D-019(e) keeps name/files private until the particular referrer's acceptance.
- D-153: “the promise has to match what actually works”. Use referral vocabulary and shared money copy; no new amount, guarantee, employer endorsement or bonus-led pitch.
- D-031/D-428: build and test with existing/free facilities; never spend or add a paid service. Protected green required CI applies at every tier; no independent-review or model-name gate (D-370).

## 3. Current behaviour, personally inspected

Find the named symbol again before trusting a line number:

1. `client/src/App.tsx:149` routes `/explore/:slug` to `ExploreCompany`. `ExploreCompany.tsx:50–102` handles loading, unknown/hidden company and retry; `CompanyPage:104–269` owns the existing drawer, goal line, demand, jobs and private request flow. Its `applySeo` call at 112 runs only after the client company read.
2. `client/src/pages/explore/CompanyJobs.tsx:124–149` already renders the presence fact and company-sharing affordance. Preserve the scannable layout shipped in #1857 and the later consent fix #1868; neither merge proves this feature's acceptance.
3. `shared/companies.ts:42–65` distinguishes optional `referrerPresence` from retired public availability. `server/companyDirectory.ts:isJoinedReferrer` (37), `computePresentCompanyIds` (41), and the single-company `get` (95) exclude suspended people, but do not treat pause/capacity as absence. The list intentionally has no presence.
4. `shared/companyDemand.ts:25–42,162–179` is the public demand/copy boundary; its raw `DemandRow` is not a public DTO.
5. `scripts/prerender-public-pages.tsx:149–191,201–229` writes static registry routes and generic snapshots. It produces no per-company HTML; its existing snapshots deliberately contain no live job, count or person. Do not turn that build into a network crawler.
6. `shared/sitemap.ts:58–64` advertises every nonempty company slug without content eligibility. `server/sitemapRoutes.ts:34–43` and `functions/sitemap.xml.ts:51–61` both consume company lists, not a shared SEO-publication result.
7. `server/discoveredCompanyJobs.ts:25–30,115–129` holds bounded, six-hour, process-local board results. `server/discoveredJobsRoutes.ts:37–75` validates/rate-limits public lookups. Its caller-supplied name/domain is not sufficient authority to persist an SEO identity. There is no durable discovered-company SEO inventory in these modules.
8. `drizzle/schema.ts:197–218` stores directory identity/domains; `companyJobSources` (259) and `catalogJobs` (273) are the public catalogue, distinct from legacy `jobs` (418), which can carry private referral targets. Do not query the latter for this feature.
9. `src/worker.ts:67–91` currently admits only canonical `/api/*` and `/sitemap.xml` to the container. `functions/_middleware.ts:isKnownRoute` owns the Pages SPA status boundary. A Pages-to-same-zone API fetch is not a safe new bridge: `server/sitemapRoutes.ts:1–5` documents the existing routing failure.

## 4. Technical rulings and locked contracts

These are explicit, changeable implementation choices, not new owner policy. A material incompatibility needs a packet correction before source work.

### 4.1 Identity and URLs

- Keep the directory canonical `/explore/<stored-slug>`. Never derive identity by matching a brand name or rewriting a slug from a search string.
- A source-proven worldwide company not in the directory uses `/companies/<normalized-official-domain>`: lowercase ASCII/punycode host, no scheme, port, path, credentials, IP, mailbox provider or arbitrary fetch URL. Reuse the discovery/domain validators and safe source readers; reject ambiguous identity.
- Resolve exact directory primary/alias domains before worldwide identity. A worldwide URL subsequently admitted to a listed directory company redirects 308 to its stored slug. A hidden directory company's domain must not reappear through the worldwide fallback. Ambiguous aliases fail closed; never merge company records here.
- Canonicals use `https://skipwait.me`, never Host/forwarded headers or query parameters. Filters, tracking and drawer state do not create sitemap entries. Preserve safe existing `open`/`post` action context across a directory redirect without putting it in the canonical; never carry arbitrary return URLs.

### 4.2 Shared public document

`shared/companySeo.ts` owns strict version-1 Zod schemas/types and pure identity, metadata and eligibility helpers. `COMPANY_SEO_ENABLED = false`; all edge/server/client readers parse the same document. Contract implementation is not source-ownership, migration, runtime or activation proof. D-431 extends permitted source work elsewhere: provider values here reuse `jobCatalogProviderSchema` directly, so there is no cloned provider enum or provider-specific URL whitelist to update.

Locked exports/API (this contract child only):

- Constants: `COMPANY_SEO_ENABLED`, `COMPANY_SEO_MAX_BYTES = 262144`, `COMPANY_SEO_MAX_AGE_MS = 21600000`.
- Schemas and inferred types: `companySeoIdentitySchema` / `CompanySeoIdentity`, `companySeoLookupSchema` / `CompanySeoLookup`, `companySeoDirectoryRecordSchema` / `CompanySeoDirectoryRecord`, `companySeoActionContextSchema` / `CompanySeoActionContext`, `companySeoJobSchema` / `CompanySeoJob`, `companySeoSourceSchema` / `CompanySeoSource`, `companySeoDocumentSchema` / `CompanySeoDocument`, `companySeoPublicationSchema` / `CompanySeoPublication`. Every object, including nested identity/job/source/demand, rejects extra keys. No broad company/catalogue DTO is spread into this contract.
- Lookup: `{version:1,kind:"directory",slug}` or `{version:1,kind:"worldwide",domain}`. Only the lookup domain is normalized from host-only input (trim/case/IDNA); document and authoritative-record domains must already be normalized ASCII/punycode accepted by the discovery source-identity validator. No scheme, port, path, query, credentials, encoded separator, IP, local host/suffix or mailbox-family domain/subdomain. This deliberately uses `discoveredCompanySchema.shape.domain`, not work-email eligibility. Known compatibility limitation, not new product policy: the owning discovery regex currently requires an ASCII-letter final TLD. Punycode labels such as `bücher.com` work; internationalized/punycode final TLDs such as `.рф` / `.xn--p1ai` do not. Full IDN-TLD support needs an explicitly scoped fix to the owning discovery validator; this child does not bypass it with regex introspection, TLD substitution or a cloned mailbox policy.
- Identity: `{kind:"directory",slug,domain}` (stored slug and primary domain) or `{kind:"worldwide",domain}`. Authoritative directory inputs are exactly `{slug,primaryDomain,aliasDomains,status:"listed"|"hidden"}`. `resolveCompanySeoIdentity(lookup: CompanySeoLookup, records: readonly CompanySeoDirectoryRecord[]): CompanySeoResolution` requires the complete directory including hidden rows. Exact primary/alias match precedes worldwide fallback; a hidden match vetoes it, multiple listed matches return `{status:"ambiguous"}`. Success is `{status:"resolved",identity,canonicalPath,redirect}`; missing directory lookup is `{status:"not_found"}`; unmatched worldwide lookup is only `{status:"candidate",domain,canonicalPath}`. A candidate is NEVER authority to store or publish. No name matching or registrable-domain/subdomain collapse.
- `normalizeCompanySeoDomain(raw: string): string | null`; `companySeoRedirectPath(identity, context = {}): string` accepts only optional `open:"1"` and `post:<opportunity-id>` through the strict context schema. `post` preserves the existing company-door/sign-in opportunity selection (`post=88`), not a boolean flag or a job URL: canonical positive decimal safe-integer string, 1–16 digits, at most `9007199254740991`, with no zero/sign/leading zero/decimal/exponent/whitespace/overflow. Unsupported values/keys throw. Context stays outside the canonical; no arbitrary return URL, filter or job link passes this helper. The web child keeps the separate `job=<link>` role handoff in its existing validated carrier; it must not reinterpret that link as `post`.
- Identified document fields: `{version:1,state:"ready"|"empty"|"unavailable",identity,canonicalPath,name,officialWebsite,jobs,sources,checkedAt,total,truncated,generatedAt,validUntil,digest,indexable,presence,demand?}`. Name ≤160; URLs ≤2048; SHA-256 digest is 64 lowercase hex characters; timestamps are UTC ISO datetime strings. Presence is `present|none|unknown`; optional `demand` parses the owning `publicDemandSchema` and is directory-only. `companySeoDemandLine(document)` uses the owning `demandLine`; omission stays unknown, not a zero. Metadata contains neither aggregate.
- Jobs (≤50) are exactly `{id,sourceKey,title,locations,level,jobFunction,publishedAt,applyUrl}`: public ids/source keys are bounded opaque ASCII tokens (≤200), title ≤300, locations ≤20 strings of ≤200, numeric `jobLevelSchema`, strict nullable `jobFunctionSchema`, nullable posted datetime. Closed/private jobs must be excluded by authoritative backend selection; there is no private-target carrier or caller-supplied liveness verdict. Sources (≤20) are exactly `{key,provider,boardUrl,checkedAt}`, using `jobCatalogProviderSchema`. Job ids/source keys are unique and every job references a returned source. Apply links stay on the identity domain/subdomain or the referenced board's origin/path boundary; employer/board URLs are HTTP(S), public-host syntax, no credentials/nondefault port/local/IP/mailbox host. Syntax/path containment is NOT ownership proof; backend D-424/D-431 readers must prove identity, board ownership and actual public job liveness.
- Healthy `ready` requires ≥1 sourced job, exact known nonnegative integer `total >= jobs.length`, and `truncated === (total > jobs.length)`. Healthy `empty` has zero jobs/total and no truncation; a successful no-readable-board check may have no source. Both require a current top-level successful `checkedAt`; it is the earliest required successful check, no later than any returned source's check or generation. `unavailable` has `jobs:[]`, `sources:[]`, `checkedAt:null`, `total:null`, `truncated:false` (no stale jobs/source success presented as current). `not_found` has ONLY `{version:1,state:"not_found",generatedAt,validUntil,digest,indexable:false}`: no identity, canonical, name, jobs, source, total, presence or demand facts.
- `createCompanySeoDocumentSchema(clock: () => number)` / `createCompanySeoPublicationSchema(clock: () => number)` inject the read clock; exported default schemas call `Date.now()` on EVERY parse, not at module load. Generation/checks cannot be future; expiry is strictly after now/generation and no later than six hours after generation and every required/source check. Posted time cannot be after its source check. Expired/stale/contradictory documents fail parsing. `indexable` MUST equal the valid document's ready state; `isCompanySeoIndexable(document, nowMs)` reparses all evidence/time invariants, never trusts that flag, and requires no referrer/demand threshold. Both documents and publication wrappers are limited to 256 KiB UTF-8 serialized JSON.
- `companySeoMetadata(document, nowMs = Date.now())` returns `{title,h1,description,canonicalUrl,robots}`. Identified canonicals are fixed `https://skipwait.me` plus the identity's exact path, without query/host input; not-found canonical is null. Title/H1 is `Get referred at <name>`; description makes no guarantee. Robots recomputes current eligibility. Canonical-path equality is also enforced by the document schema.
- One publication is exactly `{version:1,document:CompanySeoDocument,lastmod:string|null}`. Its evidence document MUST remain current/indexable; lastmod is a content-change time no later than document generation, or null when unproven. This deliberately carries bounded evidence rather than a naked caller-asserted eligibility bit. Consumers reparse at their own clock. Backend `/api/company-seo/publications` must return a bounded/paginated collection of these entries and share its collection/cursor schema before edge integration; do not invent an unbounded in-memory feed here. The directory/worldwide lookup endpoints in §5 return the document directly, with 308 resolution handled before document generation. Status/cache policy remains §§4.2/4.4.
- Web lookup handoff: `GET /api/company-seo/directory/:slug` and `GET /api/company-seo/worldwide/:domain` return that strict document directly (200 ready/empty, 404 not_found, 503 unavailable), or redirect to a same-origin query-free canonical directory path. The browser rebuilds only validated `open=1`/`post` action context; a job URL never becomes `post`. Reads omit credentials and HTTP caching. Edge bootstrap is one non-executable `script#skipwait-company-seo-data[type="application/json"]` containing the same document, bound to the exact route and expiry. This client contract does not establish mounted backend/edge delivery; those children and the retained release still own composition.

A document contains only: version; directory/worldwide identity and canonical path; bounded source-backed name/official website; state (`ready`, `empty`, `unavailable`, `not_found`); up to 50 public job summaries; source/provider and checked time; known total/truncation information; generated/valid-until times; content digest; derived indexing verdict; presence (`present`, `none`, `unknown`); and optional already-sanitized `PublicDemand`. Job summaries allow only public id/source key, title, locations, level/function, posted date and validated employer/board job URL. No full description HTML, user data, private target, referrer count/id, capacity, plan, wallet, request or document field. Use explicit bounds (name 160, domain 255, URL 2048, payload at most 256 KiB); reject extra keys and unsupported versions, do not silently cast.

- `ready` is indexable only with an authoritative current identity, at least one actual unclosed public job and a successful employer-owned source check at most six hours old. This is a technical content floor, not a word-count, referrer or popularity threshold. Directory companies without jobs still have a useful human page; it is 200 `noindex,follow`, excluded from the sitemap. Worldwide healthy-empty pages likewise offer the official careers site, retry/search, and the existing request path when that path is live.
- Unknown/hidden/malformed identity: genuine 404, noindex, never home-page HTML. A temporary required-source/read failure: 503 with Retry-After and no-store, noindex, a visible retry/search alternative; never turn it into healthy empty. Optional presence/demand failure is unknown/omitted, not zero, and does not erase otherwise verified jobs.
- Presence uses the exported joined-referrer predicate over authoritative exact company domains, with account/canonical-person suspension enforced. Display the shared `referrerPresenceLabel` and, for none, `noReferrerYetExplainer` (D-439); unknown displays no assertion. Never imply anyone is available, paying, affiliated or likely to accept. Keep the list/search payloads unchanged.
- Reuse `PublicDemand` for listed-company detail only: `none` renders nothing; `few` renders only the approved nonnumeric line; `count` uses the approved line. Never publish unlisted admin demand or raw counts through HTML, bootstrap JSON, metadata, headers or schema.
- Title/H1: `Get referred at <Company>`; description describes browsing jobs and requesting a private referral without guaranteeing one. Initial HTML and client navigation use the same helper. No new JobPosting, review/rating or employer-endorsement markup; a truthful WebPage/CollectionPage and breadcrumbs are sufficient.

### 4.3 Durable publication inventory, not a second business directory

A process cache cannot enumerate worldwide pages after restart or prove sitemap eligibility. Add one cache/publication table, `companySeoSnapshots`, with a unique normalized official domain; nullable directory company FK; schema version; strictly serialized public identity/jobs/source payload; payload digest; last successful source-check time; expiry; generation/update time; and an expiry index. Presence and demand are joined fresh, never persisted in the job snapshot. No user id, query, IP, note, token or raw provider body is stored. No historical backfill, rewriting directory rows or changing request admission.

Storage blueprint/API locked before downstream modelling: one row per normalized official domain; nullable company FK; schema version; payload containing ONLY version, identity/canonical path, source-backed name/official website, healthy `ready|empty` state, allowlisted jobs/sources, successful check, known total/truncation, generation/expiry and digest. No `unavailable`/`not_found` failure overwrites the last successful payload. No presence, demand, user/person/request identity, query, IP, raw body or persisted `indexable` bit. On read, re-resolve current directory visibility/aliases and join fresh presence/demand before constructing/reparsing the public document; an expired retained row is diagnostic/retry input, never current jobs. Persist separate digest, last-successful-check, expiry, generation, updated-at and nullable content-change lastmod columns. Digest is backend-computed from stable public identity/job/source content excluding volatile check/generation/expiry, aggregates and indexing verdict; identical content leaves lastmod unchanged. Canonical serialization/digest algorithm must be pinned in the backend's executable store tests before its first write.

Backend storage protocol (locked before logic, 2026-12-03): `server/companySeoStore.ts` exports `CompanySeoStore`, `createCompanySeoStore(adapter)`, `createMysqlCompanySeoStore(getDatabase)` and sanitized `CompanySeoStoreUnavailableError`. Its operations are `reserveRefresh(domain, nowMs): Promise<string>`, `readByDomain(domain, nowMs)` (explicit missing/reserved/corrupt/expired/current), `upsertSuccessful({domain,generation,companyId,payload,nowMs})` (published/replay/stale/conflict), and `listCurrent(afterDomain, limit, nowMs)` returning verified snapshots plus `nextCursor`. Payload admission reuses the strict serializer/parser; domain must equal snapshot identity, companyId is null or a positive signed-INT safe integer, and all SQL times are injected UTC app-clock values within DATETIME range. No invalid argument reaches the adapter. The schema uses the sole aggregate-free `CompanySeoSnapshotPayload` type through an erased server type-only import (there is no equivalent shared snapshot type), not `CompanySeoDocument` with aggregates/verdicts.

Both BIGINT columns use Drizzle bigint mode; EVERY SQL selection overrides both counters with `CAST(... AS CHAR)`. Tokens are canonical unsigned-64 decimal strings, Zod-checked through `18446744073709551615`, compared/incremented only as BigInt, never Number. Reservation inserts a publication-null row if absent, locks it, validates the entire existing row, increments without overflow and commits before source I/O; it never erases the successful tuple. Publication locks without inventing a reservation, validates existing state, requires the latest token, makes equal successful generation/digest a mutation-free replay, refuses equal-generation changed digest as conflict and older/unreserved tokens as stale. One update writes the complete tuple. Content lastmod is derived from generatedAt only when digest changes; identical content preserves the previously verified lastmod, including null, across generations. Future/contradictory/partial/corrupt tuples refuse mutation rather than becoming healthy empty. Retained expired tuples are verified at their own generation time for historical integrity but never returned as current payloads.

Keyset reads require normalized domains and integer limits 1..100, use binary ascending `domain > afterDomain`, and scan at most `limit` rows (therefore within the limit+1 ceiling), filtering reserved/corrupt/expired snapshots. A full scan page returns its last scanned domain as cursor even when no healthy row survived; an exact final full page may require one terminal empty read. A malformed domain that cannot be a valid continuation fails closed instead of returning a raw invalid cursor. Database failures expose only the fixed unavailable exception, without driver details or logs. The injected low-level row transaction adapter tests the actual production state machine, not an alternate algorithm; its tests do NOT establish MySQL transaction/isolation correctness. Real-MySQL e2e remains the next storage acceptance boundary. Directory visibility, aliases, source ownership and liveness must still be rechecked at admission/read/publication by integration; this inventory never certifies authoritative visibility. The migration child retains exact SQL/checksum/production-apply ownership; no route, refresh schedule, flag, dependency, money or private-business write is introduced here.

Readiness explicitly lists all twelve frozen-0133 snapshot columns in `DESIRED_COLUMNS`; a missing column fails the existing SELECT-only reconcile with its exact `column:companySeoSnapshots.<name>` / `SCHEMA_MISMATCH` result. The behavioral test removes each column independently from otherwise-valid metadata and verifies no DDL or mutation is issued. No generic reconcile logic or migration is changed. BigInt constructors, rather than literals, preserve exact unsigned-64 handling with the repository's existing compiler target.

The migration child locks exact SQL types, unique/FK/index definitions and checksum before the backend models it. Allocate the next free migration number on current main/open branches then, not in this planning PR. Information-schema guards must reject incompatible existing definitions. Prove empty/existing/replay/partial/drift cases on real MySQL; verified production migration precedes schema-dependent backend landing. Rollback retains the additive table and data, with creation/serving off.

#### Migration contract: 0133 company SEO snapshots

`0133_company_seo_snapshots.sql` is reserved on `agent/queue/seo-company-migration`
after checking main `b57ea4ab2` and every published origin migration path (highest
0132; OPEN owns 0131). It creates only `companySeoSnapshots`, with no seed/backfill.

| Column | Exact storage |
|---|---|
| `domain` | `VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL`, primary key; the backend admits normalized official domains only |
| `companyId` | nullable signed `INT`, indexed; FK to `companies.id`, `ON DELETE SET NULL ON UPDATE RESTRICT` |
| `schemaVersion` | `TINYINT UNSIGNED NOT NULL DEFAULT 1` |
| `refreshGeneration` | `BIGINT UNSIGNED NOT NULL DEFAULT 0`, durable domain-local reservation counter |
| `generation` | nullable `BIGINT UNSIGNED`, generation of the last successful publication |
| `payload` | nullable `JSON`, strictly parsed healthy public snapshot only |
| `digest` | nullable `CHAR(64) CHARACTER SET ascii COLLATE ascii_bin`, backend-computed content digest |
| `checkedAt`, `expiresAt`, `generatedAt`, `contentLastmod` | nullable `DATETIME(3)`, explicit UTC app-clock values |
| `updatedAt` | `DATETIME(3) NOT NULL`, explicit UTC app-clock value, no automatic update |

The nullable publication tuple permits a first refresh reservation without fake
empty jobs. The backend increments `refreshGeneration` under the domain row lock
before I/O, returns that committed token, and conditionally publishes a complete
successful tuple against it. Reservations never erase an earlier successful
payload; rows without a current valid tuple never enter the publication feed.
This closes the durable-ordering requirement without a process counter or second
table. Backend code still owns strict tuple/payload validation and atomic writes.

Indexes are `PRIMARY(domain)`, `company_seo_snapshots_expiry_idx(expiresAt,domain)`
and `company_seo_snapshots_company_idx(companyId)`. Existing incompatible columns,
primary/index definitions, engine or FK refuse without rewriting them. Missing
secondary indexes/FK from an interrupted apply are added through individual
information-schema guards. Rollback retains the table, counters and payloads;
the feature remains off. Real-MySQL journeys exercise SQL and the existing checksum
runner directly; a source-text/duplicated-DDL Vitest pin is not acceptance.
SQL SHA-256: `040ff8da077a7264f1262e0456269646deb321ea8f3069c3d8960110f109de9f`.
The 16 isolated real-MySQL cases cover empty/compatible/replay/partial state,
column/key/FK/engine drift and the existing checksum runner's failure, receipt,
no-op replay and changed-checksum refusal. No new Vitest source-text pin is added.


Only trusted existing public-source reads may upsert snapshots: directory catalogue reads, or a discovered company re-proven server-side against official-domain discovery and the owned-board rule. A raw public jobs request cannot supply a trusted company name, board URL or payload to store. Reuse guarded provider I/O and limits; no new arbitrary crawler. Upserts are domain-keyed and idempotent; an older in-flight read cannot replace a newer generation or revive a hidden/removed job. Corrupt/incompatible/expired payloads are not served as current content.

`server/companySeoRefresh.ts` refreshes bounded batches through the existing scheduled-job system (at most 25 identities per tick, concurrency at most the existing four-board ceiling, existing 12-second lookup deadline). Persist progress using the job system; no endless full-world crawl. Directory identities and successfully observed, source-proven worldwide identities form the inventory; do not claim all possible world domains have been enumerated. On-demand eligible company reads can refresh one identity. Feature-off performs no new SEO snapshot lookup, upsert or refresh; ordinary existing jobs and readiness still work. Log/alert source or storage failures without queries, user data or provider bodies. `lastmod` changes only when published content changes, not on every fetch or failed refresh.

### 4.4 One delivery path, current Pages assets

Use request-time prerendering in the existing canonical Worker, not browser-only metadata, a second site, build-time live-data scraping, a workers.dev fallback or a new paid/binding-dependent service.

The edge child adds only the bounded company route families to `wrangler.jsonc`/the Worker guard. For a company GET/HEAD it reads the strict public document directly from the existing container binding, then uses the route Worker's ordinary origin `fetch(request)` to obtain the current Pages HTML/assets. It replaces only company metadata and root content with escaped public markup using native HTMLRewriter; preserve the current Pages script/style URLs and security headers. Never combine the container's independently built asset filenames with a different Pages release. Strip cookies/authorization from public document and origin-template subrequests; no session-dependent result or Set-Cookie enters a shared response. Do not proxy arbitrary paths or make a same-zone fetch to another Worker route. A local edge smoke must demonstrate that origin fetching reaches Pages without recursion before this delivery row is accepted; the official routing documentation is rationale, not deployment proof.

Initial HTML contains the meaningful company heading, checked-source jobs, source links, sanitized presence/demand, one next-step block, approved money/privacy copy and one subordinate employee invitation. Include a strictly escaped, versioned public bootstrap document for the client; no executable provider markup. The web child consumes it only for the matching canonical identity and within its expiry, revalidates with React Query, and prevents a generic loading shell or another company's cache from replacing the meaningful initial state. Removing/changing company navigation must clear its metadata/bootstrap state. No bot/user-agent variants or content hidden solely for crawlers.

Successful public HTML and its bootstrap live at most 60 seconds in shared caches and never beyond source validity. Redirects, hidden/unknown and failures carry their explicit status; errors are no-store. Content encoding, Content-Length, ETag and HEAD semantics must match the rewritten response. Feature-off passes directory traffic through unchanged and leaves the new worldwide route unlaunched/noindex.

### 4.5 Sitemap and journey

When enabled, both sitemap surfaces consume one typed SEO-publication feed/predicate, not the unfiltered directory list. Include only current canonical, indexable documents, once per company; preserve unrelated static/job entries and existing private-job exclusion. The container uses its store directly. The Pages fallback retains its existing approved API route, with deadlines, strict validation and visible degraded diagnostics; do not introduce an alternate upstream. Expired or failed company inventory is omitted and reported, never invented from seed data. A sitemap entry must have company-specific, indexable initial HTML on the same release. Preserve accurate content-based `lastmod` or omit it. While the feature is off, preserve both existing sitemap behaviours without calling the new feed; an intentionally disabled endpoint is not a reason to remove legacy company URLs.

Edge consumer wiring (technical note, December 16, 2026): the Pages fallback reads the paginated feed from the existing `API_ORIGIN` as `GET /api/company-seo/publications` and then `GET /api/company-seo/publications?cursor=<nextCursor>` until `nextCursor` is null, validating each page with `createCompanySeoPublicationPageSchema` under an 8 s per-request deadline and a bounded page count that refuses a repeated cursor. The container sitemap reads `createMysqlCompanySeoStore(getDb).listCurrent` directly, re-resolves current listed/hidden directory visibility from the directory source, revalidates documents at the request clock and reports omitted/expired entries in the live note; it adds no endpoint. Page size remains `COMPANY_SEO_PUBLICATION_LIMIT` (10). This is a wiring choice inside §4.5, not new product policy.

Keep the existing goal company door, scannable jobs/filter pattern and consent/navigation. Primary action reuses the existing composer; worldwide actions use discovery handoff/Ask prefill and revalidation, never a new creator or wallet path. Selecting a role carries the exact public role URL through sign-in. One subordinate invitation uses `referrerSignInHref()` and work-email-only entry, or the already-released company share affordance; never expose/reforge an employee list or send an external post. Disabled request capability must be stated honestly with working careers/search/invite actions; it cannot satisfy release's sent-request proof.

Reference lock: `DESIGN.md`, `design/goal-ui/DOCTRINE.md`, and personally inspected `design/goal-ui/captures/xp-company-jobs/after-{1280,390}.png` are the existing-product target, not a new visual language. Preserve white/hairline surfaces, goal typography, one black commit and secondary job actions; copy comes from the shared product contracts. Reuse code-native components; no new imagery, decorative SEO sections or design-system edits. The screenshots are references, not this feature's QA evidence.

## 5. File-owned runnable rows (insert in this exact v1 order)

Register these five children immediately before the retained `SEO-company-pages` row. All use this packet, `row: ROADMAP` and `epic: ROADMAP`; initial registration used `status: todo`, `syncedTo: D-430`. Current status/stamps live in the registry; the December 7 continuation below stamps backend/edge/web D-478 and retains the fresh backend/edge runtime carriers after partial merges. All three stay todo in their existing FIFO positions, with unchanged IDs/lanes/tiers/owns/dependencies. Shared packet/status docs are not output dependencies. Unfinished output holds review/fix/make-green/landing under D-470 (3)(a); isolated dark BUILD/AHEAD remains allowed only through the normal picker under D-315. Existing withheld-draft refresh has the separate D-412 (3) condition below.

1. **SEO-company-contracts**, tier 2, lane `seo-company-contracts`, branch `agent/queue/seo-company-contracts`, no dependencies. Owns new `shared/companySeo.ts`, `shared/companySeo.test.ts`, `docs/plans/SEO-company-pages.md`, `docs/plans/assignments.json`. Lock/export the DTO, normalization, metadata, eligibility, false switch and storage blueprint before downstream logic.
2. **SEO-company-migration**, tier 1, lane `seo-company-migration`, branch `agent/queue/seo-company-migration`, depends on `SEO-company-contracts`. Owns `drizzle/deploy/*_company_seo_snapshots.sql`, `scripts/companySeoMigration.test.ts`, `e2e/company-seo-migration.e2e.ts`, `docs/KIT_V4_BUILD_PLAN.md`, `docs/DEPLOY.md`, the packet and assignments. Add and verify only the additive cache table; do not edit application models. Reserve the actual number in plan §5 at implementation time.
3. **SEO-company-backend**, tier 1, lane `seo-company-backend`, branch `agent/queue/seo-company-backend-complete` (D-537 returns the row to todo on this absent fresh carrier; preserve PR #1994 storage, the D-475 `agent/queue/seo-company-backend-routes` checkpoint merged in PR #2176 and the source prerequisites merged in PR #2360), depends on `SEO-company-migration`. Owns `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/schemaReconcile.test.ts`, new `server/companySeoStore.ts`, `server/companySeoSnapshot.ts`, `server/companySeoDirectory.ts`, `server/companySeoSources.ts`, `server/companySeoService.ts`, `server/companySeoRoutes.ts`, `server/companySeoRefresh.ts`, `server/companySeoStore.test.ts`, `server/companySeoSnapshot.test.ts`, `server/companySeoDirectory.test.ts`, `server/companySeoSources.test.ts`, `server/companySeoService.test.ts`, `server/companySeoRoutes.test.ts`, `server/companySeoRefresh.test.ts`, `e2e/company-seo-store.e2e.ts`, `server/discoveredJobsRoutes.ts`, `server/jobCatalogRoutes.ts`, `server/_core/index.ts`, `server/scheduledJobRegistry.ts`, `shared/scheduledJobs.ts`, `server/scheduledJobsContract.test.ts`, `AGENTS.md`, `docs/PRD.md`, the packet and assignments. Own all runtime integration: migration-matched models/readiness, trusted-source snapshot admission, public lookup/publication endpoints, current visibility checks, bounded refresh, typed failures and telemetry. Proposed public routes: `GET /api/company-seo/directory/:slug`, `/api/company-seo/worldwide/:domain`, and `/api/company-seo/publications`; false switch refuses before new SEO reads/writes. No raw-source or administrative payload.
4. **SEO-company-edge**, tier 2, lane `seo-company-edge`, branch `agent/queue/seo-company-edge-runtime` (preserve `agent/queue/seo-company-edge`'s renderer/selector checkpoint merged in PR #2188), depends on `SEO-company-backend`. Owns new `src/companySeoEdge.ts`, `server/companySeoEdge.test.ts`, `shared/companySeoHtml.ts`, `shared/companySeoHtml.test.ts`, `src/worker.ts`, `wrangler.jsonc`, `shared/sitemap.ts`, `shared/sitemap.test.ts`, `server/sitemapRoutes.ts`, `server/sitemapRoutes.test.ts`, `functions/sitemap.xml.ts`, `server/sitemapCoverage.test.ts`, `server/cloudflareOriginBoundary.test.ts`, `AGENTS.md`, `docs/DEPLOY.md`, the packet and assignments. Implement escaped initial HTML, origin-safe delivery, off-switch passthrough and shared sitemap selection without touching the static prerender generator. The worker routes can land dark; activation still belongs to the parent.
5. **SEO-company-web**, tier 2, lane `seo-company-web`, branch `agent/queue/seo-company-web`, depends on `SEO-company-backend`. Owns new `client/src/lib/companySeo.ts`, `client/src/lib/companySeo.test.ts`, `client/src/pages/ExploreDiscoveredCompany.tsx`, `client/src/pages/companySeo.test.tsx`, `client/src/App.tsx`, `client/src/lib/companyDirectory.ts`, `client/src/lib/seo.ts`, `client/src/lib/seo.test.ts`, `client/src/pages/ExploreCompany.tsx`, `client/src/pages/explore/CompanyJobs.tsx`, `client/src/pages/explore/companyJobs.test.tsx`, `client/src/pages/explore/DiscoveredCompanyJobs.tsx`, `client/src/pages/explore/discoveredCompanyJobs.test.tsx`, `client/src/pages/explore/discoveryHandoff.ts`, `client/src/pages/explore/discoveryHandoff.test.ts`, `client/src/lib/askPrefill.ts`, `client/src/lib/askPrefill.test.ts`, `functions/_middleware.ts`, `scripts/seoRouteCoverage.test.ts`, `design/goal-ui/captures/seo-company-pages/**`, `AGENTS.md`, `docs/PRD.md`, the packet and assignments. Own matching bootstrap/React Query lifecycle, shared metadata/robots cleanup, worldwide company route, existing job/request handoff, one invitation, all visible states and 1280/390 captures. Do not rebuild the drawer or change an auth/creator contract.

Web modularity addendum: `client/src/pages/explore/CompanySeoDirectory.tsx` isolates the new strict-query/source-state boundary from the existing directory composer; `client/src/pages/explore/CompanySeoLoading.tsx` keeps current public jobs visible while lazy route code loads. `client/src/pages/companySeoWorld.test.tsx` isolates worldwide consumer edge cases from directory/router tests, and `docs/plans/DECISION-REVIEW.md` records the standing session review. These are owned by `SEO-company-web`; no new row, dependency, product policy or activation is introduced.

**Retained parent `SEO-company-pages`**: same id/tier/lane/branch; becomes `todo`, this packet and D-430 sync. Depends on backend, edge, web, `SEARCH-worldwide-open-request` and `SEARCH-worldwide-jobs-release`. Owns `shared/companySeo.ts` (release switch only), `e2e/company-seo.e2e.ts`, `scripts/live-qa-signed-in.mjs`, `scripts/liveQaSignedIn.test.ts`, captures, `AGENTS.md`, `docs/BUGFREE_GATE.md`, `docs/DEPLOY.md`, `docs/PRD.md`, `docs/plans/ROADMAP-versions.md`, this packet and assignments. Compose, exercise real flows, enable only this feature when its prerequisites work, verify release and monitor; it does not enable another row's switch. If the global launch bar is unfinished, record that separately rather than claiming it passed. D-537 (Dec 16): `SEO-company-backend` returned to todo on fresh carrier `agent/queue/seo-company-backend-complete` because its routes/refresh are absent on main; this release row keeps todo and waits on that runtime, `COMPANY_SEO_ENABLED=false`.

Other source files are read-only. Especially out of scope: `server/db.ts`, `server/privateReferralRoutes.ts`, private-target/title storage, money/checkout, identity/linking, Terms/Privacy/Refund/Cancellation, provider/account settings, dependencies and unrelated flags. `XP-request-role-title` and `SEARCH-worldwide-open-request` retain their own carriers; preserve their privacy/admission fixes on integration. Shared filenames are integration work, not invented serialization edges or permission to overwrite a holder.

## 6. Commit-sized execution

For each child, first sync its contract/scope with current main and inspect actual callers. Run the smallest listed red-first cases, implement, run focused tests and typecheck, update its Status line, commit and push. Suggested atomic subjects: `Define public company SEO contracts`; `Add migration-first company SEO cache`; `Build trusted company SEO publication`; `Prerender company doors at the canonical edge`; `Connect company SEO doors to the existing request flow`. Split backend storage and endpoint/refresh commits if needed, each independently green. No runtime packet is complete with only contracts or happy-path markup.

The parent first lands executable composed QA while the feature stays off if necessary; only its separately verified release commit sets `COMPANY_SEO_ENABLED=true`. Rollback sets that one switch false, restores ordinary directory pass-through, stops new cache creation/refresh and removes this inventory from sitemap publication, retaining the table and ordinary request recovery. No dependency or new service is approved by this packet.

### December 6 backend continuation: read receipt and 10/10 precheck

`GPT-6.1 Sol · e880` continues D-475's reopened backend on
`agent/queue/seo-company-backend-routes`, integrating main `b6762a744` in
`9fbcb333a`. The primary read decisions through D-477 and the complete execution
addenda, current entry docs, this packet and the previous repo-only outcome.
[#1994](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1994) delivered storage
only; the inherited baseline rerun passed 70 store + 45 snapshot + 72 shared =
187 tests. The primary identified migration 0133's production receipt in
[deploy 46822603727](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46822603727);
this checkpoint does not independently reverify it or revise migration status.
The goal remains identical truthful public facts for company discovery and loops
L1/L2, with no authority, money or identity change; `COMPANY_SEO_ENABLED=false`.

10/10 requires seekers and assistants, on any device, entry path, country and
supported language, to receive the same current public facts. Referrers and
private people never enter this inventory. Missing, expired, corrupt and outage
states stay explicit; concurrency, replay and failed transactions recover without
losing successful evidence. The new store e2e exercises the exported MySQL factory
against immutable 0133 in per-test local disposable databases; missing MySQL fails,
never skips. Keyboard, screen-reader, phone, slow/offline-network journeys and
live screenshots remain edge/web/parent release obligations, unverified here.

Human: a seeker finding a company page wants real jobs and fears a dead end or
private-data leak. Reduce uncertainty (Hirsh, Mar & Peterson 2012, cited in
[`docs/PSYCHOLOGY.md`](../PSYCHOLOGY.md)) through explicit freshness/failure rules;
they should thank us if shown exactly how those rules work. This storage-only
checkpoint claims no new audience funnel results or completed UI journey.

The store checkpoint adds 13 database cases covering concurrent committed
reservations, reverse completion, mutation-free replay/conflict, trigger-induced
rollback/retry, factory restart, exact BIGINT reads/overflow, six-hour expiry,
corrupt evidence, stable/changed lastmod and binary keyset continuation. Fictional
`.com` fixtures pass 21 production serializer checks during test discovery before
any database connection; these checks establish valid fixtures, not SQL execution.
`drizzle(connectionPool.pool)` retains the production factory's database type
without a cast. No local MySQL/Docker is installed; database execution remains
unverified and missing MySQL is a hard failure in the existing MySQL 8 CI path.

Local evidence logs in the approved session temporary directory:
`seo-company-baseline-e880-2i9gbzby.log` (187 baseline tests, exit 0) and
`seo-company-store-e880-discovery-fixed.log` (21 serializer checks, 13 discovered,
exit 0). The explicit e2e typecheck uses an external temporary config extending
the repository config and including the e2e file, because `pnpm check` excludes it.
`NODE_OPTIONS=--max-old-space-size=6144 pnpm exec tsc -p <external-config>` passed
with exit 0 and no diagnostics (`seo-company-store-e880-e2e-types.log`);
`git diff --check` passed. These are fixture/discovery/compiler results; none
establish MySQL transaction behavior or release acceptance.

### December 6 web re-sync and runtime-carrier continuation through D-477

Preserve the builder's docs checkpoint `91675c50e4` in [PR #2197](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2197), reconciling its source `691998ce7` with main `4e91d1801`. Contract exports, dependencies and release gates stay unchanged:

- D-439: §4.2 already carries main's correction from PR #2188. Reuse `shared/referrerPresenceCopy.ts`'s `referrerPresenceLabel` and `noReferrerYetExplainer`; unknown presence stays silent.
- D-445: public indexability here follows §4.2's truthful `ready`-only eligibility, not blanket indexing of empty pages. Healthy empty stays `noindex,follow`; unavailable, not-found, hidden and invalid states stay noindex and outside the company sitemap.
- D-452 (8): the six-hour schema ceiling never waives at-least-hourly source refresh or refresh on company-page open when the copy is older than 15 minutes. Web reads/revalidates authoritative documents and shows successful source-check times, never client fetch time; backend/source owners retain reads and scheduling.
- D-469: Workday is never read through any endpoint, crawler or proxy. Keep the company's own careers-page link; only independently permitted sources may supply jobs.
- D-477: the current shared shell and design/copy contracts outrank old reference screenshots. Reuse them without an ad-hoc shell redesign or obsolete rail/copy recreation.
- D-373 (6)/D-475, December 6 checkpoint: §5 restores fresh backend/edge runtime carriers after partial merges. PR #2176 (`730da63162`, in main) adds store e2e after #1994, not lookup/publication routes, collection/cursor schema or source/refresh integration; internal `listCurrent` is not the public feed. PR #2188 adds renderer/selector helpers, not the edge handler, Worker delivery or server/Pages sitemap wiring. Its escaped JSON did not establish a DOM ID at that checkpoint; published web `982e8e33e` now establishes `script#skipwait-company-seo-data` and the direct DTO endpoint/status/redirect handoff. The ec45 claim was the December 6 record; current ownership follows the official picker, preserving the web carrier/PR #2197 and every published checkpoint. New runtime carriers still need official future claims; never copy/discard unpublished work. Output dependencies and parent acceptance remain; `COMPANY_SEO_ENABLED=false`.

10/10 precheck: an arriving seeker sees truthful waiting language and keeps the selected role through sign-in; unknown presence never becomes false zero. The referrer invitation remains work-email-only and private. Desktop/phone, keyboard/screen-reader, supported-language, any-country/entry-path and slow/offline/empty/error journeys still require runtime and live proof under §9. Human: reduce uncertainty (Hirsh, Mar & Peterson 2012, [`docs/PSYCHOLOGY.md`](../PSYCHOLOGY.md)), without manufacturing employee supply or a sent/seen request.

### December 7 execution continuation through D-478

Official UNBLOCK `GPT-6.1 Sol · 1126`, marker `b8da0f42f`, continues
[PR #2203](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2203) against main
`e03c21628b828605ff3f708091f2fdfd148ff330`; the register's December 7 continuation
records the D-430–D-478 read receipt. D-478 changes no SEO runtime contract.
The latest web block is `GPT-6.1 Sol · 2b48`'s `49c8a7934`, with published
`982e8e33e` in draft [PR #2197](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2197).
Prior [CI 47709988996](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47709988996)
has six TypeScript diagnostics and 11 failing tests, neither reproduced nor fixed
by this docs-only continuation.

Backend still owes `server/companySeoRoutes.ts`, `server/companySeoRefresh.ts`,
trusted-source admission, current visibility/presence/demand joins, app/scheduler
integration and the strict public collection/cursor schema. Edge still owes
`src/companySeoEdge.ts`, Worker/Pages delivery, actual origin smoke and both
runtime sitemap consumers. Preserve #1994/#2176 and #2188; internal
`listCurrent` and renderer/selector helpers do not complete those outputs.
The authoritative ref/PR audit found no old or proposed runtime work branches and
no renewed open backend PR. Backend `b691e3e2c` (ea25, Dec 5) and edge
`361c713b5` (6c11, Dec 6) heartbeats are history. Fresh runtime carriers in §5
require official future claims and must preserve every later published checkpoint;
unpublished work remains its owner's.

Web retains its branch/status and `SEO-company-backend` dependency. D-470 (3)(a)
holds review/fix/make-green/landing until real backend output is done. D-412 (3)
permits refreshing an existing withheld draft only when dependencies already have
current green open PRs making landing imminent; that condition is absent here.
Isolated dark BUILD/AHEAD is possible only through normal picker eligibility.
Clear only the false-completion/dispatch block after the correction lands; this
ruling dispatches no MAKE GREEN, takes no web source and never marks missing
output done. The existing 10/10/Human precheck above and §9 runtime/live proof
remain required; money/privacy/auth/migration/source permissions/protected CI and
release gates remain, with `COMPANY_SEO_ENABLED=false`.

### December 7 backend runtime execution contract (061f)

The official BUILD claim `a54c4ccdb` on `agent/queue/seo-company-backend-runtime`
continues main `8e143c448` after the D-474–D-478 preflight. PRs #1994/#2176
are merged storage checkpoints. Production migration job
[143262041577](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46822603727/job/143262041577)
records `apply 0133_company_seo_snapshots.sql` and `migration gate passed: 1 applied`.
This is the existing prerequisite receipt, not new database or live feature proof.

Technical amendments, permitted by §11 and D-370's edit scope, resolve the inspected
runtime gaps before implementation. `jobRuns` has no progress/cursor field: its
existing lease and counts govern the bounded tick, while the existing 0133
reservation counter/`updatedAt` retains per-domain attempt progress before source
I/O. Add `CompanySeoStore.listRefreshDue(limit, nowMs): Promise<string[]>` with at
most 25 historical-integrity-checked domains, including expired/reservation-only
rows, ordered by oldest attempt/domain. A bounded SQL left join finds listed primary
directory domains with no inventory row; no fabricated cursor, error-field state,
new table or migration. Failures retain prior successful evidence and rotate an
attempted item behind older work. Hidden/ambiguous identities are re-resolved on
every lookup, refresh completion and publication; inventory is never authority.

Additional exact targets are `@server/companySeoDirectory.ts`,
`@server/companySeoSources.ts`, `@server/companySeoService.ts` and their focused
`.test.ts` files, plus `@shared/companySeo.ts`/its test for the strict bounded public
collection/cursor contract. These helpers split the backend-owned integration
without importing private business DTOs. `registerCompanySeoRoutes(app, deps)`
mounts the three §5 GET endpoints; `createCompanySeoRefresh(deps)` composes the
existing scheduler with at most 25 attempts, at most four in flight and 12 seconds
per lookup. The page-open freshness target is 15 minutes and scheduled due time
50 minutes; bounded backlog and source failures remain explicit, never a claim of
complete worldwide enumeration or uninterrupted hourly success.

Source prerequisites add only `@server/discoveredCompanyJobs.ts` and its existing
unit tests for a bounded `maxAgeMs` dependency (default six hours, zero forces a
source read; existing ownership/robots/pacing/deadline/concurrency unchanged), plus
`@server/jobSources/ashby.ts` and its existing tests to exclude explicit
`isListed:false` before normalization discards that evidence. SEO never trusts old
Ashby catalogue rows: admission requires a new complete guarded read with no old
conditional validator, or fails closed. Other unsupported/unproven/degraded sources
also fail closed. This adds no crawler, provider, dependency, flag, source-permission
exception or business/private/money write. Directory catalogue projections require
verified current source identity, exact selected source id and unclosed jobs;
worldwide identity requires healthy exact official-domain discovery before a fresh
owned-board read. Optional fresh presence/demand errors stay unknown/omitted.

10/10 and Human remain the prechecks above: identical truthful public facts for
seekers and assistants, no hidden/private resurrection, fresh evidence rather than
fetch time, and honest recovery on every device, entry path and network. Tests
must cover off/no-I/O, spoofed names, current hidden/alias changes, source removal,
public-field canaries, strict collection bounds, stable lastmod, source refresh and
failed/expired reservations. The switch remains false; composed desktop/phone,
signed-in, exact-release and parent activation proof remain separate.

### December 16 edge delivery continuation (f3fd)

Official takeover `752dcf799` on `agent/queue/seo-company-edge-runtime` read current main `93781d6bd`, the task's `syncedTo` D-478 plus every newer entry through D-529, this packet and the previous repo-only outcome (PR #2188 renderer/selector only; the prior holder left claim commits with nothing unpublished). Read decisions do not change the edge contract.

Delivered dark (`COMPANY_SEO_ENABLED=false`), on the same branch:

- `src/companySeoEdge.ts` (`7417e4f60`): canonical-host GET/HEAD company door for `/explore/:slug` and `/companies/:domain`. Reads the strict document from the container binding at `/api/company-seo/{directory|worldwide}/...`, validates status/identity/expiry/body bounds, keeps only safe `open`/`post` context across a 308 alias redirect, rewrites only the current Pages shell metadata and `#root` with native HTMLRewriter, preserves security headers, strips cookies/authorization/Set-Cookie/stale validators, caps shared caching at 60 s and the document's remaining validity, serves 404 noindex and 503 `no-store` + `Retry-After`, and passes directory traffic through unchanged while off.
- `src/worker.ts` + `wrangler.jsonc`: only `skipwait.me/explore/*` and `skipwait.me/companies/*` join the canonical guard (https + `skipwait.me`); API, sitemap and skipwait.tech paths are unchanged.
- `server/sitemapRoutes.ts` + `functions/sitemap.xml.ts` (`e0f125f4d`): on, the container reads the store directly with current listed/hidden directory visibility and reports omissions; the Pages fallback reads the paginated `/api/company-seo/publications?cursor=<nextCursor>` feed with an 8 s deadline, strict schema validation and visible degraded notes. Off keeps both legacy sitemaps uncalled against the new feed.

Local verification: 8 focused files / 212 tests (edge 40, sitemap routes 9, coverage 8, boundary 5, worker jobs 9, renderer 19, sitemap 25, contracts 97) passed; `pnpm check`, `pnpm build`, design-token audit, migration lint, deploy-trigger audit and `git diff --check` passed. `pnpm exec tsx server/companySeoEdge.smoke.ts` passed against real local HTTP container/Pages origins (one container document read, one Pages GET, no credential leak, assets/CSP preserved; feature-off one Pages HEAD and zero container calls). Cloudflare route->origin delivery on the deployed Worker and live acceptance remain UNVERIFIED; no logs are linked because the local outputs are session-only.

Dependency gap (D-373 (6)): `SEO-company-backend` is marked done via PR #2360, but main still lacks `server/companySeoRoutes.ts` (`/api/company-seo/directory|worldwide|publications`), trusted admission and `server/companySeoRefresh.ts` (its PR body says the row is not completed). The edge row is dark and test-proven only; enabling `COMPANY_SEO_ENABLED` must wait for those backend outputs. No backend file is changed here.

### December 17 backend carrier recovery (D-537)

Checked main `c9daf3d2a`: PR #2710 merged edge `8a1648638`, PR #2197 merged web `541f9b68b` and PR #2360 merged backend `6f9606808`. `SEO-company-backend` is counted done because its branch merged, but the packet's runtime files `server/companySeoRoutes.ts`, `server/companySeoRefresh.ts`, `server/companySeoDirectory.ts`, `server/companySeoSources.ts`, `server/companySeoService.ts` and their tests are absent on main and in every origin branch and worktree; no `/api/company-seo/` route is mounted in `server/_core/index.ts` and no company SEO job is wired in `server/scheduledJobRegistry.ts` or `shared/scheduledJobs.ts`. The edge reads `/api/company-seo/directory|worldwide/...` and the Pages sitemap reads `/api/company-seo/publications`, so an enabled switch would answer 503/404 for every company.

D-537 returns `SEO-company-backend` to `todo` on absent fresh carrier `agent/queue/seo-company-backend-complete` (ID, lane, tier, title, owns, dependencies and order unchanged; the helper modules named in §4.3 and their tests are added to its owns), `syncedTo: D-537`. The retained `SEO-company-pages` row keeps `todo` and now waits on that runtime. `COMPANY_SEO_ENABLED=false`; no source, schema, copy, price, legal, login, identity or privacy change; the edge, web and store files on main are untouched. Required CI and protected auto-merge unchanged.

### December 17 parent release continuation (3b4b)

Official takeover `351111fc8` on `agent/queue/seo-company-pages` (previous holders left claim commits only) read the newest decisions through D-542, this packet and current main `434345b86` (merged here as `23c7433c1`). The prerequisites are on main: PR #2779 merged the backend runtime (`server/companySeoRoutes.ts`, `companySeoRefresh.ts`, `companySeoDirectory.ts`, `companySeoSources.ts`, `companySeoService.ts`, the route mount in `server/_core/index.ts` and the hourly `company-seo-refresh`), PR #2710 the edge and PR #2197 the web door. The release flips `COMPANY_SEO_ENABLED` to `true` in `shared/companySeo.ts`; `false` remains the one-line rollback (the edge passes directory traffic to Pages, the routes answer 404, refresh reads nothing and both sitemaps keep the legacy company list).

`e2e/company-seo.e2e.ts` is the composed proof on the released switch: a synthetic directory company publishes its two open jobs (a closed job and a legacy private target never appear); alias and primary domains answer 308 to the stored slug; hidden answers 404; empty is 200 `noindex`; failing, stale and expired answer 503 with `Retry-After`/`no-store`; the stored worldwide document serves its own job; `/api/company-seo/publications` and `/sitemap.xml` list only current ready doors; and the JS-disabled renderer carries the same facts and links. Browser journeys at 1280 and 390 use the existing composer (a job pick opens the drawer with the posting link); the worldwide request button carries the role URL into `/ask`; a listed domain redirects to `/explore/<slug>`; hidden/empty/failing/stale/expired doors explain themselves with working back/retry actions. Captures: `design/goal-ui/captures/seo-company-pages/{directory,worldwide}-door-{1280,390}.png`.

Release integration: switch pins in the contract, store, snapshot, renderer and sitemap suites assert the released value; the container sitemap, Pages sitemap and refresh registration tests pass their rollback switches explicitly; the legacy directory-door client suites mock `COMPANY_SEO_ENABLED: false` so the rollback path keeps its coverage; `e2e/company-jobs.e2e.ts` keeps its preview on the rollback switch; `e2e/referral-title.e2e.ts` gives its synthetic company a secondary public domain (the role link lives there) while `acme.example` stays primary for referrer routing, and waits for the catalogue query before picking.

Local proof: 13 focused suites / 374 tests; `pnpm check`; `pnpm build`; `e2e/company-seo.e2e.ts` 6/6 against the built server and local MySQL 8; `e2e/referral-title.e2e.ts` 2/2; captures inspected at 1280/390. Live release verification (canonical SHAs, edge HTML, sitemap, switch-on behavior) and the 24-hour Sentry watch follow the deploy (D-497); `COMPANY_SEO_ENABLED=false` remains the rollback. Required CI and protected auto-merge unchanged.

## 7. Red-first tests and controls

Builders write behavioural tests before logic; a missing new feature is the expected initial failure, not a reason to weaken an existing test.

| Owner / test | Setup and observable assertions |
|---|---|
| Contracts / `shared/companySeo.test.ts` | Directory alias and normalized worldwide domain resolve one canonical; mailbox/IP/credentials/encoded slash/oversized inputs fail. Strict DTO rejects every forbidden identity/private field, stale/future/inconsistent time, bad URL, oversized payload and unknown version. One verified live job is eligible; empty, degraded, stale, hidden and caller-asserted eligibility are not. |
| Migration / both migration files in §5 | Real MySQL: empty install, compatible existing table, replay, interrupted apply and deliberately incompatible column/index/FK. No business table/data changes; checksum runner accepts only the exact SQL. |
| Backend / `server/companySeo*.test.ts`, store e2e | Real source adapters/fixture store: directory and proven worldwide success; no write from an arbitrary spoofed jobs request; correct alias after directory admission; hidden-domain fallback denied. Older refresh completing last cannot restore old jobs/indexing. Clock-controlled six-hour boundary, board removed, source degraded, optional presence/demand failure, corrupt row, unavailable DB and feature-off. Assert exact statuses/public bodies and absence of private sentinels in JSON/publication/logs. |
| Presence / backend tests | A paused/full verified employee still means present; suspended account/person does not; unknown read never becomes none. No availability/count/id output. Directory demand 0/1/2/3 and canonical-person aliases use the existing public result; unlisted demand never appears. |
| Edge / `server/companySeoEdge.test.ts`, `shared/companySeoHtml.test.ts` | Execute the handler with real Request/Response and injected container/origin I/O: initial company title/H1/jobs/canonical without JS; escaped hostile source strings and closing-script payload; single metadata set; unchanged Pages asset URLs/CSP; no cookies/authorization/Set-Cookie in shared data; noncompany, off, noncanonical host, POST and internal paths retain their boundaries. Assert 308/404/503, deadline failure, cache expiry, ETag/length/encoding and HEAD. Follow with an actual local Worker-to-origin smoke, not a source-string test. |
| Sitemap / existing runtime sitemap tests | Both surfaces publish the same eligible company set; stale/empty/hidden/duplicate/failed/redirected worlds absent. Current company HTML agrees with feed. Static and legacy public-job controls unchanged; lastmod stays stable on a read and changes with content, never fabricated from current time. |
| Web / `companySeo.test.tsx` and owned helper tests | Actual router + React Query: matching bootstrap shows immediately, expires/revalidates, cannot bleed into a different company; canonical/robots survive first render and reset on navigation. Directory/worldwide selection carries exact role/company through signed-out sign-in to the existing request payload; no extra send. Loading, empty, unavailable, offline, retry, source link and one work-email invitation remain usable, with feature-off parity. |
| Parent / `e2e/company-seo.e2e.ts` | Production-built, JS-disabled company request has truthful HTML and links; JS-enabled directory/worldwide requests use the existing creator. Test redirect after directory admission, empty/degraded/expired document, hidden identity and an HTML/private-target canary. Assert source/role identity, once-only send/spend behaviour via existing sandbox evidence, matching sitemap/robots, 1280/390 functional journey captures and no horizontal overflow/errors. |

Controls include the existing company-directory/public-payload, company-jobs, discovery handoff, ask-prefill, privacy/private-job exclusion, sitemap/static-prerender and route-coverage suites. Extend existing consumer assertions where the public contract intentionally changes; never re-pin source text or relax a private-field guard. Do not put real users, searches, credentials or private artifacts in fixtures/captures.

## 8. Concurrency, failure and observability

- Canonical domain uniqueness plus generation-checked writes prevents duplicate publication and late-refresh resurrection. Re-resolve directory visibility on read/publication, not only when caching. Conflicting company identity yields unavailable/404 as appropriate, never a guessed union.
- A job closure or board becoming empty removes that job from a new document; expiry removes indexability without requiring a successful refresh. Never let HTTP/CDN lifetime exceed the source deadline. Optional aggregate failure cannot manufacture a count.
- Collapse concurrent refreshes per identity; retain existing board concurrency/deadline limits. A bounded job batch records its real success/failure/progress through existing jobRuns. No new provider calls while off and no automatic paid escalation.
- Sanitized telemetry: document state/cache outcome, source failure, render failure and publication counts; no domain/query attached to a person, email, tokens or raw provider body. Existing consent-respecting client events may count company-door/request actions, never forge a successful send. Establish the first measurable baseline before claiming movement.

## 9. Definition of done

Each builder supplies its red-first/focused results, typecheck, production build where runtime changes apply, source/token/migration/deploy-trigger checks applicable to its paths, exact-head required CI and protected PR. Migration proof precedes schema code. No independent review is a landing gate under D-370. Docs/owned Status move with the same push; a merged child is not the parent's completed acceptance.

Parent acceptance additionally requires:

- Exact canonical web/API SHAs, readiness and active API revision, all seven release lights, and the BUGFREE_GATE basics; verify pages contain the expected release's HTML and current Pages assets. No workers.dev exposure.
- Functional company-search → directory and worldwide company page → sign-in/role carry → sent request under two minutes, using existing demo-account QA transport/sandbox and no real payments. Work-email code → first referrer decision under two minutes and live seeker/referrer/employer core journeys remain part of the overall D-430 evidence; do not substitute an admin demo in production. Admin QA is sandbox-only; retain the owner's own signed-in production look.
- Every changed journey screen at 1280 and 390, no open journey live-QA bug or 10/10-gap issue, no unavailable promised action, no private payload/HTML leakage, and no dead end. Inspect actual pixels, not only DOM text or a passing build.
- Both sitemap implementations, meaningful JS-disabled HTML, metadata/robots/status/cache boundaries and hidden/expired deletion behaviour verified on the exact release. A scoped 24-hour production Sentry watch names its release and routes; elapsed time alone is not a clean-watch receipt.
- If another row's request/job release is not active, retain this switch off and state the exact missing acceptance; do not enable or close that row here. Founder outreach and public announcement retain D-430/D-087 gates.

## 10. Review / self-check questions

For each answer attach file/line or executed proof: Can a spoofed name/domain enter the inventory? Can a hidden company reappear through a domain URL or stale sitemap? Can a private target, demand identity or employee count reach any public channel? Do initial HTML and client navigation agree on canonical/content/robots? Can an old refresh or HTTP cache outlive validity? Does the actual edge hit Pages once with current assets, preserve security headers and avoid internal-route exposure? Is role/company context preserved through the real existing creator, and is one invite honest? Are migration, off-switch, rollback and exact-release proofs separate from build/merge success?

## 11. Stop / escalation boundary

Stop only the affected action for an actual contract conflict, unproven source ownership, unavoidable owner-reserved change, missing verified migration or a permission/credential barrier. Post the exact task/head, failing boundary and safe evidence through the picker/coordination route. A technical alternative within these rules gets a stated, justified packet amendment; do not invent money, login, legal, visibility or paid-provider policy. Do not block all feature development for incomplete acceptance or a client-local limitation; use the picker's supported continuation/avoid route as appropriate. Preserve other holders and all unpublished work.

## 12. Owner questions and references

No owner decision is required to build this bounded, default-off design. New spending, owner-named posts, protected settings/secrets and the founder-locked rules retain their existing boundaries. The exact edge origin behaviour is a required engineering smoke, not an assumed owner action.

Primary technical references read December 1, 2026 (rationale, not product acceptance):

- https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics — meaningful initial HTML, matching canonical and intentional HTTP/robots states; do not rely on JavaScript removing an initial noindex.
- https://developers.cloudflare.com/workers/configuration/routing/routes/ — a route Worker's `fetch(request)` reaches its configured origin; a route is not itself a target for same-zone Worker fetch. Verify the actual Pages deployment topology in the edge smoke.

## Status

- SEO-company-pages: done — 266a14ef7 — DeepSeek V4.1 Flash · 3b4b — 2026-12-17 — release commit flips `COMPANY_SEO_ENABLED=true`; composed `e2e/company-seo.e2e.ts` (6/6 locally against built server + MySQL 8), `e2e/referral-title.e2e.ts` (2/2), 374 focused tests, `pnpm check`, `pnpm build`, captures at 1280/390 in `design/goal-ui/captures/seo-company-pages/`; live release verification and the 24 h Sentry watch remain UNVERIFIED until the deploy; `COMPANY_SEO_ENABLED=false` is the rollback.
- SEO-company-web: deepseek-v4.1-flash · 9733 — 2026-12-16 — MAKE GREEN takeover `ccf6b3723`; merged current `origin/main` (resolved seo/CompanyJobs/DiscoveredCompanyJobs/middleware/docs conflicts, kept new company SEO route in route-loading/goal-coverage pins), fixed NodeList/Set iteration type errors and stale web test expectations; `pnpm check`, focused 151 tests and branch CI `49765281521` passed on `174f2603b`; 1280/390 captures and live acceptance remain UNVERIFIED; `COMPANY_SEO_ENABLED=false`.
- SEO-company-web unblock: GPT-6.1 Sol · 1126 — 2026-12-07 — [PR #2203](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2203): corrected runtime carriers/upstream dispatch holds; preserved draft [PR #2197](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2197) (`982e8e33e`); runtime/live UNVERIFIED; `COMPANY_SEO_ENABLED=false`.
- SEO-company-edge: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · f3fd — 2026-12-16 — edge handler `7417e4f60`, Worker routes and container/Pages sitemap consumers `e0f125f4d` built dark; 8 focused files / 212 tests, `pnpm check`, `pnpm build`, audits and local HTTP origin smoke passed; backend lookup/publication endpoints and refresh still absent on main (D-373 (6)); Cloudflare route->origin and live acceptance UNVERIFIED; `COMPANY_SEO_ENABLED=false`.
- SEO-company-edge: in progress — GPT-6.1 Sol · 6c11 — 2026-12-06 — public renderer + selector: 115 tests, explicit four-file typecheck and diff check passed (exit 0); edge/native/backend feed/runtime/build/live UNVERIFIED; `COMPANY_SEO_ENABLED=false`.
- SEO-company-migration: landing — GPT-6.1 Sol · da20 — 2026-12-02 — [#1909](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1909): integrated main `dbcb8a91a`, preserved 0133 and its 16 MySQL cases; prior [CI 46780627592](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46780627592) passed; integrated-head CI and production checksum/readiness remain unverified.
- SEO-company-backend: in review — Claude Code · db76 — 2026-12-17 — takeover `ff974b97c` on `agent/queue/seo-company-backend-complete` (previous holder pushed no work), main `7c263a314` merged. Built: `companySeoDirectory.ts` (directory/presence/demand joins, uninventoried primary domains), `companySeoSources.ts` (selected verified catalogue source with unclosed jobs, Ashby re-read in full, exact official-domain discovery before a fresh owned-board read, every other case fails closed), `companySeoService.ts` (identity re-resolved on every lookup, refresh completion and publication; 6 s page-open wait, 15 min freshness, 30 cold worldwide checks a minute, opaque job ids, links on the company's domain or proven board only), `companySeoRoutes.ts` (three GET routes, off -> 404 before the service is built) and `companySeoRefresh.ts` (`company-seo-refresh`: 25 a run, 4 at a time, 12 s each; nothing while off). Local: 56 new focused tests; 26 affected files / 584 tests on the merge with main `1e83ed476`, `tsc --noEmit`, vite and esbuild builds, registry validation `[]`, scope check and diff check pass. Tests were written alongside the code, not red-first. No migration or new dependency; `COMPANY_SEO_ENABLED=false`; real-MySQL refresh, runtime journeys at 1280/390, edge composition and release remain UNVERIFIED.
- SEO-company-backend: fresh carrier todo — deepseek-v4.1-flash · 0393 (salvaged ZCode · cc13 draft) — 2026-12-17 — D-537: PR #2360 (`6f9606808`) merged only storage/source prerequisites; `server/companySeoRoutes.ts`, `companySeoRefresh.ts`, `companySeoDirectory.ts`, `companySeoSources.ts`, `companySeoService.ts`, their tests, the `/api/company-seo/` route mount and scheduler wiring are absent on main `c9daf3d2a`, so the row keeps todo and moves to `agent/queue/seo-company-backend-complete`; routes/refresh, runtime journeys and release remain UNVERIFIED; `COMPANY_SEO_ENABLED=false`.
- SEO-company-backend: done — dad0730da — Claude Code · 226f — 2026-12-16 — [PR #2360](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2360) landed after merging current main and resolving `DECISION-REVIEW.md` keeping both entries; the PR carries the trusted-source publication/publication-feed and bounded refresh prerequisites only (strict paginated feed, due-refresh enumeration, guarded read cache age, unlisted Ashby exclusion). `COMPANY_SEO_ENABLED=false`; trusted admission/routes/refresh and the parent release remain separate. Local full gate and required CI proof recorded in the landed report.
- SEO-company-backend: in progress — ZCode GPT-6.1 Sol · dbcc — 2026-12-09 — draft [PR #2360](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2360): integration of main `6402db2e4` preserves source prerequisites; local five suites/265 tests, `pnpm check`, `pnpm build`, diff check, design-token audit, migration lint and deploy-trigger audit passed; merged repair [PR #2383](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2383) clears the historical immutable 0137 setup cause; resulting CI and trusted admission/routes/refresh, runtime journeys and release remain UNVERIFIED; `COMPANY_SEO_ENABLED=false`.
- SEO-company-backend: MAKE GREEN takeover — DeepSeek V4.1 Flash · 1648 — 2026-12-16 — merged current `origin/main` into `agent/queue/seo-company-backend-runtime` repeatedly (latest `ddbb18a29`), resolving `discoveredCompanyJobs` (maxAgeMs cache ceiling with the careers-site refresh invalidation), its test import and the `DECISION-REVIEW` entries without dropping either side; exact-head CI passed fully on `7da4d99e8`, `2c50f69e8`, `941f72355` and `983e7c8fa` (typecheck, build, three shards, e2e journeys, CodeQL); `pnpm check` and focused 231 tests re-verified. Draft PR #2360 remains; trusted admission/routes/refresh, runtime journeys and release remain UNVERIFIED; `COMPANY_SEO_ENABLED=false`.
- SEO-company-pages architecture: GPT-6.1 Sol · 0e35, 2026-12-01 — claim `e9eb10e0c`; packet/five-row split, 244 focused tests, registry invariants, decision-ID check and typecheck passed; implementation, migration, activation and live acceptance unverified.
- SEO-company-contracts: done — GPT-6.1 Sol · 32af — 2026-12-01 — source `af4130853`, PR #1880, CI `46677209287` (11,131 tests passed/18 skipped); local full gate 600s timeout/incomplete, separate build/focused/audits passed; SEO off, parent runtime/live acceptance unverified.

### December 6 bounded edge renderer precheck and evidence

10/10 for this checkpoint means seekers and assistants receive current public jobs,
source links/dates and honest empty/failure states without JavaScript, on any entry
path, country or device. Keyboard and screen-reader users get native links and
headings; hostile text stays text, optional unknowns stay unknown, and no private
field or low demand count can enter any output. Phone/desktop pixels, supported
language journeys, slow/offline behavior and signed-in sends require composed
edge/web/release proof and remain unverified. Human: reduce uncertainty about real
jobs and source freshness (the existing uncertainty principle in
[`docs/PSYCHOLOGY.md`](../PSYCHOLOGY.md)); no invented supply or outcome.

This worker directly read packet §§4/5/7, `shared/companySeo.ts`,
`shared/companyPageHtml.ts`, `shared/referrerPresenceCopy.ts`, `shared/moneyCopy.ts`,
the unchanged pure `referrerSignInHref`, `shared/companyDemand.ts`, discovery
handoff and the existing company/jobs views. The primary owns the complete
current-instruction preflight; these reads are not a claim to repeat it.
`renderCompanySeoHtml(document, nowMs)` returns shared metadata, escaped root HTML,
safe versioned bootstrap JSON and page/breadcrumb-only JSON-LD. Directory primary
links reuse `companySeoRedirectPath(identity, {open:"1"})`; worldwide primary links
search `/explore?q=<official-domain>` until the web child supplies its validated
request handoff. Job links remain the exact public apply URLs; one subordinate
invitation calls the actual work-email sign-in helper. Existing shared privacy
prose is preserved. No collection/feed, creator, flag, configuration or source
ownership change is introduced.

Red command: `pnpm vitest run shared/companySeoHtml.test.ts --maxWorkers=1`;
exit 1, expected unresolved `./companySeoHtml` before implementation. Evidence is
`company-seo-html-red.log` in this worktree's Git directory. Green command:
`pnpm vitest run shared/companySeoHtml.test.ts shared/companySeo.test.ts --maxWorkers=1`;
exit 0, two files / 90 tests passed in 12.92 seconds, recorded in
`company-seo-html-green.log` in the same Git directory. `git diff --check` passed
with exit 0 (`company-seo-html-diff-check.log`).
`shared/referrerPresenceCopy.test.ts` is absent at this head. The initial
`NODE_OPTIONS=--max-old-space-size=6144 pnpm check` exited 0 at `eaf010131`
(`baseline-pnpm-check-20261206T070514447754Z.log` in this worktree's Git directory),
but may have overlapped edits and does not certify these new files or the final
implementation. Production build, local Worker-to-Pages smoke, sitemap integration
and release acceptance remain unverified.

Search-cost correction: the existing worldwide DOM test first failed as expected
(exit 1; 17 passed, one failed; `company-seo-html-search-cost-red.log`), then the
renderer restricted allowance/charge copy to directory request actions. After the
selector's inherited-target compatibility fix, combined renderer/contracts/sitemap
tests passed (exit 0; 115 unique tests, three files;
`seo-company-edge-sitemap-es5-tests-green.log`). The explicit four-file typecheck
covers `shared/companySeoHtml.ts`, `shared/companySeoHtml.test.ts`,
`shared/sitemap.ts` and `shared/sitemap.test.ts` under the repository configuration;
`NODE_OPTIONS=--max-old-space-size=6144 pnpm exec tsc -p <external-config>` and the
scoped `git diff --check` both passed (exit 0;
`seo-company-edge-sitemap-es5-types-green.log` and
`seo-company-edge-sitemap-es5-diff-green.log`). Logs/config/build-info stay in this
worktree's Git directory. The selector remains a pure helper; runtime sitemap
consumers and legacy behavior are unchanged. There is no backend feed, production
wiring or flag change in this checkpoint. Initial edge unit results do not prove
the latest edge revisions or native smoke; edge/native/backend feed/runtime/build/
live acceptance remains UNVERIFIED, with `COMPANY_SEO_ENABLED=false`.
