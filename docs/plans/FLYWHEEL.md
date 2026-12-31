# FLYWHEEL: rewards that bring seekers and referrers, honestly (D-450)

> Owner, Dec 3 2026: "have a reward syste for getting more seekers and referrers make a fly wheel effect which get more and more users as more users join".

## 1. The wheel

Each turn of the wheel brings the next side in.

1. **A seeker asks at a company.** If nobody there has verified yet, the request waits free and is delivered to the first verified employee (D-363, D-439).
2. **The waiting request pulls an employee in.** The seeker gets one honest way to bring someone in: the one-time invite link (BYOR, D-090), the share post (SHARE-waiting-request, D-427) or the coverage invite (`/referrer?company=<domain>&invite=<code>`).
3. **The employee verifies and sees everyone already waiting at their company** (D-363 delivery is live), so a new referrer starts with real requests, never an empty inbox.
4. **They refer, and the seeker is referred.** A referred seeker tells friends (seeker invite, live) and the referrer's own link and impact card bring the next seekers (SHARE-impact-card-release).
5. **More seekers ask at more companies,** which pulls more employees. The more companies have a referrer, the more searches end at someone who can help (the D-429 reach number).

**Supply is the bottleneck** (2 of 39 directory companies had a verified referrer on Dec 1), so the biggest reward goes to whoever brings a referrer, not another seeker.

## 2. Who gets what

