# SEARCH-universal: one search box for company name, job title, job link or company website, leading to the careers job page (D-394)

Tier 2 · lane `search-universal` · branch `agent/queue/search-universal-d463` · epic D-174 · depends on `D-174-seeker-journey-build`

## Why

Owner, Nov 24 (D-394): "Let users search by job title, url, company name (and then get career job links) let
users have the freedom to search as they like". D-360 set this direction (Nov 18, "users are never asked for job
IDs"); today search answers company names only, and "product designer" returns nothing.

## The build

The one search box on `/explore` (and the home search) accepts anything and decides what it is:

1. **A job link** (any `https://` posting URL): the existing job-link preview resolves company and role; the
   result opens that company with the job picked, ready to ask, and shows "Apply on the careers site" to the
   posting itself.
2. **A company website** (`stripe.com`, `https://www.stripe.com`): resolves to that company, directory first,
   then discovery (`SEARCH-work-domain` rules).
3. **A company name**: today's typeahead (directory, then worldwide discovery).
4. **Anything else** (a job title, skill or keyword): searches catalog job titles (and locations) across all
   companies with jobs, newest first, each result showing company, title, location, "Referrers here" or
   "No referrers yet", "Apply on the careers site" (the job's `applyUrl`) and "Ask for a referral".

One server endpoint answers all four (`GET /api/search?q=`), with Zod-validated input and output, a length cap
and a rate limit; no new data source and no paid API. Empty states say what to try next and offer the "invite
someone inside" action for companies with no referrer (D-360 (5)).

## Tests (red first)

Classification of each input kind; title search ranks exact phrase first and only returns open catalog jobs;
URL and website inputs resolve to the right company; the presence label matches `referrerPresence`; signed-out
search works; captures of each result kind at 1280 and 390.

## Acceptance

Focused tests, `pnpm check`, required CI, captures; on the deployed exact SHA, typing "product designer", a
Greenhouse job link, `stripe.com` and "Neutrinos" each lead to a careers job link or the company's jobs.

## D-463 continuation contract (December 7, 2026)

Read receipt: `GPT-6.1 Sol · 4dea`; main `1fa3b5ceb` integrated at `6515c9369`; current instructions through D-478 and D-463/D-441 verified. The later main `951b873b4` changes landing content only, with no overlap in this API step. Merged PR #1583 predates D-463; the current carrier previously held claim/main-merge commits only, with no D-463 implementation delta or PR.

Human / 10/10 precheck: a seeker searching a title and city wants relevant roles, fears unexplained other-city results and expects an honest local verdict. Uncertainty reduction (Hirsh, Mar & Peterson 2012, `docs/PSYCHOLOGY.md`) supports saying when no local jobs matched without hiding alternatives. Preserve location precedence, ranking, strict legacy responses and real errors; consuming UI must make empty/unavailable/offline states clear across devices and accessible entry paths. Loops L1/L6; measure search-to-job/company completion in the consuming flow, with no telemetry change here.

Owned atomic targets: `@shared/search.ts`, `@server/search.ts`, `@server/search.test.ts`, this packet. Export strict `searchLocationResultSchema` / inferred `SearchLocationResult`, with optional `SearchResponse.locationResult = { location, state: matched | none | unavailable }`. Only text searches with an effective location and existing `locationDetails=1` receive it. Preserve explicit-location-over-inline and whole-company-name precedence. `matched` comes from separately ranked rows with `locationMatch=true`; `none` requires a successful enabled catalog search; `unavailable` reuses this request's `catalogState`. Thrown catalog reads remain errors. No verdict for no-location/URL inputs; no new fields by default. Signatures, request parameters, ranking, grouping, sources, switches, money, sign-in and privacy remain unchanged; no dependency, env or migration.

Client continuation: always request the existing `locationDetails=1`, including inline-city queries, then consume `locationResult` for the city-empty explanation. This API step changes no client file. Landing/explore wording, pasted-link role behavior, accessible empty/error/offline UI, 320/390/1280 captures, integrated typecheck/build, exact required CI and canonical-SHA acceptance remain unverified. `SEARCH-dual-bar-chips` and LOC sibling scopes/statuses remain separate.

Focused verification: `pnpm exec vitest run server/search.test.ts --maxWorkers=1 --testTimeout=30000` from the assigned worktree reproduced 10 failing / 48 passing tests (58): the inline no-local response expected `locationResult: { location: "bengaluru", state: "none" }` and received `undefined`. All existing D-441 tests passed. After implementation, 57 passed and the unchanged first cold-gazetteer test exceeded 30 seconds (31.5 s). The same focused command with CLI-only `--testTimeout=60000` passed all 58 tests in 114.28 s (cold load 45.7 s); assertions and repository timeout configuration are unchanged. `git diff --check` passed. No full-suite/build or release proof is claimed.

## LOC-gazetteer implementation contract (D-464/D-468)

Continuation receipt: Cline · 34d0, Dec 5 2026; main `4ab03d53676158498eff1e73c71575d093b85c01`, instructions/BRIEF/PRD/AGENTS, continuity/collaboration/delegation/gate, current queue and D-464–D-468 inspected. Official takeover `d9ebc90a8` followed one 25-second live-lock retry. The published branch held only claims; the unpublished Cline GPT-6 · 8570 draft in its separate worktree was inspected and copied into this isolated continuation without modifying the original. Prior receipt and source evidence date to Dec 4 on `7ea5c5b89`. No prior gazetteer PR exists. Main was merged before implementation; location integration and activation remain separate.

Human: a seeker choosing where to work wants their own city's name to work, fears irrelevant jobs and expects city/region/country context. Endowed progress and reduced effort (Nunes & Drèze 2006; Fogg, `docs/PSYCHOLOGY.md`) support recognizable aliases and explicit ambiguous choices. They would thank us for a local lookup that sends no location query to a provider. Loop L6; measure location selection and search completion in the consuming rows, without adding personal-coordinate telemetry here.

10/10 precheck: preserve Unicode names and aliases, show country/region for ambiguity, rank equal name matches by population, retain countries and regions without cities, never guess a missing region, and return no result for empty/invalid queries. The data/API must work on every device and without network access after deployment, with no browser bundle growth or paid service. Keyboard/screen-reader, loading/error/offline UI and signed-in journeys belong to LOC-typeahead/LOC-job-places; this row proves their server data contract, not those unbuilt journeys.

Plan/owned targets: `@scripts/build-gazetteer.mjs`, `@scripts/buildGazetteer.test.ts`, `@server/data/gazetteer.json`, `@server/gazetteer.ts`, `@server/gazetteer.test.ts`, this packet. Extend the target set for the mandated attribution only to `@client/src/pages/About.tsx` and new `@client/src/pages/aboutAttribution.test.tsx`; `@AGENTS.md` records the new server data owner and `@docs/plans/DECISION-REVIEW.md` the bounded session rating. Add `@package.json`'s build command only to copy the data to `dist/data/gazetteer.json`: the measured 12 MB JSON module transform exceeds the test budget; a native lazy file read avoids it, and the existing Dockerfile copies dist already. No dependency, env, migration, payment, auth, legal or feature-switch change. `@design/goal-ui/captures/loc-gazetteer/**` preserves the attribution before/after and built-preview evidence.

Contract first: `gazetteerSchema` validates version 1, GeoNames attribution/license, checksummed sources and a discriminated city/region/country list. Every place has its source id/name/ascii name/aliases/country/population; regions carry their admin1 code, cities a nullable known region code, source feature code and two-decimal latitude/longitude. IDs/codes are unique and references valid. Unknown or malformed fields fail before output replacement. Source order cannot change output bytes. City rows include populations over 15,000 plus national capitals from cities15000, excluding PPLX neighbourhoods and non-current settlements. Missing regions stay null, never an invented parent.

Exports: `createGazetteer(data)` returns a read-only index with `places`, `get(id)`, `search(query, { limit, countryCode, kinds, exact })` and `ancestors(id)`; matches include the place, country, nullable region and qualified label. `loadGazetteer()` lazily reads and validates the bundled server JSON once, with a rejected load remaining visible. No route is mounted. The build CLI uses the already-installed tsx/fflate/Zod, downloads only cities15000.zip, admin1CodesASCII.txt and countryInfo.txt with deadlines/bounds, or reads those same cached files via `--input-dir`; `--output` selects the atomic output. No full alternateNames archive is needed: GeoNames' own readme says the city field is sufficient unless language tags are needed.

Verification: red-first generator/lookup tests, deterministic offline generation and checksum readback, real global-data alias/hierarchy/ambiguity checks, malformed/duplicate/Unicode/coordinate/empty/failure cases, typecheck, build, design/migration/trigger gates and required CI. Attribution uses the existing policy frame with desktop/phone captures. Source modules are unmounted, so no live search behavior or activation is claimed here; consuming rows retain their acceptance.

Sources checked Dec 4 2026: https://download.geonames.org/export/dump/readme.txt (columns, cities15000 selection and alternate-name sufficiency), https://www.geonames.org/export/ and https://creativecommons.org/licenses/by/4.0/ (commercial redistribution with attribution and modification notice). Public source snapshots and their SHA-256 values are in the generated metadata; no user data enters them.

## LOC-typeahead implementation contract (D-464)

Continuation preflight, December 7, 2026: primary `GPT-6.1 Sol · 3e60`, official takeover `9cbc075c0`, branch `agent/queue/loc-typeahead`. Fetched main `46e2e3c2732bcf0d643af8573e6522473b4d5641` is integrated and pushed in `e2ebc7273`. BRIEF/PRD/AGENTS, decisions through D-478, BUILD_CONTINUITY/COLLABORATION/DELEGATION/BUGFREE, this packet, MAGIC_GAUGE/AGENT_READY/PSYCHOLOGY and DESIGN were read in the primary preflight. The previous 22 unique branch commits contained no implementation. Scope is resolved by [#2129](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2129), `781d738e9` ([CI 47513021883](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47513021883)); gazetteer [#2118](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2118), `63bdb3a75`, and job-place matching [#2186](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2186), `b31e5586d`, are landed. No LOC-typeahead implementation PR exists at this checkpoint. Separate SHARE architect work is pushed at `896c107cb`, has no PR, remains unlanded and is untouched. December 8 make-green read receipt for `ZCode GPT-6.1 Sol · b0f3`: local `origin/main` `2241271122e3e4792e42158ba4323a5356d30c4c` and complete base/ours/theirs registry values inspected; D-480 checked and does not alter this contract. The main merge preserves all main rows and the branch's published LOC ownership expansion and existing `syncedTo: D-480`.

Human: a seeker choosing where to work wants their city's name recognized, fears a wrong-location search and expects a qualified, editable choice. Reduced effort (Fogg B = MAP) and endowed progress (Nunes & Drèze 2006), cited in `docs/PSYCHOLOGY.md`, support recognizable aliases and remembering only the person's own choice. They would thank us for truthful alternatives, a clear way to remove the preference and no automatic guess. Loop L6; preserve the field-free `journey_location_set` event and measure location-to-results completion without sending typed places or coordinates as analytics properties.

10/10 target, not proof: signed-out visitors and signed-in seekers, referrers and admins can use the same public read on desktop and phones, across landing one-box queries, `/explore` and the active `/jobs` filter. Unicode and supported-language aliases retain readable city/region/country context worldwide; ambiguity offers choices rather than silently choosing. Remembered selections and clearing work across return visits. At 1280/390/320 there is no clipped menu or horizontal overflow; phone inputs are 48px, targets at least 44px, focus visible, and keyboard/screen-reader/IME interaction is complete. Slow, empty, invalid, throttled, failed and offline states preserve free text and distinguish no match from unavailable suggestions, with an honest retry. A first useful location and real matching jobs should be reachable within 30 seconds; recommendations never invent a country count or remote eligibility. Signed-in audience journeys, signed-out public reads, actual browser captures and canonical exact-release proof are still owed.

Reference lock: the primary's current Explore browser baseline and `DESIGN.md` control layout, tokens, typography, focus and motion; Refero craft informs clarity without a redesign. The [WAI-ARIA APG editable list-autocomplete combobox](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-autocomplete-list/) supplies keyboard/focus semantics. The primary inspected the [21st.dev combobox candidate](https://21st.dev/@coss.com/components/combobox) and its MIT source; no code is copied and its Base UI dependency is not adopted. Before/after evidence must be real captures in this row's owned folder.

Contract and data flow:

- `GET /api/locations?q=` is public, read-only and `no-store`, with strict input/output schemas in `shared/locationSearch.ts` and at most 10 suggestions containing only `{ id, kind, label }`. Unicode folding, qualified aliases and population ranking use the bundled server-only GeoNames index, plus `Remote` and `Remote in <country>`. No coordinates or gazetteer bundle reach the browser or a provider.
- Invalid input returns strict 400, throttling returns 429 with `Retry-After`, and a failed gazetteer read returns 503; only a successful no-match read may return an empty suggestion list. Bound public admission to 60 requests per client per minute and 5,000 transient keys, including expiry and bounded saturation behavior. These are local read/memory bounds, not a user quota or a product-policy change.
- `PREFERRED_LOCATION_MAX = 200`: existing qualified labels exceed 80 characters and the active jobs API already admits 200. The remembered browser preference remains a string; no database column, migration or new persistent place identifier is introduced.
- One-box trailing-place inference lives on the server in `server/locationSearch.ts`, called by `server/search.ts`. Recognize up to three geographic-name words, excluding a leading `Remote in` prefix from that bound. Keep Remote's country scope. An explicit location and a matching whole company name take precedence; short country codes are inferred only after explicit `in`. Unicode folding must not consume ordinary title/company words or force a guessed place.
- `LocationPicker` uses React Query with a debounce, cancellation and stale-response protection. Keep DOM focus in the editable combobox, expose the active option and listbox accessibly, support arrow keys/Enter/Escape/Tab and IME composition, and retain clear/free-text/retry/offline operation. Preserve Explore's 400ms preference save and field-free journey event. `JobsResultsFilters` is the active `/jobs` caller; `GoalJobs` remains the fallback. Counts and location-match verdicts come from the server; never manufacture a zero for country suggestions.

Exact runtime/test targets for the primary's coordinated workers:

- Contracts: `@shared/locationSearch.ts`, `@shared/locationSearch.test.ts`, `@shared/jobLocation.ts`, `@shared/jobLocation.test.ts`.
- Server: `@server/locationSearch.ts`, `@server/locationSearch.test.ts`, `@server/locationRoutes.ts`, `@server/locationRoutes.test.ts`, `@server/search.ts`, `@server/search.test.ts`; `@server/_core/index.ts` is limited to the `registerLocationRoutes` import and mount.
- Client: `@client/src/components/location/LocationPicker.tsx`, `@client/src/components/location/locationPicker.test.tsx`, `@client/src/components/location/useLocationSuggestions.ts` only if the hook is needed; `@client/src/pages/Explore.tsx`, `@client/src/pages/goal/discovery/GoalJobs.tsx`, `@client/src/pages/jobs/JobsResultsFilters.tsx`, `@client/src/pages/jobs/locationFilter.test.tsx`.
- Existing caller regressions: `@client/src/pages/explore.test.tsx`, `@client/src/pages/explore/universalSearch.test.tsx`, `@client/src/pages/goal/discovery/discovery.goal.test.tsx`, `@client/src/pages/jobs/JobsResultsPage.test.tsx`. `@docs/plans/GOAL_UI_COVERAGE.md` registers the new shared component under LOC-typeahead (D-167 §6.3); `@client/src/test/goalPagesBoundary.test.ts` admits the new Goal-token component through its explicit `AUDITED` boundary; it must retain the existing audit assertions.
- Later real journey/capture proof: `@e2e/location-typeahead.e2e.ts`, `@design/goal-ui/captures/loc-typeahead/**`. Documentation: this packet, `@docs/plans/assignments.json` (only LOC-typeahead), `@AGENTS.md` (living map), `@docs/BRIEF.md`, `@docs/PRD.md`, `@docs/DECISIONS.md` (existing-decision receipt) and `@client/public/llms.txt`.

No provider, device position, browser gazetteer, new dependency, environment key, database schema, sign-in, payment, legal text or feature-switch change is part of this slice. The queue remains `todo` until actual completion evidence; only its owned paths and `syncedTo: D-478` advance here. Other rows, ordering, claims and the separate D-477 dual-bar redesign remain unchanged.

Verification owed: shared-schema valid/invalid/unknown-field cases, Unicode/qualified aliases/ranking/Remote and conservative one-box precedence, rate/memory/error contracts, late-response cancellation, keyboard/IME/clear/free-text/loading/empty/retry/offline behavior and existing caller regressions. Then typecheck, applicable runtime/build/design checks, real public and signed-in journeys at 1280/390/320, exact required CI, and canonical web/API release verification. Record actual command output, screenshots and timing separately. Gauge target (unmeasured): intent 2 · win 2 · trust 2 · return 2 = 8/8, supported by remembered editable intent, quick real results, honest failure states and saved progress. Agent target (unmeasured): read 2 · act 2 = 4/4, through the documented public JSON read and named browser controls. Neither target is a measured success or release claim.


CI follow-up targets (December 9, a4b9): `@client/src/components/goal/goalBoundary.test.ts` registers the same new Goal-native component without changing its assertions; `@client/src/pages/jobs/JobsResultsLayout.test.tsx` exercises the replacement editable location control, server count and URL update; `@client/src/pages/goal/discovery/goalShare.goal.test.tsx` supplies the real React Query provider to the fallback view. All other parity assertions remain.

## LOC-job-places compute-on-read contract (D-464)

Human: a seeker choosing India or Karnataka wants the same Bengaluru jobs, fears irrelevant results and expects the posting's location to remain truthful. Effort reduction (Fogg B=MAP, `docs/PSYCHOLOGY.md`) means one location choice, not repeated city searches. No employer, eligibility or worldwide-remote claim is inferred from an ambiguous name.

10/10 precheck: city/region/country ancestry and aliases work in any script; ambiguous source names never acquire a guessed parent; Remote respects any stated geography; unknown text stays searchable and unchanged. Matching precedes limits, counts and pagination; all five result facets keep their disjunctive semantics. Browsing remains signed out, keyboard/screen-reader controls, layout and request actions are unchanged, empty/error/offline states remain explicit, and no provider receives location queries. Existing saved location is the honest return cue; no new telemetry, promise or money move.

`server/jobPlaces.ts` resolves source text and compiles a query matcher over the bundled gazetteer. Until a separately registered migration supplies persisted place IDs, `server/jobPlaceFilter.ts` resolves distinct stored location/work-mode pairs on read and binds their original values into SQL before the search limit. `/api/jobs/results` reads that vocabulary, totals, facets and page in one read-only snapshot; `/api/companies/:slug/jobs` filters its already loaded company catalog. Sync keeps its existing raw strings; no unused derived field is computed or silently persisted.

`/api/search` accepts optional `locationDetails=1` and only then returns each job's `locationMatch` boolean. The explore client requests this representation for an explicit preferred location and uses the server verdict for its existing local/elsewhere headings. Older strict clients never receive the new field. Raw locations and every existing price, source and referral action remain unchanged.

Targets: `@server/jobPlaces.ts`, `@server/jobPlaces.test.ts`, `@server/jobPlaceFilter.ts`, `@server/jobPlaceFilter.test.ts`, `@server/search.ts`, `@server/searchRoutes.ts`, `@server/search.test.ts`, `@server/jobExplorerStore.ts`, `@server/jobExplorerStore.test.ts`, `@server/jobCatalogRoutes.ts`, `@server/jobCatalogRoutes.test.ts`, `@shared/search.ts`, `@client/src/pages/explore/universalSearch.ts`, `@client/src/pages/explore/UniversalSearchResults.tsx`, `@client/src/pages/explore/universalSearch.test.tsx`, `@client/public/llms.txt`, `@e2e/jobs-results.e2e.ts`, this packet, `@AGENTS.md`, `@docs/BRIEF.md`, `@docs/PRD.md` and `@docs/plans/DECISION-REVIEW.md`. D-370 full edit rights cover the missing read-path targets; no dependency, column, migration, feature switch, user position, payment, sign-in or legal change. Existing Goal UI is the visual reference lock: no layout/type/color/copy redesign.

Verification: resolver/filter edge cases, caller route/store/client suites and typecheck; real MySQL hierarchy, remote scope, complete facets and a local job beyond 200 candidates; desktop/phone explore rendering; exact required CI and canonical acceptance remain separate from local proof. No deployment or completed journey is claimed by this contract.

## LOC-job-places make-green receipt (December 6, 2026)

Cline GPT-6 · 63e0 resumed official takeover `114f6946d`, preserving implementation `2ef378d69` and PR #2186. Read current main `760b554e9`, this packet, BRIEF/PRD, AGENTS, BUILD_CONTINUITY, COLLABORATION and decisions through D-477. D-464's existing compute-on-read contract and 10/10 precheck above remain unchanged: source location text stays truthful, Unicode aliases and conservative ambiguity work worldwide, Remote keeps geographic scope, and failures never become empty-as-success. No new UI, migration, dependency, price, auth, legal, provider or feature-switch change.

CI run `47623981515` reproduced compiler failures on Unicode regex literals and Map/Set iteration under the existing TypeScript target, plus the 10 KB brief limit. Local typecheck reproduced all seven compiler errors; the local brief reproduction failed with 68 other focused tests passing. Repair targets are `@server/jobPlaces.ts`, `@server/jobPlaceFilter.ts`, `@docs/BRIEF.md`, this packet and `@docs/plans/DECISION-REVIEW.md` for the additive main-merge conflict. Runtime RegExp construction and array-based iteration preserve Unicode matching; the existing packet/PRD retain the detail removed from the one-page brief. Existing resolver, SQL-filter, caller, component and database checks stay unchanged.

On the main-integrated tree, `pnpm check --incremental false` exits 0, seven focused suites pass all 179 tests, `pnpm build` exits 0, design-token audit passes (511 files), and migration lint, deploy-trigger coverage and diff checks pass. The brief is 10,231 bytes. The full local suite was interrupted after two unrelated provenance-CLI failures (27 tests took 349 seconds), with host load around 170 and a separate gate reporting `spawnSync git ENOBUFS`; it is not a full-gate pass. Exact-head CI, local MySQL preparation/journey, rendered desktop/phone proof and canonical acceptance remain pending. Shared dependency manifests exactly match the existing node_modules checkout; no install was run.

Exact repair candidate `02ed353cf` passed [all required CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47663579331): all three unit shards and their aggregate, typecheck, production build, CodeQL and 303 end-to-end journeys, including `e2e/jobs-results.e2e.ts`'s real-MySQL snapshot/hierarchy/pagination test. The optional local MySQL setup also completed 69 migration applications then 0 on replay, with its additive-schema comparison warning retained; its journey startup failed at the existing test seeder's step-up send (401), so no local signed-in/browser proof is claimed. Integrated the subsequent offer/circle-only main `858d5d4a5` conflict-free; that new head requires its own CI before landing. Canonical release and desktop/phone visual acceptance remain unverified.

## SEARCH-dual-bar-chips follow-up (`D-477`, depends on `SEARCH-universal`)

- **Goal:** Adopt the dual-input universal search pill + `Try:` quick-search chips from `webapp/src/pages/Index.tsx` across `GoalLandingV9.tsx` (`/` under `D-449` hero `"Get referred by people who work there."`) and `Explore.tsx` (`/explore`), rendered strictly with `--g-*` Goal tokens.
- **Layout:** Combined bordered rounded search container holding (1) search input (`"Job title, company or job link"`), (2) subtle vertical/horizontal divider (`border-g-hairline`), (3) location input (`"City, country or Remote"` with `MapPin` icon), and (4) single black `Search` button (`data-g-primary`), plus a `Try:` row of quick preset chips (`Wipro`, `Stripe`, `Engineer in Bengaluru`, `Remote roles`) that populate query/location cleanly on click.
- **Guardrails (`D-176` / `D-086`):** Omit Vibecode's `(Verified insiders)` / `(Pool + Meanwhile)` chip suffixes and `[Insiders]` / `[Open pool]` directory badges (`D-176`), omit hardcoded waiting counts, and keep `MEANWHILE_ENABLED` copy strictly scoped to real active server data when its separate switch flips.

## Status
- SEARCH-dual-bar-chips: takeover — Claude Code · 226f — 2026-12-15 — branch agent/queue/search-dual-bar-chips — takes over the quiet claim at `edb9bae0e`; no work yet. Depends on LANDING-link-first and SEARCH-universal (build-ahead only); D-508's link-first bar governs `/`, so read it before changing the landing.
- LOC-typeahead: implementation checkpoint — Cline GPT-6 · a4b9 — 2026-12-09 — [PR #2313](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2313), `cfb350b1b` [CI 48198225509](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48198225509) passes typecheck/build and all unit shards; real component 1280/390/320 captures show 44/48px inputs, no overflow/page errors and keyboard selection/clear. CodeQL scoped-Remote regex replaced by token parsing with direct regression proof; new exact CI owed. Shared E2E #2366 and full-app/canonical acceptance remain unverified.

### Prior dated receipts

The December 5 scope block and gazetteer wait below are historical, resolved by #2129 and #2118 respectively; the current continuation contract above records the landed dependencies. These prior receipts do not claim current blockers or release acceptance.

- LOC-job-places: make-green — Cline GPT-6 · 63e0 — 2026-12-06 — [PR #2186](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2186): repair `02ed353cf` passed exact CI including 303 e2e journeys; integrated main `858d5d4a5` for a fresh required-CI run; canonical/viewport acceptance remains unverified.
- LOC-typeahead: scope unblocked — Claude Code · bc3f — 2026-12-05 — the block at `9e334b24b` (owns omitted the files that mount `GET /api/locations` and replace the fixed location list) is answered: owns now adds `server/_core/index.ts` (the one `registerLocationRoutes` mount line), `client/src/pages/Explore.tsx` (the `LocationBox` datalist on /explore) and `client/src/pages/goal/discovery/GoalJobs.tsx` (the /jobs location filter). The landing box needs no client file: one-box queries reach the location through `splitTrailingLocation` on the server. No other scope, behaviour or switch changes; the build still waits for LOC-gazetteer (dependsOn).
- LOC-gazetteer: in progress — Cline · 34d0 — 2026-12-05 — official takeover `d9ebc90a8`, isolated continuation `agent/session/34d0-loc-gazetteer` for carrier `agent/queue/loc-gazetteer`; 35,833 places rebuild byte-identically, 4 suites/36 tests, production build, packaged lookup and fresh no-JavaScript 1280/390 attribution captures pass; typecheck pending, broad local suite interrupted after unrelated failures, exact-head CI/landing unverified.
- LOC-typeahead: blocked — GPT-6.1 Sol · 363c — 2026-12-05 — claim `20bc85249` on `agent/queue/loc-typeahead`; main `c5b761ecc`; D-464–D-468 and prior PRs #2118/#2120 inspected. The assigned `owns` excludes `server/_core/index.ts` (needed to mount `/api/locations`) and `client/src/pages/Explore.tsx` (still uses the fixed datalist); no `LocationPicker` consumer or `/api/locations` route exists on main. Can ownership include the required registration/callers, or should another row own integration? No runtime changes; tests/CI unrun.

- Dec 3 2026: D-464 adds worldwide locations like LinkedIn: LOC-gazetteer (bundled GeoNames-derived places, free, server-side), LOC-typeahead (any place in the box and in queries) and LOC-job-places (jobs matched up the city, region and country hierarchy), ahead of JOURNEY-seeker-10 (Claude Code · a746).
- Dec 4 2026: D-468 asks LOC-gazetteer to keep each city's latitude and longitude (2 decimals) and feature code, and drop neighbourhood entries (PPLX), so MOBILE-near-me can pick the nearest city on the server (`docs/plans/MOBILE-near-me.md`) (Claude Code · db76).
- Dec 3 2026: D-463 sharpens acceptance (the box and explore page say 'Job title, company or job link'; a city with no matches says so; a pasted link names the role) and moves this row ahead of JOURNEY-seeker-10 (Claude Code · a746).

- SEARCH-universal: in progress — GPT-6.1 Sol · 4dea — 2026-12-07 — branch `agent/queue/search-universal-d463`, main integration `6515c9369`; D-463 opt-in API contract has semantic red evidence and 58/58 focused tests passing; client/viewport/required-CI/canonical acceptance remains unverified. Merged #1583 predates this repair.
- SEARCH-universal / SEARCH-dual-bar-chips: updated owns to include scripts/prerender-public-pages.tsx, snapshot parity tests, and Search-button e2e/live-qa selectors so D-463 and D-477 Search CTA copy align without pre-JS snapshot flash — Gemini · d477 — 2026-12-06.

## D-506 (Dec 10 2026): P0, restore the universal box on the landing page

The owner said: "no the landing page had url and search".

**What broke:** the Dec 7 landing rebuild (`517f94fab`) changed the phone landing's "Company, job title or job link" box to "Search companies". The live page `e15797f54` shows that on phone and desktop. `/explore` still says "Company, function or industry".

**Fix first, as its own PR if needed.** In `client/src/pages/goal/home/GlobalLandingHero.tsx`, `GoalMobileLanding.tsx`, `shared/landingContent.ts` (plus the es and pt-BR twins) and `client/src/pages/Explore.tsx`:
- The label and placeholder say "Job title, company or job link".
- The form is no longer named "Company search".
- A pasted https link of up to 2,048 characters is sent untruncated to the job-link path. Today the box's `maxLength` of 120 cuts real job links, and the server's 200-character query limit must not refuse a link.

Prove it with captures at 320, 390 and 1280 and a test for a pasted 300-character link.
