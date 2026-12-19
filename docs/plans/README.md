# Work packets: execution order and index

> Read [`docs/BRIEF.md`](../BRIEF.md) first (D-073). The binding queue and every row's status live in [`docs/KIT_V4_BUILD_PLAN.md`](../KIT_V4_BUILD_PLAN.md) §3b, or, when several tasks share a row, in their packet's Status section (D-134). This page is the execution view (D-074, D-075): what to run next, which packet to hand over, how risky it is, and what may run side by side.

How to hand a packet to a model: [`docs/DELEGATION.md`](../DELEGATION.md) §4. The machine order every agent's `build` uses is [`assignments.json`](assignments.json) (D-083): change the two together. System map: [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md). Packet format: [`TEMPLATE.md`](TEMPLATE.md).

## Oct 21 (CEO sync, D-085)
The picker's order (`assignments.json`): first the two live regressions (P0-ask-link-signin, P1-queue-attestation, [`LIVE-OCT22-regressions.md`](LIVE-OCT22-regressions.md)); then the money lane (GO-LIVE-1b and D-038 reconcile are done; every employee decline keeps the credit spent under D-147); the redesign-and-review of the seven goal pages live in place (four rows after the landed D-048-p3-live-review, D-149, D-150: `-find`, `-requests`, `-conversation`, `-queue`; the find and conversation rows wait for the audit), the money check fix (D-065-C) and the frozen pricing audit (D-132-audit, next by D-146; #381, #410 and #415 are on `main` with their flags off, and the audit's items land one pull request each), the picker follow-ups (`PICKER-*`), then the pull requests built before they had a packet, finished through [`OCT21-BUILT-PRS.md`](OCT21-BUILT-PRS.md) — D-067 review outbox (#322), D-104 company signal (#373), D-107 claim your company (#384), D-105 win card (#375), D-106 impact card (#382), D-048 phase 3 (#358 and #361 done; #362 and #360 live), row 20 (#310, #311, #314), task 13 slice A (#308). Then the packets still to write (any agent, D-109: D-089 request-inbox link, D-093 language, D-094 AI-in-UI); D-100 is written as ten subtask rows ([`D-100-security-audit.md`](D-100-security-audit.md), D-223: four read-only audits, provider reconciliation and the OTP HMAC run side by side; the CSP rows run in order after FND-4); the D-099 bonus pages packet is written ([`D-099-bonus-pages.md`](D-099-bonus-pages.md), two slices) and waits for BYOR, the request-inbox link and the demand list (D-163). D-095 one-tap's packet is written ([`D-095-one-tap.md`](D-095-one-tap.md), row `todo`). D-090 BYOR's packet is written ([`D-090-BYOR.md`](D-090-BYOR.md)) and its queue row is `todo` with nothing to wait for: the owner waived the demand-list gate (D-162), and workbuddy · b0eb's half-built branch is free to take over; its My asks client step (C5) builds into the redesigned /requests, which landed on Oct 23 (#533, D-162). #381 landed (flag off); #380 left the queue, because D-132's rungs replace it (D-135 (5)). The #520 rulings are on the board as D-201 to D-206: SKIPPY-fix and SKIPPY-next (D-201), PICKER-decision-sync (D-202), the CEO mandate (D-203), the credits toolbox (D-204), branch hygiene (D-205) and the decision review (D-206); their rows sit after PICKER-review-independence.

## Frozen pricing (D-219; D-132 superseded)
> Pricing source of truth is [`docs/PRICING.md`](../PRICING.md). D-219 (owner freeze, Oct 25): banded seeker plans with per-level extra referrals, 3 free referrals a month with a verified card, legacy packs paused; the fixed passes stay off. Row `PRICING-banded-oct25` (PR #666) implements it.

History: the owner froze a bundled D-132 model on Oct 21 (three plans with in-plan credit dropdowns; asks cost their job level in credits), and D-219 replaced it on Oct 25. The level classifier (#381), the plans page (#410) and the per-level spend (#415) are on `main` with their flags off; D-132-audit ([`D-132-pricing-v2.md`](D-132-pricing-v2.md)) reviews them in lane `money-core` after D-048-p3-live-review and TASK13-pinned-work (declines keep credits spent, D-147); `D-132-item3`, `D-132-v2-checkout` and `SKIPPY-3` are re-scoped to the banded model before any build (D-221); the D-132 flags stay off. Switching any pricing on is a separate step that needs the owner's word.

## D-048 phase 3 in parallel (D-134)
Every screen, landing to admin, is redesigned to the goal doctrine, UI and UX, never the old layout recoloured (D-150). The rollout runs as one foundation chain (lane `design-core`) and then up to 13 cluster lanes at once, every page landing dark behind its own flag or, for a doctrine redesign, in place with a parity check and a review before landing (D-149): [`D-048-phase-3-split.md`](D-048-phase-3-split.md) (76 rows, owned paths, landing steps, bug controls). The picker changes that make it safer are in [`PICKER-PARALLEL.md`](PICKER-PARALLEL.md).

## Enterprise pipeline (D-212)
Every enterprise role is a picker stage or a machine check, and a release counts as shipped only when all seven lights are green ([`ENTERPRISE-PIPELINE.md`](ENTERPRISE-PIPELINE.md)). It builds on D-166's gates ([`PROCESS-gates.md`](PROCESS-gates.md)) and keeps D-200's pace: no second approval, nothing waits for one session. Its rows sit right after the D-166 rows. Runnable side by side now, in separate lanes: REL-watchdog, REL-release-verify and GATE-test-integrity (Tier 2), and REL-webhook-auth-alarm (Tier 1). Three wait for built work that edits the same files: GATE-e2e-journeys follows CI-architect-real-checks, which now owns `.github/workflows/ci.yml` (handed over from PRICING-banded-oct25, #666), and REL-5xx-capture and REL-heartbeats follow D-090-BYOR (#632, `server/_core/index.ts`). D-100.provider-recon follows REL-webhook-auth-alarm (`server/dailyMoneyCheck.ts`). REL-review-email-retry and REL-ops-invariants follow D-174-job-catalog (#650, which registers a job in the same files); REL-heartbeats, REL-rollback-skew and REL-self-heal follow the watchdog and release verify; REL-client-capture follows FIX-device-signin; GATE-tier-floor follows PROCESS-review-gate. PICKER-fullstack-lights, PICKER-qa-stage, REL-synthetic-journeys and GATE-migration-apply sit below the D-174/D-175 launch rows; PICKER-fullstack-lights also follows PICKER-avoid-land and PICKER-avoid-unblock (`scripts/nextTaskCore.mjs`). Packets: [`REL-production-watch.md`](REL-production-watch.md) and [`GATE-delivery.md`](GATE-delivery.md). OPS-github-settings waits for the owner's word.

**Since D-314 (Nov 10, implementing D-309), shared files no longer need an edge:** `validateAssignments` accepts overlapping `owns` and a shared file holds no build. D-314 removed 20 cross-family serialization edges; the ones below and the Tier 1 `server/`/`shared/` and deploy-workflow overlaps were kept deliberately. A new row adds `dependsOn` only for an output it needs.

**Edge kinds (D-223 (1)).** `dependsOn` names only the rows whose output is needed, so the shared-file edges above are labelled where they are read. GATE-e2e-journeys → CI-architect-real-checks (`.github/workflows/ci.yml`), REL-5xx-capture → D-090-BYOR and REL-heartbeats → D-090-BYOR (`server/_core/index.ts`, and BYOR owns `server/errorAlerting.ts` outright), and PICKER-fullstack-lights → PICKER-decision-sync and BRANCH-HYGIENE-2 (the same four picker files) are **serialization**, not output: both rows own the file, so `validateAssignments` and `filesBusy` (PICKER-owns-scope) refuse to run them together, which D-223 (1) itself mandates. REL-heartbeats → REL-watchdog is an **output** edge (this row reads the watchdog's probe contract). A serialization edge gives way only to a narrower `owns` plus a declared handoff point (D-200 (2)) that both packets name; BYOR's packet claims `server/errorAlerting.ts` outright today, so the two REL rows wait rather than run beside it, and the picker rows' edge clears the same way.

## v1.1 private outcome reporting (December 1)

[OUTCOME-tracking](OUTCOME-tracking.md) defines six file-owned contracts, migration,
storage, API, UI and QA children before the retained v1.1 release parent. Reports
are independent/private/correctable after proven referral; only seeker-consented
company buckets meeting both three-person floors are public. Request lifecycle,
ledger, documents, sign-in and notifications remain unchanged. Migration proof
precedes schema code; the shared switch starts off. Registration is not runtime,
activation or live acceptance. Unrelated FIFO order and holders are preserved.

## Rules for this page
- A row may be delegated only when its packet below is **ready**. "Architect" means any agent writes or refreshes the packet first (D-109); Claude Code makes the rulings.
- Nobody picks or claims a row by hand: every agent runs `node scripts/next-task.mjs --claim "<your model name>"` and does only what it prints (D-083, D-085). It walks [`assignments.json`](assignments.json) top down: red `main`, then your own unfinished work (pending work ranked above it with nobody on it first), then pending work nobody is on, then new work whose packet is ready, whose dependencies are done and whose lane is free. A red or blocked priority holds its own lane and the tasks that depend on it; red `main` holds everything (D-109).
- A claim is the task's branch on origin; your first commit on it sets the §3b row (or, when several tasks share that row, your line in the packet's Status section; the picker says which, D-134), which reaches `main` with the work. A claim is free after 2 hours with no push to its branch or lock and no `--heartbeat` (D-085; queue rule 2 said 24 hours); the picker then hands it to the next agent on the same branch.
- Within a stage, anything marked parallel-safe may run at the same time with different models (D-075). Pushes to `main` stay one at a time.

## Stage 0 — now
| Order | §3b row | Packet | Tier | Size | Packet state | Runs beside |
|---|---|---|---|---|---|---|
| 0.1 | P0-allocated-ask-stuck | [P0-allocated-ask-stuck.md](P0-allocated-ask-stuck.md) | 1 | M | done — `bc655963`, live (independent review passed on PR #321) | 1.1, 1.2, 1.4, F-1, T-1 |
| 0.2 | Owner: switch on Cloudflare Web Analytics for skipwait.me (free, D-054); the D-056 clock starts that day | plan §6 | — | — | owner action | everything |

## Stage 1 — the D-072 lanes
| Order | §3b row | Packet | Tier | Size | Packet state | Depends on | Runs beside |
|---|---|---|---|---|---|---|---|
| 1.1 | D-067-pro-max-removal | [D-067-packet.md](D-067-packet.md) (verification for slices 3–4 and the review) | 1 | L (sliced into commits) | done — `08d193a0`, live (independent review passed on PR #318) | — | 0.1, 1.2, 1.4 |
| 1.2 | 2 + Drift-D030-seeker-signin | [seeker-passwords.md](seeker-passwords.md) | 1 | M | review passed — landing waits for 1.2b, the D-057 session gate (D-080 (b), D-163), the owner's dashboard steps and `SEEKER_CODE_VERIFY_UNTIL` (PR #324, head `bcff1742`) | 1.2b | 0.1, 1.1, 1.4 |
| 1.2b | D-057-session-gate (new, from the sign-in review finding S-4) | [D-057-session-gate.md](D-057-session-gate.md) | 1 | M | ready | none (D-163: goes before 1.2, which waits for it under D-080 (b)) | 1.3, 1.4 |
| 1.3 | D-069-chargebee-catalog-sync | [D-069-chargebee-catalog-sync.md](D-069-chargebee-catalog-sync.md) | 1 | M | done — `c573af21`, live (independent review passed on PR #326); nothing applied: the owner's dry run, then apply | 1.1 live | 1.2, 1.4, 3.1 |
| 1.4 | D-048 (phase 2) | [D-048-phase-2.md](D-048-phase-2.md) | 2 | M | done — `b6ea65f1` (PR #320); phase 3 packets next (architect) | — | 0.1, 1.1, 1.2, 1.3 |

## Stage 2 — payments ready before referrers onboard (D-046, D-064, D-075; since D-146 only credit packs are sold)
| Order | §3b row | Packet | Tier | Size | Packet state | Depends on | Runs beside |
|---|---|---|---|---|---|---|---|
| 2.1 | 1 (go-live slice: `/plans` packs and passes, coverage before payment, no accidental renewal) | [GO-LIVE-1-plans-purchase.md](GO-LIVE-1-plans-purchase.md) | 1 | M | done — #351; passes switched off by the D-084 P0 and kept off by D-146 | 1.1 live, 1.3 built | 3.1 |
| 2.1b | 1 (pass slice: a paid pass always activates, then passes go back on sale; D-084) | [GO-LIVE-1b-pass-activation.md](GO-LIVE-1b-pass-activation.md) | 1 | M | landed — PR #359 (merge of `agent/queue/go-live-passes`); passes stay off (D-146) | 2.1 live | 3.1 |
| 2.2 | D-065-daily-money-check | live (`eed80e5f`, PR #317); follow-up [D-065-B-slice-checks.md](D-065-B-slice-checks.md) | 2 | S | done — `dc8d0bf3` (PR #333) | — | everything |
| 2.3 | Owner: the D-069 catalog sync (dry run, then apply), the `billing_cycles` fixes and the pass-refund wording were written for the legacy pack and pass catalog, which D-219 (6) paused (provider items archived Oct 25, D-214 (3)); the sync compares the site against `shared/planCatalog.ts`, which changes with PR #666 (`PRICING-banded-oct25`), and any activation needs the owner's word (D-123). The one live ₹99 UPI buy-and-refund (D-065) stays owner-only with his explicit approval; the pack it would buy is paused | plan §6 | — | — | owner action | 1.3, 2.1 | — |

## Stage 3 — the money rules (one at a time; same functions in `server/db.ts`)
| Order | §3b row | Packet | Tier | Size | Packet state | Depends on |
|---|---|---|---|---|---|---|
| 3.0 | D-079-card-validation-free-credits | [D-079-card-validation-free-credits.md](D-079-card-validation-free-credits.md) | 1 | M | ready; claimed by Instinct (Oct 19) | — | nothing that touches the credit-cycle functions (3.1-3.3 included) |
| 3.1 | D-038 slice A: claim and allocation lapse, 5-claim cap | [D-038-A-lapses.md](D-038-A-lapses.md) | 1 | M | done — `907bf2cd` (2026-10-22): reconciled by [D-038-reconcile.md](D-038-reconcile.md) (D-103); PR #353 passed review; `agent/opencode/d038-a-lapses` never merged | 0.1 live |
| 3.2 | D-038 slice B: referred deadline, step back, seeker confirmation | [D-038-B-referred-deadline.md](D-038-B-referred-deadline.md) | 1 | M | done — `907bf2cd` (2026-10-22): reviewed inside [D-038-reconcile.md](D-038-reconcile.md); part B on at landing (D-103) | 3.1 live |

## Foundation, truth and hygiene (any time, beside any lane)
| ID | What | Packet | Tier | Size | Packet state | Wait for |
|---|---|---|---|---|---|---|
| F-1 | Toolchain pins (Node 22.12+, `.nvmrc`) and run the `shared/` tests | [FND-1-toolchain-and-test-collection.md](FND-1-toolchain-and-test-collection.md) | 3 | S | done — `1f234293` | — |
| F-2 | Remove verified-dead code that misleads readers | [FND-2-dead-code.md](FND-2-dead-code.md) | 3 | S | done — `7fdc634d` (PR #342) | — |
| F-3 | Test kit throws production-shaped duplicate errors; fix the two duplicate checks that read only `code` | [FND-3-duplicate-key-fidelity.md](FND-3-duplicate-key-fidelity.md) | 2 | S | done — `a62c9d20` (PR #338) | 0.1 |
| F-4 | Redact token-bearing API paths in Sentry and admin alerts | [FND-4-token-path-scrubbing.md](FND-4-token-path-scrubbing.md) | 2 | S | ready | none (D-163: builds against `main`; 1.2 merges it later) |
| F-5 | Forward or remove the server keys the container never receives | [FND-5-env-forwarding.md](FND-5-env-forwarding.md) | 2 | S | done — `d93a1d12` (PR #334) | 1.1 |
| F-6 | Correct stale §3b status cells (rows 4, 5, 7, 21, 25) from evidence on `main` | [FND-6-row-status-audit.md](FND-6-row-status-audit.md) | 3 | S | done — `8e641c7c` (PR #343) | — |
| F-7 | Triage the 53 open PRs and ~250 branches for the owner (read-only) | [FND-7-pr-branch-triage.md](FND-7-pr-branch-triage.md) | 3 | S | done — `bcd1074e` (PR #344), result in [FND-7-triage-result.md](FND-7-triage-result.md) | — |
| T-1 | Public impact counts only accepted asks, never expired ones | [TRUTH-1-public-impact-count.md](TRUTH-1-public-impact-count.md) | 2 | S | done — `c34582a9` | — |

## Later (packets come from the architect when the stage before them is live)
| §3b row | Why it waits |
|---|---|
| D-054-analytics (server funnel counts) | After the owner switches on Cloudflare Web Analytics (0.2) |
| D-060-pending-action-emails | Needs task 21 (notification kinds and preferences); D-038's reminders ship in-app first |
| [D-057-referrer-continuity](D-057-referrer-continuity.md) | Planning split: eleven file-owned contract/storage/build/QA/release children at the FIFO tail. Personal continuity releases independently; employer/gap activation waits on the exact old-work policy. Runtime remains unimplemented/unverified. |
| P2 (D-028 link previews and company pages) | After stage 1; parallel-safe with stage 3 |
| D-048 phase 3 (parallel split) | Runs as the 76-row split in [D-048-phase-3-split.md](D-048-phase-3-split.md) (D-134; the rollout map, #358, yields to it): W0, the signed-out landing, `/requests` and `/explore` are live; the foundation and lane packets come next. Open questions are decided there under D-123. |
| Tasks 12, 13, 20 | Owned by opencode and Qoder (open PRs #308, #310, #311, #314) |
| The rest of §3b | D-053 order; parked rows stay parked (29, 30, 31, lite mode, 40) |

## Referrer continuity planning (D-057)

[`D-057-referrer-continuity`](D-057-referrer-continuity.md) is a docs-only execution split,
not feature delivery. Its eleven [packet-backed children](D-057-referrer-continuity.md#4-runnable-child-rows-append-in-this-exact-order)
lock proof/storage contracts, verify the migration before models, then build source-bound personal linking,
employment/history, the existing-flow cutover, goal UI, the deferred Find nudge and composed QA.
All new creation starts off. Personal linking/private record/Find have their own release;
only employer/gap release starts at `owner` for the exact old-company work/document/notice disposition.
Existing queue order/holders remain, no runtime claim is created, and D-421 mobile acceptance is unchanged.

## Why lanes can or cannot run side by side
- **P0 (0.1) and D-067 (1.1):** both edit `server/db.ts`, but different functions: the referral expiry and withdraw region versus DMs, wallet normalization and gifts. Git merges them; whoever lands second re-runs the gate.
- **D-069 (1.3) waits for D-067:** D-067 rewrites `shared/planCatalog.ts`, `shared/billingCatalog.ts`, `server/chargebee.ts` and `server/adminBillingCatalog.ts`, which the sync reads.
- **GO-LIVE-1 (2.1) waits for D-067 and D-069:** it edits `client/src/pages/Plans.tsx` and `client/src/components/plans/`, which D-067 empties of Pro/Max, and it sells only item prices the sync created.
- **The D-038 slices (3.x):** each edits the claim, accept, pass and transition functions. One at a time, never beside each other or beside a P0 in those functions.
- **F-4 builds against `main` now (D-163):** the sign-in branch picks up its scrubber when it merges `main`.
- **F-5 waits for D-067:** D-067 removes the gift keys from `.env.example`.

## Owner-registered follow-ups, Oct 22

registered by owner Ayu, coordinator unavailable, Oct 22. Scoped owner exception to D-083/D-134 registration authority for PR #462 (`PREMIUM-total-label`) and PR #463 (`D-067-outbox-fixture-repair`) only. Both packets are registered together immediately after the two live regressions that newer D-149 puts first; all pre-existing rows retain their order and content. Normal origin/main picker claims, full exact-candidate gate, GitHub CI and independent Tier 1 review still apply. Neither implementation nor production operations are authorized by registration alone. See the two packets for owned paths and evidence.


Scoped Oct 23 founder exception for one manual claim only: see docs/DECISIONS.md, section "Scoped founder manual-claim exception, Oct 23, 2026". Applies only to PICKER-review-independence by Forge · fd06 after the attestation is committed and published; reviews and every other hold remain unchanged.

## D-086 demand packet registration (Oct28)
[`D-086-demand-list.md`](D-086-demand-list.md) is the reviewed packet for distinct-person, coverage-neutral public demand at listed companies plus moderated unlisted-company admission. Count, UI, mount and read-only admin view have separate owned rows; parent releases. Public UI/release preserve BYOR ordering; backend count waits only for its actual mount-file owner. No feature is built or activated by registration. Runtime liveness is imported with no added30day cutoff; no arbitrary seeker domain is published.

## Private access reliability registration (Oct28)
[`PRIVATE-referral-access-availability.md`](PRIVATE-referral-access-availability.md) preserves existing access rules under unavailable authorization. Tier1; shared route waits for BYOR pending actual limited handoff, later route owners stay serialized. No implementation, consent change or activation is claimed.

## Group Plan execution split (Nov25)

[`GROUP-plan-split.md`](GROUP-plan-split.md) decomposes the October 31 owner direction into contracts,
migration-first storage, quote/checkout, verified-payment allocations, candidate claim/grants, email/recovery,
candidate-approved delegation/send, API integration, buyer/candidate UI, QA and release. New rows append at
the FIFO tail; `GROUP-recipients` retains its row and holder. `GROUP-terms` holds only the commercial answer
batch; other slices build disabled against explicit policy fixtures. Registration is not implementation,
sales activation or a migration/payment/email action. Required CI remains the landing gate (D-370).

## November 28 automated-menu findings and claim cost

[Account-menu repair packet](P0-account-menu-pages.md): `P0-messages-account-menu`
and `P0-support-account-menu` are disjoint Tier 1 repairs for live automated
issues #1708/#1709. D-019 broken-basic priority places them after the original
shell P0, preserving all prior rows' relative order and holders. Reuse the
existing shell/menu; preserve signed-out Support, policy text and DM privacy.
Each needs behavioral tests and a passing exact-release 1280/390 Live QA run.

[PICKER-claim-cost](PICKER-claim-cost.md) appends FIFO as Tier 2 technical
follow-through on D-321/D-324/D-412. Measure the repeated state-read cost before
repair; never trade authoritative freshness or first-push-wins for speed.
Registration is not implementation, issue closure, speedup or release proof.
Status lines for all three rows live in their packets; D-370 required CI applies.

## D-099 migration-first split (November 30)

[`D-099-bonus-migration.md`](D-099-bonus-migration.md) supplies the existing bonus
task's exact 0127 migration and production checksum acceptance before its
schema-dependent code lands. The child sits immediately before its parent;
all other rows retain their order and claims. This registers no source claim,
public bonus page, feature activation or completed migration.


## v1 public request-sharing execution (December 1)

[`SHARE-waiting-request`](SHARE-waiting-request.md) supplies six file-owned
contract/migration/storage/API/UI/QA children, immediately before its retained
release parent at the existing v1 position. Public company/role links do not
reserve a referrer or grant private access; canonical-owner lifecycle and
normal verification/queue/privacy/charging remain authoritative. Every build
starts off. Registration is not implementation, migration or live acceptance;
D-430's first-experience and founder-outreach boundary remain in force.


## December 1 landing referral-cost wording

[`COPY-landing-referral-cost`](COPY-landing-referral-cost.md) appends FIFO as
the bounded residual repair for the canonical landing's retired ask/credit
explanation. One current marketing-copy source must reach both the mounted
goal page and prerendered HTML, with 1280/390 proof. Existing legal strings,
prices, billing, recovery and release switches remain unchanged. The row
does not reopen completed D-180/pricing work or create a source claim.

## December 1 Base reach measurement

[`REACH-dashboard.md`](REACH-dashboard.md) is the executable D-429/D-430 packet:
contracts, migration-first storage, one backend integration owner, existing-flow
search/admin UI, then the retained parent release. The four children sit directly
before their parent at its Base position; unrelated queue order and claims remain.
No runtime, SQL, counter collection, production switch or acceptance is delivered
by planning. Founder pitching still waits for D-430's first-experience bar.

## December 1 v1 company SEO execution

[`SEO-company-pages.md`](SEO-company-pages.md) defines five file-owned children:
contracts, additive public-cache migration, one backend integration owner, edge
prerender/sitemap and existing-flow web integration, then the retained parent release.
They sit immediately before that parent in v1 order; every unrelated row/holder remains.
Source-proven public jobs, current directory visibility and a shared eligibility
predicate govern initial HTML, client metadata and both sitemap surfaces. No private
target, employee count or raw demand is published. New collection/delivery starts off;
planning supplies no migration, runtime, activation or feature-acceptance proof.

## December 2 v1 optional browser-push execution

[`PUSH-notifications.md`](PUSH-notifications.md) defines six file-owned contracts,
migration, backend, lifecycle-integration, web and QA children before its retained
release parent. Explicit device consent, rolling canonical-person caps, quiet
hours and a safe authenticated preview use the existing worker; email remains
unchanged. The separate per-device session output is a real integration dependency.
New behaviour starts off; registration provides no runtime, SQL allocation,
secret, legal approval, device-delivery proof or activation. Unrelated order and
holders remain unchanged.

## December 4 v1.1 referrer impact-card release

[`SHARE-impact-card-release`](SHARE-impact-card-release.md) registers a route-failure safety child and the missing goal-home UI child before the retained release at its current D-450/D-461 queue position. The safety child uses existing scrubbed telemetry; the UI child mounts the aggregate-only card with account-scoped recovery and the shared requests noun. The parent owns the two production flags, config pins, local-only fictional MySQL/browser ready proof, canonical demo suppression, 1280/390/320 captures, exact identities and a scoped 24-hour watch. The distinct-three floor, sandbox exclusion, private no-store response and no-payment/no-payout rules remain. No production fixtures or new QA accounts; both switches stay off. Registration is not source repair or activation proof.

