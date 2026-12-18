# Program registrations

Moved verbatim from `AGENTS.md` by D-520 (Dec 16 2026). Each note summarises a registered program; its packet under `docs/plans/` and `docs/DECISIONS.md` are the authority and win any conflict.

## Two-sided mutual quality rating & ratio check (D-478)

`docs/plans/TRUST-two-sided-scoring.md` registers five file-owned v1.1 rows
(`TRUST-scoring-contracts`, `TRUST-scoring-migration`, `TRUST-scoring-backend`,
`TRUST-scoring-ui`, `TRUST-scoring-release`) behind `TRUST_SCORING_ENABLED = false`.
Referrers are scored on confirmed referrals vs corroborated landed interviews plus
follow-through/response speed; seekers are scored on decided referral requests vs
landed interviews plus pitch readiness (`D-457` excludes waiting/unclaimed sends and
uses non-blocking pre-send readiness checks above a `3`-sample floor). Private by
default (`D-019(e)`), no public leaderboards or paid rank boosts (`D-104`), no
referrer payouts (`D-055`). Planning is not runtime, migration or live proof.

## Erasure completion recovery (D-436, D-200 unblock)

`docs/plans/PRIVACY-erasure-recovery.md` registers contracts, additive migration
and durable runtime/delivery repair before the retained erasure release. The
existing probe reproduces premature and duplicate completion notices. Confirm
identity removal before notification, preserve compatible progress logs and
reconcile uncertain sends without blind retry. The switch stays off; provider
retention, founder-named test account and all release acceptance gates remain.
Planning is not a runtime fix, migration, legal exemption or activation proof.

## Board-discovery execution planning (D-465, D-200 unblock)

`docs/plans/SEARCH-board-discovery.md` preserves the original builder/carrier and
scope, adding four rows: migration first, then provider catalog, integration and
release. Wikidata enumeration is refused; bounded Common Crawl/SQL work proceeds
independently. The switch stays off; planning is not runtime or migration proof.

## Private outcome execution planning (D-426)

`docs/plans/OUTCOME-tracking.md` registers six file-owned v1.1 children then
retained release. Reports require proven referral, remain private unless
explicitly shared, and never alter lifecycle, money, document access or email.
Only seeker-consented company buckets meeting three-seeker/three-referrer floors
are public. `shared/referralOutcomes.ts` supplies strict contracts, canonical replay
bytes and latest-first privacy projections, with `REFERRAL_OUTCOMES_ENABLED=false`.
No route, database model, migration or activation is supplied by that child.

## Public request-sharing execution (D-427/D-430)

The v1 packet `docs/plans/SHARE-waiting-request.md` registers six file-owned
contract/migration/storage/API/UI/QA children before its retained release row.
Public links expose only company/safe role and confer no review or routing
rights; native work-code verification, private review and charging apply.
Creation starts off. This is planning, not runtime, migration or activation proof.

The December 7 storage ruling permits owner-confirmed company/safe-role facts
from a proven native pending company request while its backing job stays private;
ambiguous sources deny. `SHARE-storage` owns the prerequisite internal contract
correction and query/source regressions; public-job exclusions and native
work-code, review and charging rules remain authoritative.

## Reasons-coach execution (D-426/D-428/D-430)

`docs/plans/REASONS-coach-release.md` registers five file-owned contracts,
migration, durable-store, provider-route and UI-QA children before release.
The existing coach stays dark; durable free-only admission, sole-provider/data
terms, verified migration and scoped switch authority remain release gates.
This packet changes no runtime baseline, provider setting or spending permission.

## Optional browser-push execution (D-427/D-435)

`docs/plans/PUSH-notifications.md` registers six file-owned v1 contracts,
migration, backend, lifecycle-integration, web and QA children before release.
Payload-free delivery uses the existing worker and authenticated safe preview;
device consent, rolling caps, quiet hours and access-change cancellation are
separate from unchanged email. The switch starts off. Planning is not runtime,
migration, key provisioning, legal approval or real-device delivery proof.

## Referrer candidate search (D-460/D-475/D-526; released by RSEARCH-release)

Verified employees can find opted-in seekers by job facts: anonymous cards, own-employer
and blocked-company exclusions, a k = 3 aggregate count, five interests per UTC day,
one live interest per pair, 7-day unanswered expiry, 90-day quiet after a decline, and
acceptance through the normal quote and request creator. `REFERRER_SEARCH_ENABLED=true`
in `shared/referrerSearch.ts`; setting it `false` is the one-line rollback (the approved
D-526 Privacy sentence stays on `/privacy` if rolled back). Proof:
`e2e/referrer-search-release.e2e.ts`, `design/goal-ui/captures/rsearch-release/PROOF.md`.
Handoff: `docs/plans/REFERRER-search.md`.

## Owner-registered follow-ups, Oct 22

registered by owner Ayu, coordinator unavailable, Oct 22. Scoped owner exception to D-083/D-134 registration authority for PR #462 (`PREMIUM-total-label`) and PR #463 (`D-067-outbox-fixture-repair`) only. Both packets are registered together immediately after the two live regressions that newer D-149 puts first; all pre-existing rows retain their order and content. Normal origin/main picker claims, full exact-candidate gate, GitHub CI and independent Tier 1 review still apply. Neither implementation nor production operations are authorized by registration alone. See the two packets for owned paths and evidence.

### Owner merge-policy amendment, Oct 23, 2026

The scoped amendment in `docs/DECISIONS.md` supersedes repeating a full local gate solely because main moves. Conflict-free docs/registry integrations with no runtime delta use focused checks and required CI; Tier 2/3 need no separate review (D-200 (4), owner Oct 24), Tier 1 keeps its one independent review. Runtime PRs use supported GitHub merge/queue with actual required merge-result CI, never historical-head CI or a bypass. Employee-decline credits remain spent under D-147; phone-file/history holds remain unchanged.


Scoped Oct 23 founder exception for one manual claim only: see docs/DECISIONS.md, section "Scoped founder manual-claim exception, Oct 23, 2026". Applies only to PICKER-review-independence by Forge · fd06 after the attestation is committed and published; reviews and every other hold remain unchanged.

## Current Group Plan build direction (Oct 31)

The [owner direction](docs/plans/GROUP-bulk-oct31.md) covers candidate email lists, initial seats and later
one-seat additions, an institution-only 10% discount, payment-verified allocations and activation emails.
The [execution split](docs/plans/GROUP-plan-split.md) registers file-owned slices through recovery and
candidate-approved on-behalf sending. It preserves the existing account, ledger, privacy and referral creator;
payment never grants identity or application consent. `GROUP-terms` carries one commercial question batch;
other slices build with switches off and refuse unresolved payable quotes. Required CI applies without an
independent-review/model gate (D-370). No Group sales activation, new price, real payment or recipient email is
authorized by packet registration. Sources: `phonemsg-01M6892F33T035JZSAA1917NKY`,
`phonemsg-01M6896AS74F9S9T45Y9M9FY75`.
