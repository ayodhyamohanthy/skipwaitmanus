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
- [ ] **10. Get listed where assistants find tools** (app-store featuring for Apple and Google). Agents prepare the listing text, JSON manifests and verification checks for MCP registries and AI tool directories (`GROWTH-assistant-listings-draft`, `todo`, D-475); **founder** submits, because the listing is in the company's name (`GROWTH-assistant-listings`, `owner`). Metric: calls to the public MCP each week.
- [ ] **11. Let others build on you** (Microsoft's developers, Stripe, Shopify apps). Agent API under the person's own grant. Row: `AGENT-release`. Metric: active agent grants.

## D. Win the first 30 seconds, then the next day

- [ ] **12. A fast "aha"** (Facebook's "7 friends in 10 days", Slack's 2,000 messages). Define our aha moments (a seeker's first request sent; a referrer's first decision), measure the time to each, and report them weekly with consent-respecting analytics. Row: `GROWTH-activation-metric`. Metric: median time to aha, and the share of visitors who reach it.
- [ ] **13. Speed is the product** (Google and Amazon: every 100 ms costs users). A budget: the real page is visible within 2.5 s on a throttled 4G phone, checked in CI. Row: `GROWTH-perf-budget`. Metric: phone time to the real page, per route.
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
`server/activationMetric.ts`, its aggregation tests and this packet. Exports are
`activationMetricExportSchema`, `activationMetricReportSchema`,
`activationCompletedWeek`, `buildActivationMetricReport`,
`createActivationMetricReporter` and `formatActivationMetricSummary`. The source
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

**Evidence gap retained:** current repository analytics emit optional Clarity
moment names, but supply no server-readable, consent-proven first-visit export or
Monday activation-delivery adapter. D-204/D-466 retain the existing provider
choice and prohibit a new client SDK without consent design. Auth/activity rows
and account creation dates are not substitutes for first visits or consent.
The injectable reader and formatter build/test the report up to that boundary;
production collection, a real baseline and scheduled Monday delivery remain
unimplemented/unverified. This row stays `todo`; sandbox proof does not tick
checklist item 12 or claim growth. No founder action or new spending is requested.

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

## Status

- GROWTH-activation-metric: checkpoint — Codex GPT-6 Cline1 · abbb — 2026-12-06 — [draft PR #2251](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2251), core `39c7b60c0`; 33 focused tests, typecheck, build and guards pass with executed sandbox report; missing consent-proven first-visit source and Monday delivery contract need scoped integration; full quality/exact CI/canonical acceptance unverified, row stays `todo`.
- Dec 3 2026: registered by a Claude Code session (D-447). New rows: `GROWTH-activation-metric`, `GROWTH-perf-budget` (agents) and `GROWTH-assistant-listings` (prepared by agents, submitted by the founder).
- JOURNEY-seeker-10: audit takeover — GPT-6.1 Sol · 0c45 — 2026-12-04 — [inspected runs and captures](../../design/goal-ui/captures/journey-seeker-10/PROOF.md); #2030/#2089 and UI/320/outcome gaps keep certification open; missing runner registered, remaining acceptance retained on a fresh carrier.
- QA-seeker-journey-live — Codex GPT-6 · 6756 — 2026-12-06 — documented bounded continuation after [47616712039](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47616712039) failed during setup before UI; [PR #2183](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2183) head `a999ae3` has [green CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47623927325), but a fresh canonical attempt, actual UI steps and cleanup proof remain unverified.
- JOURNEY-referrer-10: audit only — GPT-6.1 Sol · 0b50 — 2026-12-06 — [four-run evidence and retained captures](../../design/goal-ui/captures/journey-referrer-10/rerun-2026-12-06/PROOF.md): UI 43/44 fails Inbox slow-4G budget ([#2178](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2178)); navigation 14/14, referrer a11y 10/10 and privacy/ledger 45/45 pass with cleanup. Acceptance remains `todo` on `agent/queue/journey-referrer-10-acceptance`; real inbox/code, real referral outcome and the listed evidence gaps remain unverified. No 10/10 verdict or warm outreach.
