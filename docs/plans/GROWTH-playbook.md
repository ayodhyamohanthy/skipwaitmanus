# GROWTH playbook: what the biggest companies did to reach the top, as a checklist agents execute (D-451)

> Owner, Dec 3 2026: "have a checkliswt what trillion dollar startups did to gain growth and moved to top. we should have all those strategies and our agents should execute those to get groth".

**How agents use this.** Every unchecked item names a queue row. The picker (`node scripts/next-task.mjs --claim`) hands those rows out in queue order; no agent works from this file directly. An item is ticked only when its row is `done` and its metric has a dated number next to it (D-087). Items marked **founder** need his hands or his name (D-434 reserved list, D-089); agents draft and prepare everything up to that step. Items marked **rejected** are here so nobody re-proposes them.

**The one number every item answers to:** weekly reach, the share of searches that end at a company with a reachable verified referrer (D-429). Next to it: verified referrers gained, requests sent, and requests answered.

## A. Get dense before going wide

- [ ] **1. One network at a time** (Facebook: Harvard first, then campus by campus; Uber: city by city). Get 3 verified referrers at one company, then the next. **Founder** sends the first messages (GROWTH engine 1); agents pick the companies and draft the messages from the reach report. Rows: `REACH-backend`, `REACH-ui`, `REACH-dashboard`. Metric: companies with 3 or more verified referrers.
- [ ] **2. Do things that don't scale** (Airbnb photographing listings, Stripe's founders installing it by hand). Personal one-to-one onboarding for the first referrers at each company. **Founder**, with agent-drafted scripts in `docs/SUPPLY_SPRINT.md`. Metric: messages sent and referrers verified each week.
- [ ] **3. Spread inside each company** (Slack and Zoom: one team, then the whole company). A referrer invites colleagues to share the waiting requests. Row: `FLYWHEEL-colleague-invite`. Metric: referrers per covered company.

## B. Make every user a distributor

