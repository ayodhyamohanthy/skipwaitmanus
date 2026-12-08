# skipwait.me PRD (product truth)

One page. DECISIONS.md owns rulings; this owns what the product is, who it serves, and what ships next. Update in the same PR as the slice that changes it (D-088).

## Where it is going (D-446)
Job referrals are the wedge, as books were for Amazon. The long-range vision is the world's platform for introductions from verified insiders, built on four assets: verified work identity, private consent-based request rails, a private outcome record and agent access. Nothing beyond job referrals starts before the D-426 go-live gate (10 real companies with a verified referrer), and no product copy promises it.

## Who it serves
Job seekers and job referrers (owner, Oct 21 02:50 IST, D-089). Every product, design and growth choice is judged by their happiness: task success, trust, effort saved. Anything that would annoy either side is reported, not shipped.

## Growth loops (D-087)
Every slice is tagged with the loop it feeds. Referrer supply is the bottleneck.

| Loop | Name | Feed (output that becomes the next input) | Ships with |
| --- | --- | --- | --- |
| L1 | demand-to-supply | public ask counts attract verified employees | demand list, /suggest-company |
| L2 | seeker invites referrer | a seeker's one-time link brings their own insider | bring-your-own-referrer |
| L3 | outcome-to-next-ask | a real referral outcome creates the next ask | post-outcome prompts only |
| L4 | employee request-inbox | an employee's link routes asks to them | request-inbox link |
| L5 | sourced bonus pages | sourced bonus figures pull search traffic | bonus pages (source + date) |
| L6 | saved progress | saved drafts/setups bring the seeker back | existing drafts |

