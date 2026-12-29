# SUPPLY-kit-panel-reading-truth: the D-064 supply kit says the panel's median includes SkipWait's own requests and rows are keyed by email domain — the panel does neither

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-46000.md) · `agent/queue/supply-kit-panel-reading-truth` · no dependencies. Implementation needs a separate assignment.

**Human:** A founder filling the D-064 Monday tracker from the admin flow-health panel follows the kit's checkpoint instructions: the kit says the "Median time to first decision" includes SkipWait's own referral requests and that table rows are keyed by email domain. The panel's median counts real asks only (SkipWait's own, admin/suspended and sandbox asks excluded), and its rows are keyed by each listed company's primary domain (a company's listed email domains are grouped under it). Following the kit, the founder discounts a number that is already outside-only and looks for a secondary-domain employee under the wrong row.

## Evidence (30 Dec 2026; origin/main `c5454a6cd0`; code read, two `buildFlowBaseline` fixture runs, kit read)

- **The four sentences.** `docs/SUPPLY_SPRINT.md:25` "Rows are keyed by email domain."; `:187` "**Checkpoint readings.** Panel numbers for outside companies only (never skipwait.me). The median decision time is the exception: the panel can't filter it, so it includes SkipWait's own referral requests."; `:261` "**Time to first decision:** the panel's 'Median time to first decision': from the referral request being sent to the first accept or pass, across all companies, SkipWait included."; `:277` "Ask your referrers: the panel's median mixes in SkipWait's own referral requests."
- **The median counts real asks only.** `server/flowBaseline.ts:108-110`: "D-800: the baseline's weekly cohort, latency samples and north-star share count real asks only: operator domains (D-704/D-593) and admin or suspended seekers (D-086/D-710) are not market asks", implemented as `isRealAsk = (request, domain) => !operatorSet.has(domain) && !operatorSet.has(companyKey(domain)) && isDemandEligibleSeeker(request)`. Only requests passing `isRealAsk` enter `createdById` (`:126`); the latency sample comes only from ids in that map (`:156`). `operatorDomains()` (`:31-36`) is skipwait.me, `reviewer.skipwait.me` and the admin mailbox domain; the sandbox seeker's rows are filtered at the source (`server/flowBaselineSource.ts:33-38`, D-393 (a)).
- **Fixture run 1 (30 Dec 2026, origin/main `c5454a6cd0`).** One approved `skipwait.me` request created at `NOW - 10h` decided at `+8h`, one approved `acme.com` request created at `NOW - 10h` decided at `+5h`, `operatorDomains: ["skipwait.me"]` → `decisionLatency: {"sampleSize":1,"medianHours":5,"p90Hours":5}`; the current week has `asks: 1`. The SkipWait request is not in the median.
- **Rows are keyed by the listed company's primary domain.** `server/flowBaseline.ts:78-82` (D-828): `companyDomainFamily` maps every exact registered domain of a listed company to one company key (its primary domain); the coverage, demand and gap rows report `companyDomain` = that key (`shared/flowBaseline.ts:52,60,85,94`). Fixture run 2: one verified referrer at `us.acme.com` with company domains `acme.com` (primary) and `us.acme.com` → `coverageAll: [{"companyDomain":"acme.com","verifiedReferrers":1,"availableReferrers":1,"pausedOrFull":0,"waitingAsks":0}]`.
- **Not covered** (30 Dec 2026, origin/main `c5454a6cd0`; `docs/plans/rows/`, `docs/decisions/` searched for `SUPPLY_SPRINT`, median, keyed, kit; all open pull requests' files checked): `SUPPLY-kit-truth` (D-814) pinned other parts of the kit, `SUPPLY-kit-door-reward-truth` (D-18000, built by PR #6892) fixed the outreach link and the reward sentence only, and `ADMIN-baseline-*` (D-704, D-710, D-800, D-828) changed the panel, not the kit; no row, packet, decision or open PR names these four sentences.

## What to build (`owns`)

`docs/SUPPLY_SPRINT.md`, `scripts/supplyKitContract.test.ts`, this packet and its row file.

- In `docs/SUPPLY_SPRINT.md`:
  - `:25` — replace "Rows are keyed by email domain." with the truth: rows are keyed by the company's primary domain; a listed company's registered email domains count as one company (D-828).
  - `:187` — drop "The median decision time is the exception: the panel can't filter it, so it includes SkipWait's own referral requests."; keep "Panel numbers for outside companies only (never skipwait.me)." and state that every panel number in the checkpoint readings counts real asks only — SkipWait's own, admin or suspended and sandbox asks are excluded (D-704, D-710, D-800, D-393).
  - `:261` — restate the metric as computed: from the request's creation to its first decision (accept, review, pass or decline), real asks only, SkipWait's own excluded.
  - `:277` — replace "the panel's median mixes in SkipWait's own referral requests" so it no longer contradicts the panel (e.g. the panel's median counts real asks only, SkipWait's own excluded).
- In `scripts/supplyKitContract.test.ts` (D-814 contract), add a red-first case: the kit no longer contains `includes SkipWait's own`, `SkipWait included` or `mixes in SkipWait's own`; it states the rows are keyed by the company's primary domain (match `/primary domain/i`); and it says the median counts real asks only with SkipWait's own excluded (match `/real asks/i` and `/SkipWait's own[^.]*exclud/i` or equivalent). It fails on origin/main `c5454a6cd0` and passes after; existing contract cases stay green.
- **Not in scope:** no code, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy text, legal text or ranking-order change; no change to the panel's numbers or wording; no change to other kit parts (D-18000's link/reward fixes stay as landed).

