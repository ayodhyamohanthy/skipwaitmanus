# ROADMAP-versions: what ships in Base (go-live), v1, v1.1 and v2 (D-426)

Owner, Dec 1 2026: "I'm telling you what to build. You decide the golive and give versions. Think what's required for base version, what's required for version 1, version 1.1 version 2 etc. Push the features accordingly." This file is that plan. The queue order in `docs/plans/assignments.json` follows it: Base rows first, then v1, then every other open row in its existing FIFO order, with the new v1.1 and v2 rows at the end.

## The one number

Google, ChatGPT and LinkedIn are the default because they answer almost every query at once. SkipWait's answer is a verified employee who can refer you. On Dec 1 2026, 2 of the 39 directory companies had a verified referrer (both internal or test companies), every job in common title searches read "No referrers yet", and the sitemap held 59 pages. So each version is judged first by **reach**: the share of searches that end at a company with a reachable verified referrer. Features that do not move reach, trust or speed wait.

## Base: go-live (the public launch)

Goal: every visitor can find any company's jobs and take one honest action there; nothing broken, nothing misleading, money safe.

| Row | Status | What it adds |
|---|---|---|
| BUG-1730, BUG-1731, BUG-1756, BUG-1757, BUG-1759 | in progress | The live-QA defects on /jobs, /explore and /referrer (BUG-1760 merged as #1808) |
| SEARCH-worldwide-open-request | building | A waiting request to any company in the world (D-363, D-423) |
| SEARCH-company-first-jobs | new, below | A company search shows that company's jobs first; other companies' mentions are labelled |
| SEARCH-worldwide-jobs-release | implementation verified locally; release acceptance pending | Turns on a worldwide company's careers-board jobs (D-424) |
| SEARCH-worldwide-request-release, SEARCH-find-every-company, SEARCH-jobs-more-sources | new (D-431) | [Every company found, its careers jobs from every permitted source, and the referral request everywhere](SEARCH-every-company.md) |
| SEARCH-careers-site-detect, SEARCH-jobs-index, SEARCH-jobs-results-page | new (D-431, D-432) | [LinkedIn-style job search](SEARCH-every-company.md): careers page found and always linked, title search across every proven board worldwide, a results page with filters and a detail panel |
| SEARCH-board-discovery-migration → SEARCH-board-discovery → SEARCH-board-discovery-providers → SEARCH-board-discovery-integration → SEARCH-board-discovery-release | released Dec 17 2026 (`BOARD_DISCOVERY_ENABLED = true`; `false` is the rollback) | [Four added rows](SEARCH-board-discovery.md) separate SQL, provider catalog, integration and release. Common Crawl scopes only; Wikidata enumeration refused; release proof in `docs/qa/board-discovery.md`. No global/full D-465 coverage claim; canonical live check and 24 h Sentry watch follow the deploy. |
| MOBILE-v2-release, MOBILE-app-shell, MOBILE-install, MOBILE-device-native | new (D-435) | [On a phone, SkipWait works like an app](MOBILE-app-experience.md): one app shell, the one-screen landing and sign-in released, install prompt, the phone's own features |
| PRIVACY-erasure-workflow → PRIVACY-erasure-recovery-contracts → PRIVACY-erasure-recovery-migration → PRIVACY-erasure-recovery → PRIVACY-erasure-release | workflow built off; recovery packet registered, implementation unverified | [Durable repair](PRIVACY-erasure-recovery.md) for reproduced premature/duplicate completion notices precedes the retained [release](PRIVACY-erasure-workflow.md); provider retention and founder-named disposable live-account gates remain |
| BYOR-release | new, below | Turns on the seeker's one-time invite link (D-090): every seeker can bring the one person they know |
| REACH-contracts → REACH-migration → REACH-backend → REACH-ui → REACH-dashboard | packet-backed Base build/release (D-429/D-430) | Recorded company-resolution reach and the private founder outreach list; collection remains unimplemented/off until the release row |
| XP-company-jobs-scannable, XP-cookie-notice, XP-landing-mobile → XP-landing-mobile-release | build/release acceptance (D-430) | The first-experience fixes from the Dec 1 walk and signed-in journeys; the mobile preparation stays off; `MOBILE_LANDING_V2` flips in `MOBILE-v2-release` after agent journeys at 390/320 (D-435 (4)), and `XP-landing-mobile-release` records the post-launch comparison and the founder's phone note (`docs/plans/XP-first-experience.md`) |
| XP-request-role-title-migration, XP-request-role-title | packets ready; implementation unverified | [Migration-first title display](XP-request-role-title.md), preserving private-job exclusion and unchanged money inputs |
| COPY-landing-referral-cost | queued | The landing states today's pricing, not the retired "every ask costs the same" |
| LAUNCH-qa-fixes | queued | The remaining launch QA fixes |
| QA-a11y-gate, QA-slow-network | new (D-438) | [Accessibility and slow/offline-network proof](QUALITY-ten-gaps.md) in live QA: axe at 1280/390 plus keyboard-only core journeys; slow-4G page budgets and an offline mid-request check |
| FEEDBACK-contracts → FEEDBACK-migration → FEEDBACK-upload-settlement-migration → FEEDBACK-api / FEEDBACK-ui → FEEDBACK-admin-ui → FEEDBACK-release | packet-backed Base build/release (D-472/D-480) | [Give Feedback](FEEDBACK-give-feedback.md): five types, optional private screenshot and independent diagnostics/identity choices. December 9 adds durable multipart-operation receipts before image bytes and terminal provider proof before erasure; migration/API/client composition and release remain unverified, `GIVE_FEEDBACK_ENABLED` stays off. |
| OFFER-early-bird-contracts → OFFER-claim-button-shell / OFFER-early-bird-pricing-ui → OFFER-early-bird-release | packet-backed Base build/release (D-474) | [Bottom-left Claim offer pill and BETA Early Bird pricing](OFFER-early-bird-claim.md): gift-icon `Claim offer` pill above the sidebar avatar and on landing, plus elevated `BETA · Early bird pricing` presentation on `/plans` and `/pricing` with every frozen price unchanged; starts off behind `EARLY_BIRD_OFFER_ENABLED` |
| CLARIFY-*, AUTOFILL-*, UNFURL-* | packet-backed 10/10 Base/v1 builds (D-475) | [Owner-approved 10/10 platform gaps](TOP-ten-ten-gaps.md): pre-accept anonymous 1-question micro-clarification, instant deterministic PDF resume-to-profile autofill, and company-specific Open Graph unfurling for `/refer/:company/:alias`, `/fast/:code` and `/r/:token`; all start off behind switches |
| PITCH-*, DM-KIT-*, CIRCLE-*, DRIVE-*, PAYFORWARD-*, PREP-* | packet-backed Zero-Begging & Network Growth builds (D-476) | [Zero-begging UX & whole-network loops](NETWORK-growth-and-zero-begging.md): 3-slot Referral-Ready Builder + tone check, Referrer DM Auto-Reply / Bio / QR Kit, Trusted Referral Circles (alumni, friends, cohorts, layoff pods), Shareable Team Hiring Drives (`/drive/:slug`), Hired -> Insider Pay-It-Forward, and 3-Bullet Insider Prep Notes; all start off behind switches |

**Go-live gate (decided under D-426):**
1. Every Base row done and verified live on the canonical site, with captures at 1280 and 390.
2. All seven release lights green and the `docs/BUGFREE_GATE.md` basics green on that release; no open live-QA `bug` issue older than 24 h.
3. At least 10 real companies (not SkipWait, not demo or test domains) with at least one verified referrer. This is the one gate code cannot meet: it is founder recruiting at the most-requested companies (the demand list shows where), inside the same system (D-360 (6)). Launching to "No referrers yet" everywhere spends the launch spike on disappointment.
4. The announcement itself is a post in the owner's name, so it waits for his per-item yes (D-087, D-089).
5. **The first-experience bar (D-430):** each audience's core journey passes end to end on the live site with demo accounts, every screen on it at 1280 and 390 with no open live-QA bug or "10/10 gap" issue, search to sent request under 2 minutes, work-email code to a referrer's first decision under 2 minutes, and no dead ends. The owner pitches only after this passes.

## v1: the supply engine (the first 30 days after go-live)

Goal: referrers arrive and come back. Done when 50 real companies have a verified referrer, the median time to a referrer's first answer is under 72 h, and the OPEN pilot result is recorded.

| Row | Status | What it adds |
|---|---|---|
| OPEN-contracts … OPEN-release | queued (D-425) | Referrers find opted-in candidates for their own company's open roles |
| SEO-company-contracts → SEO-company-migration → SEO-company-backend → SEO-company-edge / SEO-company-web → SEO-company-pages | released (D-430/D-497) | [Executable company-door packet](SEO-company-pages.md): source-proven public jobs, canonical initial HTML/client metadata and eligible-only sitemap. Backend runtime landed in PR #2779; `SEO-company-pages` flips `COMPANY_SEO_ENABLED=true` (`false` is the rollback) with composed proof `e2e/company-seo.e2e.ts` and 1280/390 captures. Live release verification and the 24 h Sentry watch follow the deploy |
| SHARE-contracts → SHARE-migration → SHARE-storage → SHARE-api → SHARE-ui → SHARE-qa → SHARE-waiting-request | packet-backed v1 build/release (D-427/D-430) | [Six file-owned children](SHARE-waiting-request.md), then the retained release parent; seeker-owned public company/role sharing into normal verified review. Runtime, migration and release remain unimplemented/unverified. |
| D-099-bonus-pages | queued | Sourced referral-bonus pages (loop L5) |
| REASONS-coach-contracts → REASONS-coach-migration → REASONS-coach-durable-store → REASONS-coach-provider-route → REASONS-coach-ui-qa → REASONS-coach-release | packet-backed v1 build/release | [Five children and retained release](REASONS-coach-release.md): durable free-only admission and a sole-provider coach; baseline stays dark, implementation/migration/release unverified |
| AUTH-email-link-code, AUTH-email-link-release | queued | Email link plus code sign-in for everyone (D-406) |
| D-048-R-employer-talent | queued | Employer talent page acceptance |
| D-048-R-employer-billing | acceptance verified — D-048-R-employer-billing | Signed-in 1280/390 QA and employer-route 24 h Sentry check recorded in [the release evidence](../../design/goal-ui/captures/employer-billing/release-20261202/README.md) |
| DEVICE-SIGNIN-seeker-release | owner | Seeker passkeys after the owner's phone and laptop check |
| PUSH-contracts → PUSH-migration → PUSH-backend → PUSH-integration → PUSH-web → PUSH-qa → PUSH-notifications | packet-backed v1 build/release (D-427/D-435) | [Six file-owned children](PUSH-notifications.md), then retained release: device opt-in, quiet/capped private updates through the existing worker; email unchanged. Runtime, migration and activation unimplemented/unverified. |
| SEEKER-wait-contracts → SEEKER-wait-backend → SEEKER-wait-ui → SEEKER-wait-expectation | packet-backed v1 build/release (D-438) | [Three file-owned children and retained release](SEEKER-wait-expectation.md): first-visibility 90-day median above both canonical-person privacy floors, honest sparse/offline context and separate admin cohorts. Switch starts off; runtime and live acceptance remain unimplemented/unverified. |
| I18N-hindi | new (D-438) | [Hindi](QUALITY-ten-gaps.md), the first D-093 language; hidden until the founder-batch human review of money, legal and trust strings |

## v1.1: trust and return (days 30 to 60)

Goal: people come back and believe the outcomes. Done when outcomes are recorded on at least 30% of accepted referrals and the 30-day return of seekers is measured against v1 (target set from v1 data).

| Row | Status | What it adds |
|---|---|---|
| OUTCOME-tracking | released Dec 17 2026 (`REFERRAL_OUTCOMES_ENABLED = true`; `false` is the rollback) | [Six file-owned children](OUTCOME-tracking.md), then retained release: private independent reports and seeker-consented company buckets at three seekers/three referrers. Proof in `docs/qa/referral-outcomes.md` and `design/goal-ui/captures/referral-outcomes/`; canonical live check and 24 h Sentry watch follow the deploy. |
| TRUST-scoring-contracts → TRUST-scoring-migration → TRUST-scoring-backend → TRUST-scoring-ui → TRUST-scoring-release | packet-backed v1.1 build/release (D-478) | [Five file-owned children](TRUST-two-sided-scoring.md): mutual referrer (`referrals -> landed interviews`) and seeker (`decided requests -> landed interviews`) rating, 0–100 score above a 3-item floor and accountability/readiness checks; private by default, waiting requests unpenalized, switch starts off |
| ALERTS-contracts → ALERTS-migration → ALERTS-backend / ALERTS-ui → ALERTS-referrer-joins | released Dec 17 2026 (`ALERTS_DIGEST_ENABLED = true`; `false` is the rollback) | [Four file-owned children + retained release](ALERTS-referrer-joins.md): "Tell me when a referrer joins at X" and matching new jobs, one email a day at most (D-060) with RFC 8058 one-click unsubscribe. Proof in `docs/qa/alerts-digest.md` and `design/goal-ui/captures/alerts-digest/`; canonical live check and 24 h Sentry watch follow the deploy. |
| ATS-CONFIRM-contracts → ATS-CONFIRM-backend-ui → ATS-CONFIRM-release | packet-backed v1.1 build/release (D-179, D-475) | [Zero-credential DKIM ATS referral-receipt proof](TOP-ten-ten-gaps.md) distinguishing "Reported by referrer" from "Confirmed from ATS referral receipt" with zero raw email storage and zero money coupling |
| SEARCH-workday-boards | retired (D-469) | Public Workday job boards where a public JSON endpoint exists and terms allow |
| SHARE-impact-card-safety | packet-backed v1.1 safety build | Fixed scrubbed load-failure reporting before activation; account/aggregate/status rules unchanged |
| SHARE-impact-card-ui | packet-backed v1.1 build | Goal `/referrer-home` mounts the aggregate-only card behind the existing flag, with the shared request-wording correction and private query states |
| SHARE-impact-card-release | packet-backed v1.1 release | Both children, local MySQL ready proof, canonical demo suppression, two flags, 1280/390/320 captures, exact identities and a scoped 24-hour watch |
| DEVICE-SIGNIN-referrer-passkeys | queued | Referrer passkeys (D-408 (2)) |
| D-048-K-* and D-048-dark-mode | queued | The old design removed, then dark mode |

### SHARE-impact-card-release (packet-backed, Tier 2, v1.1)

The [release packet](SHARE-impact-card-release.md) supplies two children before the retained release at its current D-450/D-461 position: scrub raw route failures through existing telemetry, then mount the goal UI and correct the shared request noun without restoring the deleted kit card. The parent owns the two production flag values, config pins, a guarded local MySQL/browser journey, captures, exact API/web release checks and the scoped 24-hour watch.

The payload stays screen-name/company/link plus aggregate stats, with the existing minimum of three distinct answered requests. Ready-state proof uses fictional non-demo records in the local E2E database only; canonical Live QA must keep sandbox activity excluded. No production seeding or new QA account. Copy is voluntary and uses the shared builders; no seeker name, resume, request id, endorsement, guarantee, reward or referrer payment is added. Both switches remain off until release acceptance. Registration is not implementation or release proof.

## v2: the category leader

Goal: SkipWait is where a job search starts. Started after v1.1's numbers.

| Row | Status | What it adds |
|---|---|---|
| EXTENSION-handoff → EXTENSION-mv3-package → EXTENSION-refer-me → EXTENSION-store-publish | packet-backed v2 build/store-kit (D-427, D-475) | [Minimal `activeTab` MV3 "Refer me" extension](EXTENSION-refer-me.md) built to a verified `.zip` + store kit; only the $5 Chrome Web Store fee/upload sits at `owner` (`EXTENSION-store-publish`) |
| WARM-contracts → WARM-ui → WARM-path-finder | packet-backed v2 build/release (D-475) | [100% browser-memory LinkedIn `Connections.csv` matcher](WARM-path-finder.md): zero contact names/emails leave the device, explicit consent, seeker copies BYOR invite links themselves |
| AGENT-PAY-contracts → AGENT-PAY-migration → AGENT-PAY-backend / AGENT-PAY-ui → AGENT-PAY-release | packet-backed v2 build/release (D-443, D-475) | [Bounded user-scoped agent spend & Chargebee checkout-intent grants](TOP-ten-ten-gaps.md) closing `docs/AGENT_READY.md` §5 |
| SKIPPY-fix, SKIPPY-3, SKIPPY-6, SKIPPY-stepup | queued | "Ask SkipWait": the assistant after its security fixes (D-201) |
| GROUP-* | building dark (`todo`), `GROUP-release` at `owner` (D-475) | Group Plan slices build dark behind `GROUP_PLAN_ENABLED = false`; commercial sales activation stays at `GROUP-release` (`owner`) |
| Referrer priority plan (D-196), company claim (D-107) | not registered | Need a routing design and real activity first |

Not in any version until the owner says otherwise: synthetic journeys on a second container (spending, D-422 (4)), legacy packs and passes (D-219), referrer purchases (D-055).

## New rows (specs)

### SEARCH-company-first-jobs (Tier 2, Base)
When the text query names a company (a directory suggestion or a worldwide candidate whose name equals the query, case and space folded), the results show that company's own jobs first under "Jobs at <Company>" and every other job under "Other jobs that mention "<query>"". Client-only: `client/src/pages/explore/UniversalSearchResults.tsx` groups by the `companySlug` the response already carries, so the web and API contracts do not change. Tests: "google" (a worldwide candidate, no own jobs) shows no other company's job as Google's; "stripe" lists Stripe's jobs first; a title query ("data analyst") is unchanged. A defect fix of D-360 (3), no switch. Captures at 1280 and 390.

### SEARCH-worldwide-jobs-release (Tier 2, Base)
Set `DISCOVERED_JOBS_ENABLED` to true in `shared/discoveredJobs.ts` and its test pin, nothing else. Before landing: the full find-page suite, a local run against real boards (one listed, one none), captures at 1280 and 390. After landing: the live check on skipwait.me (Airbnb or Notion listed, Google none) and a 24 h Sentry watch on `/api/discovered-companies/jobs`. Rollback: set it back to false.

Local release proof, December 1: the default route and picked-company page failed with the switch off, then all 260 tests in the server jobs suite and full `client/src/pages/explore/` set passed with it on. Typecheck, production build, token audit, migration lint and deploy-trigger coverage passed. Real keyless boards returned Airbnb `listed` (191 Greenhouse jobs) and Google `none`. The production-built page, using the local real API and live discovery/boards, loaded 50 then 100 Airbnb jobs, filtered to 21 remote jobs and restored the cached 100 on Clear filters. [Release captures](../../design/goal-ui/captures/search-worldwide-jobs/) cover listed/filtered and Google no-board states at 1280 and 390 without horizontal overflow; no page errors occurred on that built preview. The ordinary development server's React preamble error is not a release failure and was not patched here. Canonical deployment and the post-release 24-hour Sentry window are not established by this local proof.

### BYOR-release (Tier 1, Base)
Set `BYOR_LINK_ENABLED=true` (the `wrangler.jsonc` vars) and `VITE_BYOR_LINK=true` (the Pages build), with the config-contract test, nothing else. Before landing: the `docs/plans/D-090-BYOR.md` §7 scenarios on the D-393 sandbox with the demo seeker and referrer (create, land, claim by a verified same-domain employee, reservation-first delivery, the weekly cap of 5, expiry, revoke, the flag-off rollback), captures at 1280 and 390 of the C5 screens. After landing: `verify-live-release.sh` on the exact commit and a 24 h Sentry watch. Money unchanged: no charge until a referrer can see the request (D-034).

### REACH-dashboard (architect, Tier 2, Base, D-429/D-430)
Packet first: count, per day and per company (directory slug or discovered domain), the searches that resolved to it and whether it had a reachable verified referrer; never the query text, a user id or an IP stored with them (a daily-rotating keyed hash only to count distinct searchers). An admin-only, `private, no-store` panel shows weekly reach (searches ending at a company with a reachable referrer, over all company-resolved searches) and the 25 most-searched companies with no referrer. It is the founder's daily outreach list (D-429). Reuse the operational activity store if it fits; otherwise contracts and migration first.

The [executable packet](REACH-dashboard.md) now supplies four file-owned children at this Base position and retains `REACH-dashboard` as the release row. Explicit search selections, not suggestion GET traffic, form the denominator; daily opted-in signed-in distinct counts are separate. A minimal migration-backed store is required because the activity log lacks unique admissions and exposes identity-oriented reporting. No query/identity persistence, anonymous fingerprint, public availability change or feature completion is authorized by registration. Implementation, production migration, collection and canonical acceptance remain unverified.

**D-430 re-sync:** the metric, count-only storage and private administrator audience above are unchanged. Building the dashboard and collecting eligible counts continue; using its outreach list to pitch anyone waits until the first-experience bar in go-live gate 5 passes. D-429's outreach checkpoint is 14 days after that bar passes, not a fixed December 15 deadline. The dashboard sends no outreach and does not authorize a post or message in the owner's name.

The architect must produce a full executable packet and file-owned child build rows in Base version order (D-430 (5), D-223), not treat this roadmap paragraph as a runtime handoff. Lock the counting/deduplication and privacy contract, establish whether the existing activity store fits, put any required additive migration before schema-dependent code, and name the search instrumentation, administrator panel and composed QA/release owners. Resolve cache hits, ambiguous or degraded resolution and referrer reachability in that contract rather than inventing counts during implementation. Every new creation switch starts off, and no source work is assigned by this re-sync.

The packet's acceptance must include readable, functional administrator captures at 1280 and 390 in the QA sandbox with `REVIEWER_ALLOW_ADMIN=true` only there; never enable a demo administrator in production. Preserve the owner's own signed-in production look, exact-release/seven-light verification and required CI. The overall D-430 bar still requires live demo seeker/referrer/employer journeys, no open journey bugs or 10/10 gaps, both under-two-minute goals and no dead ends; this dashboard's charts or captures alone cannot establish it. No runtime, activation, new credential, setting, price, legal or founder-locked rule changes are authorized by re-sync.

### SEO-company-pages (architect, Tier 2, v1)
An agent writes the packet first (D-109): a public, prerendered company page for every directory company and for worldwide companies with a listed board (live jobs, the honest "Referrers here" or "No referrers yet", the waiting-request count only at 3 or more (D-086), one invite), titles and descriptions per company, and a sitemap that lists only pages with real content (no thin pages; `noindex` otherwise). No fabricated data (D-087). Split into rows by owned files.

**D-430 re-sync:** D-427 approves building the roadmap feature without changing this SEO scope. D-428 adds no new SEO spending requirement, and this re-sync spends nothing. Under D-429/D-430, search, loops and building continue; pitching waits until the D-430 first-experience bar passes.

The [executable packet](SEO-company-pages.md) supplies five file-owned children immediately before the retained v1 release carrier. Directory URLs remain `/explore/<stored-slug>`; proven worldwide domains get their own canonical company door. Strict public snapshots, migration-first durable publication inventory, request-time prerendering with current Pages assets, shared sitemap eligibility and the existing private request/invite flows have explicit owners and red-first proof. No source, SQL, provider call or switch is changed by this planning handoff; implementation and release remain unverified.

Packet acceptance must prove company-search → company-page → existing request flow, with every search ending in an honest, functional action and no dead end; search to a sent request takes under 2 minutes. Require readable, functional captures of every journey screen at 1280 and 390, with no open live-QA `bug` or "10/10 gap" issue against the journey. Carry the overall D-430 bar: seeker, referrer and employer core journeys pass end to end live with demo accounts, including work-email code to a referrer's first decision in under 2 minutes. Administrator QA stays in the sandbox only, never a production demo administrator; preserve the owner's own signed-in production look.

Preserve exact-release verification, all seven lights and green required CI. No fabricated data or promises of unavailable actions, and no price, legal, founder-locked login or super-administrator rule changes.

### REASONS-coach-release (packet-backed release, Tier 1, v1)
Packet first: replace the coach's process-local caps with a durable daily budget that stops at zero spend unless the provider is free-tier or credit-backed behind a hard stop (D-031, D-204). Build and test the complete change before a paid prerequisite; any spending step goes to the owner with the exact item, public price, source/date and one action (D-428). Keep `REASONS_COACH_ENABLED=false` until the owning release row proves its provider, budget and journey acceptance.

**D-429–D-431 re-sync:** this remains v1 request-quality work, feeding L6 saved progress through clearer seeker-written reasons; no measured conversion or referral uplift is claimed. Under D-429 as amended by D-430, building, search and loops continue while founder pitching waits for the complete first-experience bar. The outreach checkpoint is 14 days after that bar passes, not a fixed December 15 deadline. The coach sends no outreach. D-431 changes company discovery, jobs and the separate worldwide-request release; it changes neither coaching scope nor its switch, provider, money or privacy rules.

The [executable packet](REASONS-coach-release.md) supplies five file-owned contracts/migration/durable-store/provider-route/UI-QA children immediately before the retained release row at this v1 position. It locks funding lifetime/daily liability, owner-bound replay and a coach-only single-provider operation; production migration proof precedes schema-dependent landing. Unrelated queue order and holders remain unchanged. This is planning, not runtime, funding, data-terms or activation proof; the completed dark baseline is not reopened.

The packet must close both source-verified release gaps: `server/reasonsCoachRoutes.ts` keeps its five-per-user/200-global daily allowances in process memory, so restarts and replicas reset them; `server/_core/modelRouter.ts` can fall through from the configured provider to legacy Forge. Require durable atomic admission before any provider call, bounded accounting across concurrency/restart/retry and failures, fail-closed storage/budget handling, a proven sole permitted provider and confirmed data terms. A request-count cap alone is not a monetary hard stop. Preserve reasons-only input with the existing optional role/company context, no resume/name/email/job URL or identity in provider payloads, question-only output, no automatic edits and no customer allowance or cash movement. Exhaustion, missing configuration and provider/network failures must leave the seeker's text intact with the existing usable help/send path. Do not select or activate a paid provider during re-sync.

Acceptance includes red-first contract, durability, concurrency, retry, failure, privacy and switch-off checks; sandbox click-through of the actual signed-in composer, useful questions, dismissal, exhaustion and offline/error recovery; and readable, functional captures of every affected screen at 1280 and 390. Carry D-430's complete live demo seeker/referrer/employer journeys, no open journey live-QA bug or “10/10 gap”, search to a sent request and work-email code to a first referrer decision each under 2 minutes, and no dead ends. Administrator QA uses `REVIEWER_ALLOW_ADMIN=true` only in the QA sandbox, never a production demo administrator; preserve the owner's own signed-in production look. Green exact-head required CI, all seven release lights, canonical exact-release verification and the post-release watch remain separate from local proof. No price, legal, founder-locked login or super-administrator rule changes.

Read receipt, December 1: current main `e72341b346f509e8b771d2051edfcea545aedf7a`; instructions, BRIEF/PRD/AGENTS, continuity, collaboration, gate, queue, D-429–D-431, D-094 §4.11–16 and the named runtime sources read. Prior architect carrier `63d0c24f1` contained claim markers only, with no pull request or executable coach-release packet; official takeover `30f6fab48` is Cline GPT-6 · 28a6. A separate detached worktree preserves the previous local checkout. Owned re-sync paths are this roadmap, `assignments.json` and `DECISION-REVIEW.md`; no runtime/provider/activation evidence is claimed.

Prior re-sync status: Cline GPT-6 · 28a6, December 1, 2026 — carrier `agent/architect/reasons-coach-release`; registry validation passed all 556 rows with target-only metadata/order checks, 18 coach tests passed and `git diff --check` passed. That evidence was re-sync only. Current packet/split: GPT-6.1 Sol · 7ba1, December 1, 2026; [executable handoff](REASONS-coach-release.md); runtime, migration, funding and release acceptance remain unverified.

### OUTCOME-tracking (released Dec 17 2026, Tier 1, v1.1)

The [executable packet](OUTCOME-tracking.md) built contracts, migration, storage, API, UI and QA children and the retained release. After proven referral in the relevant acceptance epoch, each participant records a separate correctable report; partner sharing is opt-in and only the seeker may consent to company counts. Latest reports/tombstones precede consent filtering, aliases and multiple requests deduplicate, and every public bucket requires three distinct seekers and three accepted referrers. No inference from legacy closed status, no status/ledger/access mutation or new email.

Released Dec 17 2026 (`ZCode · 58db`): `REFERRAL_OUTCOMES_ENABLED = true` in `shared/referralOutcomes.ts`; `false` is the one-line rollback (every outcome route answers 404 and both UI components render nothing and fetch nothing). Production migration `0145_referral_outcomes.sql` is already applied; the shipped routes, store and projections pass the composed MySQL 8.0.46 e2e (3/3), and `design/goal-ui/captures/referral-outcomes/` holds 21 enabled captures at 1280/390/320 with 0 px horizontal overflow and 0 scoped axe findings. Evidence: `docs/qa/referral-outcomes.md`. Canonical exact-SHA readback, manual `referral-outcomes` Live QA and the 24 h Sentry watch follow the deploy (D-497).

### ALERTS-referrer-joins (released Dec 17 2026, Tier 2, v1.1)
Packet first: follow a company or a title; one email a day at most when a verified referrer joins there or a matching job appears (D-060), preferences respected, unsubscribe in one tap.

Released Dec 17 2026 (new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · cb6f): `ALERTS_DIGEST_ENABLED = true` in `shared/seekerJobAlerts.ts`; `false` is the one-line rollback (every route answers 404 and the hourly sweep does nothing). The shipped routes, store and default-enabled sweep passed the composed MySQL 8 release e2e (CRUD, one combined daily email, List-Unsubscribe headers, signed one-click unsubscribe pausing only that canonical person, same-day silence, next-day marker advance), and `design/goal-ui/captures/alerts-digest/` holds 1280/390/320 captures of the saved-search list, empty and error states with 0 px overflow, 44 px phone targets and 0 axe WCAG 2.2 AA findings. Evidence: `docs/qa/alerts-digest.md`; canonical live check and the 24 h Sentry watch follow the deploy (D-497).

### SEARCH-workday-boards (retired, D-469)
**Retired Dec 5 2026 (D-469):** Workday's published terms prohibit automated extraction, so under D-452 (4) its boards are not read. Workday-only companies keep their careers-page link (D-452 (6)). The original text is kept below for the record.

Packet first: read a company's public Workday board only where a public JSON endpoint exists and the site's terms and robots allow it, under the D-424 ownership rule (the board must prove it is the company's). Record each covered company with its evidence page.

### SHARE-impact-card-release (architect, Tier 2, v1.1)
Packet first: the release gates for `SHARE_IMPACT_CARD_ENABLED` / `VITE_SHARE_IMPACT_CARD` (built, off), QA, captures and the 24 h watch.

### EXTENSION-refer-me (architect, Tier 2, v2)
Approved to build (D-427). Packet first: a minimal extension that reads only the current tab's URL on a click, opens skipwait.me with the job link prefilled, no other permissions, no data collection. Building and testing stop before publishing: paying the Chrome Web Store one-time developer fee is the owner's per-item yes (D-031).

QA record (Claude Sonnet 4.5 · b607, Dec 17 2026): the built MV3 package (ZIP SHA-256 `672c7d89…`) loaded unpacked in Chromium on a real Greenhouse job posting; the popup's job and fallback states and the live `/start?jobUrl=…&src=ext` receiver ("Company identified: Anthropic · 3P Revenue Accounting & Reporting") are captured in `design/goal-ui/captures/extension-refer-me/`, with the store listing and the one-step founder upload checklist in [the packet](EXTENSION-refer-me.md) §4. A real toolbar-click `activeTab` grant and store review remain unverified.

### SHARE-waiting-request (architect, Tier 1, v1, D-427)
Packet first: after a request is sent (waiting or visible), one tap prepares an honest post for LinkedIn, WhatsApp or X ("Anyone at <Company> who can refer me for <role>? I'm on SkipWait."), the seeker's own post from the seeker's own account, never posted by SkipWait. The link carries a revocable public token, lands on a page that names the company and role only (no name or resume unless the seeker chooses), and offers one action: verify a work email at that company to see the request through the normal private flow (D-019 (e), D-034). Visitors from any other company see only the general sign-up; the own-employer guard and blocked pairs apply; links are rate-limited and revocable; analytics count shares, visits, verifications and resulting referrals (loop L2). No pressure copy (D-104), no employer named as approving (D-323).

**D-428–D-430 re-sync:** D-428 adds no paid prerequisite to this share flow: use existing/free tools and build and test before any step that spends; a paid item still goes to the owner with its public price and exact action. Under D-429/D-430, building the L2 loop continues while founder pitching waits for the first-experience bar; its outreach checkpoint is 14 days after that bar passes. The seeker's own sharing remains D-427's action, never an automated post or a message in the owner's name.

The [executable packet](SHARE-waiting-request.md) supplies six file-owned contract/migration/storage/API/UI/QA children at this v1 position and retains the parent as release. It separates public sharing from BYOR reservations, locks canonical-owner quotas and hash-only revocation/replay, and limits public facts to company/safe role. Existing native verification, queue, privacy and charging decide review rights. Every new creation switch starts off; packet registration creates no runtime, migration reservation, source claim or activation.

Packet acceptance must prove sent request → prepared seeker-owned post/link → public landing → same-company work-email verification → normal private review, with names/documents still gated by the referrer's acceptance. Exercise cross-company, own-employer and blocked-pair denials, revocation and retries without changing the normal charge or messaging rules. Use demo accounts in the QA sandbox without publishing an external post; capture every journey screen at 1280 and 390 and require functional next steps, not just rendered text.

Carry the overall D-430 bar: live demo seeker/referrer/employer core journeys, no open journey live-QA bug or "10/10 gap", search to a sent request under 2 minutes and work-email code to a first referrer decision under 2 minutes, with no dead ends. Administrator QA uses `REVIEWER_ALLOW_ADMIN=true` only in the QA sandbox, never a production demo administrator; preserve the owner's own signed-in production look. Exact-release verification, all seven release lights and green required CI remain mandatory. No price, money rule, legal wording, founder-locked login or super-administrator rule changes.

### PUSH-notifications (packet-backed Tier 1 release, v1 by D-435 (5); was v1.1, D-427)
Packet first: standard Web Push with VAPID keys (free; keys as Worker secrets declared in `.env.example`), opt-in after a clear benefit line, never on first visit; referrers get "A new referral request at <Company>", seekers get status changes; no seeker name, role details or personal data in the payload; at most a few a day per person with quiet hours; one-tap off; delivery failures and expired subscriptions handled and logged. Email (D-060) stays the record.

The [executable packet](PUSH-notifications.md) supplies six file-owned contracts,
migration, backend, lifecycle-integration, web and QA children immediately before
the retained parent at this v1 position. Payload-free VAPID uses the existing
worker plus an authenticated minimal preview. Canonical-person rolling caps,
device consent, quiet hours, uncertain-send fencing and atomic access-change
cancellation preserve privacy without replacing email or the separate session
policy. New behaviour starts off. No migration number, key, legal amendment,
real-device proof or feature activation is supplied by this planning handoff.

### WARM-path-finder (architect, Tier 1, v2)
Packet first: the seeker's own connections export, matched in memory against directory companies and deleted after the match; explicit consent; the seeker sends each invite link themselves; nothing is stored or sent automatically.

Released Dec 16 2026 (ZCode · 1114): `WARM_PATH_FINDER_ENABLED = true` in `shared/warmPathFinder.ts`, `false` is the rollback. The switch pin was red first; 54 focused tests pass with the switch on; `design/goal-ui/captures/warm-path-finder/` holds the Chromium zero-network-leak proof (0 contact bytes in any request URL/method/headers/body, storage or cookie), 1280/390/320 captures and 0 axe WCAG 2.2 AA findings. Required CI, canonical live check and the 24 h Sentry watch (monitoring only, D-497) follow.

### D-477 UI alignment rows (v1, behind `SHELL-sidebar-240.md` & `SEARCH-universal.md`)
- **`SHELL-sidebar-240` (Tier 2, `done` — PR #2181):** `240px` labeled desktop `GoalShell` sidebar (`Find`, `Ask`, `Refer`, `My Referrals`, verified `Queue`, `Inbox`, flagged `Warm Paths` / `Agents` when enabled), bottom-left utility slots (`Claim offer BETA`, `Give Feedback`, `More`, bordered `AccountSlot`/`Sign in`) and phone bottom bar.
- **`PLANS-four-col-toggle` (Tier 1, `done` — PR #2180):** `/plans` 4-column `Free` + `PLAN_FAMILY` grid, `BETA · Early bird pricing` header pill, inline `₹ INR / $ USD` toggle and `Mid to Senior` highlight (`D-219` prices & referrer read-only `D-055` unchanged).
- **`ASK-insider-layout` (Tier 2, `done` — PR #2182):** `Ask a verified insider.` numbered 3-step card layout and `Before you send:` privacy/cost box in `Ask.tsx`.
- **`SEARCH-dual-bar-chips` (Tier 2, `todo`, depends on `SEARCH-universal`):** dual search + location pill and honest `Try:` chips on `/` and `/explore` (no `D-176` availability tags).

## Status
- ROADMAP-versions: written by Claude Code · c9d4, 2026-12-01 (D-426); queue reordered in the same pull request.
- BYOR-release: make-green — GPT-6.1 Sol · 9807 — 2026-12-02 — [PR #1927](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1927): independent empty-board oracle aligned with D-314/D-399, four overlap/lane regressions added. Local 196/198 passed (both original assertions/new cases green; two unchanged Git-fixture tests timed out); typecheck, build, token audit, migration lint and deploy-trigger checks passed. Exact-head CI, D-393 scenarios, complete C5 captures, canonical release and 24-hour Sentry acceptance remain **UNVERIFIED**; draft/auto-merge off preserves the live light-4 landing hold.
- SEARCH-company-first-jobs: done — Claude Code · c9d4, 2026-12-01: a company search lists its own jobs first and labels other companies' mentions; the commit acts only on the named company's jobs.
- REACH-dashboard: re-synced — GPT-6.1 Sol · 4008, 2026-12-01: D-430 packet, first-experience acceptance and outreach-start requirements added; architect split, implementation and release remain unverified.
- SEARCH-worldwide-jobs-release: takeover — GPT-6.1 Sol · 0b94, 2026-12-01: enabled the default jobs route and UI with rollback coverage and [local captures](../../design/goal-ui/captures/search-worldwide-jobs/); exact-head required CI, canonical release and 24-hour Sentry acceptance remain unverified.
- SEO-company-pages: packet prepared — GPT-6.1 Sol · 0e35, 2026-12-01 — [claim e9eb10e0c](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/e9eb10e0cfad36231ec139533a15bd8df2915b52); executable packet/five children replace the roadmap-only handoff; implementation, migration and release remain unverified.
- SHARE-waiting-request: packet authored — Cline GPT-6 · 1d9a, 2026-12-01: preserved re-sync #1870 and registered [six build children plus retained release](SHARE-waiting-request.md); runtime, migration, activation and canonical acceptance remain unimplemented/unverified.
- REASONS-coach-release: packet prepared — GPT-6.1 Sol · 7ba1 — 2026-12-01; prior re-sync #1881 preserved, [five file-owned children and retained release](REASONS-coach-release.md) registered. Budget hard-stop, sole-provider proof, D-139 terms, scoped switch authority and D-428 spending boundary remain; runtime and switch unchanged, implementation/release unverified.
- PUSH-notifications: packet prepared — GPT-6.1 Sol · 3f3c — 2026-12-02 — claim `50228ce23`; six file-owned v1 children and retained release; runtime, migration, secure keys, legal/device readiness and activation remain unimplemented/unverified.
- SHARE-impact-card-ui: done — landed in [PR #2218](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2218) (`97831ea3c`, 2026-12-09); registry row corrected by Claude Code · db76, 2026-12-10.
- SHARE-impact-card-release: release candidate — Claude Code · db76 — 2026-12-10 — both production switches on with red-first config pins; local MySQL proof green in both switch states with 1280/390/320 captures ([QA record](../qa/share-impact-card.md)). Live verification of the flip follows the deploy; under D-497 the 24-hour watch is monitoring only.
- AGENT-release: takeover — ZCode GPT-6.1 Sol · 8355 — 2026-12-07 — D-412 takeover `f073c555d`; current main integrated; D-178 section 8 sandbox/captures/live proof remains **UNVERIFIED**.
- AGENT-release: in progress — DeepSeek v4.1 Flash · c68e — 2026-12-17 — branch agent/queue/agent-release-live — D-544: PR #2311 (7cba07fe8) merged only this file, not the release; SKIPPIE_AGENT_ENABLED/SKIPPIE_AGENT_AUTOSEND_ENABLED/SKIPPIE_AGENT_USER_IDS are absent from wrangler.jsonc and live GET /api/agent/v1/drafts answers 404. Remaining D-444 work: D-178.release section 8 sandbox proof, reviewed switch config, live verification and llms.txt update; no real payment in QA (D-065).