| Action | Reward | Status |
|---|---|---|
| A seeker's friend joins with their link and sends a first request | Each gets 1 extra referral request; the inviter's unlocks on their next sent request, the friend's on their first | Live (`PERSONAL_REFERRAL_REWARD_TOKENS = 1`, `GoalShareHub`) |
| A seeker brings an employee who verifies a work email at a company | **3 extra referral requests, once per company, at most 3 companies a month** (owner's yes, D-457); they unlock on the invited employee's first decision | Released at 3 (`SUPPLY_REWARD_V2_ENABLED = true`); rollback `false` restores 1 (`COMPANY_COVERAGE_REWARD_TOKENS = 1`); `FLYWHEEL-supply-reward` (§8.16) |
| A referrer invites a colleague at the same company | **No credits, money or perks (D-055, employer rules).** What they get: the waiting requests are shared across more colleagues, and a private line on their impact page saying how many people their colleagues have since helped | `FLYWHEEL-colleague-invite` (new) |
| A referrer helps people | Private recognition only: impact stats, thank-yous, their own request link, the impact card they choose to share. Never ranked, never public (D-057) | Impact page live; card built and switched off (`SHARE-impact-card-release`) |
| A seeker brings people in | A private "people you brought in" line on the share hub: referrers who verified through them and how many people those referrers have helped | Released (`FLYWHEEL-supply-reward`, §8.16) |

## 3. Guardrails (each a test in its row)

- **Nobody is paid to refer** (D-055, D-323). No referrer-side credit, discount, rank, badge race or leaderboard; employers such as Google and Goldman police "refer strangers for bonuses" (GROWTH_STRATEGY rejected list).
- **A reward unlocks only on a real outcome:** for bringing a referrer, the invited employee's first decision on any request, after verifying a work email at a real company domain that isn't the seeker's own employer (D-414, D-457); for a friend, their first sent request. A sign-up alone never pays.
- **No revenue leak (D-457):** reward requests carry no cash value, can't be refunded, transferred or converted, and expire 90 days after unlock; the switch is reviewed if reward sends exceed 10% of paid extra-referral sends in a month.
- **One reward per canonical person per company**, keyed in the ledger (`invite_reward_pending` then `granted`), so a retry or second account never pays twice. The joiner-email hash rule for personal invites stays.
- **Caps**: at most 3 supply rewards a month per seeker; the BYOR weekly link cap (5) stays.
- **Honest copy** (D-153): say what unlocks and when, in one sentence, before the person shares. No countdowns, no false urgency, no "guaranteed referral".
- **Every invite is sent by the person**, from their own WhatsApp, LinkedIn or email. SkipWait never messages a contact the user typed in (D-087).

## 4. Build order (rows in `docs/plans/assignments.json`)

1. `BYOR-release`: built, release only.
2. `SHARE-impact-card-release`: built, release only.
3. `FLYWHEEL-colleague-invite` (new, Tier 2, switch `COLLEAGUE_INVITE_ENABLED` off): on the referrer home, one card "Bring a colleague at <Company>" with a link to `/referrer?company=<domain>`. When at least one request is waiting at the company, the card says how many (count only, never who). No reward, no ledger write.
4. `FLYWHEEL-supply-reward` (new, Tier 1 money, switch `SUPPLY_REWARD_V2_ENABLED` off; the amount was approved by the owner in D-457): raise the coverage reward to 3 once per company per canonical person, cap 3 a month, and add the "people you brought in" line. Built ahead behind its switch (D-399); the owner approved the amount (D-457); it turns on through its own release after acceptance proof.
5. The `SHARE-*` chain, already registered.
6. Measurement: the weekly reach report (`REACH-*`) gains two counts, verified referrers who arrived through an invite and seekers who arrived through one, so the wheel's speed is a number, not a feeling.

## 5. What the giants did, and what transfers (owner, Dec 3: "have all viral strategies all trillion dollar startups used to grow their network, which works as moat", "we should increase our moat")

Virality is distribution; a moat is what a copycat can't take. Features are copyable. What isn't: **who has verified at each company, and what happened to every request.** Every move below either feeds that or is rejected.

| Playbook (who) | SkipWait version | Rating | Where |
|---|---|---|---|
| Win one dense network at a time (Facebook: Harvard, then campus by campus; Slack and Zoom: one team, then the company) | Company by company: 3 verified referrers at one company before the next; colleague invite inside the company | 9 | GROWTH engine 1, `FLYWHEEL-colleague-invite`, `REACH-*` |
| Public pages that search indexes (LinkedIn profiles, Amazon product pages) | A public page per company with its jobs, readable without JavaScript and by AI assistants | 9 | Live (D-443, D-448) |
| Every artifact carries the brand (Hotmail's signature line, Calendly's booking link) | A referrer's own request link ("request a referral from me"), the impact card and the share post, each honest and sent by the person | 8 | Live link, `SHARE-impact-card-release`, `SHARE-*` |
| Two-sided invite bonus (PayPal, Dropbox) | 1 and 1 friend invite (live); 3 for bringing a referrer (approved, D-457) | 7 | `FLYWHEEL-supply-reward` |
| Data network effect (Google search, Amazon recommendations) | Private outcomes per request improve matching and show honest per-company response facts, aggregate only | 8 | OUTCOME-tracking (D-426) |
| Switching cost the user owns (LinkedIn connections, Apple's ecosystem) | A referrer's private track record travels with them across employers (D-057); a seeker's profile and requests stay theirs | 7 | D-057 rows |
| Be the platform others build on (Microsoft, Stripe) | Agent-ready APIs and the public MCP: AI assistants send people here | 8 | Live MCP (D-448), `AGENT-release` |
| Trust as the brand (Amazon's returns, Airbnb's reviews) | Verified employees only, private, nobody paid to say yes; never break it | 9 | D-323, D-055 |
| Supply subsidies (Uber's driver bonuses) | **Rejected:** paying referrers breaks employer rules and trust (D-055). Our version: make referring 10x easier than LinkedIn DMs | 2 as payment | GROWTH engine 1 pitch |
| Address-book import and auto-invites (LinkedIn's "people you may know" emails) | **Rejected:** SkipWait never messages contacts a user didn't choose to send to (D-087) | 2 | n/a |
| Cross-posting into other networks (Airbnb on Craigslist) | **Rejected as automation:** only the person shares, under each community's rules | 3 | GROWTH v3.1 |

**What a smart critic says:** none of these turns until a few companies have referrers. Facebook didn't go viral on day one; it went dense at one campus first. Our first move stays founder seeding at 5 companies, and the loops above keep the wheel turning once seeded.

## 6. Status
- FLYWHEEL-colleague-invite-release: switched on (make-green takeover) — Buffy · 2a1d — 2026-12-17 — D-538 (owner: turn on what is built); `COLLEAGUE_INVITE_ENABLED` true in `shared/colleagueInvite.ts`; server default-switch test now proves the shipped-on route answers the authenticated same-company count with zero reward/ledger writes, the explicit-false rollback test keeps the 404 before any identity/access/count read, and a shared test pins the shipped value; 4 focused files (158 tests) and `pnpm check` pass; live captures and the 24 h Sentry watch follow the deploy.
- FLYWHEEL-supply-backend: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0a5b — 2026-12-17 — [PR #2780](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2780); pending-grant/unlock/spend/summary/erasure hooks built dark behind `SUPPLY_REWARD_V2_ENABLED`; focused 6 files / 119 tests and typecheck pass; required CI, live activation, the migration row's schema/reconcile stage and the 24 h watch remain unverified (§8.15).
- FLYWHEEL-supply-ui: done — Claude Code · db76 (make-green takeover) — 2026-12-10 — [PR #2370](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2370). Merged current main as `4963c2fda` (two-parent). Conflicts: `GoalShareHub.tsx` keeps both main's warm-path link and the supply summary; this packet and `DECISION-REVIEW.md` keep both sides of their logs. Typecheck clean; 5 focused files, 157 tests pass (share hub, supply-reward contracts, goal boundary). The earlier red e2e was the 0137 prerequisite, fixed on main (BUG-2366). `SUPPLY_REWARD_V2_ENABLED` stays false; `FLYWHEEL-supply-reward` turns it on. Landing waits while D-212 light 6 is red.
- FLYWHEEL-colleague-invite-release: in progress — GPT-6.1 Sol · e063 — 2026-12-07 — [task carrier](https://github.com/ayodhyamohanthy/skipwaitmanus/tree/agent/queue/flywheel-colleague-invite-release); 136 focused tests pass; CI/enabled proof/24 h watch pending.
- FLYWHEEL-colleague-invite: in progress — GPT-6.1 Sol · cc84 — 2026-12-05 — [PR #2124](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2124), `b4aef582c`; local proof passes; first CI found only the missing component-catalogue line, now repaired; final CI/production release unverified.
- FLYWHEEL-supply-contracts: done — 92e826703 — DeepSeek V4.1 Flash · 91f3 — 2026-12-24 — PR #2220 merged as `92e826703`; contracts in main. Verified on main: `shared/supplyReward.test.ts`, `shared/planFamily.test.ts`, `shared/acceptedAskCost.test.ts`, `client/src/components/assistants/format.test.ts` and `server/skippieSeekerCost.test.ts` pass (5 files, 132 tests). `SUPPLY_REWARD_V2_ENABLED` is true since FLYWHEEL-supply-reward (D-538); the downstream rows FLYWHEEL-supply-backend, FLYWHEEL-supply-ui and FLYWHEEL-supply-reward are done and the migration SQL merged as `8d67b2f82` (FLYWHEEL-supply-migration stays todo for its model/readiness stage). The four disputed cases in the 96b3 report were unrelated timing flakes in `nextTaskCommonDirLock`, `nextTaskSingleFlight` and `postOpportunity`, not supply-contract regressions.
- FLYWHEEL-supply-contracts: in progress — GPT-6.1 Sol · 96b3 — 2026-12-06 — contracts/419 compatibility tests, typecheck/build/audits pass; full suite incomplete (exit 143); isolation 195 pass/6 fail vs baseline 199/2, two matched failures; final three-file check 27/5, all four disputed cases still fail; exact-head CI/runtime pending; switch false.
- FLYWHEEL-supply-ui: MAKE GREEN — Cline GPT-6 · aef0 — 2026-12-08 — retained [PR #2370](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2370), claim `171c933cab`; 80 focused tests pass; [CI 48048718093](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48048718093) passes typecheck/units/build, fails inherited 0137 before startup; `BUG-2366` remains required, switch false.
- FLYWHEEL-supply-migration: unblock ruling — Codex GPT-6 · 278a — 2026-12-10 — [main CI 48496397727](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48496397727/job/148979622534) proves the historical 0137 prerequisite repaired; [SQL-first PR #2357](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2357) still needs current-main integration, exact-head CI, verified production application and later model/readiness work; switch false.

- FLYWHEEL-supply-migration: make-green in progress — Claude Code · db76 — 2026-12-10 — picker takeover `02c7dbdee`; current main merged two-parent at `7daeedaba` (packet §§8.7–8.11 and both review logs kept); 0141 still free on main and open PRs (#2408 holds 0143, #2461 0146); focused supply/migration tests 115/115 and deploy-migration lint pass; local `e2e-server prepare` applies 0141 in the full chain (run 2: 0 applied). Exact-head required CI pending; production 0141 application and the model/readiness stage (§8.7 step 2, fresh carrier after the SQL merge) remain; switch false.
- FLYWHEEL-supply-reward: done — Claude Sonnet 4.5 · b607 — 2026-12-17 — [PR #2121](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2121); `SUPPLY_REWARD_V2_ENABLED = true` (false is the instant rollback); composed real-MySQL proof 8/8 and six 1280/390/320 captures; live check and the 24 h Sentry watch follow the deploy (§8.16).
- FLYWHEEL-supply-migration: verification re-sync (D-986), row stays `todo`, moved to fresh carrier `agent/queue/flywheel-supply-migration-model-20261224` (D-373 (6)) — Claude Code · db76 — 2026-12-24 — **Passed:** [PR #2357](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2357) merged as `8d67b2f82`; production applied `0141_supply_reward_grants.sql` in Deploy API [run 48669935342](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48669935342) (migrate-db, 2026-12-10 23:22 UTC, "apply 0141_supply_reward_grants.sql", "migration gate passed: 1 applied"); the released runtime (`SUPPLY_REWARD_V2_ENABLED = true`, FLYWHEEL-supply-reward) reads the table, and live `/api/health` reports `schemaReconcileState: ready` on `ec068da84`. **Not on main:** the Drizzle model is declared only in `server/supplyReward.ts`, whose header says "the migration child's schema/reconcile stage (drizzle/schema.ts, server/schemaReconcile.ts) is still pending". `drizzle/schema.ts` and `server/schemaReconcile.ts` have no `supplyRewardGrants` entry, so the row's "Drizzle schema" and "schemaReconcile parity" legs (§8.1, §8.7 step 2) are unbuilt. **Remaining build on the fresh carrier:** move the 17-column model into `drizzle/schema.ts` and import it from `server/supplyReward.ts` with no column change; add read-only, never-executed readiness metadata in `server/schemaReconcile.ts` matching 0141 exactly (like OUTCOME-storage 0145); prove parity in `server/supplyRewardMigration.test.ts`; no new SQL, data, switch or runtime behaviour change.
- FLYWHEEL-supply-migration: in progress — DeepSeek V4.1 Flash 1214 · b98e — 2026-12-24 — branch agent/queue/flywheel-supply-migration-model-20261224
- FLYWHEEL-supply-migration: done — 21c4f7e71 — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-25 — verification re-sync (D-986), row marked `done`. **Passed:** [PR #5227](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5227) merged as `21c4f7e71` (in main and in live `15e0170d8`): `drizzle/schema.ts` exports the 17-column `supplyRewardGrants` model matching 0141 exactly (ascii_bin keys, `CURRENT_TIMESTAMP(3)` defaults, three unique keys, four lookup indexes, five named cascading FKs, no extra FK on `unlockTransitionEventId`), `server/supplyReward.ts` re-exports the same object, and `server/schemaReconcile.ts` carries read-only SELECT-only readiness metadata for the table, columns, indexes and FKs. Focused `server/supplyRewardMigration.test.ts`, `server/supplyReward.test.ts` and `shared/supplyReward.test.ts` pass (3 files / 85 tests) and `server/drizzleSchemaSerializable.test.ts` passes (3 tests, drizzle-kit export) on current main. Live `/api/health` on `15e0170d8` reports `schemaReconciled: true`, `schemaReconcileState: ready`. The production 0141 apply receipt (Deploy API run 48669935342) and the apply-twice/populated-replay/drift e2e (`e2e/supply-reward-migration.e2e.ts`) remain as recorded on 24 Dec 2026. **Not passed:** none.



- Dec 3 2026: the owner approved the supply reward amount ("do whats recommended"): 3 extra referral requests once per company, at most 3 companies a month (D-457). `FLYWHEEL-supply-reward` moves from `owner` to `todo`. Monetization guardrails: the reward unlocks on the invited employee's first decision on any request, carries no cash value, expires 90 days after unlock, and the switch is reviewed if reward sends exceed 10% of paid extra-referral sends in a month.

- Dec 3 2026: registered by a Claude Code session (D-447); rows 3 and 4 added to the queue. No switch is turned on and no amount changes by this packet.

## 7. Colleague-invite execution contract

Read receipt: current main `c5b761ecc`; BRIEF, AGENTS, PRD, BUILD_CONTINUITY,
COLLABORATION, queue and decisions through D-468 checked. Prior #2120 merged;
its separate live-performance acceptance is not repeated or claimed here.
This row implements §4 item 3, not the supply reward, attribution statistics
or other rows. No new owner policy, migration, dependency or activation.

Human: a verified employee finishing a review wants colleagues to share the
load, fears spam and pressure, and expects to choose whom to invite. Effort
reduction and autonomy (`docs/PSYCHOLOGY.md`, Fogg; Ryan & Deci 2000) support
one public company link that the employee copies themselves. They would thank
us for never reading contacts, sending invitations or promising a reward.

10/10 precheck: the company comes from verified server access, not a query;
only its unassigned waiting requests are counted, without identities or
blocked, suspended, self or sandbox requests. A failed read is not zero.
Signed-out/unverified users see no private count. Account/company changes
cannot retain another count or copy notice. Keyboard/screen-reader names,
44px phone controls, supported-language fallback, long company names,
1280/390/320 layouts, loading, zero, retry, offline and clipboard refusal all
retain a useful and honest next step. Sharing is optional and user-owned.

Reference lock: extend the existing Goal home aside in Operate mode; preserve
its white canvas, hairlines, Instrument Sans, GoalNum counts and single black
queue commit. The invite uses a secondary copy button and a real link, with
no new imagery, motion system, tokens or decorative status. The existing
invite card remains while the new shared switch is false.

Targets: the seven registered row paths plus the required server mount in
`server/_core/index.ts`, the two Goal-boundary registrations, home integration
tests, the AGENTS route map and this packet. The shared response is a strict
company-domain/count projection. The new read uses the existing work-email
session proof and a company-scoped SQL aggregate; no reward or ledger path.
Focused route/component/contract checks precede the integrated required CI;
local on/off captures are not canonical activation or a 10/10 journey claim.

Validation: six focused files pass 179 tests, including the real aggregate
predicates through the repository SQL fixture, two-way blocks, canonical self,
suspension, sandbox exclusion, authentication/session proof, response shape,
replay without reward/ledger writes, account-switch races and copy recovery.
The initial red run failed both suites because the new implementation modules
did not exist (no assertions executed); this is not a red-first bug repro.
Production build passes. The first `pnpm check` reached its 240-second deadline;
`pnpm exec tsc --noEmit --incremental false` then exits 0. Token audit, migration
lint and deploy-trigger checks pass; the changed-card design detector returns
no findings. Browser proof follows; exact-head required CI remains pending.

### Local browser proof, December 5

The actual Goal home and new card render against a fictional Lumen fixture.
Only the throwaway preview replaces the auth hook/home bundle and transforms
the client switch to true. Its count endpoint mounts the real new Express
handler, existing work-email session proof and real aggregate predicates over
the repository in-memory SQL fixture. It is not an actual account sign-in,
canonical release, real-device check or live supply/payment evidence.
The committed switch stays false; the preview was removed after verification.

| Width/state | On | Off |
|---|---|---|
| 1280 | [capture](../../design/goal-ui/captures/colleague-invite/on-1280.png) | [capture](../../design/goal-ui/captures/colleague-invite/off-1280.png) |
| 390 | [capture](../../design/goal-ui/captures/colleague-invite/on-390.png) | [capture](../../design/goal-ui/captures/colleague-invite/off-390.png) |
| 320 | [capture](../../design/goal-ui/captures/colleague-invite/on-320.png) | [capture](../../design/goal-ui/captures/colleague-invite/off-320.png) |

Chromium reports viewport/client/scroll widths equal at every listed width,
one existing black next-step action in both states, and a 44px copy control
on phones (40px on desktop). On returns only
`{"companyDomain":"lumen.example","waitingCount":3}` from three fictional
waiting rows; off returns 404 and performs no count read. The existing invite
entry remains off; the new company-only link replaces it on.

The [503 capture](../../design/goal-ui/captures/colleague-invite/error-390.png)
shows a retry instead of an invented count. Pressing Try again after the
injected response is removed reads the actual fixture route and recovers.
The [offline capture](../../design/goal-ui/captures/colleague-invite/offline-390.png)
hides the stale count while retaining the public link; reconnect restores it.
Keyboard focus + Enter on Copy produces the success status and the browser
clipboard contains only `https://skipwait.me/referrer?company=lumen.example`.
The accessibility tree names the region, heading, copy control, status and
real sign-in link. Clipboard refusal and account-switch races are covered by
the focused component tests, not claimed as live browser/device outcomes.

Gauge: intent 2 · win 2 · trust 2 · return 1 = 7/8 at this card's scope. The
unchanged return gap remains in the existing alerts/push rows; no reminder or
attributed colleague outcome is invented. Agent: read 2 · act 2 = 4/4 at this
scope: strict authenticated JSON/public href and named browser-operable
controls, with no public private-count indexing or new agent privileges.
Loop L4 feeds company supply/reach; only the consent-gated fixed
`journey_colleague_invite_copied` event is added, with no recipient/company
or request properties. Required CI and any later activation remain separate.

### Required-CI correction

[CI 47454066746](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47454066746)
passes typecheck, both production builds, real-MySQL e2e journeys and unit
shards 1/3 and 3/3. Shard 2/3 reports one failure: the existing
`scripts/goalUiCoverage.test.ts` requires the new component in
`GOAL_UI_COVERAGE.md` §4. Add that owning-row line and the affected doc path;
no runtime or test assertion changes. Its failing log is the repro, not a
reason to rerun a red check before repair. The next exact-head CI is required;
the original failure is retained, not called green.
After that correction, the unchanged catalogue check passes all four tests
locally. No runtime delta or repeat local production build is introduced.

### Release verification checkpoint, December 7 (GPT-6.1 Sol · e063)

Main `9f3e911ab` is an ancestor of the starting merge `02eab1705`;
AGENTS, BRIEF, PRD, BUILD_CONTINUITY, COLLABORATION, queue and D-450/D-475
through D-478 checked. Prior [PR #2124](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2124)
merged dark as `4f893e6f3`. `COLLEAGUE_INVITE_ENABLED` remains false.

The previously absent `shared/colleagueInvite.test.ts` now checks the strict
empty query, normalized domain/safe integer count, private/extra-field
refusals and company-only canonical URL/injection refusal. A new route test
omits the injected switch: the production default returns 404 with
`private, no-store` before identity/access/count reads. The explicit false
rollback and existing privacy/no-write assertions remain unchanged.

`LANG=en_US.UTF-8 pnpm vitest run shared/colleagueInvite.test.ts server/colleagueInviteRoutes.test.ts client/src/pages/referrerHomeGoal.test.tsx --maxWorkers=1`
passes 3 files/136 tests (101 shared, 10 route, 25 home/setup), zero failures,
exit 0 in 46.45 seconds. The run used the starting merge plus this checkpoint
before commit.

The Human/10/10 bar remains §7: voluntary copying of the safe company link,
accessible loading/zero/error/offline/clipboard-refusal recovery, no rewards,
contact sending or private identities. Still unverified: enabled signed-in
canonical 1280/390/320 journeys, privacy/zero-write and recovery proof on the
exact web/API release, required CI and the post-enable 24 h Sentry watch.
These fixture results and the earlier Lumen captures establish no activation,
canonical acceptance or completed release.

## 8. Supply-reward executable contract and child rows (CEO ruling D-473, Dec 5 2026)

Answers the `FLYWHEEL-supply-reward` technical block (`fdb10bb9da`, draft PR #2121 by `GPT-6.1 Sol · 2b87`) under D-200, D-223, D-450 and D-457. Amount `3` is already owner-approved (D-457). Everything below builds dark behind `SUPPLY_REWARD_V2_ENABLED = false` (`shared/supplyReward.ts`); while `false`, the existing 1-credit coverage path (`COMPANY_COVERAGE_REWARD_TOKENS = 1`) and `SPENDING_ORDER` behavior run unchanged as the instant rollback.

### 8.1 Additive storage (`FLYWHEEL-supply-migration`)

Next free deploy SQL number on `main` at build time (check `drizzle/deploy/` before numbering), plus Drizzle table `supplyRewardGrants` and `server/schemaReconcile.ts` parity:

- `id` `INT AUTO_INCREMENT PRIMARY KEY`
- `inviterCanonicalPersonId` `INT NOT NULL` (`FOREIGN KEY REFERENCES canonicalPeople(id) ON DELETE CASCADE`)
- `inviterUserId` `INT NOT NULL` (`FOREIGN KEY REFERENCES users(id) ON DELETE CASCADE`)
- `joinerCanonicalPersonId` `INT NOT NULL` (`FOREIGN KEY REFERENCES canonicalPeople(id) ON DELETE CASCADE`)
- `joinerUserId` `INT NOT NULL` (`FOREIGN KEY REFERENCES users(id) ON DELETE CASCADE`)
- `companyKey` `VARCHAR(255) NOT NULL` (`company:<id>` when resolved to a directory company across domain aliases, otherwise `domain:<normalized-domain>`)
- `companyDomain` `VARCHAR(255) NOT NULL`
- `invitationId` `INT NOT NULL` (`FOREIGN KEY REFERENCES companyCoverageInvitations(id) ON DELETE CASCADE`)
- `status` `ENUM('pending_first_decision','unlocked','capped','expired') NOT NULL DEFAULT 'pending_first_decision'`
- `grantedMonthKey` `VARCHAR(7) NULL` (`YYYY-MM` UTC, set only on transition to `unlocked`)
- `unitsGranted` `INT NOT NULL DEFAULT 3`
- `unitsRemaining` `INT NOT NULL DEFAULT 0` (`3` on unlock, decremented atomically on spend)
- `unlockedAt` `DATETIME(3) NULL`
- `expiresAt` `DATETIME(3) NULL` (`unlockedAt + 90 days`)
- `unlockTransitionEventId` `INT NULL`
- `createdAt` `DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)`
- `updatedAt` `DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)`
- Unique indexes:
  - `UNIQUE (inviterCanonicalPersonId, companyKey)` — strictly once per canonical person per company (across domain aliases and login aliases).
  - `UNIQUE (joinerCanonicalPersonId)` — one joining employee can never trigger rewards for two inviters or two accounts.
  - `UNIQUE (invitationId)` — replay-safe per invitation.
- Lookup indexes: `(inviterCanonicalPersonId, status, expiresAt)` and `(inviterCanonicalPersonId, grantedMonthKey)`.

### 8.2 Pending creation, own-employer guard & first-decision unlock (`FLYWHEEL-supply-backend`)

1. **At work-email verification (`completeWorkEmailOtpEnrollment` and `fulfillCompanyCoverageInvitation`):**
   - When `SUPPLY_REWARD_V2_ENABLED` is `false`, keep today's 1-unit `companyCoverageRewards` behavior untouched.
   - When `SUPPLY_REWARD_V2_ENABLED` is `true` and an active `companyCoverageInvitations` row matches `companyDomain`:
     - Resolve `inviterCanonicalPersonId` and `joinerCanonicalPersonId` (creating/reading the canonical person row in transaction if needed).
     - **Refuse as `ineligible`** (and mark the invitation `ineligible`) if: `inviterCanonicalPersonId === joinerCanonicalPersonId`, Either party is a sandbox/demo account (`isSandboxSeeker` / `isSandboxReferrer`), or the inviter holds any verified work email at the same `companyKey` / domain (`PRIVACY-own-employer-guard`, D-414).
     - Check existing `supplyRewardGrants` for `(inviterCanonicalPersonId, companyKey)` or `(joinerCanonicalPersonId)`; if either exists, mark invitation `ineligible` (`reason: "reward_limit"`) with no grant.
     - Otherwise insert `supplyRewardGrants` with `status = 'pending_first_decision'`, `unitsGranted = 3`, `unitsRemaining = 0`, mark invitation `completed`, and notify the inviter honestly: *"A verified employee joined at <domain>. Your 3 extra referral requests unlock after their first decision on a request."* Never grant spendable units at verification alone (D-457 (3)).
2. **At the invited employee's first real decision (`approve`, `review` or `pass` in `server/db.ts`):**
   - `claim` alone is not a decision; sandbox seeker/referrer requests never unlock a real reward.
   - Inside the decision transaction (after the `referralTransitionEvents` insert succeeds and is not a replay): look up any `supplyRewardGrants` row where `joinerCanonicalPersonId = actorCanonicalPersonId` and `status = 'pending_first_decision'` `FOR UPDATE`.
   - If found: lock the inviter's `canonicalPeople` row `FOR UPDATE` (deterministic lock order: transition event -> joiner pending grant -> inviter canonical person -> inviter wallet) and count `unlocked` grants for `(inviterCanonicalPersonId, grantedMonthKey = currentUtcMonth)`.
   - If count `< 3`: update the row to `status = 'unlocked'`, `grantedMonthKey = currentUtcMonth`, `unitsRemaining = 3`, `unlockedAt = now`, `expiresAt = now + 90 days`, `unlockTransitionEventId = event.id`; write an audit `tokenTransactions` row (`userId = inviterUserId`, `role = 'job_seeker'`, `kind = 'invite_reward_granted'`, `tokenCount = 3`, `source = 'banded:supply_reward'`, `sourceCycleKey = 'supply:' + grant.id`, `idempotencyKey = 'supply-unlock:' + grant.id`); notify the inviter (*"3 extra referral requests unlocked (valid for 90 days)."*).
   - If count `>= 3`: update the row to `status = 'capped'` (`unitsRemaining = 0`) so the 3-companies-a-month cap (D-457) is deterministic and never leaks into next month.
   - **D-055 preserved:** the deciding referrer receives zero credits, perks or balance changes.

### 8.3 Banded quote, spend order, 90-day expiry & non-refundability (`FLYWHEEL-supply-contracts` + `FLYWHEEL-supply-backend`)

1. **Spend order (`shared/planFamily.ts`, `shared/acceptedAskCost.ts`, `server/bandedSpend.ts`):**
   - `SPENDING_ORDER` adds `"supply_reward"` between `"free"` and `"purchased"`: `["included", "free", "supply_reward", "purchased"]`.
   - Why this exact slot: plan `included` and monthly `free` allowances expire at cycle end so spending them first protects the seeker; `supply_reward` spends **before** paid `purchased` referrals across **any** job band (D-457: "3 extra referral requests", unrestricted by band), oldest `expiresAt` first (`status = 'unlocked' AND unitsRemaining > 0 AND expiresAt > now`). While `SUPPLY_REWARD_V2_ENABLED` is `false`, `readBandedAllocationTx` ignores `supplyRewardGrants`, so active behavior is identical to today.
   - `acceptedAskCostSchema`: allows `bucket: "supply_reward"` with `cycleKey: "supply:<grantId>"` (non-null cycleKey, just like `included` and `free`; only `"purchased"` has `cycleKey: null`).
   - `spendBandedReferralTx`: locks the chosen `supplyRewardGrants` row `FOR UPDATE`, verifies `status === "unlocked" && unitsRemaining > 0 && expiresAt > now`, decrements `unitsRemaining` by `1` with optimistic `WHERE unitsRemaining = current`, and writes `credit_spend` with `source = "banded:supply_reward:<band>"`, `sourceCycleKey = "supply:<grantId>"`, `creditGrantId = grant.id`.
2. **Non-refundable / non-convertible (`refundBandedDebitTx`):**
   - On withdrawal or expiry reversal of a `banded:supply_reward:<band>` debit, `refundBandedDebitTx` returns `{ handled: true, restored: 0, monthly: wallet.monthlyCreditsRemaining }`. The reversal ledger row records `tokenCount: 0` (audit-complete, idempotent) and **never** increments `unitsRemaining`, `monthlyCreditsRemaining`, `purchasedRemaining` or `tokenBalances.balance` — enforcing D-457 (3) ("reward requests carry no cash value, can't be refunded, transferred or converted").
3. **90-day expiry:** reads check `expiresAt > now` inline so expired units can never be quoted or spent even before a sweep runs; a lightweight cleanup helper marks `unlocked` rows with `expiresAt <= now` as `expired`.

### 8.4 Private "people you brought in" summary & 10% guardrail (`FLYWHEEL-supply-ui` + `FLYWHEEL-supply-backend`)

1. **`GET /api/supply-rewards/me` (`private, no-store`, 404 while `SUPPLY_REWARD_V2_ENABLED` is `false`):**
   - Keyed to the signed-in seeker's `canonicalPersonId` across linked accounts (excluding sandbox rows).
   - Returns strict aggregate JSON only (`shared/supplyReward.ts`):
     `{ verifiedReferrersBroughtIn: number, pendingFirstDecisionCount: number, peopleHelpedByThem: number, activeRewardRequestsRemaining: number, nextExpiresAt: string | null, monthlyCompaniesUnlocked: number, monthlyCompaniesCap: 3 }`.
   - `peopleHelpedByThem` counts distinct non-sandbox `jobSeekerId`s whose requests were moved to `approved` or `referred` by referrers in the seeker's `supplyRewardGrants` (`pending_first_decision`, `unlocked`, `capped`, `expired`). Zero employee names, emails, company breakdowns or timestamps are returned (privacy by construction).
2. **`GoalShareHub` (`FLYWHEEL-supply-ui`):**
   - Renders the honest pre-share rule (*"Bring a verified employee at a company: earn 3 extra referral requests once they make their first decision (once per company, up to 3 companies a month; valid 90 days, non-refundable)."*) and the private *"People you brought in"* summary card (loading, zero, populated, offline and error/retry states at 1280/390/320) only when `SUPPLY_REWARD_V2_ENABLED` is `true`.
3. **10% monthly review metric:** `server/supplyReward.ts` exposes `readMonthlySupplyRewardShare(db, monthKey)` returning `{ supplyRewardSends, paidExtraSends, ratio, exceedsTenPercent }` from `tokenTransactions` (`banded:supply_reward:*` vs `banded:purchased:*`) so admin flow-health and release checks can verify the D-457 (3) 10% guardrail.

### 8.5 Five file-owned rows replacing the single unsplit build

1. `FLYWHEEL-supply-contracts` (Tier 1, `todo`, dependsOn: `[]`) — owns `shared/supplyReward.ts`, `shared/supplyReward.test.ts`, `shared/planFamily.ts`, `shared/planFamily.test.ts`, `shared/acceptedAskCost.ts`, `shared/acceptedAskCost.test.ts`, `client/src/components/assistants/format.ts`, `client/src/components/assistants/format.test.ts`, `server/skippieSeekerCost.ts`, `server/skippieSeekerCost.test.ts`, `docs/plans/FLYWHEEL.md`, `docs/plans/assignments.json`.
2. `FLYWHEEL-supply-migration` (Tier 1, `todo`, dependsOn: `["FLYWHEEL-supply-contracts"]`) — owns `drizzle/deploy/`, `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/supplyRewardMigration.test.ts`, `e2e/supply-reward-migration.e2e.ts`, `docs/plans/FLYWHEEL.md`, `docs/plans/assignments.json`.
3. `FLYWHEEL-supply-backend` (Tier 1, `todo`, dependsOn: `["FLYWHEEL-supply-contracts", "FLYWHEEL-supply-migration"]`) — owns `server/supplyReward.ts`, `server/supplyReward.test.ts`, `server/bandedSpend.ts`, `server/bandedSpend.test.ts`, `server/db.ts`, `server/privateReferralRoutes.ts`, `server/privacyErasureSteps.ts`, `server/privacyErasureSteps.test.ts`, `docs/plans/FLYWHEEL.md`, `docs/plans/assignments.json`.
4. `FLYWHEEL-supply-ui` (Tier 2, `todo`, dependsOn: `["FLYWHEEL-supply-contracts"]`) — owns `client/src/pages/goal/seeker-small/GoalShareHub.tsx`, `client/src/pages/goal/seeker-small/shareHubGoal.test.tsx`, `docs/plans/FLYWHEEL.md`, `docs/plans/assignments.json`.
5. `FLYWHEEL-supply-reward` (retained parent, now release row, Tier 1, `todo`, dependsOn: `["FLYWHEEL-supply-backend", "FLYWHEEL-supply-ui"]`) — owns `shared/supplyReward.ts`, `shared/supplyReward.test.ts`, `design/goal-ui/captures/supply-reward/**`, `docs/plans/FLYWHEEL.md`, `docs/plans/assignments.json`. Flips `SUPPLY_REWARD_V2_ENABLED = true` after composed MySQL concurrency/replay/non-refund/own-employer proof, 1280/390/320 captures and 24 h Sentry watch.

Contract target extension (GPT-6.1 Sol · 96b3, December 6, 2026): register the
existing plan-family tests and both exhaustive `SpendSource` label maps plus
their focused tests before widening the union. The two maps add only
`supply_reward: "your supply rewards"`; every existing label stays unchanged.
No allocator, debit or refund implementation is part of this contract slice.

### 8.6 Contract execution (GPT-6.1 Sol · 96b3, December 6, 2026)

10/10 precheck: a seeker checking an earned allowance needs an honest count,
the next real expiry and an unchanged paid balance, without exposing the
employees they invited. Require strict unknown-field rejection, safe
nonnegative integer counts, the three-company monthly ceiling, a UTC expiry
exactly when active units remain, and canonical source/grant confirmation
across every job band. Preserve legacy costs and frozen catalog bytes. These
shared validators have no device, locale, network, UI, schema, provider or
deployment side effects; the backend/UI children still owe authenticated
desktop/phone journeys, loading/empty/error/offline behavior, keyboard and
screen-reader proof, concurrency and live release evidence. No such proof is
claimed by this contract slice.

Public exports from `shared/supplyReward.ts`:

- `SUPPLY_REWARD_V2_ENABLED = false` and frozen `SUPPLY_REWARD_RULES`:
  `requestsPerCompany: 3`, `monthlyCompaniesCap: 3`, `expiryDays: 90`,
  `cashValue: 0`, `refundable: false`, `transferable: false`, `convertible: false`.
- `supplyRewardStatusSchema` / `SupplyRewardStatus`: exactly
  `pending_first_decision | unlocked | capped | expired`.
- `supplyRewardCycleKeySchema`: canonical `supply:<positive safe integer>`;
  no leading zero, sign, whitespace, fraction, exponent or unsafe ID.
- `supplyRewardSummarySchema` / `SupplyRewardSummary`: exactly the seven
  aggregate keys in §8.4. `nextExpiresAt` is a UTC ISO timestamp iff
  `activeRewardRequestsRemaining > 0`, otherwise null. The schema validates a
  snapshot; the backend must exclude expired rows using its supplied clock.
- Pure helpers: `supplyRewardMonthKey(at: Date): string` (UTC unlock month),
  `supplyRewardUnlockStatus(monthlyCompaniesUnlocked: number): "unlocked" | "capped"`,
  `supplyRewardExpiresAt(unlockedAt: Date): Date` (90 elapsed days),
  `supplyRewardIsExpired(expiresAt: Date, now: Date): boolean` (inclusive boundary),
  `supplyRewardRefundUnits(unitsSpent: number): 0` (never restores units).
  Counts and dates are validated; helpers perform no reads or writes.

`SPENDING_ORDER` / `SpendSource` and `acceptedAskCostSchema` now admit the
new source at its D-473 position. Decoding is deliberately independent of the
release switch so historical costs remain readable after rollback. The cost
wire still contains only `bucket`, `units`, `cycleKey` in each source;
`creditGrantId = grant.id` is backend ledger attribution, not a new wire field
and never a public summary field. `sameAcceptedAskCost` already compares the
source and complete cycle key, so swapping grants requires confirmation again.
Existing included/free cycle rules, purchased null cycles and waiting costs
remain accepted exactly as before. The two exhaustive label maps add only
`"your supply rewards"`, preserving every old label.

Intentional API compatibility extension: a syntactically valid supply cost can
now pass request parsing and reach allocation comparison, changing its refusal
from `400 invalid_input` to `409 ask_price_changed` while supply rewards are off.
The unchanged allocator selects only included/free/purchased and compares the
fresh allocation before any debit. This is no spend or refund implementation:
the current generic refund branch is not supply-ready. The switch must stay
false until the backend child uses the non-refund policy, writes idempotent
zero-unit reversals, and proves the composed storage/spend/recovery contracts.

Red-first evidence: the five changed suites initially report 9 failed / 48
passed assertions plus two import-failed suites because the new module does
not exist. Seven actual failures reject the new accepted-cost bucket; the
other two expose missing supply labels (`undefined`). After implementation the
same five suites pass 130 tests. The wider 13-suite compatibility run passes
419 tests in 100.16s, including accepted-cost consumers, quote routes, Skippy,
job-request UI and `server/db.askCostStored.test.ts` spend/refund regressions.
There is no existing `server/bandedSpend.test.ts`; real-MySQL banded proof in
`e2e/banded-spend.e2e.ts` remains a required-CI responsibility. Byte comparisons
against the pre-edit HEAD confirm frozen catalog values are unchanged, each
label-map file differs only by its one new label, and assignments change only
this row's `owns`. `NODE_OPTIONS=--max-old-space-size=6144 pnpm check` passes
without diagnostics, using the existing CI heap setting. `pnpm build` passes
(client, prerender, server and postbuild); warnings cover unset local Vite
placeholders, mixed JSON import attributes, dependency annotations and large
chunks. Token audit (511 files / 233 approved tokens / 3 brand tokens),
`bash scripts/lint-deploy-migrations.sh` and
`node scripts/check-deploy-triggers.mjs` all exit 0. `git diff --check` passes.

Full gate attempt: `LANG=en_US.UTF-8 pnpm vitest run --maxWorkers=2`, with no
added skips or exclusions, reaches the 3600-second tool deadline and ends
with exit 143 (SIGTERM) before final Vitest totals. The captured log reports
10 failed tests in these eight files; no final passed/test-file totals exist:

| File outside this slice's edit scope | Observed failures |
|---|---|
| `scripts/nextTaskCommonDirLock.test.ts` | 1: live legacy-owner wait/byte-identical lock |
| `scripts/nextTaskSingleFlight.test.ts` | 2: live-lock queue; fresh partial/old unreadable lock |
| `scripts/classifyCiChange.test.ts` | 1: marker branch 400 commits behind main |
| `client/src/pages/postOpportunity.test.tsx` | 1: authenticated Hiring now publish |
| `scripts/syncTidy.test.ts` | 1: safe-only cleanup with reasons |
| `client/src/pages/myCompanyInbox.pendingStates.test.tsx` | 1: private pass/cancel state |
| `server/_core/passkeyLogin.test.ts` | 2: discoverable login/options; unknown-credential login/verify |
| `server/referralBonusRoutes.test.ts` | 1: own-domain subdomain source/activity |

Eight-file isolation completes all 201 matching test identities with the same
command and environment: changed candidate **195 passed / 6 failed**; clean
baseline `0b7876829` **199 passed / 2 failed**. Exactly two failures match in
case, error and assertion location: `classifyCiChange.test.ts:655`'s marker
branch 400 commits behind main times out at 20,000 ms, and
`syncTidy.test.ts:114` expects `/var/...` while receiving `/private/var/...`.
The inbox, passkey and referral-bonus files pass all 103 tests in both runs.
The other four changed-candidate failures passed baseline, so they are not
classified as baseline failures.

Final bounded check on the changed candidate (one run, no retries):
`LANG=en_US.UTF-8 pnpm vitest run scripts/nextTaskCommonDirLock.test.ts scripts/nextTaskSingleFlight.test.ts client/src/pages/postOpportunity.test.tsx --maxWorkers=1 --reporter=verbose`
exits **1** in **218.56s**: **3 failed files; 27 passed / 5 failed tests (32)**.
All four disputed cases still fail: `nextTaskCommonDirLock.test.ts:102` and
`nextTaskSingleFlight.test.ts:86,120` lack `waiting for my turn`;
`postOpportunity.test.tsx:34` cannot find `Role or job title` in an empty
`<div />`. The additional live-lock case at `nextTaskSingleFlight.test.ts:26`
lacks `another picker run is in progress` (it passed both eight-file runs).
Per-file counts are 9 passed/1 failed, 6/3 and 12/1 respectively.

Read-only triage finds that the lock tests clear/age locks after fixed
700–800 ms waits without confirming child entry; the page wrapper lazy-loads
its goal page under `Suspense fallback={null}`. These are possible timing
explanations, not established causes. Neither host load nor a supply-contract
regression is proven. No source or test fix is included.

Raw full-suite, isolation, baseline-comparison and final-check logs remain in
the approved temporary `flywheel-supply-contracts-96b3-logs/` directory; the
last run is `focused-three-changed-20261206-final.log`. The full gate remains
incomplete, not green. Exact-head required CI, real-MySQL supply behavior and
runtime activation remain pending; `SUPPLY_REWARD_V2_ENABLED` stays false.

### 8.7 Migration execution checkpoint (GPT-6.1 Sol · 5342, December 7, 2026)

Read receipt: base `origin/main` is
`eb91c673784d6f6d55c1655677cd8580dc59e4a7`; BRIEF, PRD, AGENTS,
COLLABORATION, this packet, the assignment and D-450/D-457/D-473 through
D-478 checked. No newer entry changes §8.1 storage; only this migration row
advances `syncedTo` to D-478. The prior carrier contained claims/takeovers and
main merges only, no task-file delta and no earlier migration PR. Upstream
contracts [PR #2220](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2220)
merged as `92e826703b1f41ed4e3897c7279f8567dfbe52f0`, with
[CI 47673954595](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47673954595)
green; this receipt does not change the contracts holder or status.

Human: a seeker bringing in an employee expects earned requests to be recorded
once without disturbing paid balances; the employee expects voluntary,
unpaid participation. Predictable storage protects that trust (uncertainty,
Hirsh, Mar & Peterson 2012; autonomy, Ryan & Deci 2000, `docs/PSYCHOLOGY.md`).
No user metrics or growth outcome are claimed by this empty-storage build.

10/10 precheck: create an initially empty additive table, preserving existing
coverage rewards, wallets and ledger rows. Prove exact §8.1 signed INT IDs,
five cascading foreign keys, three uniqueness rules, lookup indexes,
nullability, enum/defaults and `DATETIME(3)` precision; apply twice with
populated rows preserved, and make deliberate SQL drift fail loudly in focused
proof. Boot remains SELECT-only, with the new checks landing only after
production-table proof. This slice adds no API, UI, privacy exposure or locale,
device, network or entry-path behavior; downstream children own signed-in
journeys, accessibility, loading/empty/error/offline and composed release proof.

1. **SQL-first stage:** add only
   `drizzle/deploy/0141_supply_reward_grants.sql` plus focused
   `server/supplyRewardMigration.test.ts` and
   `e2e/supply-reward-migration.e2e.ts` proof and these task docs. `0141` is free
   on the read base; recheck numbering before implementation/integration.
   The e2e file uses the existing Playwright CI MySQL service and collection;
   no workflow change. Pass fresh/apply-twice/populated-replay and drift checks,
   then use the normal migration workflow's exact filename/checksum gate and
   retain its verified production apply receipt. No manual production DDL or
   broader mutation authority is granted by this checkpoint.
2. **Model/reconcile stage, after that production receipt:** export
   `supplyRewardGrants` from `drizzle/schema.ts` with only §8.1 fields; extend
   SELECT-only `server/schemaReconcile.ts` parity and focused serializability
   proof. Use explicit foreign-key names `supply_reward_inviter_person_fk`,
   `supply_reward_inviter_user_fk`, `supply_reward_joiner_person_fk`,
   `supply_reward_joiner_user_fk` and `supply_reward_invitation_fk` (each under
   MySQL's 64-character limit), and no extra FK on `unlockTransitionEventId`.
   Unconditional `DESIRED_*` entries cannot land before the production table:
   missing requirements keep readiness at 503 even while the feature is off.
   When the SQL PR lands, keep this unfinished row `todo` and move its remaining
   work to a fresh carrier under D-373 (6), so a partial merge cannot count it
   done; the carrier is unchanged in this checkpoint.

Backend handoff: `tokenTransactions.sourceCycleKey` currently has length 16,
but `supply:2147483647` is 17 characters for a valid signed INT grant ID.
`FLYWHEEL-supply-backend` must reconcile that contract/storage boundary before
enablement; this checkpoint does not widen the ledger. SQL, model/reconcile,
focused/MySQL proof, production application and activation remain pending;
`SUPPLY_REWARD_V2_ENABLED` stays false.

### 8.8 SQL-first implementation (Codex GPT-6 · b314, December 8, 2026)

Official takeover `12b3402471` preserves [PR #2357](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2357)
and the existing carrier. Main `2241271122e3e4792e42158ba4323a5356d30c4c`,
current entry instructions, prior PR comments and decisions D-473 through D-480
were read; no newer ruling changes §8.1. Only this row advances to D-480.
All published deploy paths and open PR files were inspected: 0141 is unused;
0142 remains the erasure row's reservation. Existing dependencies were reused
through the requested node_modules symlink; no package installation occurred.

`0141_supply_reward_grants.sql` adds the empty 17-column InnoDB table with
three independent uniqueness constraints, two inviter lookup indexes, explicit
indexes for the two user references, and five named cascading foreign keys.
Normalized domain/company/month identifiers use ascii_bin; state uses the
explicit utf8mb4_unicode_ci table collation. All identity IDs remain signed INT;
all dates preserve milliseconds. Existing metadata is compared in full before
CREATE: engine/collation, ordered columns and defaults, keys and visibility,
references/actions and constraint count. Incompatible targets refuse with a
read-only error; no ALTER, backfill, grant, ledger or provider operation exists.
SQL SHA-256: `343b06b20007fb60c5898d06d26161cf207f25e0bc23b6af596c803083b74085`.

Red-first: the four focused tests failed with ENOENT for the missing migration.
After implementation, the focused migration/shared-contract run passes 2 files /
56 tests. The committed Playwright journey passes all 19 scenarios on a private
local MySQL 8.0.46 instance: fresh and empty replay, populated replay across a
session timezone change, exact defaults/millisecond receipts, all three unique
keys, invalid enum, every missing-parent/cascade case, eleven definition drifts
and an incompatible existing table. Each scenario creates/drops only its own
fictional database; it neither seeds production nor changes other test servers.
The normal e2e configuration collects this file without a workflow change.

Migration lint, whitespace, typecheck and production build pass. The stock
scope/queue command exits 0 after ENOBUFS and supplies no scope proof; a separate
check using the existing bounded Git reader verifies all changed paths against
this row's owns, and validates assignments against the current decision log.
Exact required CI and production apply/checksum remain separate checks. The
feature switch remains false, and the model plus mandatory readiness stage
still follows the verified production receipt under §8.7. Rollback retains the
table and all receipts; an incompatible deployment requires a new forward
migration, never edits to applied SQL. No stage-one merge may hide the still-pending
model/readiness work as completed migration.

### 8.9 Make-green diagnostic and handoff (GPT-6.1 Sol · 30be, December 8, 2026)

Exact head: `eb693883500d134cecbfed9be23d5bac5e6af18f`.
[CI 48031752582](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48031752582) passes every required job except e2e:
all three unit shards and aggregate, typecheck and production build are green.
The failed step is before 0141, at unchanged 0137 line 313.
Private MySQL 8.0.46 `push` from exact base
`2241271122e3e4792e42158ba4323a5356d30c4c` reproduces mismatch counters:
`environment=0, table=4, columns=0, indexes=0, fk=0, constraints=0, checkDefinitions=16`.
Drizzle 0.31.5 creates table collation `utf8mb4_0900_ai_ci`, not `utf8mb4_bin`;
deferred FK/index ALTERs causally change CHECK mismatches `0 → 1 → 16`
through `_utf8mb4` to `_ascii` rewrites. Applying immutable 0137 on empty
scratch leaves all counters zero.
Root fix stays with active BUG2366 owner `GPT-6.1 Sol · 5415`; no duplicate
repair: [diagnostic handoff](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366#issuecomment-7513527076).

Proof: `pnpm vitest run server/supplyRewardMigration.test.ts shared/supplyReward.test.ts` — 56/56;
Playwright's existing `e2e/supply-reward-migration.e2e.ts` on isolated private
MySQL — 19/19 in 56.107 s, no skipped/flaky tests.
`bash scripts/lint-deploy-migrations.sh` and `git diff --check` pass; no tracked test/source changes.
Keep [PR #2357](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2357) draft; required
e2e cannot be bypassed. SQL-first production receipt and model/readiness stage
remain pending under §8.7; `SUPPLY_REWARD_V2_ENABLED=false`.

### 8.10 Make-green checkpoint (GPT-6.1 Sol · 81e3, December 8, 2026)

Verified starting head `64ebcaf101787a2646fd6ef76834cb08c2c76d74`, base
`2241271122e3e4792e42158ba4323a5356d30c4c`. Fresh focused proof passes
56/56 tests in 2 files (4 migration + 52 shared-contract); migration lint and
`git diff --check` pass, as does bounded assignment/queue/scope validation.
All 19 existing SQL scenarios pass on private MySQL 8.0.46 in 64.255 s,
with 0 failed/skipped/flaky; private database/server cleanup is complete.
Unchanged SQL SHA-256:
`343b06b20007fb60c5898d06d26161cf207f25e0bc23b6af596c803083b74085`.

[CI 48083826375](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48083826375)
on `64ebcaf101` passes typecheck, all unit shards and build. Only e2e job
`147538762506` fails at the base/migrations step:
`0137_board_discovery.sql:313`, MySQL 3141, before 0141 or application startup.
Shared [BUG2366](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366)
stays with `GPT-6.1 Sol · 5415`.

[PR #2357](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2357) stays draft.
Verified production apply/checksum, then Drizzle model/readiness under §8.7
remain pending; `SUPPLY_REWARD_V2_ENABLED=false`. This docs-only checkpoint
records fresh targeted proof; no local full-suite or build rerun.
### 8.11 December 10 migration-prerequisite recovery (Codex GPT-6 · 278a)

Current main is `6377d88fa4567cc9f7689992b2d4d402c3630240`. Read current
instructions/BRIEF/PRD/AGENTS, continuity/collaboration, this packet and
D-473–D-503. The existing SQL-first carrier remains
[PR #2357](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2357), head
`337520acb133b72ef13d59500aeb2eb6120191ce`; its §§8.7–8.10 checkpoints are
on that branch and must survive integration. The inherited unblock carrier
had only empty claims and no earlier ruling PR. This receipt resolves the
shared prerequisite; it does not take over implementation.

**Confirmed:** the 0137 E2E preparation defect is repaired by source
`d7b4eb2f7` in merged [PR #2383](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2383).
The exact current-main [E2E log](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48496397727/job/148979622534)
shows 0137 applied, 73 migrations in run 1, zero in run 2, database ready
and 427 passing journeys. Existing reasons-coach enum-rendering warnings
remain in that summary. #2357 is draft and conflicts with main; its old
checks and 56 focused/19 private-MySQL assertions remain historical proof.

**Resume on the existing implementation carrier:** merge current main,
resolve actual conflicts while preserving both packets, run focused supply
checks and all required resulting-head CI. Do not patch immutable 0137 or
repeat its repaired generator work. `0141_supply_reward_grants.sql` is
absent from main; candidate checksum is
`343b06b20007fb60c5898d06d26161cf207f25e0bc23b6af596c803083b74085`.
Recheck the number against main and open migration carriers before landing.
The SQL stage adds only empty storage. Its normal production migration run
must prove filename/checksum/application before unconditional model and
SELECT-only readiness requirements land. A SQL-only merge keeps this row
`todo` on a fresh carrier for remaining model/reconcile work (D-373 (6));
it cannot mark the complete migration child done.

Human/10/10 precheck: the seeker expects earned units recorded once without
changing paid balances; the employee expects voluntary unpaid participation.
Uncertainty reduction and autonomy (`docs/PSYCHOLOGY.md`) require private,
replay-safe storage, three independent uniqueness rules, five cascading
foreign keys, exact defaults and millisecond receipts, populated replay and
strict drift refusal. Existing packet acceptance remains; this docs-only
ruling adds no UI, API, locale/device/network behavior or migration/runtime
proof. Loops L1/L2 remain. Gauge and Agent surface scores do not apply.

Only this row advances `syncedTo` to D-503; newer decisions preserve its
D-473 storage contract. D-497's no-date rule does not waive migration or CI
proof. Keep `SUPPLY_REWARD_V2_ENABLED=false`. Resulting-head CI, production
0141 application, model/reconcile/serialization and downstream composed
journeys remain unverified. The decision log records the same bounded ruling.

Local ruling validation: `LANG=en_US.UTF-8 pnpm vitest run
scripts/migrationGateCleanup.test.ts shared/supplyReward.test.ts
scripts/decisionIdCheck.test.ts --maxWorkers=1` passes all 121 tests in three
files (191.23 seconds). The 869-row registry parses against D-503; an
executable before/after comparison proves only this task's `syncedTo`
changed. `git diff --check` and decision-ID validation pass. The diff is four
documentation files only; no manifest, SQL or runtime file changes. These
checks prove the ruling's consistency, not #2357's pending acceptance.

### 8.12 Supply UI execution boundary (December 8, GPT-6.1 Sol · 1f04)

Read current main `b34b0e806`, takeover `c5b10f64d`, the retained marker/merge-only
history, brief/instructions, PRD, continuity, collaboration, gate and decisions
through D-480. There was no implementation or PR to inherit. The UI consumes
only the existing strict aggregate contract at `/api/supply-rewards/me`, with
account-scoped, uncached React Query state and sanitized load failures. No
backend, money rule, migration, dependency, environment key or switch changes.

Human: a seeker inviting someone wants useful reach without pressure or a
surprise reward condition. Uncertainty reduction and autonomy (Hirsh, Mar &
Peterson 2012; Ryan & Deci 2000, `docs/PSYCHOLOGY.md`) require the first-decision,
company/month cap, 90-day and non-refundable terms before sharing, explicitly
separate from the unchanged friend-link reward. Only private aggregates show.

Reference lock: Operate mode in the existing Goal share hub and colleague-invite
states; white canvas, hairlines, Instrument Sans, GoalNum figures and one black
copy commit. Bundled Refero craft guidance supplies semantic definitions,
announced async states, wrapping and named 44px recovery controls. No new visual
world, imagery, animation, token or nested cards. 10/10 precheck: loading/error
never invent zero; offline hides stale figures; account changes cancel the old
read; schema violations reveal no private fields; all states remain operable at
1280/390/320 and with keyboard/screen-reader names. Composed backend, live release,
activation and the 24-hour watch remain with the existing downstream rows.

Local proof: `LANG=en_US.UTF-8 pnpm vitest run client/src/pages/goal/seeker-small/shareHubGoal.test.tsx client/src/pages/shareHub.test.tsx shared/supplyReward.test.ts client/src/test/goalPagesBoundary.test.ts --maxWorkers=1`
passes 4 files / 149 tests, exit 0. This covers legacy/off behavior, sign-in,
loading/zero/populated, HTTP 401/404/503, network/strict-schema refusal, explicit
retry, offline suppression and late account-switch responses. An earlier run
timed out during startup with no results; it is not recorded as a pass.
`pnpm exec tsc --noEmit --incremental false` exits 0; the token audit passes
523 files / 233 approved tokens and the scoped Impeccable detector returns `[]`.

The [18 captures](../../design/goal-ui/captures/supply-reward/ui-1f04/) show
off/loading/zero/populated/error/offline at each of 1280/390/320. Real Goal code,
styles and controls ran in Chromium with a throwaway auth/flag transform and
fictional local HTTP responses, not a real sign-in or backend implementation.
Viewport/client/scroll widths match in every capture and each page has one black
commit. Browser offline mode hides all definitions; reconnect restores them at
1280/390, while one 320 reconnect required the visible explicit retry. Keyboard
focus + Enter also recovers the 503 state. The accessibility tree exposes the
named region, heading, definition list and UTC expiry. No contact is messaged.

Gauge: intent 2 · win 2 · trust 2 · return 1 = 7/8 for this UI slice; the existing
alerts/push/release rows still own return and composed live proof. Agent: read 2
· act 2 = 4/4 at private UI scope: schema-bound self-only read and named keyboard
controls; no public indexing or broader agent authority. Consent-gated,
field-free `journey_supply_rewards_viewed` measures successful views. The page's
existing multi-section phone layout is not claimed as a one-screen redesign or
a platform-wide 10/10 journey. Required CI, actual API attribution, money behavior
and activation remain separately unverified; the shared switch stays false.


### 8.13 Exact-CI prerequisite, December 8 (GPT-6.1 Sol · b114)

Official MAKE GREEN takeover `8f3ad4f7c3` retains implementation `699fcaaadb`
and PR #2370. Current main `2241271122` is already integrated. Instructions,
decisions through D-480, the prior packet/PR handoff and actual source/callers
were read; original-checkout changes were untouched. Each isolated worktree
immediately linked the requested existing dependencies; no install occurred.

[Exact-head CI 48000277974](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48000277974)
passes typecheck, all three unit shards/aggregate and production build. Its
only failed job is `e2e journeys`: before app startup, the base-schema/deploy
preflight refuses immutable `0137_board_discovery.sql:313` with MySQL error
3141. The earlier run `47984441836` failed at the same boundary. Candidate
and main have identical blobs for that SQL, `drizzle/schema.ts` and
`scripts/e2e-server.mjs`; this task adds no schema or migration behavior.

The announced scratch-schema work on #2356 is now being retained/completed by
the official [BUG-2366 carrier](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366).
Preserve its ownership, immutable migration and failure controls; do not add a
second repair or weaken CI in this UI row. No task-owned code defect is shown
by the failed job, so this continuation changes no runtime code or switch.
Focused/current browser evidence belongs in the PR once observed. Protected
landing still requires the actual shared repair and green exact-head CI;
backend attribution, reward execution and canonical activation/watch remain
separate unverified release obligations.

Human, reference lock and the 10/10 precheck remain §8.7: voluntary sharing,
explicit reward conditions and private validated totals in the existing Goal
surface. A passing component check cannot certify the future backend or
remove the inherited migration failure.

### 8.14 Required-CI readback, December 8 (Cline GPT-6 · aef0)

Official MAKE GREEN claim `171c933cab` retains #2370 and all predecessor
implementation/history. Current main `2241271122` is already an ancestor;
current instructions, decisions D-450/D-457/D-473 through D-480, prior §8.8,
PR comments and exact failing job were inspected. Each new worktree immediately
linked the requested shared dependencies; package/lock files did not change and
no install ran. Original staged work remains untouched.

[CI 48048718093](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48048718093)
on `171c933cab` passes typecheck, all three unit shards, their aggregate,
production build and capture planning. Its only failed job is
[e2e 147416566858](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48048718093/job/147416566858):
`0137_board_discovery.sql: ERROR 3141 (22032) at line 313`, before application
startup. Git confirms this SQL, `drizzle/schema.ts` and
`scripts/e2e-server.mjs` exactly match main. The active BUG-2366 owner retains
the shared generator repair; this task supplies no competing schema edit.

Fresh local execution of `LANG=en_US.UTF-8 node node_modules/vitest/vitest.mjs run client/src/pages/goal/seeker-small/shareHubGoal.test.tsx client/src/pages/shareHub.test.tsx shared/supplyReward.test.ts --maxWorkers=1`
passes 3 files / 80 tests, exit 0. The first local run missed tracked
`design/goal-ui/content.json` in the sparse checkout; restoring that file
resolved collection without any source or assertion change. Decision-ID,
design-token (523 files / 233 tokens), deploy-trigger and whitespace checks
pass. These checks verify the retained UI, not the unresolved E2E prerequisite.
No fresh browser, canonical acceptance, backend attribution or activation is
claimed. `SUPPLY_REWARD_V2_ENABLED` remains false; the row remains `todo` and
normal protected landing still needs the actual prerequisite and green CI.

### 8.15 Backend execution record (new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0a5b, December 17, 2026)

Read receipt: starting main `5bde3bd56`; BRIEF, AGENTS, BUILD_CONTINUITY, this
packet §§8.1–8.14, and decisions through D-538 checked. D-473/D-457/D-414/D-055
govern; no newer entry changes §8.2–8.4. Prior carrier `9c9ecd707` held only
claim/takeover/merge history (no task-file delta); took over on detached
worktree as assigned.

Built dark behind `SUPPLY_REWARD_V2_ENABLED=false` (no switch, price, legal or
owner change):

1. `server/supplyReward.ts`: 17-column `supplyRewardGrants` Drizzle model (same
   columns and named keys as 0141), canonical-person resolution for legacy
   accounts without merging, pending-grant creation at active coverage
   invitations (self/sandbox/own-employer/D-414 directory-alias guard and
   duplicate inviter-company/joiner refusals mark the invitation ineligible;
   notice states the first-decision unlock), first-decision unlock (approve /
   review / pass only, never claim or sandbox; lock order transition event ->
   joiner pending grant -> inviter canonical person; 3 units, 3-company UTC
   month cap, 90-day expiry, `invite_reward_granted` audit row with
   `idempotencyKey = supply-unlock:<id>`, zero change for the deciding referrer),
   active-grant read (oldest expiry first), expiry cleanup, strict seven-key
   summary reader, and `readMonthlySupplyRewardShare` (strictly over 10%).
2. `server/bandedSpend.ts`: allocator spends `included -> free -> supply_reward ->
   purchased` across any band; supply debit locks and optimistically decrements
   the grant, writes `banded:supply_reward:<band>` with `creditGrantId=grant.id`;
   `refundBandedDebitTx` returns `{handled:true, restored:0}` and never changes
   units or wallet buckets. §8.7 reconciliation: `tokenTransactions.sourceCycleKey`
   is `varchar(16)`, so `supplyRewardLedgerCycleKey` keeps canonical `supply:<id>`
   when it fits and a deterministic 16-char digest for ten-digit signed-INT ids;
   replay/refund reconstruct canonical `supply:<id>` from `creditGrantId`.
3. `server/db.ts`: both enrollment paths call the v2 helper only while the switch
   is on (legacy 1-credit path unchanged as rollback); `transitionReferralRequestTx`
   calls unlock after the first non-replay transition event for approve/review/pass;
   `getSupplyRewardSummary` wraps the canonical aggregate.
4. `server/privateReferralRoutes.ts`: `GET /api/supply-rewards/me` returns 404
   with `private, no-store` before identity or any read while off; 401 signed-out;
   strict-schema summary only when on. Not added to the activity-log middleware so
   the off-switch answer never resolves identity.
5. `server/privacyErasureSteps.ts`: `removeProfileData` deletes grant rows on
   either side (inviter/joiner user or canonical person); ledger rows untouched.

Storage boundary note: because the migration child still owes the
`drizzle/schema.ts` model and `server/schemaReconcile.ts` readiness stage, the
table model lives in `server/supplyReward.ts` (same 17 columns and named keys
as `0141_supply_reward_grants.sql`) inside this row's owns; that stage remains
pending on the migration row. The v2 pending enrollment result is
`{rewarded:false, reason:"pending_first_decision"}` so the existing referrer
`GoalReferrer` one-credit copy never displays for a pending grant.

Proof: `pnpm exec tsc --noEmit --incremental false` clean; focused
`LANG=en_US.UTF-8 pnpm vitest run server/supplyReward.test.ts
server/bandedSpend.test.ts server/privacyErasureSteps.test.ts
server/db.referrerAcceptReward.test.ts shared/supplyReward.test.ts
server/supplyRewardMigration.test.ts --maxWorkers=1` passes 6 files / 119 tests
(22/11/26/4/52/4) in 2.80 s. `design-token-audit`, migration lint and deploy
trigger checks pass. `SUPPLY_REWARD_V2_ENABLED` remains false. Still unverified:
required exact-head CI, production 0141 applied/model-readiness stage,
composed real-MySQL concurrency/replay/non-refund proof, canonical 1280/390/320
activation and the 24 h Sentry watch (`FLYWHEEL-supply-reward`).

### 8.16 Release execution record (Claude Sonnet 4.5 · b607, December 17, 2026)

Read receipt: starting main `b6d2f2249`; BRIEF, AGENTS, BUILD_CONTINUITY, this
packet §§8.1–8.15, the board and D-450/D-457/D-473/D-497/D-509/D-538/D-540
checked; [PR #2121](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2121)
retained and its history merged with the latest main (two-parent). This row
flips `SUPPLY_REWARD_V2_ENABLED = true` in `shared/supplyReward.ts`; `false` is
the instant rollback (the live 1-credit coverage path and the
included/free/purchased allocator run unchanged). No amount, price, legal,
login, identity, privacy or schema change.

Red first: with the switch set back to false, the three released-switch
assertions fail (`shared/supplyReward.test.ts`, `shared/planFamily.test.ts`,
`server/supplyRewardMigration.test.ts`: 3 failed / 74 passed) and the composed
MySQL proof fails `Expected: true, Received: false`; after the flip all pass.
Focused proof: 7 files / 138 tests pass (`shared/supplyReward.test.ts`,
`shared/planFamily.test.ts`, `server/supplyRewardMigration.test.ts`,
`server/supplyReward.test.ts`, `server/bandedSpend.test.ts`,
`client/src/pages/goal/seeker-small/shareHubGoal.test.tsx`,
`client/src/pages/shareHub.test.tsx`); the D-055 legacy coverage test
(`server/db.referrerAcceptReward.test.ts`, outside this row's owns where the
Claude takeover holds full edit rights, D-359) keeps its 1-credit rollback
assertions through the switch seam (`SUPPLY_REWARD_V2_ENABLED = false`; 4
tests pass). `pnpm exec tsc --noEmit --incremental false` exits 0; `pnpm build`
passes; token audit OK (604 files / 256 approved tokens); migration lint and
deploy-trigger checks pass. Full local `LANG=en_US.UTF-8 pnpm vitest run
--maxWorkers=2`: 21,408 tests passed, 59 skipped, 6 failed across 1,331 passed
files. Three are this Mac's `/var` vs `/private/var` and temp-hook baseline
(`scripts/branchHygiene.test.ts`, `scripts/syncClone.test.ts`,
`scripts/syncTidy.test.ts`); three (`server/plansCatalogRoutes.test.ts`,
`server/scheduledJobsRoutes.test.ts`,
`server/documentChecks/uploadRoutes.test.ts`) passed again in isolation (4
files / 62 tests) after the run. Exact-head required CI remains the authority.

Composed real-MySQL proof: `e2e/supply-reward.e2e.ts` (new) builds a throwaway
database from the migrated local CI database's table structures and calls the
real server functions inside real MySQL transactions. All 8 tests pass on a
private local MySQL 8.0.40 instance: the composed lifecycle (pending grant at
verification with no credit, first-decision unlock of 3 units with a 90-day
expiry and audit ledger row, the deciding referrer untouched, the private
summary across linked accounts, replay changing nothing, supply_reward spent
across any band before purchased, `readBandedChargeTx` reconstructing
`supply:<grantId>`, non-refund returning `{handled:true,restored:0}` with
wallet and band buckets unchanged); eight concurrent first decisions unlock
exactly once; eight concurrent spends take exactly three units and refuse the
rest; own-employer alias refusal (D-414); self, sandbox, duplicate company and
duplicate joiner refusals; the fourth company in one UTC month is capped and
the next month unlocks; expiry at the 90-day boundary inline and in cleanup;
the 10% monthly guardrail boundary. No workflow change is introduced.

CI e2e follow-up: the exact-head journey run found two banded MySQL fixtures
written while the switch was dark. `e2e/banded-spend.e2e.ts` (copies the `users`
structure and inserts user 1 with no `canonicalPersonId`) and
`e2e/banded-grants.e2e.ts` (adds `users.canonicalPersonId`) now let the
released supply-reward read return no active reward, so their existing
assertions run unchanged; all 4 tests pass locally. The run's other failure
(`e2e/device-auto-prompt.e2e.ts`, 503 on `/api/auth/one-tap/ceremony`) is
outside this change and is re-run on the new exact head.

Release captures (owner, D-497): the real GoalShareHub at `/share` with the
released switch on from the local Vite server, only the session and API
responses fictional; viewport/client/scroll widths equal at every width, the
terms and the private summary card visible. [populated
1280](../../design/goal-ui/captures/supply-reward/release-b607/populated-1280.png)
· [390](../../design/goal-ui/captures/supply-reward/release-b607/populated-390.png)
· [320](../../design/goal-ui/captures/supply-reward/release-b607/populated-320.png)
· [zero
1280](../../design/goal-ui/captures/supply-reward/release-b607/zero-1280.png)
· [390](../../design/goal-ui/captures/supply-reward/release-b607/zero-390.png)
· [320](../../design/goal-ui/captures/supply-reward/release-b607/zero-320.png).
This is not a signed-in production account or a real-device check.

Still unverified after this landing: the deployed web/API SHA, the production
switch readback and the live check; the 24 h Sentry watch follows the deploy as
monitoring and keeps nothing open (D-497). The migration row's
`drizzle/schema.ts`/SELECT-only readiness stage and the owner's real-device
check stay with their existing rows.

## 9. December 5 supply-reward build preflight (technical hold, answered by §8)

Read receipt: main `c5b761ecc830a717df4c54bb48c68d9ac092a685`, official
claim `22493988e20e54f51a2823555371ac28bc06214c`, BRIEF/AGENTS/PRD,
BUILD_CONTINUITY/COLLABORATION, current queue and decisions through D-468,
including D-450/D-457. The carrier previously contained only its claim; no
prior supply implementation or pull request was found. The shared coordination
thread #811 refuses new comments because it exceeds 2,500 comments; use this
task's PR and the official picker report instead. The colleague-invite row
retains its own work and ownership.

**User precheck:** a seeker bringing an employee expects a truthful explanation
before sharing and exactly the earned allowance after a qualifying decision,
without risking paid referrals. Referrers receive no reward. A 10/10 result
requires canonical-person/company deduplication, a concurrent monthly cap,
own-employer refusal, exact 90-day expiry and no refund or conversion through
any existing spend/recovery path. The private aggregate must remain scoped to
the signed-in person across aliases, account changes, empty/error/offline states,
keyboard/screen readers, supported languages, direct/returned entry paths and
desktop/phone sizes. These are acceptance requirements, not proof achieved.
Human: uncertainty reduction (`docs/PSYCHOLOGY.md`) means explaining the real
unlock and limits, not manufacturing progress or promising a referral.

### Source evidence and technical hold

Inspected at the main SHA above; no runtime check or code repair is claimed:

- `server/db.ts`, `completeWorkEmailOtpEnrollment` and
  `fulfillCompanyCoverageInvitation`, write the existing one-unit pending reward
  at verification. Their prior-inviter check is account-wide, not one per
  canonical person and company.
- `grantPendingActionRewardsTx` in the same file is called by the inviting
  seeker's request creation/first delivery. It grants into undated
  `tokenBalances.balance`; it is not the invited employee's first-decision hook.
- `server/bandedSpend.ts`, `readBandedAllocationTx`, allocates included, monthly
  free and per-level purchased referrals. It does not spend that undated balance.
  `refundBandedDebitTx` restores eligible sources; there is no supply-reward
  non-refundable source contract. `shared/acceptedAskCost.ts` validates only the
  existing source buckets from `shared/planFamily.ts`.
- `drizzle/schema.ts`: `promoCreditGrants` has a unique `(userId, role)`, so it
  cannot directly hold repeated company rewards; `planCreditGrants.source` is
  limited to carryover/welcome/trial. `companyCoverageRewards` has a unique
  joiner, but no canonical-person/company key, unlock, expiry or remaining units.
- `/api/personal-invites/me` in `server/privateReferralRoutes.ts` returns the
  personal invite/lock only. The private supply aggregate and its typed read
  boundary do not exist on the share hub.

**Release condition for this technical hold:** supply an executable end-to-end
packet under existing D-200/D-223 authority, without another amount approval.
Lock the durable pending/grant/expiry and canonical-company deduplication
contracts; the qualifying first-decision transaction and lock order; monthly
cap admission; banded quote/spend/source identity and non-refund/recovery
behavior; own-employer/alias checks; private aggregate API; and the reward-send
versus paid-extra-send measurement. Name all integration paths and deterministic
replay, concurrency, rollback, expiry and cross-user tests. If the selected
storage requires SQL, register its migration-first carrier before schema code;
do not reserve a number or mutate a schema in this audit. Retain a separate
release with exact CI, browser/live proof and the false switch until acceptance.

This hold is not an unapproved-amount, model, dependency-install or founder
approval hold. D-457 already approves three; the missing piece is a safe,
testable money-path design. Raising the existing constant or adding an isolated
helper/UI would silently omit spendability, expiry and recovery. No partial
feature, new allowance, production setting or activation is authorized by this
record; existing one-unit behavior is unchanged.