## Acceptance

- The new `scripts/supplyKitContract.test.ts` case fails before the kit edit and passes after; `node scripts/queueJsonCanonical.mjs --check`, the focused vitest file and required CI on the exact head pass (D-082).
- Readback after merge: `docs/SUPPLY_SPRINT.md` §5 reads that panel numbers count real asks only (SkipWait's own excluded), that the median is from the request's creation to its first decision and excludes SkipWait's own, and that rows are keyed by the company's primary domain; `scripts/supplyKitContract.test.ts` guards all four.

## Sources

- `docs/SUPPLY_SPRINT.md:25,187,261,277`; `server/flowBaseline.ts:31-36,78-82,108-110,126,156`; `shared/flowBaseline.ts:52,60,85,94`; `server/flowBaselineSource.ts:33-38`; `scripts/supplyKitContract.test.ts`.
- Fixture runs on origin/main `c5454a6cd0`, 30 Dec 2026 (outputs above).
- Related rows and decisions: D-46000, D-704, D-710, D-800, D-828, D-393, D-814, D-18000, D-064, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- SUPPLY-kit-panel-reading-truth: todo — registered by the CEO review D-46000; no implementation yet.
- SUPPLY-kit-panel-reading-truth: verification re-sync (D-986) — Kimi k3.1 pro · 2393 — 2026-12-30 — PR #6933 on the row's own branch merged as effd9c7b8 (ancestor of origin/main) is the registration PR only (D-46000 decision, packet and row); the kit edits and contract guard have not landed. Readback on origin/main 3fa2638399: docs/SUPPLY_SPRINT.md:25 still says "Rows are keyed by email domain.", :187 still has the exception sentence "The median decision time is the exception: the panel can't filter it, so it includes SkipWait's own referral requests.", :261 still says "across all companies, SkipWait included" and :277 still says "the panel's median mixes in SkipWait's own referral requests"; scripts/supplyKitContract.test.ts still has no primary-domain or real-asks guard (last kit/test changes are D-18000's link/reward fixes, 6746463696/af0e797448). There is no user-facing live surface for this docs/test row. Remaining leg: implementation per packet §What to build; row stays todo on fresh carrier agent/queue/supply-kit-panel-reading-truth-20261230.
- SUPPLY-kit-panel-reading-truth: in progress — Kimi k3.1 pro · 2393 — 2026-12-30 — branch agent/queue/supply-kit-panel-reading-truth-20261230.