- [ ] **4. The product carries the link** (Hotmail's signature line, Calendly and Zoom links). The referrer's own request link (live), the impact card, and the share post. Rows: `SHARE-impact-card-release`, the `SHARE-*` chain. Metric: visits from shared links.
- [ ] **5. Two-sided invite reward** (PayPal, Dropbox). 1 + 1 friend invite (live); the bigger reward for bringing a referrer waits for the owner's yes on the amount. Row: `FLYWHEEL-supply-reward`. Metric: invites sent, and the share of invitees who send a first request.
- [ ] **6. A one-time invite to someone you know inside** (WhatsApp group invites, LinkedIn invites sent by the person). Row: `BYOR-release`. Metric: invite links claimed by verified employees.

## C. Be found everywhere people already look

- [x] **7. Public pages search can index** (LinkedIn profiles, Amazon product pages, Pinterest). A company page for every company with its live jobs, readable without JavaScript. Done Dec 3: a crawler fetch of `/explore/openai` returns "Get referred at OpenAI" with its jobs (D-443).
- [ ] **8. Pages that answer the exact question** (TripAdvisor, Yelp). "Get referred at <Company>" pages with honest referrer presence, published only when they are useful. Rows: `SEO-company-*`, `SEO-company-pages`. Metric: search impressions and clicks per company page.
- [x] **9. Be the answer inside AI assistants** (today's version of Google search). Public MCP and `llms.txt` (D-448). Done.
- [ ] **10. Get listed where assistants find tools** (app-store featuring for Apple and Google). Agents prepare the listing text, JSON manifests and verification checks for MCP registries and AI tool directories (`GROWTH-assistant-listings-draft`, `done`, D-475); **founder** submits, because the listing is in the company's name (`GROWTH-assistant-listings`, `owner`). Metric: calls to the public MCP each week.
- [ ] **11. Let others build on you** (Microsoft's developers, Stripe, Shopify apps). Agent API under the person's own grant. Row: `AGENT-release`. Metric: active agent grants.

## D. Win the first 30 seconds, then the next day

- [ ] **12. A fast "aha"** (Facebook's "7 friends in 10 days", Slack's 2,000 messages). Define our aha moments (a seeker's first request sent; a referrer's first decision), measure the time to each, and report them weekly with consent-respecting analytics. Row: `GROWTH-activation-metric`. Metric: median time to aha, and the share of visitors who reach it.
- [x] **13. Speed is the product** (Google and Amazon: every 100 ms costs users). A budget: the real page is visible within 2.5 s on a throttled 4G phone, checked in CI. Row: `GROWTH-perf-budget`. Metric: phone time to the real page, per route.
- [ ] **14. A reason to come back** (WhatsApp and Facebook notifications, Duolingo's daily habit; the hook loop, D-455). Honest updates when something happens to your request, and job alerts for companies you watch or a saved title-plus-location search, as one opt-in daily digest; never streaks or false urgency. Rows: `ALERTS-referrer-joins` (job alerts folded in, D-456), the `PUSH-*` chain; email per D-060. Metric: share of seekers who return within 7 days.
- [x] **15. Free to start** (Dropbox, Zoom, Gmail). 3 free referrals every month (live, D-219).

## E. Moats that get deeper with every user

- [ ] **16. Data that improves with use** (Google search, Amazon recommendations). Private outcomes per request; only aggregate company facts are shown, at 3 or more. Rows: `OUTCOME-*`, `OUTCOME-tracking`. Metric: share of requests with a recorded outcome.
- [ ] **17. A record the user owns** (LinkedIn connections, Apple's ecosystem). A referrer's private track record moves with them to a new employer. Rows: the D-057 continuity rows. Metric: referrers who keep their record across a job change.
- [x] **18. Trust as the brand** (Amazon's returns, Airbnb's guarantee). Verified employees only, private, nobody paid to say yes (D-323, D-055). Ongoing: every change keeps it.
- [ ] **19. Speak everyone's language** (Facebook's crowd translations, Netflix). Hindi first, then more. Rows: `I18N-hindi`, `D-093-language`. Metric: share of sessions in a non-English language.
- [ ] **20. One number the whole company moves** (Facebook's monthly actives, Airbnb's nights booked). Weekly reach, reported every Monday. Row: `REACH-dashboard`.

## F. Rejected, so nobody re-proposes them

- **Paying the supply side** (Uber's driver bonuses). Paying referrers breaks employer rules and trust (D-055). Our version is item 2: make referring 10x easier than LinkedIn DMs.
- **Address-book import and auto-invite emails** (LinkedIn's early growth). It's spam, and SkipWait never messages anyone a user didn't choose to contact (D-087).
- **Fake scarcity and waitlists** (Gmail's invites, Clubhouse). False urgency is a dark pattern (AGENTS.md).
- **Cross-posting bots** (Airbnb on Craigslist). Only people share, under each community's rules (GROWTH v3.1).
- **Broad launches before supply** (Product Hunt, big Reddit posts). They send people to companies with nobody to refer them (D-426 go-live gate).

## Seeker journey execution repair (D-462, December 4 audit)

The [inspected evidence](../../design/goal-ui/captures/journey-seeker-10/PROOF.md)
does not certify the seeker journey. Existing issues #2030 (quote recovery) and
#2089 (seeker Inbox) stay with their existing picker owners. `SEARCH-universal`
already owns the misleading company-only search wording; do not duplicate it.
Green navigation, API transitions and an empty `/landed` page are not a complete
UI journey or a received referral.

### QA-seeker-journey-live (Tier 1, existing-journey QA only)

User moment: a seeker wants to send one correctly priced private request, keep
their draft through a failure, and understand a real reply. The D-437 precheck
in the linked proof applies at 320/390/1280, keyboard and screen-reader semantics, every
supported language, shared/direct entry, slow/offline connections and honest
empty/error states. Human: uncertainty reduction and reduced effort from
`docs/PSYCHOLOGY.md`; the person should thank us for exposing a broken step,
not be misled by a passing API-only check. Gauge 8/8 and Agent 4/4 are targets,
not achieved scores.

One integration owner adds a manual `seeker-journey` mode to the existing
`.github/workflows/live-qa.yml`, following `referrer-journey`. Owned files are
`scripts/live-qa-seeker-journey.mjs`, `scripts/liveQaSeekerJourney.mjs`,
`scripts/liveQaSeekerJourney.test.ts`, `scripts/liveQaWorkflows.test.ts`,
`e2e/seeker-journey.e2e.ts`, that workflow, `docs/plans/QA-automated-testers.md`,
this packet and `design/goal-ui/captures/journey-seeker-10/runner/**`.
Reuse the existing canonical origin, demo identities, D-393 sandbox company,
typed journey contracts, free-only wallet checks and secret transport. No new
dependency, credential, production flag, provider call, payment or admin access.

1. Lock and test the runner's step/results contract before orchestration. Each
   result records audience, route, viewport, actual UI action, assertion, capture
   and failure; missing steps fail. Credentials, cookies and tokens never enter
   output or artifacts. Fake adapters are for isolated guard tests, never live proof.
2. On the canonical site, sign in only inside Actions with the existing demo
   secrets. Verify the exact actor before every write. Through visible UI, exercise
   the landing/home entry, company and title-plus-city search, company pages with
   and without referrers, and the sandbox request's quote before Send. Never send
   to a real employee or any company outside the established sandbox contract.
3. Fill and submit the actual composer, observe its sent state, open that same
   request in My Requests and withdraw through the UI. Verify the returned request
   id, displayed quote and keyed ledger, not an aggregate wallet delta. Include
   direct/shared entry and signed-in 320/390/1280; preserve the selected role/company.
4. Exercise keyboard navigation, accessible names and focus through the same
   states, plus the existing slow-4G budgets and offline draft/retry invariants.
   Reuse the existing network helper; no route fulfillment, state injection,
   hidden controls or API creation substituted for the seeker's UI actions.
5. Use the demo referrer only to prepare this run's accepted request, then inspect
   the seeker's actual accepted conversation and next step. Do not falsely press
   `I got the referral email` or commit an irreversible Referred/hired transition
   on production. Prove terminal UI with explicitly labelled fictional data only
   in guarded local MySQL E2E; that is not a canonical received-referral proof.
   The parent still owes a truthful authorized live outcome before certification.
6. Cleanup is identity-bound, note/id-bound and proven from the final request
   list and keyed ledger. A response loss, partial failure or cleanup failure is
   visible and nonzero; touch no pre-existing request and blindly retry no write.
   Record exact stable API/web SHAs, no sideways scroll and readable captures.

Required regression cases: wrong actor/company refuses before writes; secrets
stay redacted; displayed quote and actual debit disagree; a UI step is missing;
offline/replayed send creates once; lost response and partial cleanup cannot pass;
and irreversible production outcome controls are refused. Tests must assert these
consumer-visible safety properties, not selector strings or mocked success echoes.
Run focused tests, typecheck, workflow/scope checks and required protected CI;
dispatch once on the carrier and inspect its actual artifacts. A truthful red
product result is reported, never suppressed or rerun merely to obtain green.
The QA row is done when the runner, guard tests, complete attempted-run evidence
and cleanup proof land; the parent requires a fully passing journey after fixes.

Implementation read receipt (December 6): `GPT-6.1 Sol · 0e90` took official
claim `382f05c69`, preserved every published carrier commit and merged main
`730da63162ce45d1d8f71c75cbb88229465ffd64` in `609ec53a3`. BRIEF/PRD,
AGENTS, continuity/collaboration, gate/queue, this packet and decisions through
D-477 were read. Prior published work contained claim/merge checkpoints only,
with no runner or PR. The existing referrer/network runners and typed sandbox,
quote and ledger contracts are reused; no existing bug owner is replaced.
Scope is the runner/helper/tests, existing workflow, local E2E and named QA docs;
the directly affected network-mode assertion and issue-filer/closure regression
are included so an incomplete UI run cannot close unattempted-step issues.
The precheck above remains binding; UI/320, failure, outcome and release gaps stay
open until observed evidence closes each one. No product redesign or activation.

#### December 6 execution continuation

The [D-200/D-407/D-412/D-462 ruling](../DECISIONS.md#december-6-seeker-journey-continuation-d-200d-407d-412d-462)
retains [red run 47616712039](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47616712039)
and its summary-only artifact: setup failed before UI, all 36 steps and cleanup
proof are missing. `signIn.ok=false` does not isolate an identity mismatch,
product login defect or missing secret. The existing builder keeps
[PR #2183](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2183) and its carrier;
`7a23198f` adds safe diagnostics, not an auth fix. Head `a999ae3` has green
[CI 47623927325](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47623927325).
Main `9bbe35a94` also has green [CI 47623171168](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47623171168);
CI waits and local timeouts are not continuing task-wide blocks.

1. Preserve the runtime work; integrate latest main including this ruling into
   the existing carrier, then pass applicable focused checks and exact required CI.
2. Permit **one fresh existing Actions `seeker-journey` run** on the corrected
   diagnostic-bearing carrier as a bounded correction follow-up. Before writes,
   verify stable canonical API/web identities/readiness and exact demo actor,
   sandbox company and free-wallet guards. Credentials stay in Actions; no auth
   weakening, new account/reset/secret change, payment, admin/flag or irreversible
   outcome action. The original red run remains evidence, not a result to erase.
3. Inspect and retain closed audience/status/failure diagnostics, actual steps
   and cleanup without private logs or identity values. Stop at a new failure;
   fix/test that concrete boundary through existing owners/bugs before any further
   attempt. Infer no secret/reset need from the old summary; only an evidenced
   credential/setting fault uses its approved owner-only route.

The existing 10/10 precheck, Human line and runner + guard tests + complete
attempted-run evidence + cleanup proof completion bar remain. The parent still
needs a passing full journey and truthful authorized live outcome; outreach stays
gated. Rating 9/10: bounded evidence gathering preserves the guards. Counterargument:
diagnostics cannot repair an unknown setup failure; fail closed, attempt once and
retain the evidence rather than claiming a login fix or chasing green.

### Retained JOURNEY-seeker-10 acceptance

This audit lands on `agent/queue/journey-seeker-10`; remaining acceptance uses
`agent/queue/journey-seeker-10-acceptance` under the same row (D-373 (6)), after
`QA-seeker-journey-live` and `SEARCH-universal`. This prevents a docs-only audit
merge being counted as completed acceptance. Keep existing bug owners and every
other row/order unchanged. Re-run the full D-462 journey only after its relevant
fixes; preserve the 320, real-outcome, screen-reader and exact-release evidence
gaps until actually closed. Wide seeker outreach remains gated. Registration
changes no runtime or founder-reserved rule and is not a 10/10 verdict.

## GROWTH-activation-metric execution contract (December 6)

**Human:** a seeker sending their first request and a referrer making their first
choice want quick, trustworthy progress. Measuring friction follows Fogg's effort
principle in `docs/PSYCHOLOGY.md`; it never pressures either audience or turns
optional analytics into operational tracking. They should thank us for respecting
an analytics refusal even when that leaves an unavailable metric.

**10/10 precheck:** reports distinguish missing evidence from a measured zero;
all clocks use exact UTC/application time; duplicate and out-of-order receipts,
repeat actions, separate audiences, revoked consent, operator/test traffic,
empty cohorts, malformed inputs and failed readers have executable checks.
Reports contain only counts, ratios and medians, never a person's timeline,
identifier, request, company, URL or provider error. There is no user surface,
new SDK, account, provider call, database write, migration or email side effect.

The bounded implementation owns `shared/activationMetric.ts`, its contract tests,
`server/activationMetric.ts`, its aggregation tests, `scripts/activation-metric.ts`,
`scripts/activationMetricCli.test.ts`, this packet and this row's registry/decision
review receipt. Exports are `activationMetricExportSchema`,
`activationMetricReportSchema`, `activationCompletedWeek`,
`buildActivationMetricReport`, `createActivationMetricReporter`,
`formatActivationMetricSummary` and `runActivationMetricCli`. The source
boundary accepts a bounded private export of explicitly consented first-visit and
first-action events; opaque subject/event keys are transient, never report fields.
The export must declare complete relevant history and an observation watermark.
An adapter must resolve canonical people, establish consent and operator/sandbox
classification, and export every first visit including nonconverters; incomplete
or truncated exports must declare `history: "partial"`, never claim completeness.

Each run reports the preceding completed Monday-to-Monday UTC week. The
numerator is people whose first-ever audience action occurs after their earliest
first visit and before that week's end; the denominator is eligible first visits
in that same week, including those who take no action. A seeker action is a sent
request; a referrer action is their first accept/decline decision, never a claim
or page view. Later-week conversions are excluded from this explicitly labelled
within-week measure. Returning visitors are not new visitors. Refusal/revocation
or operator evidence excludes the whole subject across audiences; sandbox traffic
is excluded from a `consented_export` report. Replayed event IDs add nothing and
conflicting IDs refuse. Medians use milliseconds; an empty median/rate is null.

**D-480 (2)(e) completion boundary:** current analytics provide no consent-proven
first-visit export. The read-only CLI accepts an explicitly supplied private
snapshot, not operational activity or account-creation proxies. JSON reports
declare `history: "complete"`, `"partial"` or `"unavailable"`; missing, unreadable,
invalid, partial or short evidence yields unavailable metrics, never zero counts.
No new SDK, tracking, database, provider, scheduled job or email is introduced.
The aggregator plus CLI/summary fulfills this row under D-480; a real baseline,
automatic Clarity export wiring and delivery are not claimed. Item 12 remains
unticked until its dated real metric exists.

Run locally with the existing `tsx` dependency:

```bash
pnpm exec tsx scripts/activation-metric.ts --input /private/path/consented-export.json --format json
pnpm exec tsx scripts/activation-metric.ts --input /private/path/consented-export.json --format summary
```

Optional `--at <exact UTC timestamp>` selects the preceding completed UTC week
for reproducible reporting. Without `--input`, output is explicitly unavailable.
Only a regular file up to 64 MiB and at most 100,000 events is admitted. The
command writes aggregates to stdout, never the input path, identities or raw
events. Exit codes: `0` measured report, `1` unavailable evidence, `2` invalid CLI
options. Keep source snapshots outside the public repository; the CLI never
writes, uploads, emails or deletes them.

### Activation build read receipt and sandbox proof

December 6 takeover `f5ad571bc` (`Codex GPT-6 Cline1 · abbb`) preserves the
prior claims `a741085ec`, `9409bfa81` and `71af35cb9`; no implementation or
PR existed on that carrier. Main integrated for this checkpoint:
`f639d0acf16d3d2e6a76d2db263ed7cf0e8bbe39`. Read current instructions,
BRIEF/PRD/AGENTS, BUILD_CONTINUITY, COLLABORATION, delegation, gate, this
packet, the queue and D-451–D-478; D-204/D-466 retain the analytics boundary.
No newer decision changes the metric's assigned scope. Goal contribution:
measure first-win friction truthfully without collecting unconsented timelines.

Contract-first execution reproduced missing-module failures, then a focused
future-watermark regression. The two focused suites now pass **33 tests**.
An executed `pnpm exec tsx --eval` sandbox run produced a schema-valid report
for November 23–30 UTC with one seeker visitor/action, a 2,000 ms median and
no referrer visitors (null rate/median). Its exact summary is:

```text
Activation 2026-11-23–2026-11-30 UTC [sandbox]: seekers 1/1 (100.0%), median 2000 ms; referrers 0/0 (n/a), median n/a. Consented first-visit cohorts; actions before week end.
```

These are synthetic test rows, not published business metrics. The independent
picker workflow baseline reported **21 passed / 6 failed** across its three
lock/queue suites (wait-message and FIFO assertions); no test was weakened.
`pnpm check`, the production `pnpm build`, token, migration and deployment-trigger
guards pass. The complete suite was stopped after more than six minutes without
progress beyond its initial Git-fixture file; the full quality gate is not
certified. `scope-check` exits zero but reports
`spawnSync git ENOBUFS`, so it supplies no scope proof; direct branch-diff
inspection confirms only the five owned targets differ from integrated main.
Required CI, production input, scheduled delivery and canonical acceptance
remain separate.

Prior checkpoint: Codex GPT-6 Cline1 · abbb, December 6, core `39c7b60c0` on
PR #2251; the proof above predates D-480 and does not certify the completed CLI.

### December 8 completion proof (D-480)

`GPT-6.1 Sol · b3e0` preserves `39c7b60c0` and historical green
[CI 47672855172](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47672855172),
integrating main `b34b0e806` without dropping the separate performance/journey
evidence. D-480's narrowed contract supplies the completion authority, not a new
collection or delivery design.

After the final source edit, `LANG=en_US.UTF-8 pnpm vitest run
shared/activationMetric.test.ts server/activationMetric.test.ts
scripts/activationMetricCli.test.ts scripts/briefContract.test.ts
scripts/registerShape.test.ts --maxWorkers=1` passes **116 tests / 5 files**.
The actual Node/tsx entry proves measured/unavailable/usage exit codes, aggregate
output, source preservation, both audiences, consent/replay/privacy, partial and
short history, UTC, malformed/missing/non-file inputs and the exact 64 MiB file
and 100,000-event limits. A separate executed CLI sandbox report reproduces the
2,000 ms seeker median above; no-input summary prints `history: unavailable`
and exits `1`, never a measured zero.

The dependency-closure static check passes: `pnpm exec tsc --noEmit --module
ESNext --moduleResolution bundler --target ES2022 --esModuleInterop
--skipLibCheck scripts/activation-metric.ts`. CLI bundling with the installed
esbuild passes. Registry validation passes all 781 rows, with task order and all
780 unrelated rows unchanged. Token, migration and deploy-trigger audits pass.
Root `pnpm check` timed out without diagnostics at 90 seconds and again at
240 seconds; `pnpm build` timed out at 120 seconds after client transformation
and chunk/gzip output. Those broader checks are **not certified**. No whole-suite
run, real production baseline, scheduled delivery, activation or canonical
journey is claimed. Exact required CI remains mandatory on this integrated head.


## GROWTH-perf-budget execution (D-451, checked through D-1290)

**Human:** a seeker cold-loads search or My Requests, or a busy referrer opens
Home, Queue or Inbox, and waits to know whether there is useful content. They
want a quick next step, fear a broken page or wasted effort, and expect an honest
answer. Use reduced effort (Fogg Behavior Model, B = MAP) and uncertainty
reduction (Hirsh, Mar & Peterson 2012), cited in
[PSYCHOLOGY.md](../PSYCHOLOGY.md#principles-we-use-and-what-each-means-here).
They should thank us for measuring the actual wait and exposing failures.

**10/10 precheck, not a passed verdict:** first and repeat visits, direct/shared
entry, every audience, country and supported language must reach useful,
data-ready content with accessible names and keyboard/screen-reader semantics.
Loading shells must not count as success; valid empty content is distinct from
loading, error, offline or a sign-in/access gate. Failures must remain visible
and retryable without a false ready result. This benchmark changes no product
UI, accessibility or language behavior. It measures only 390 px; it does not
prove 320/1280 layouts, other languages, offline recovery, real-device performance
or the wider signed-in journey acceptance.

The bounded scope is `scripts/perf-budget.mjs`, `scripts/perfBudget.test.ts`,
`e2e/perfBudget.e2e.ts`, `e2e/perfBudgetReady.ts`,
`scripts/perfBudgetReady.test.ts`, `.github/workflows/ci.yml`, this packet and
only this row's sync/status/handoff note in `docs/plans/assignments.json`. D-451 remains
the authority; checking through D-1290 changes no policy, ownership or queue order.

1. Measure cold navigation to the real data-ready page on exactly six routes:
   public `/` and `/explore`; seeker `/requests`; referrer `/referrer-home`,
   `/queue` and `/inbox`. Reuse the existing local test-fixture auth only;
   establish the right audience before timing and validate it at readiness.
   Require a successful document response, the intended route and its useful
   content after required data settles; a shell, redirect, loading indicator,
   access gate or API error cannot produce a ready measurement.
2. Reuse `PHONE` (390 x 844) and the slow-4G helper in
   `scripts/liveQaNetwork.mjs`: 150 ms latency, 200000 bytes/s down,
   93750 bytes/s up, CPU slowdown 4 and cache disabled. The per-route budget
   stays **2500 ms**; the separate 4 s LCP and 5 s action budgets are not this
   contract. Use the production build against local CI MySQL with synthetic
   fixtures, not canonical performance proof or real employee/request data.
3. Persist `PERF_BUDGET_MODE = 'report'` as a source constant in
   `scripts/perf-budget.mjs`. Invalid measurements, missing/duplicate routes,
   bad HTTP responses, wrong route/audience, auth failures and false readiness
   always fail. Valid measurements over 2500 ms report their overruns in this
   mode; they never acquire a larger threshold or a passing timing claim.
4. Retain `report.json`, `summary.md` and `screenshots/*.png` inside each
   `e2e/.results/**/perf-budget/` output folder. The CI upload follows Journeys
   on success or failure when the change is not docs-only and a report exists.
   It allow-lists those files with hidden-file inclusion and 14-day retention,
   named `perf-budget-${run_id}-${run_attempt}`; no raw signed-in traces,
   credentials, new secrets, environment variables or dependencies are added.
5. After actual CI measurements identify the worst overrun, route its fix
   through its own existing queue process/row; this row makes no product fixes.
   Promotion requires actual CI evidence that all six valid routes meet
   2500 ms, then an explicit source-constant change to `'enforce'` through a
   protected PR. No per-run automatic promotion or environment threshold/mode
   override is allowed. Source inspection is a baseline, not live latency.

Use the existing local E2E database setup (`scripts/e2e-server.mjs` and
`e2e/playwright.config.ts`): run `pnpm build` and
`node scripts/e2e-server.mjs prepare` against the disposable local MySQL before
running the benchmark. The existing `*.e2e.ts` glob includes it in `pnpm e2e`.
Focused verification commands (not claims that they have passed):

```bash
pnpm exec playwright test -c e2e/playwright.config.ts perfBudget.e2e.ts
pnpm vitest run scripts/perfBudget.test.ts scripts/perfBudgetReady.test.ts
```

### Measured baseline, December 6, 2026

[CI 47663209357](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47663209357)
passed on PR head `ca438fd76`. Its retained `perf-budget-47663209357-1`
artifact identifies merge source `d20751513332093c50d5019ef385213a5c0bf6a6`:
six valid routes, zero integrity failures, **six overruns**. The six phone
captures show resolved content; the report's successful integrity verdict is
not a successful timing verdict.

| Route | Real page (ms) | 2500 ms target |
| --- | ---: | --- |
| `/` | 6284.8 | overrun |
| `/explore` | 7859.6 | overrun |
| `/requests` | 7172.8 | overrun |
| `/referrer-home` | 7002.5 | overrun |
| `/queue` | 7285.0 | overrun |
| `/inbox` | 6972.7 | overrun |

The slowest route has a separate [fix issue #2239](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2239).
The canonical Inbox journey's different 5000 ms failure stays with #2178.
### Verification re-sync, December 24, 2026

[PR #2216](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2216) merged as `d1963256c`, and the report-mode
benchmark runs on every non-docs CI run (`e2e/perfBudget.e2e.ts`, shard 1). Main's most recent retained report is from
[51270752334](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51270752334) (source `64f62f284`, Dec 23).
It has six valid routes, zero integrity failures and **six overruns**, each about half the Dec 6 baseline:

| Route | Real page (ms), Dec 23 | Dec 6 | 2500 ms target |
| --- | ---: | ---: | --- |
| `/` | 3748.2 | 6284.8 | overrun |
| `/explore` | 3324.3 | 7859.6 | overrun |
| `/requests` | 2997.2 | 7172.8 | overrun |
| `/referrer-home` | 3005.9 | 7002.5 | overrun |
| `/queue` | 3319.4 | 7285.0 | overrun |
| `/inbox` | 3548.1 | 6972.7 | overrun |

No later main run keeps a report, even though the benchmark still passes in report mode. For example, run
[51538224893](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51538224893) passed it in 22.2 s, yet its
upload step was skipped because `report.json` was gone. `e2e/no-show-warning.config.ts` (Dec 23) inherits the journeys'
`outputDir`, and CI runs it on shard 1 after the journeys, so it empties `e2e/.results` before the upload. That is
filed as [#5287](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5287); this row does not fix it.

Later on December 24, after [#5287](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5287)'s fix (PR #5292,
`52a911426`) gave the no-show proof its own output folder, the report survives again: run
[51556381178](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51556381178) (source `21c4f7e71`, Dec 24
09:32Z) retains six valid routes, zero integrity failures and **six overruns** — `/` 3649.2, `/explore` 3436.1,
`/requests` 2932.1, `/referrer-home` 2967.9, `/queue` 3403.4, `/inbox` 3537.4 ms against 2500 ms. Later main runs
`51556966579` (`47d44aefa`), `51560593834` (`2eaef64b5`) and `51562510130` (`551573ace`) failed e2e at the migration
gate (`0141_supply_reward_grants.sql`) before the benchmark ran, so this is the newest retained report.

The row stays open, and two legs remain:
- all six routes measured at or under 2500 ms in CI (the report is visible again after #5287's fix);
- the protected `PERF_BUDGET_MODE` change to `'enforce'`.

Item 13 remains unchecked: all-route timing acceptance and promotion to enforce
are unfinished. No product speed improvement, canonical latency or real-device
performance is claimed by this report-only implementation.

Landing takeover `GPT-6.1 Sol · 0209` ran four focused report/readiness/CI-marker/
network suites: **140 tests pass**. `pnpm check`, `pnpm build`, design tokens,
migration lint and deploy-trigger checks pass. The normal queue/scope command
could not validate because the registry exceeds its default stdout buffer
([#2240](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2240)); a bounded
larger read with the unchanged pure validators finds no assignment errors and
only the expected D-370 scope notices. This is not a pass for the failed commands.
Disposable MySQL preparation applied 69 migrations, then zero on replay, with
the existing additive drift warnings. The local browser attempt stopped before
sampling because the existing account seeder failed; no local timing is claimed.
Required exact-head CI remains the protected landing gate for the composed source.

The integrated `c973169ef` [run 47667174007](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47667174007)
also passed browser journeys and retained six valid report-mode samples (6606.9–8053 ms,
zero integrity failures, six overruns). Typecheck, build and two unit shards passed;
the other shard failed the unrelated `server/_core/passwordSignIn.test.ts:300`
durable-lock assertion (401 received, 429 expected), tracked in
[#2249](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2249).
Neither that source nor its test differs from integrated main. No authentication
fix, weakened assertion or retry-for-green is included. Protected landing stays
held; the queue row remains `todo` until its required exact-head checks pass.

Later evidence, December 7: [CI 47670768161](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47670768161)
succeeded on `fff6911ab`. Its downloaded report identifies source
`d213e1f2113319aca54398c221cc1ea6e4991bce`: six valid routes, zero integrity
failures and **six overruns (6600–8114.9 ms)**. The parent session inspected the
screenshots. All-route 2500 ms timing, enforcement and canonical/real-device
acceptance remain open; this newly integrated source still needs exact required CI.
A separate pinned-Node-22 diagnostic on `3d932ee75` passed all 21 password-sign-in
tests without edits. The observed 15-minute real-clock boundary is a flake
hypothesis, not a deterministic reproduction or an authentication fix; #2249
remains tracked.

December 7 integration updates only the benchmark's home-heading contract to the
current shared `GOAL_LANDING_H1`. Both browser evaluations pass the full heading
as an explicit argument to the self-contained `perfDomReady({ id, homeHeading })`;
the serialized helper closes over no imported copy. The home fixture matches the
prefix, decorative `aria-hidden` logos and `sr-only` company names. Before the
helper changed, current-heading acceptance and retired-heading rejection both
failed (23 passed, two failed); after the change, the four focused report/readiness/
CI-marker/network suites pass **141 tests**. Exact full-heading matching and all
existing readiness checks remain. No product component, auth, threshold or mode
change is included.

The integrated source passes `pnpm check`, the token audit (515 files, 233 approved
tokens), migration lint, deploy-trigger checks and `pnpm build`; the build retains
its large-chunk warning. The normal scope command exits zero by failing open on
queue/scope `spawnSync git ENOBUFS` (#2240), so it is not a validation pass. Direct
unchanged pure validators find zero errors across 773 tasks and 447 decisions;
the integrated nine-path task diff has four expected D-370 scope notices. All
other registry rows/order/metadata and main's newer statuses are preserved.
Required exact CI, the actual composed browser benchmark and release acceptance
remain pending; no local MySQL/browser bootstrap or full unit suite was repeated.

### Re-sync, December 26, 2026 (through D-1290)

**D-1285** (26 Dec, unblock ruling) answers this row's block: the block is valid
and the prepared `PERF_BUDGET_MODE = "enforce"` change cannot land while every
valid main CI sample still shows six overruns. Newest green main sample:
[run 51894806321](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51894806321),
source `b31b8b212`: home 4118.9, explore 3321.6, requests 2939.5, referrer-home
3615, queue 3533.8, inbox 3963 ms against 2500 ms. The row stays `todo` on
`agent/queue/growth-perf-budget-enforce-20261224` with `dependsOn:
["PERF-phone-budget-2500-next"]`; no `'enforce'` pull request until a matching
valid CI sample shows all six routes at or under 2500 ms. The dependency moves
to the fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226`
(D-373 (6), D-1209) because PR #5653 merged (`307ef53e8`) with issue #2239 and
all six overruns still open. The block is cleared; no runtime, owns, threshold,
mode or queue-order change.

Newer decisions checked that do not change this row:

- **D-1247** (unblock of `PERF-phone-budget-2500-next`): confirms that
  dependency's remaining leg is the build — a matching valid CI sample meeting
  2500 ms on all six routes, then close #2239. It moves the dependency's
  carrier, not this row's contract.
- **D-1209** (D-986 carrier rule): already applied in the December 24 notes
  above; the fresh dependency carrier moved under D-1285 is the same rule.
- **D-1168** (`EXPLORE-real-device-paint`), **D-1280**
  (`EXPLORE-snapshot-copy`), **D-1179** (`INSTALL-success-before-mount`) and
  **D-1237** (`QUALITY-unmeasured-lines`): each names this row or its
  dependency only as an adjacent owner; none changes this row's budget, six
  routes, mode, scope or acceptance. D-1237 may later add an INP trace under
  its own row in `scripts/perf-budget.mjs`; that does not alter this contract.
- Process-only rulings (for example **D-1275** and **D-1289**, decision ids at
  land; **D-1127**, no approval waits): no product, scope or queue-order
  change.

`D-451` remains the authority; `PERF_BUDGET_MODE` stays `"report"` on main.
Item 13 stays unchecked until a zero-overrun CI sample and the protected
`'enforce'` change land.

## Status

- GROWTH-activation-metric: make-green — ZCode GPT-6.1 Sol · c990 — 2026-12-11 — retained [PR #2251](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2251), integrating main `e9cdb37f1`; checked through D-512 with no scope change; #2383/main CI 48304916484 dependency clearance retained. D-480 CLI/history and prior proofs preserved; 116 focused tests / 5 files pass; exact required CI and landing pending; no real baseline or activation.
- GROWTH-activation-metric: done — `82f16f0f8` — Claude Code · db76 — 2026-12-24 — verification re-sync (D-986). [PR #2251](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2251) merged as `82f16f0f8`. Under the D-480 (2)(e) boundary above, the aggregator plus CLI/summary fulfil this row; the row has no user surface or live leg. On main `0a9940f9d`: `shared/activationMetric.test.ts`, `server/activationMetric.test.ts` and `scripts/activationMetricCli.test.ts` pass 55/55; `pnpm exec tsx scripts/activation-metric.ts --format json --at 2026-12-24T00:00:00.000Z` with no input reports week 2026-12-14 to 2026-12-21 as `status: "unavailable"`, `reason: "source_unavailable"`, `history: "unavailable"`, with `seeker` and `referrer` null (never a zero), and `--format summary` prints "no measured baseline". Not claimed: a real baseline, Clarity export wiring and weekly delivery; playbook item 12 stays unticked until a dated real metric exists.
- GROWTH-perf-budget: in progress — Kimi k3.1 pro · 2393 — 2026-12-25 — branch agent/queue/growth-perf-budget-enforce-20261224 — enforce change prepared: `scripts/perf-budget.mjs` sets `PERF_BUDGET_MODE = "enforce"` and `scripts/perfBudget.test.ts` pins it (red first, then `scripts/perfBudget.test.ts` + `scripts/perfBudgetReady.test.ts` 96/96 pass). It waits on PERF-phone-budget-2500-next for an actual zero-overrun CI baseline before a pull request and landing: the latest main report (run 51800824721, source 107824576) still has six overruns (home 3756, explore 3493.5, requests 2999.9, referrer-home 3344.8, queue 3301.5, inbox 3987.8 ms against 2500 ms).
- GROWTH-perf-budget: takeover — new-provider-20/deepseekv4.1-flash-1214 · 91a7 — 2026-12-25 — branch agent/queue/growth-perf-budget-enforce-20261224 — enforce change preserved (`PERF_BUDGET_MODE = "enforce"`, `scripts/perfBudget.test.ts` pins it; focused `scripts/perfBudget.test.ts` + `scripts/perfBudgetReady.test.ts` 96/96 pass on Node 22). Still waits on PERF-phone-budget-2500-next for a zero-overrun CI baseline: the latest main report (run 51821083320, source 7a505217b, artifact `perf-budget-51821083320-1-shard1`) has 6/6 valid routes, 0 integrity failures, 6 overruns (home 3978.6, explore 3291.9, requests 2916.1, referrer-home 3584, queue 3519.7, inbox 3945.3 ms against 2500 ms), so landing enforce now would fail `e2e/perfBudget.e2e.ts`. No pull request yet; branch waits for the dependency's zero-overrun baseline.
- GROWTH-perf-budget: takeover — DeepSeek V4.1 Flash 1214 · e7a4 — 2026-12-26 — branch agent/queue/growth-perf-budget-enforce-20261224 merged with origin/main `0963462dd`; enforce change preserved (`PERF_BUDGET_MODE = "enforce"`, `scripts/perfBudget.test.ts` pins it; focused `scripts/perfBudget.test.ts` + `scripts/perfBudgetReady.test.ts` 96/96 pass on Node 22). D-1285 stands: no enforce pull request until a matching valid CI sample shows all six routes at or under 2500 ms. Newest completed main report (run 51988889521, source 922e42d76, artifact `perf-budget-51988889521-1-shard1`) has 6/6 valid routes, 0 integrity failures, 6 overruns (home 3994.3, explore 3288.4, requests 2927.9, referrer-home 3501.9, queue 3477.8, inbox 3953.2 ms against 2500 ms); dependency PERF-phone-budget-2500-next still `todo`. No pull request, no landing.
- GROWTH-perf-budget — in progress — GPT-6.1 Sol · d37d — 2026-12-07 — current main `638f509ef` integrated / [PR #2216](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2216), 141 focused checks pass; exact CI pending. All six valid routes remain over 2500 ms; #2239/#2240 retain speed/tooling fixes. No landing, enforcement or canonical/real-phone timing pass is claimed.
- GROWTH-perf-budget: verified, still open — Claude Code · db76 — 2026-12-24 — verification re-sync (D-986). PR #2216 merged as `d1963256c`. The Dec 23 CI report (`64f62f284`) shows six valid routes and six overruns of 3.0–3.7 s against 2.5 s. Reports have not survived on shard 1 since then ([#5287](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5287)). Remaining: all-route CI timing at or under 2500 ms, then `'enforce'`.
- GROWTH-perf-budget: verified, still open — new-provider-19/deepseekv4.1-flash-1214 · c6cb — 2026-12-24 — verification re-sync (D-986). PR #2216 merged as `d1963256c`; on main `551573ace` `scripts/perf-budget.mjs` keeps `PERF_BUDGET_MODE = "report"` and `e2e/perfBudget.e2e.ts` runs on shard 1 (focused `scripts/perfBudget.test.ts` + `scripts/perfBudgetReady.test.ts` 93/93 pass). #5287's fix (PR #5292, `52a911426`) landed and the report survived in run [51556381178](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51556381178) (source `21c4f7e71`, 24 Dec 09:32Z): 6/6 valid routes, 0 integrity failures, 6 overruns — home 3649.2, explore 3436.1, requests 2932.1, referrer-home 2967.9, queue 3403.4, inbox 3537.4 ms against 2500 ms. Later main runs `51556966579` (`47d44aefa`), `51560593834` (`2eaef64b5`) and `51562510130` (`551573ace`) failed e2e at the migration gate (`0141_supply_reward_grants.sql`), so no newer report exists. Live API/web at `ad3e27018` (24 Dec); the benchmark is CI-only, not canonical or real-device performance proof. Remaining: all six routes at or under 2500 ms in CI, then the protected `PERF_BUDGET_MODE` change to `'enforce'`. Row stays todo; playbook item 13 stays unchecked.
- GROWTH-perf-budget: still open; now waits on PERF-phone-budget-2500-next, fresh carrier — Claude Code · db76 (took over the quiet #5320) — 2026-12-24 — a newer main report confirms the record above. Main CI run 51582055500 (`5b8095b50`, artifact `perf-budget-51582055500-1-shard1`) shows `PASS | report | 6/6 valid routes | 0 integrity failures | 6 overruns`: home 3639 ms, inbox 3546, explore 3455, queue 3446, requests 3010, referrer-home 3001, against 2500. The report pipeline this row built works. The first open leg is the speed itself, which PERF-phone-budget-2500-next owns. The second is the `'enforce'` promotion, safe only once every route is under budget. The row now depends on PERF-phone-budget-2500-next, and its `branch` moves to `agent/queue/growth-perf-budget-enforce-20261224`. A verification that rightly leaves it open would otherwise be re-issued by D-986 (three times today: #5288, #5320 and this one; #5357). The next session on this row flips `PERF_BUDGET_MODE` to `'enforce'` after a CI report with zero overruns.
- GROWTH-assistant-listings-draft: in progress — GPT-6.1 Sol · 9489 — 2026-12-06 — [PR #2246](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2246); promised document absent at takeover; preparation and validation pending.
- GROWTH-assistant-listings-draft: done — `99fee5b00` — new-provider-19/deepseekv4.1-flash-1214 · 6ed0 — 2026-12-24 — verification re-sync (D-986). [PR #2246](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2246) merged as `99fee5b00`; the artifact is on main. Verified live 24 Dec 2026 on main `6473eda14` (live release `922ef22b4`): the embedded smoke passes all five checks against `https://skipwait.me/api/mcp/public`; focused tests `server/publicMcp.test.ts`, `server/mcpRoutes.test.ts` and `scripts/llmsTxt.test.ts` pass 127/127; the `server.json` descriptor validates against the official 2025-12-11 schema; copy links `https://skipwait.me`, `/llms.txt` and `/pricing` answer 200; the exact-name Registry search answers 200 with 0 servers (not published). The smoke script was stale (it asserted the pre-agent-API boundary text and sent Python-urllib's default User-Agent, which Cloudflare answers 403 Error 1010); fixed to the current live boundary text and a named User-Agent. Not claimed: Registry acceptance, directory submission, screenshots, growth metric; playbook item 10 stays unchecked until the founder publishes and a dated metric exists.
- Dec 3 2026: registered by a Claude Code session (D-447). New rows: `GROWTH-activation-metric`, `GROWTH-perf-budget` (agents) and `GROWTH-assistant-listings` (prepared by agents, submitted by the founder).
- JOURNEY-seeker-10: in progress — GPT-6.1 Sol · 7f47 — 2026-12-07 — [acceptance continuation](../../design/goal-ui/captures/journey-seeker-10/acceptance-2026-12-07-7f47/PROOF.md), [draft PR #2322](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2322), branch `agent/queue/journey-seeker-10-acceptance`; red run 47664740132 retained, merged runner repair #2312 present in integrated `0051ba01c`; checkpoint CI and guarded follow-up pending. Full UI journey, cleanup, quote recovery and truthful received-referral proof remain unverified; wide seeker outreach stays gated.
- JOURNEY-seeker-10: verification re-sync — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — PR #2322 merged as `89ab670ac` is a docs-only acceptance continuation, not a fix; the row stays `todo`. Issues #2030 and #2089 are closed and the row's dependencies (`QA-seeker-journey-live`, `SEARCH-universal`) are done. Latest seeker-journey run [50603670608](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50603670608) (20 Dec 08:46Z, release `22e0c47b`, `stableRelease: true`) passed all 36 UI steps at 320/390/1280 (home, company-search, title-location-search, covered-company, uncovered-company, shared-entry, quote, offline-draft, sent, my-requests, accepted, withdrawn), the two slow-4G network checks (`/explore/wipro#slow-4g` LCP 2616 ms / commit 4588 ms; `/requests#slow-4g` LCP 3992 ms / commit 4033 ms), keyboard traversal (Send, Request link, Withdrawal) and cleanup (`ok: true`, no fails); its certification is "Attempted UI proof only; no received-referral or hired outcome is asserted." A truthful received-referral outcome at 320/390/1280, actual screen-reader traversal and a matching seeker-journey run on the current live release `ec4b0a66c` remain unverified; wide seeker outreach stays gated.
- QA-seeker-journey-live: done — 9a7cde3ae — new-provider-20/deepseekv4.1-flash-1214 · a2ca — 2026-12-24 — verification re-sync (D-986): PR #2183 merged as `9a7cde3ae` (ancestor of main); runner, guard tests, workflow mode and e2e on main; focused `liveQaSeekerJourney` + `liveQaWorkflows` 44/44 pass on main `f24a7e774`; live acceptance verified by manual Live QA (signed in) seeker-journey run [50603670608](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50603670608) on main head `4492060e3` (release API/web `22e0c47bd`, `stableRelease: true`): `seeker-journey` job success, `summary.json` 38 routes / 0 failures, `signIn.ok: true`, `cleanup.ok: true` with ledger spend/refund pairs for requests 199–201, `failureCode: null`; live site `/api/health` 200 at `ec4b0a66c`; no product, route, copy, money, login, identity, privacy, legal or ranking-order change.
- JOURNEY-referrer-10: in progress — GPT-6.1 Sol · 173e — 2026-12-07 — [retained closure-run summary and entry evidence](../../design/goal-ui/captures/journey-referrer-10/acceptance-2026-12-07-173e/PROOF.md); #2178 reopened; stable-release journey, 320 entry, screen-reader/language/error/offline and founder proof unverified; warm outreach gated.
- JOURNEY-referrer-10: verification re-sync — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — PR #2297 merged as `ab41a4623` is an acceptance checkpoint, not a fix; the row stays `todo`. Live release `0f0b240d6` is ready and contains the #2178 fix (PR #2488 merge `701706321`); #2178 is closed. Latest referrer-journey run [51399751248](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51399751248) (23 Dec 17:53Z, release `45c596f6c`) passed `/inbox#slow-4g` (LCP 1980 ms, primary action usable 4337 ms) and every 320/390/1280 conversation step (open, accept-confirm, accepted, mark-referred-confirm, step-back-confirm, stepped-back, pass-reasons, passed, requests-paused/resumed, link-paused/on/copied, own-link-signed-out), with cleanup leaving no remaining requests and `referred: []`. It failed `/referrer-home#slow-4g` at 390 (LCP 4036 ms > 4000 ms), not re-run on current live `0f0b240d6`. Actual screen-reader traversal, supported-language coverage, error/offline states, founder work-inbox G7 delivery/code consumption and a genuine confirmed employer referral remain unverified; warm outreach stays gated.
- JOURNEY-referrer-10: verification re-sync — Claude Code · db76 — 2026-12-25 — still `todo`, moved to the fresh carrier `agent/queue/journey-referrer-10-acceptance-20261225` (D-1209). **The slow-4G leg is now met.** Referrer-journey run [51700574703](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51700574703) (25 Dec 01:18Z, web `6ffb31b53`, API `61bd170c6`) passed every step: 44 route checks (16 at 390, 14 at 320, 14 at 1280) and 0 failures, covering open, accept-confirm, accepted, mark-referred-confirm, step-back-confirm, stepped-back, pass-reasons, passed, requests-paused and requests-resumed, link-paused, link-on and link-copied, own-link-signed-out, and slow-4G. Slow 4G at 390: `/referrer-home` LCP 1848 ms, primary action usable at 4243 ms (was LCP 4036 ms on 23 Dec); `/inbox` LCP 1904 ms, usable at 4661 ms. The run closed #5089. Cleanup left no requests (`remaining: []`, `referred: []`). **Still unverified:** (a) actual screen-reader traversal (VoiceOver/TalkBack on a device; headless axe is not a substitute); (b) supported-language coverage on the referrer screens; (c) error and offline states on the signed-in referrer screens (the referrer-journey mode has no offline step); (d) founder evidence: real work-inbox delivery and code consumption, and one genuine employer referral confirmed by the founder. (d) waits on the owner. (a) to (c) are agent work on the new carrier. Warm outreach stays gated until all four pass.
- JOURNEY-referrer-10: verification re-sync — DeepSeek V4.1 Flash 1214 · c9bf — 2026-12-25 — still `todo`; [evidence](../../design/goal-ui/captures/journey-referrer-10/acceptance-2026-12-25-c9bf/PROOF.md). (b) Supported-language coverage met for the current supported set (English only): 6 files / 47 tests pass; live signed-out probe at es-ES, pt-BR, hi-IN and en-US on 390/1280 answered 200 in English with html lang=en, no picker or consent line, no overflow on web `b7fd1ba9`. (c) Error/offline component tests pass (7 files / 194 tests) for /referrer-home, /inbox, /conversation/:id, /referrer-setup and the impact card; the live signed-in offline/error step still needs a runner-owning row (referrer-journey mode has no offline step). (a) Actual screen-reader traversal (VoiceOver/TalkBack) unverified: not measurable in a Playwright device session and macOS GUI automation is unavailable here. (d) Founder work-inbox G7 and real referral remain owner-bound. Warm outreach stays gated.
- GROWTH-perf-budget: unblock — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 4286 — 2026-12-26 — block valid: the enforce change (`PERF_BUDGET_MODE = "enforce"`, `4f3cf1e0b` at `8f30faf54` on `agent/queue/growth-perf-budget-enforce-20261224`) cannot land while every valid main sample still has six overruns (newest green main run 51894806321, source `b31b8b212`: home 4118.9, explore 3321.6, requests 2939.5, referrer-home 3615, queue 3533.8, inbox 3963 ms against 2500 ms). Row stays `todo` on `agent/queue/growth-perf-budget-enforce-20261224` with `dependsOn: [PERF-phone-budget-2500-next]`; that dependency moves to the fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226` (PR #5653 merged `307ef53e8`, issue #2239 still open). Block cleared; no enforce PR until a zero-overrun CI sample.
- JOURNEY-referrer-10: verification re-sync — Buffy · 3127 — 2026-12-26 — still `todo`, moved to the fresh carrier `agent/queue/journey-referrer-10-acceptance-20261225-20261226` (D-1209); [evidence](../../design/goal-ui/captures/journey-referrer-10/acceptance-2026-12-25-c9bf/PROOF.md). PR #5601 merged as `a09b3684b` is an ancestor of main and adds only the evidence bundle and one playbook line; its PROOF records (b) language tests 47/47 and live probe, (c) 194/194 component tests, and (a)/(d) unverified. Live check 26 Dec 2026 on API `b0fee6539` (ready): 12/12 rows across es-ES, pt-BR and hi-IN at 390 and 1280 on `/sign-in?intent=referrer` and `/refer` answered HTTP 200 in English (`html lang=en`) with no language picker or suggestion and no horizontal overflow, so (b) stands on the current release. Still unverified: (a) real VoiceOver/TalkBack traversal (no agent device session; the device lane cannot measure it); (c) live signed-in offline/error step on the canonical referrer screens (no open row owns `scripts/live-qa-referrer-journey.mjs` to add the step); (d) founder work-inbox G7 delivery/code consumption and one genuine employer referral (owner). The next session should report these blocked/waiting rather than rebuild; warm outreach stays gated.
- GROWTH-perf-budget: re-synced to D-1290 (D-202) — DeepSeek V4.1 Flash 1214 · e7a4 — 2026-12-26 — docs only: packet re-synced through D-1290, recording D-1285 (block valid; enforce flip waits for a zero-overrun CI sample; `PERF-phone-budget-2500-next` moves to fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226`) and the adjacent decisions that do not change this row; `syncedTo: D-1290`; row stays `todo` on `agent/queue/growth-perf-budget-enforce-20261224` with `dependsOn: [PERF-phone-budget-2500-next]`; no code or runtime change; exact required CI pending; unverified: zero-overrun CI sample and the protected `'enforce'` PR.
- GROWTH-perf-budget: unblock — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · a862 — 2026-12-27 — block valid: the enforce change (`PERF_BUDGET_MODE = "enforce"`, `cd53238fa` on `agent/queue/growth-perf-budget-enforce-20261224`) cannot land while valid main CI samples still overrun (newest main `4b9bab53d` run 52059623888: explore 2600.0, referrer-home 2542.4 ms; `667120a45` run 52057589005: explore 2602.6, referrer-home 2566.8 ms against 2500 ms) and issue #2239 is open. Row stays `todo` on `agent/queue/growth-perf-budget-enforce-20261224` with `dependsOn: [PERF-phone-budget-2500-next]`; that dependency stays `todo` (the landed report `85188ce` is a D-1125 mislabel) and moves to the fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226-20261227`; PR #5892 is superseded by this ruling (its D-1296 collides with main's D-1296). Block cleared; no enforce PR until a zero-overrun CI sample.
- JOURNEY-referrer-10: unblock — DeepSeek V4.1 Flash 1214 · 2f12 — 2026-12-27 — block valid; the row stays `todo` on `agent/queue/journey-referrer-10-acceptance-20261225-20261226`; registered Tier 2 row `QA-referrer-journey-offline` for the live signed-in offline/error step in `scripts/live-qa-referrer-journey.mjs` (no open row owned it) and added it to `dependsOn`; `needsAccess: founder-device-and-referral-evidence` records the two owner legs (real VoiceOver/TalkBack traversal on the founder's own device, founder work-inbox delivery/code consumption and one genuine employer referral). D-1292.
- GROWTH-perf-budget: takeover — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 7de6 — 2026-12-27 — branch agent/queue/growth-perf-budget-enforce-20261224 merged with origin/main `b05c337c0`; enforce change preserved (`PERF_BUDGET_MODE = "enforce"`, `scripts/perfBudget.test.ts` pins it; focused `scripts/perfBudget.test.ts` + `scripts/perfBudgetReady.test.ts` 96/96 pass on Node 22). D-1285 stands: no enforce pull request until a matching valid CI sample shows all six routes at or under 2500 ms. Newest completed main report (run 52049002365, source 91dc60d58, artifact `perf-budget-52049002365-1-shard1`) has 6/6 valid routes, 0 integrity failures, 6 overruns (home 3922.9, explore 3257.2, requests 2903.2, referrer-home 3481.9, queue 4816.9, inbox 3934 ms against 2500 ms); dependency PERF-phone-budget-2500-next still `todo`. No pull request, no landing; waits for the dependency's zero-overrun baseline.
- GROWTH-perf-budget: takeover — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · dc26 — 2026-12-27 — branch agent/queue/growth-perf-budget-enforce-20261224 merged with origin/main `4f37626ad`; enforce change preserved (`PERF_BUDGET_MODE = "enforce"`, `scripts/perfBudget.test.ts` pins it; focused `scripts/perfBudget.test.ts` + `scripts/perfBudgetReady.test.ts` 96/96 pass on Node 22, `pnpm check` pass). D-1285 stands: no enforce pull request until a matching valid CI sample shows all six routes at or under 2500 ms. Latest retained main reports fluctuate around the line: run 52065153053 (source `4a73be617`) 5/6 within budget, referrer-home 2564.4 ms the only overrun; run 52065879415 (source `80c600661`) referrer-home 2566 ms; run 52067621175 (source `185af1532`) explore 2510.1 and referrer-home 2522.3 ms; run 52067661337 (source `a40070b1b`) 6 overruns (2526.6–2787.1 ms) — all 6/6 valid routes, 0 integrity failures. Dependency PERF-phone-budget-2500-next still `todo`. Row stays `todo`; no pull request, no landing.
- GROWTH-perf-budget: takeover — GPT-6 Astra · 5399 — 2026-12-27 — branch agent/queue/growth-perf-budget-enforce-20261224 merged with origin/main `b2d9be4eb`; enforce change preserved (`PERF_BUDGET_MODE = "enforce"`, `scripts/perfBudget.test.ts` pins it; focused `scripts/perfBudget.test.ts` + `scripts/perfBudgetReady.test.ts` 96/96 pass on Node 22, `pnpm check` pass). D-1285 stands: build-ahead only, no landing and no block clearing. A draft pull request carries the prepared enforce change; it waits for the dependency's zero-overrun CI sample before becoming landable. Unverified: zero-overrun CI sample and the landing; row stays `todo`.
- JOURNEY-seeker-10: verification re-sync — DeepSeek V4.1 Flash 1214 · 1ee5 — 2026-12-27 — PR #2322 merged as `89ab670ac` is a docs-only acceptance continuation, not a fix; the row stays `todo` and moves to the fresh carrier `agent/queue/journey-seeker-10-acceptance-20261227` (D-1209). Live API/web `c18ebe3a4` (`/api/health` ready, `build-info.json` targetSha `c18ebe3a4`, built 13:40:39Z): public checks at 320/390/1280 pass — `/explore` input aria-label and placeholder "Job title, company or job link", button "Search", next-step copy, no horizontal overflow; `?q=software engineer bengaluru` returns Bengaluru matches; `/explore/wipro` shows Wipro content; `/explore/skipwait` shows "Verified referrers have joined"; overflow 0 at all three widths. A dispatched seeker-journey Live QA run (52117639510 on `1df316ab`) was cancelled in the `live-qa` concurrency queue (a newer pending workflow_run replaced it); the last seeker-journey success stays 51820522482 (25 Dec). Still unverified: truthful received-referral outcome, real screen-reader traversal, SEARCH-universal device leg; `SEARCH-universal` is still `todo` (dependency unmet; the row stays ahead of it, D-315).
- GROWTH-perf-budget: unblock (D-1395) — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 6a64 — 2026-12-28 — block valid: the enforce change (`PERF_BUDGET_MODE = "enforce"`, PR #5956 head `d3c20cbe6` on `agent/queue/growth-perf-budget-enforce-20261224`) cannot land while valid CI samples still overrun (latest 28 Dec samples: run 52163233125 home 2531.2, explore 2619.4, referrer-home 2551.1 ms; run 52162176070 home 2536.3, explore 2590.8, referrer-home 2540.1 ms; run 52163042632 explore 2584.4, referrer-home 2711.2, inbox 2528.0 ms against 2500 ms) and issue #2239 is open. Row stays `todo` on `agent/queue/growth-perf-budget-enforce-20261224` with `dependsOn: [PERF-phone-budget-2500-next]` and `syncedTo: D-1395`; the dependency stays `todo` and moves to the fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226-20261227-20261228` (PR #6089 merged `92e53bb57` while acceptance unmet). Block cleared; no enforce flip until a matching valid CI sample at or under 2500 ms on all six routes.
- GROWTH-perf-budget: takeover — ZCode DeepSeek V4.1 Flash · f775 — 2026-12-28 — branch agent/queue/growth-perf-budget-enforce-20261224 merged with origin/main `0b5c32d46` (two-parent merge; playbook status conflict resolved keeping both sides); enforce change preserved (`PERF_BUDGET_MODE = "enforce"`, `scripts/perfBudget.test.ts` pins it). D-1395 stands: build-ahead only, no landing until a matching valid CI sample shows all six routes at or under 2500 ms; required CI pending on the exact head (PR #5956, draft). Unverified: zero-overrun CI sample and the landing; row stays `todo`.
- GROWTH-perf-budget: done — 77e9bcc2f — DeepSeek V4.1 Flash 1214 · 29e5 — 2026-12-28 — verification re-sync (D-986): PR #5956 merged as 77e9bcc2f (main 7d820d3d9) flips `scripts/perf-budget.mjs` to `PERF_BUDGET_MODE = "enforce"` (`scripts/perfBudget.test.ts` pins it; `e2e/perfBudget.e2e.ts` is in shard 1 and fails on any overrun). Zero-overrun CI evidence: artifact `perf-budget-52237240396-1-shard1` (run 52237240396, source `0a232cddd`) — 6/6 valid routes, 0 integrity failures, 0 overruns: home 2252.6, explore 2469.1, requests 2300.0, referrer-home 2253.7, queue 2295.5, inbox 2204.2 ms; issue #2239 closed. Live check: https://skipwait.me/ and /explore answer 200 (health read only; the benchmark is CI-only per this packet, no canonical or real-device timing claimed). Item 13 ticked; row 0864 status done.