## Happiness measures (count-only, weekly three-count report)
- Seeker: asks answered within 5 days vs expired.
- Referrer: second action within 30 days; median time to first action. `REL-review-email-retry` (PR #874, loop L4) repairs missed review-email recovery with a five-attempt cap and durable owner notices; migration, required CI and live first-run acceptance remain pending.
- Annoyance: report-as-annoying taps; per idea opened / acted / annoying counts.

## Roadmap (status board)
| Slice | Loop | Owner lane | Status |
| --- | --- | --- | --- |
| Erasure completion recovery (D-436) | L6 | contracts → migration → runtime → retained release | [Repair packet](plans/PRIVACY-erasure-recovery.md) follows reproduced premature/duplicate completion notices. All repair implementation and migration remain unverified; completion stays off and existing provider/live-test gates remain. |
| GO-LIVE-1b (PR #359) | - | QA + build | landed (#359); passes stay off (`PASS_SALES_ENABLED = false`, D-146) |
| W0 goal shell (PR #361) | L6 | build | live (#361) |
| W1 comps: /explore + ask drawer (w1-comps) | L1 | build | live (#362), reviewed in #472; the redesign to the doctrine is D-048-p3-live-review-find (D-150) |
| Demand list (D-086) | L1 | release | Released under D-374: bonus lead removed; k-anonymous public counts enabled on /explore and company pages; unlisted demand queue enabled for admins. Both switches on (`COMPANY_DEMAND_PUBLIC_ENABLED` and `COMPANY_DEMAND_ADMIN_ENABLED`). |
| BYOR one-time link (idea 2) | L2 | build | landed (`D-090-BYOR`, PR #632, reviewed); flags `BYOR_LINK_ENABLED`/`VITE_BYOR_LINK` stay OFF until its release row |
| Seeker-owned public request sharing (D-427/D-430) | L2 | packet-backed v1 build/release | [Six contract/migration/storage/API/UI/QA children](plans/SHARE-waiting-request.md), then retained release: the December 7 storage ruling permits only owner-confirmed company/safe-role facts from proven native pending company requests while backing jobs stay private; ambiguous sources deny. The internal contract/query regressions precede runtime, native work-code/queue/privacy/charging remain authoritative, and migration acceptance/activation/live proof remain unverified with sharing off. |
| Employee request-inbox link (idea 1) | L4 | packet written (`docs/plans/D-089-request-inbox.md`, D-327): screen name on the referral link, direct-request marker, one switch starting off | build after idea 2 and the demand list; its two build rows (`D-089.server`, `D-089.ui`) are registered (D-327, Nov 12) and queue behind their dependencies; the release row flips the switch only after both rows, QA and the owner's look at the captures |
| Sourced employer referral-programme fact (idea 3) | L5 | slice A landed (#1594): migration 0127, eight routes, `/admin/bonuses` and reporting; slice B adds the one neutral sourced fact on `/explore/:slug`, with no directory-list line | Both flags remain off. Local fictional-company UI/real-route QA covers publish, report, decision and withdrawal, with 1280/390 captures; production activation and feature acceptance remain unverified. |
| Accepted referral packet (D-456) | L4 | default-off client build | [Existing accepted-view fields](plans/TOP-features.md) become copyable name/job-link/original reasons plus one authorized résumé link beside Mark as referred. Other contact fields are absent and omitted. Active accepting-account/file proof required; no API, schema, money or privacy expansion. Production activation and median accept-to-Referred comparison remain unverified. |
| Bedrock AI provider plan | - | build | plan with owner; AWS access needed |
| Optional reasons coach (D-094/D-426/D-430) | L6 | packet-backed v1 build/release | [Five contracts/migration/durable-store/provider-route/UI-QA children](plans/REASONS-coach-release.md), then retained release. Existing coach stays dark; questions only, no automatic edits or Send dependency. Durable free-only admission, sole-provider/data-terms proof, migration and activation remain unimplemented/unverified. |
| Deterministic resume suggestions (D-475) | L6 | default-off backend build | [AUTOFILL packet](plans/TOP-ten-ten-gaps.md#feature-2-instant-deterministic-resume-to-profile--3-reasons-autofill-autofill--d-475): the signed-in owner's uploaded PDF yields nullable function/level/experience, stated skills and original factual highlights, never automatic saving. Durable hourly admission and bounded isolated parsing; no model, schema or money change. UI, timing and canonical activation remain separate unverified acceptance. |
| Search reach dashboard (D-429/D-430) | L1 | packet-backed Base build/release | [Four contract/migration/backend/UI children](plans/REACH-dashboard.md), then the retained parent release. Private admin counts distinguish recorded resolutions, reachable supply and unknowns; no query/identity persistence or anonymous fingerprint. REACH-backend adds the replay-safe admission route, the administrator-only weekly report, discovery witnesses and the `reach-telemetry-retention` job, all behind `REACH_TELEMETRY_ENABLED=false` (both routes 404, no witness). The UI, collection and live acceptance remain unimplemented/unverified; founder pitching waits for D-430. |
| Board discovery (D-465) | L1 | original build preserved; four added rows | [Migration-first packet](plans/SEARCH-board-discovery.md): SQL prerequisite, provider catalog, integration and release without taking the original carrier/scope. Wikidata enumeration refused; switch off. Planning, not runtime/migration/release proof; request cost and money paths unchanged. |
| Worldwide location picker (D-464) | L6 | LOC-typeahead build in progress | [Contract and 10/10 target](plans/SEARCH-universal.md#loc-typeahead-implementation-contract-d-464): public read-only suggestions over bundled GeoNames, qualified Unicode aliases, Remote/country scope and an editable keyboard/screen-reader picker on Explore and the active jobs filter. Server-only one-box inference preserves explicit locations and whole company names; browser preferences allow 200-character labels. Empty/error/offline states remain truthful; no provider, position, schema, auth or money change. Runtime, measured gauges, 1280/390/320 journeys/captures, required CI and canonical release proof remain pending. |
| Full careers-site job descriptions (D-465/D-475) | L1/L6 | planned dark path under construction | [SEARCH-full-description packet](plans/SEARCH-every-company.md): a seeker selecting a real catalog job keeps the summary and Apply while its own posting is read as safe text; referrers and agents get the same employer identity and provenance. Planned public `GET /api/jobs/:id/description` accepts numeric catalog IDs only, for open jobs at listed companies with verified same-company sources; safe text AST, bounded 15-minute cache/singleflight, shared Ashby payload and no full-text database persistence. Standalone discovered jobs have string IDs/no catalog handoff and are not automatically covered. The expanded contract/path proposal is preserved; the December 6 workspace ruling does not approve it. `JOB_FULL_DESCRIPTION_ENABLED=false` is source-controlled, with no environment override or required Worker binding. Implementation, source-permission checks, tests, captures and live proof remain unverified; the separate release row owns activation. No schema, dependency, key, payment or cost change. |
| Catalog location hierarchy (D-464) | L1/L6 | compute-on-read build | [Search packet](plans/SEARCH-universal.md#loc-job-places-compute-on-read-contract-d-464): city/region/country and scoped Remote matching in universal/company/results reads, before limits and facets. Original text and unknown-text matching remain; no persisted place column or external geocoder. Protected CI and canonical acceptance remain separate from implementation. |
| Meanwhile companies (D-456) | L1/L6 | dark build | [TOP-features packet](plans/TOP-features.md): an optional company-page sample of up to three same-industry/shared-function companies with current capacity and matching open jobs from recently verified catalog reads. The original request is unchanged; no employee data or guaranteed outcome. `MEANWHILE_ENABLED=false`; runtime verification, required CI and activation remain separate. |
| Best referral bets (D-456/D-475) | L6 | dark build in progress | [First integration-scope registration](plans/TOP-features.md): private self-only saved-profile matching on seeker home `/explore` and `/jobs`; up to 10 source-bound open catalog jobs with one-hour freshness, fit first and current capacity only as a tie-break. Existing `/start` draft and cost/access checks remain. Shared source switch `BEST_BETS_ENABLED=false`, no environment override; runtime, local tests, required CI and canonical activation remain unverified. Separate release gates retained. |
| Company SEO doors (D-426/D-430) | L1/L2 | packet-backed v1 build/release | [Five contract/migration/backend/edge/web children](plans/SEO-company-pages.md), then the retained release. Real public jobs, honest presence/demand and existing request/invite actions share canonical initial HTML/client metadata and eligible-only sitemaps. New collection/delivery starts off; runtime, migration and live acceptance remain unimplemented/unverified. |
| Optional browser updates (D-427/D-435) | L4/L6 | packet-backed v1 build/release | [Six contract/migration/backend/integration/web/QA children](plans/PUSH-notifications.md), then retained release. Explicit device consent, quiet hours and canonical-person caps; payload-free transport and safe authenticated preview preserve privacy. Email stays the record. Runtime, migration, legal/key/device readiness and activation remain unimplemented/unverified. |
| Referrer candidate discovery (D-460/D-475) | L1/L4 | shared contracts, switch off | [Strict consent snapshots, anonymous card/filter projections and interest state rules](plans/REFERRER-search.md) reuse the existing quoted request shape. No mounted API, persistence or activation; durable admission, creator integration and composed privacy/viewport proof remain with existing downstream rows. |
| Global landing continuation (Dec 7) | L1/L4 | existing FIFO row, tier 2 | [LANDING-global-trust](plans/LANDING-global-trust.md) retains PR #2321's exact concept, merged as `628ede1f` (head `13099592`); photo/grid/proof sections remain removed from the landing. Correct the existing row to `todo`, checked D-478, on fresh uncreated `agent/queue/global-trust-landing-acceptance-20261207`. Remaining scope: shared responsive query/focus continuity, search/initial-HTML accessibility, desktop consent clearance, dynamic motion, truthful imported privacy/money copy, bounded boot/font repair and existing demo navigate `/`→own-home proof at 1280/390. Canonical deployment and the prior 6-file/46-test baseline do not complete browser, signed-in or performance acceptance. No new runtime pass, product policy or activation is supplied by registration. |

## Demand-list release contract (D-086, D-227, D-366, D-374)
- For listed companies, show a live count from three distinct people; for one or two say “A few people are asking for a referral at {Company}.” At zero, the demand section renders nothing. That does not imply anything about company coverage or the availability of jobs.
- The employee invitation uses the existing work-email verification path. Do not promise a payout, referral, or notification.
- Under D-374 ("Drop the bonus lead"), the demand line carries no employer-bonus sentence. Both demand switches (`COMPANY_DEMAND_PUBLIC_ENABLED` and `COMPANY_DEMAND_ADMIN_ENABLED`) are enabled at release.

## Claim-your-company (D-107, draft)
Free aggregate-only company dashboard, behind COMPANY_CLAIM_ENABLED and VITE_COMPANY_CLAIM (off). No per-person data or account-role changes. Same-account, single-use email link. Current-month aggregates hidden below 3 referrers or answered asks. See docs/DECISIONS.md D-107. QA and delivery verification required before enablement.

## Go-to-market (D-102, changeable)

Requests do not expire (`ASK_NO_EXPIRY_ENABLED=true`), and old waiting requests require reconfirmation (`ASK_RECONFIRM_ENABLED=true`, D-193/D-411; release PR #1665). Before an eligible delivery spends anything, an unconfirmed request older than 30 days receives one in-app confirmation notice and stays waiting or held. Its owner can confirm from My Requests, retry safely, or withdraw through the conversation. Confirmation uses durable events and the existing first-visibility charge; D-038 referrer action timers still run. Exact-release evidence remains separate from source configuration.

- Basic referrer participation stays free. Seekers search for a company, see its job listings where available, and request a referral. Availability is internal routing only (D-176), never a browse status, label, chip or open-first grouping. After sending, explain whether the request reached verified employees or is waiting in the company's pool (D-176); exact wording follows terminology review.
- No fake counters, countdowns or "only N spots". Every number is from the DB and may be zero.
- Story (D-323): a trust and matching product, never "paid referrals". All marketing wording, and the answer to "does this fit my employer's referral rules?", come from `docs/POSITIONING.md`; the landing and guide wording is queued as `STORY-trust-landing` and `STORY-employer-rules-answer`.
- Referrer supply is not a launch gate (D-366 (5), owner, Nov 19); required CI, release verification and money/privacy safeguards still apply.
- Loops L1 to L4. Measure: asks per company, companies with a verified referrer, asks answered within 5 days, reports-as-annoying.
- Worldwide-company requests (D-423/D-431) use `DISCOVERED_REQUEST_ENABLED=true` in the release source: a discovered pick reaches `/ask` with an optional job link, sign-in preserves it, and Send revalidates the exact official domain before admitting the company. Requests reuse the existing no-cost waiting/delivery/reconfirmation path; coverage appearing before send is refused for explicit price review. The admin overview lists actual additions, not claimed employer participation. The demo seeker's open-company request waits without notifying anyone or spending. Protected sandbox CI, canonical release proof and the 24-hour Sentry watch are tracked separately in `plans/SEARCH-every-company.md`; false remains the rollback.

The [conditional catalog refresh build](plans/SEARCH-every-company.md#search-board-conditional-reads-tier-1-d-452-8) preserves current jobs when a board confirms its list is unchanged. Changed lists publish together; failed or superseded reads never claim a newer source check. Local MySQL atomicity and real-provider 200→304 proof passed; two focused tests still time out and root typecheck timed out. Full suite/build, exact required CI and canonical acceptance remain pending (loop L1).

## Private referrer continuity (D-057/D-433)

The [employment service](plans/D-057-referrer-continuity-employment.md) preserves the same account through an intent-bound work-email proof or a personal-login-backed gap. Its transaction includes versioned employment, credential retirement, private aggregate history and a mandatory D-433 hand-back adapter; it never moves a wallet. Both creation switches stay off. Existing auth/access/delivery integration, UI, real-MySQL scheduling and canonical release acceptance remain separate, unverified child work (loops L4/L6).

## Private outcome reports (v1.1, D-426)

The [OUTCOME packet](plans/OUTCOME-tracking.md) registers six contract/migration/storage/API/UI/QA children before its retained release (loop L3). Participants independently report only after proven referral, private by default, with correction/removal and explicit partner sharing. Only seeker-consented reports can enter company buckets, requiring three distinct seekers and three accepted referrers. Reports never change referral lifecycle, billing, access or notifications. Strict contracts, canonical replay bytes and pure latest-first projections are built behind `REFERRAL_OUTCOMES_ENABLED=false`; database migration, durable storage, routes, UI and canonical acceptance remain unimplemented/unverified.

## Skippy (in-product assistant, code name Skippie; D-136 to D-143, D-201)
Skippy is a chat front door to what the product already does. It asks, shows an approve or deny card, then acts through the same server functions as the normal pages. User-facing name Skippy (founder's final word, Oct 22). Code and routes keep the name Skippie for now.
- **Audiences:** seekers (ask for a referral by chat), admins (read first, then approved actions), and seekers' own AI agents (only with permission).
- **Rules (binding):** same checks as the pages, never a second rulebook (D-137). Live prices, never hardcoded. Never promises a referral. Basic referring is free and referrers receive no payout (D-055). D-196 approves a prospective opt-in paid referrer plan with level-matched first access; it is not implemented, and its price, contents and access window remain owner-controlled.
- **Model and cost:** free model first. Paid model only with the owner's one-word yes and a hard daily cap. Per-user and global daily caps (D-138).
- **Words and data:** the seeker writes or confirms the final note. Resume-to-AI consent first. Provider data terms confirmed before launch (D-139).
- **Approvals:** cards inside Skippie. Money cards show exact amount, currency and undo cost, one-use, short expiry, fresh re-login, payment through Chargebee checkout only. Text in user data is never an instruction (D-140).
- **Seeker agents:** seeker-granted, scoped, limited, expiring (7 days default, 30 max), revocable, hashed key shown once, ask-me-every-time by default, never buy credits, audit log (D-141). Referrers see "sent via the seeker's assistant" (D-142).
- **Build order and proof:** Step 1 admin read-only. Step 2 seeker ask-only (flag on only for the test seeker). Step 3 in-chat plan or credit choice via Chargebee. Step 4 admin approval cards. Step 5 agents draft-only. Step 6 agents send with ask-every-time. Step 7 opt-in auto-send within limits. Each step ships behind a flag that stays off in prod until proven with screenshots or test output. Nothing live-money until test payments pass. Step 5 is built behind `SKIPPIE_AGENT_ENABLED` (off in prod): the seeker grants an agent on `/agents` (scope, limits, seven days by default, capped at 30, instant revoke, pause-all), the key is shown once and stored hashed, the agent can look up companies/prices and draft asks only (no send, no purchases, lower call caps than people), and every call lands in the seeker-readable audit log. **Status (D-201, Oct 23):** steps 1, 2, 4 and 5 are on `main`, all flags off. No flag goes on in production until SKIPPY-fix (S-1 SSRF, S-2 to S-6) lands with its live proof. Step 3 sells credit packs only (D-146), with a one-use money card and a fresh sign-in (SKIPPY-stepup). In step 6 an agent may only request a send and the seeker approves each one; referrers see "Sent via the seeker's assistant" on agent asks.
- **Repair contract (SKIPPY-fix, flags off):** employer validation happens before resume work. Banded quote confirmation binds job level, coverage and the exact allowance source/cycle to the existing create transaction; a mismatch asks for confirmation again, and the success line uses only the returned charge. Agents additionally require an explicit account allowlist. New requests emit the standard referral-created audit; retries do not repeat it. These server repairs do not establish the separate QA-schema/browser proof or authorize activation.
- **Before any seeker-facing launch:** confirm provider data terms, set the global spend cap, pass the red-team injection test, founder sees a demo on the live URL, run a trademark and name-clearance search for "Skippy" (also a known food brand).

## Pricing
The admin catalog sync prepares the D-367 plan and per-level extra-referral prices in INR/USD from the frozen family. Its create-only, hash-confirmed apply does not enable checkout or sales. BANDED-release #1664 separately enabled production sales under D-370; current state and remaining checkout/payment proof are recorded in `docs/PRICING.md`.

Banded sales are enabled by the merged release configuration (`BANDED_SALES_ENABLED=true`, PR #1664); legacy packs and passes remain off (`CREDIT_PACKS_ON_SALE=false`, `PASS_SALES_ENABLED=false`). The quote/charge contract uses included allowance at the request's level, then monthly free allowance, then purchased allowance at that level; outside-band requests use only free allowance. Stale source or cycle confirmations return 409 without a committed request or charge. Catalog sync remains provisioning only; current live verification and future price or switch changes retain their separate gates.

One source of truth: [`docs/PRICING.md`](PRICING.md) (D-219, owner freeze Oct 25: banded seeker plans Early to Mid, Mid to Senior and Senior to Executive with per-level extra referrals; 3 free referrals a month at any level with a verified card; legacy packs paused; passes off). The D-132 credit-dropdown model and the D-152 plan names are superseded. Decisions are recorded in `docs/DECISIONS.md` before anything is built on them. Writing rule (D-153, frozen): intent reaches users faster anywhere - every page says plainly what users can do, what they get and what it costs, and promises only what works today.

## Group Plan bulk purchase - approved build direction (Oct 31)

Extend the existing Group Plan with bulk plans and referrals using candidate email lists, initial seats and later
one-seat additions, a permitted institution-only 10% discount, verified-payment allocations and transactional
activation emails. The [execution split](plans/GROUP-plan-split.md) registers the contracts, migration-first
storage, quote/checkout, per-candidate grants, recovery, consent/send, UI and acceptance slices under the
[owner direction](plans/GROUP-bulk-oct31.md). Candidate-approved on-behalf requests use the existing creator;
payment never grants login, documents or application consent to the buyer. Commercial questions are batched on
`GROUP-terms`; other slices build disabled. Implementation and live acceptance remain pending. Required CI and
all money/privacy rules apply (D-370); this is no price change or Group sales activation. Original sources:
`phonemsg-01M6892F33T035JZSAA1917NKY`, `phonemsg-01M6896AS74F9S9T45Y9M9FY75`. No real recipients or payment.

The unmounted `GROUP-orders` foundation adds buyer-scoped drafts, immutable confirmed order/allocation
snapshots and replay-safe later additions on the migrated Group tables. It creates no paid entitlement,
candidate account, email or provider request; the existing checkout/claim/grant/UI/release rows still own
the composed flow. Group creation stays off; local and required-CI evidence lives in the execution packet.

## Mobile sign-in (D-414)

The [mobile flow](plans/MOBILE-app-flow.md) gives phones a one-screen sign-in presentation behind
`MOBILE_SIGNIN_V2 = true` in `GoalSignInPage.tsx` (released by MOBILE-v2-release, D-435 (4); rollback is false; desktop unchanged). A carried role skips the role choice; Switch returns to it.
Seekers keep email link/code and visible Google, with other social providers, password and available passkeys
in a sheet. Referrers keep the existing work-email code flow only. Authentication endpoints and methods,
desktop layout and the switch-off presentation are unchanged. Local 390x664/320x568 entry captures and
1280 desktop captures establish preview layout, not live activation. The switch stays off until the
landing/search-start and sign-in-completion comparison plus a real-phone check meet the packet's release gate.

## Worth-adopting Vibecode UI alignment (D-477)

[Packet `SHELL-sidebar-240`](plans/SHELL-sidebar-240.md) and addenda in [`OFFER-early-bird-claim.md`](plans/OFFER-early-bird-claim.md), [`SEARCH-universal.md`](plans/SEARCH-universal.md), [`WARM-path-finder.md`](plans/WARM-path-finder.md) and [`NETWORK-growth-and-zero-begging.md`](plans/NETWORK-growth-and-zero-begging.md) align SkipWait's Goal UI with the approved Vibecode `webapp/` structures: `240px` labeled desktop sidebar + bottom-left utility slots + mobile bottom bar (`SHELL-sidebar-240`), 4-column `Free` + `PLAN_FAMILY` `/plans` layout with inline INR/USD toggle (`PLANS-four-col-toggle`), `Ask a verified insider.` `/ask` layout (`ASK-insider-layout`), dual search + location bar + `Try:` chips (`SEARCH-dual-bar-chips`), and `parseLinkedInConnectionsInBrowser` / Circles / Drives layouts (`WARM-ui`, `CIRCLE-ui`, `DRIVE-ui`, `PITCH-ui`). All underlying auth, Chargebee checkout, R2 privacy and default-off feature switches stay intact (`D-030`, `D-055`, `D-086`, `D-153`, `D-176`, `D-219`).

## Referral request from a job posting (D-427/D-475)

The [extension receiver](plans/EXTENSION-refer-me.md) prefills a validated public HTTPS `jobUrl` on `/start` or `/ask` without another paste. Saved start/session work wins; credentials and fragments are removed before preview or persistence. Company and role still come from the existing preview, never the extension. No request is sent or charged automatically. Packaging, unpacked-extension QA and founder-only store publication remain separate (loop L6).
