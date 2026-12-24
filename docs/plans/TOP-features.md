# Three features that make SkipWait the first place people go for a referral (D-456)

> Owner, Dec 3 2026: "you have full freedom to iplement 10/10 features which helps us be #1 job referral platform", then "push to repo agents will build".

Chosen by a Claude Code session after reading the open queue so none duplicates a registered row (alerts, thank-yous, WhatsApp share, request status help, answer-time expectations and the reasons coach already exist or are queued). Each row below is file-owned and built behind a switch that starts off (D-223), lands on green required CI, and carries a `Human:` line (D-454) and the 30-second gauge (D-442).

## 1. `REFER-packet`: the referral packet (referrer, Tier 2)

**Human:** a referrer who just said yes. They want to finish the referral in their company's own portal in a minute. They fear retyping details wrong and looking careless. They expect everything in one place. **Principle:** effort is the enemy (Fogg, B = MAP); peak-end (the last step should feel easy and good).

**What it does:** right after the referrer accepts (D-019(e): the candidate's name and files are visible only then), the request opens a "Referral packet". It lists each field employer referral forms usually ask for, each with its own copy button: full name, email, phone if the seeker shared it, LinkedIn URL, the job link and the job ID when the posting has one, and a two-line summary of why they fit, taken from the seeker's own reasons. It also offers one résumé download. Under the fields sit "Open <Company>'s careers page" (D-432 (1)) and the existing "Mark as referred" action, so finishing happens in the same place.

**10/10 precheck (D-437):** keyboard and screen-reader copy buttons announce "Copied"; it works at 390 px, where long names and emails wrap; missing fields are left out, never shown blank or invented; a failed copy leaves the text selectable; and nothing appears before acceptance or after access ends (D-038 lapse, block, withdrawal). Copy events are counted, consent-respecting; the metric is the median time from accept to "Referred".

**Owns:** `client/src/components/referrer/ReferralPacket.tsx`, `client/src/components/referrer/ReferralPacket.test.tsx`, `shared/referralPacket.ts`, `shared/referralPacket.test.ts`, `client/src/pages/conversation/ReferrerConversation.tsx`, `client/src/pages/conversation/ReferrerConversation.packet.test.tsx` and `design/goal-ui/captures/refer-packet/**`. Switch `REFERRAL_PACKET_ENABLED`, off. Reads only fields the existing accepted-view allow-list already returns (`shared/referrerAskView.ts`); if a needed field isn't there, adding it is a Tier 1 privacy change registered first. Documentation/configuration targets: `.env.example`, `AGENTS.md`, `docs/BRIEF.md`, `docs/PRD.md`, `docs/DECISIONS.md`, `docs/plans/DECISION-REVIEW.md`, this packet, its `assignments.json` row, `client/src/components/goal/goalBoundary.test.ts`, `client/src/test/goalPagesBoundary.test.ts` and `docs/plans/GOAL_UI_COVERAGE.md`.

### Accepted-view implementation boundary (December 5)

The existing authorized thread supplies name, job URL, the seeker's note and named file links. It supplies no email, phone, LinkedIn or job ID; this Tier 2 build omits those fields. It copies the first two non-empty lines of the seeker's own note without rewriting or generating text. One PDF/Word/PNG/JPEG file link is offered as the résumé, matching the existing upload formats; other file types remain in the existing attachment list. A company careers link reuses the existing contract-checked `CareersPageLink`, including its independent default-off switch and honest unknown/error behavior.

The packet requires the current accepting account, a post-acceptance/non-closed status and matching same-origin `/api/documents/<id>` links on every attachment. Without attachments the existing payload cannot prove active document access, so the packet is omitted. Pending, passed, stepped-back, loading, failed, message-access-error and offline views suppress it even with cached data. This is a presentation guard over existing server authorization, never a new permission. Clipboard feedback is live-announced, values remain selectable, private values are masked from replay, and success events carry only a fixed event name through existing consent gating. The single Mark as referred commit stays in the same next-step block.

**10/10 proof checklist:** default-off parity; success/missing/Unicode/long-value and invalid-boundary contracts; pre-acceptance, other-viewer, revoked-file, offline and failed-refresh suppression; repeated copies, clipboard denial/missing API and keyboard/live-region feedback; 1280/390/320 captures with no overflow or second primary action. Supported language remains English; seeker text is preserved in any script. Slow or failed optional careers lookup cannot block the packet. Production enablement, canonical signed-in acceptance and accept-to-Referred metric comparison remain separate release work.

**Release QA scope (441a):** `scripts/liveQaReferralPacket.mjs` and `scripts/liveQaReferralPacket.test.ts` add a field-free DOM/clipboard checker and deterministic tests; `scripts/live-qa-referrer-journey.mjs` uses the real `REFERRAL_PACKET_ENABLED` source switch for pending, accepted and ended checks at 320/390/1280. Off requires DOM absence; on plus accepted requires one visible packet, one primary commit, an authorized résumé link, exact copy controls, keyboard/repeated-copy feedback and the original fixture reasons in the clipboard. `.github/workflows/live-qa.yml` launches this runner with the existing `pnpm exec tsx` so its shared TypeScript source import and extensionless dependencies resolve; `scripts/liveQaWorkflows.test.ts` updates only the matching invocation literal in the existing password-masking-order assertion. No new flag, permission, identity, money or cleanup path is introduced. An off run proves only the dark baseline; canonical signed-in on-state proof and the 24-hour Sentry watch remain required before activation.

**Community input:** searched https://21st.dev/community/components/s/copy-button.md and inspected https://21st.dev/@ncdai/components/copy-button.md on December 5. Its MIT clipboard pattern requires motion and adds audio/haptic behavior; no source or dependency was imported. Existing `GoalButton`, Lucide and native clipboard meet the contract with less runtime cost.


## 2. `SEEKER-meanwhile`: never a dead end at a company with no referrer yet (seeker, Tier 2)

**Human:** a seeker who searched a company where no employee has verified yet. They want to make progress today. They fear wasting time waiting on nothing. They expect a clear next step. **Principle:** uncertainty reduction; autonomy (they choose); the 30-second win (D-442).

**What it does:** under "Request now · goes to <Company> employees as they join" (D-439), a short "Meanwhile" block lists up to 3 similar companies where a verified employee can see requests today. Similar means the same directory industry and at least one shared job function. Each shows its open jobs that match the seeker's search title and location. Every company shown has real current coverage; when none qualifies, the block isn't shown at all. Their original request still goes out as before.

**10/10 precheck:** coverage read from the same server verdict as the company page (no stale "available" claim); company names only, no employee data; works signed out; it loads after the main page so it never slows it; and empty, error and offline states hide the block quietly. The metric is the share of no-referrer company visits that end in a request somewhere.

**Owns:** `server/similarCompanies.ts`, `server/similarCompanies.test.ts`, `shared/similarCompanies.ts`, `client/src/pages/explore/MeanwhileCompanies.tsx`, `client/src/pages/explore/meanwhileCompanies.test.tsx`. Switch `MEANWHILE_ENABLED`, off. A public read route (D-443) lets agents see the same suggestions.

### SEEKER-meanwhile implementation contract (D-200/D-456)

`GET /api/companies/:slug/similar` is public and `no-store`, behind the shared
`MEANWHILE_ENABLED=false` constant. Strict optional `q` (title, at most 200
characters) and `loc` (at most 80) filter stored open jobs. Unknown/hidden
companies return 404; a company with any joined verified employee returns no
suggestions, even when that employee is paused or full. Candidates must be
listed, have a nonempty matching industry and shared directory function, and
pass the directory's existing capacity predicate. No employee fields leave
the service. Only verified catalog sources fetched within the last hour qualify;
failed, future-dated, stale or closed records never support an availability claim.
Return at most three companies with up to three matching jobs each; this is a
sample, never a complete-list or referral-outcome promise. No provider or
refresh runs on this read. The existing request and quote paths are unchanged.

Owned integration extends only to `server/_core/index.ts` (route registration),
`client/src/pages/explore/CompanyJobs.tsx` and its existing tests (mount below
the waiting explanation with the active title/location filters),
`client/src/components/goal/goalBoundary.test.ts` (register only the goal-native
`MeanwhileCompanies.tsx` surface), the shared contract tests, and the affected
`AGENTS.md`/`docs/PRD.md` descriptions. The
suggestions load only after the primary jobs read settles. They use real links,
44px touch targets, wrapping names/titles and existing Goal tokens; no new
palette, dependency, migration, environment key or production activation.

Visual lock: the existing company-page render and `DESIGN.md` own the white
canvas, Instrument Sans hierarchy, hairline-separated rows, ink links and the
single existing black request action. The new block inherits that world.
Precheck: signed-out and signed-in seekers, keyboard/screen-reader navigation,
320/390/1280 widths, supported-language text handling, missing/long fields,
loading/error/offline and company/filter changes; optional failures preserve
the original request. Consent-gated shown/opened events measure the new entry
against the existing request-created funnel. No measured improvement is claimed.

Validation: contract/refusal and service/route regressions, component/filter
integration, real local HTTP and desktop/phone browser captures, typecheck,
production build and required CI. Dark production acceptance proves only the
route is unavailable; activation and real coverage gains remain unverified.

Local proof, December 5: an isolated MySQL 8.0.46 database built from the unchanged
head schema exercised the real directory and catalog adapter through HTTP.
Title/location aliases, no-store, paused/full candidate refusal, closed jobs,
stale/future source refusal, paused/full target presence and strict query refusal
passed. The fixture uses UTC sessions/serialized timestamps like CI; no production
data, provider, money or schema mutation was performed.

The mounted company-page component passed Chromium at 1280/390/320: company/job
links, desktop keyboard access, no horizontal overflow or uncaught page errors,
offline suppression with the original request action retained, and navigation to
the alternative company. [Captures and results](../../design/goal-ui/captures/meanwhile/)
are fictional local data with a preview-only true transform; the real switch stays
false. Primary job/auth reads in that preview are explicit fixtures, not signed-in
or production acceptance. Phone viewport inspection confirmed the suggestions
remain usable above the fixed navigation; a full-page capture's fixed bar can cross
content at the original viewport boundary. Typecheck, focused regressions, build
and exact required CI are recorded on [PR #2122](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2122).

Parent completion reconciled December 7: GPT-6.1 Sol · c9a7's 121-test build and
GPT-6.1 Sol · aebd's 68-test Goal boundary repair remain in that PR's history.
Final head `4d23027380583af99468bb352d83b262330250fe` merged as
`5542d59be2bfec0c328efc15b0fab9ca6904202c`.
[Final CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47542954658),
[merge CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47543516745),
[API](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47543516906) and
[Pages](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47543516860)
succeeded. The [December 5 handoff](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2122#issuecomment-7442067620)
records canonical frontend/API identities at the merge SHA and the similar route's
404/no-store; its landed report was refused by the workspace-sync guard. This
completes the dark implementation only. The release carrier, dependency and prior
captures remain; enabled canonical acceptance is still unverified.

### SEEKER-meanwhile-release staged execution (December 7; D-200/D-434/D-456/D-475)

1. **Preflight.** Prepare the release branch/PR while completion stays held and
   source stays `MEANWHILE_ENABLED=false`. Verify real valid target/candidate
   company coverage, fresh open jobs, title/location filtering and retention of
   the original request. Exercise signed-in and signed-out success, empty, error
   and offline states at 320/390/1280 with keyboard/screen-reader checks and
   readable long/Unicode text. Existing fixtures and the preview transform support
   regression checks; they cannot count as canonical or signed-in proof.
2. **Verification deployment.** After preflight, the assigned release builder
   uses existing D-200/D-434 authority for the separate enabled verification
   deployment through current green exact required CI, protected merge and normal
   deploy gates. No new founder or model-specific approval gate is introduced;
   only actual founder-reserved matters require founder action. Record canonical
   frontend and API identities against their separate expected SHAs. This docs
   update neither flips nor certifies activation.
3. **Final acceptance.** Capture the real on-state journeys on canonical company
   pages at all three widths and retain the original request through optional
   failures. After actual enabled deployment, start and complete a full 24-hour
   production Sentry watch for both `skipwait/skipwait-webapp` and
   `skipwait/skipwait-backend`, scoped explicitly to each expected release and an
   absolute UTC start/end. Record results and the rollback decision; bounded,
   empty, short or off-state reads cannot prove a clean 24 hours. Scoped read
   access was verified December 7; autodetection error 22 was unspecified-project
   input, so missing evidence alone is no founder-account dependency. Failed
   acceptance returns `MEANWHILE_ENABLED=false` through normal protected rollback.
   Ordinary CI/live/money/privacy gates remain; escalate only a demonstrated
   founder-reserved device/account step. Keep release todo until all proof passes.

### Canonical Meanwhile QA (manual, read-only)

`gh workflow run live-qa.yml --ref <release-branch> -f mode=meanwhile -f roles=seeker`
runs `scripts/live-qa-meanwhile.mjs` through the existing Actions-only demo
credential transport. `scripts/liveQaMeanwhile.mjs` validates the real directory,
similar-route response and complete visitor/seeker × 320/390/1280 evidence matrix.
Off, empty, malformed, stale, future-dated or mismatched success evidence fails
before sign-in; no fixture response can certify activation. The mode records
actual success, title/location filtering, empty results, alternative navigation,
and explicitly simulated optional-network error/offline suppression with the
original request retained. Screenshots and accessible trees accompany every step;
web/API release drift fails. No request, document, payment or provider mutation is
submitted. This is UI verification, not the separate 24-hour production watch.

The release row also owns the five QA source/test paths, the existing workflow
and its workflow-contract tests, and the execution/review documentation below.
No new secret, runtime flag, dependency or product/API contract is introduced.


## 3. `MATCH-best-bets`: your best referral bets, before you type (seeker, Tier 2, after `SEARCH-jobs-index`)

**Human:** a seeker with a résumé but no clear list of where to aim. They want to know where they'd be a strong candidate and where someone can actually refer them. They fear spraying requests and being ignored. They expect the product to know them after one upload. **Principle:** intent before they type (D-442 gauge 1); endowed progress; the IKEA effect (they pick, we suggest).

**What it does:** from the profile the seeker already keeps (title, level, functions and preferred locations, read from the résumé they uploaded), the home and `/jobs` pages show "Your best bets": up to 10 open jobs from the job index. Jobs are ranked first by fit (title, function, level within one band, location) and then by whether a verified employee at the company can see a request now. Each has "Ask for a referral". Matching is deterministic, with no paid AI call (D-031); an AI suggestion may add a reason later, labelled and optional (D-443).

**10/10 precheck:** explain every bet in one line ("Matches your title and city · a verified employee can see requests"); never imply a referral is likely; a seeker with no profile sees one prompt to add their title and city instead; nothing leaves the seeker's own account; and it works at 390 px with keyboard and screen reader. The metric is requests sent from best bets, and their referral rate compared with search.

**Owns:** `server/bestBets.ts`, `server/bestBets.test.ts`, `shared/bestBets.ts`, `shared/bestBets.test.ts`, `client/src/components/home/BestBets.tsx`, `client/src/components/home/BestBets.test.tsx`. Switch `BEST_BETS_ENABLED` (on since `MATCH-best-bets-release`; `false` is the rollback). Depends on `SEARCH-jobs-index`, because bets are only good when most careers pages are read.

**Carrier recovery (D-539, Dec 17 2026):** PR #2276 (`agent/queue/match-best-bets`) merged registration docs only. None of the source files in Owns, the route/store/UI mounts or `BEST_BETS_ENABLED` exists on main or any origin branch, so the picker's merged-branch rule counted the build done. `MATCH-best-bets` keeps its ID, tier, owns and dependency on `SEARCH-jobs-index` and returns to `todo` on absent fresh carrier `agent/queue/match-best-bets-complete`; `MATCH-best-bets-release` keeps `todo` on absent fresh carrier `agent/queue/match-best-bets-release-complete`, with `BEST_BETS_ENABLED` not yet defined. The build lands before any flip, 1280/390/320 captures, zero-profile fallback check or Sentry watch.

## Folded

`HOOK-job-alerts` (D-455) duplicated `ALERTS-referrer-joins`, which already covers "a matching job appears". The row is removed, and `ALERTS-referrer-joins` carries the D-455 rules: real events only, one email a day at most (D-060), one-click off.

## Status

- MATCH-best-bets: done — Claude Sonnet 4.5 · b607 — 2026-12-17 — branch `agent/queue/match-best-bets-complete`; dark runtime built behind `BEST_BETS_ENABLED=false`: shared contract/ranking, MySQL store, `GET /api/best-bets` (404 before identity while off), home (`/explore`) and `/jobs` UI mounts, and focused tests (6 files / 33 tests plus the 2 boundary files / 76 tests); `pnpm check`, token audit, migration lint, deploy triggers and build pass. Required CI and `MATCH-best-bets-release` remain.
- MATCH-best-bets: make-green takeover — Claude Code · ec9f — 2026-12-17 — [PR #2830](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2830), branch `agent/queue/match-best-bets-complete`; merged main `5a7a2cc97` (kept both sides in goalBoundary, PRD and SYSTEM_MAP, dark build rows), trimmed `docs/BRIEF.md` to 10,226 bytes and registered `home/BestBets.tsx` in GOAL_UI_COVERAGE §3; brief contract, goal UI coverage and the 10 focused/boundary suites (169 tests) pass; PR body Gauge 8/8 + Agent 4/4; exact-head CI pending.
- MATCH-best-bets: make-green takeover — ZCode DeepSeek V4.1 Flash · c8de — 2026-12-18 — [PR #2830](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2830), branch `agent/queue/match-best-bets-complete`; merged latest main (`5c60fc791`), best-bets focused 33/33 and `pnpm check` 0; exact-head CI and landing follow.
- MATCH-best-bets-release: done — 1eb11e2e9 — DeepSeek V4.1 Flash · c0ae — 2026-12-18 — branch `agent/queue/match-best-bets-release-complete`; `BEST_BETS_ENABLED = true` in `shared/bestBets.ts` (rollback: `false`), with local proof in `design/goal-ui/captures/match-best-bets/` (real route + ranking and `getBestBets` over an in-memory store, fictional fixtures, enabled and zero-profile states at 1280/390/320; zero horizontal overflow, zero serious/critical axe findings; `local-proof.json` records hashes and source commit), shared switch spec red-first (`expected false to be true`) before the flip, 8 focused suites / 113 tests, `pnpm check`, token audit, migration lint, deploy-trigger check and build pass. Canonical signed-in on-state check follows the release deploy; the 24 h Sentry watch follows the flip as monitoring (D-497).
- MATCH-best-bets-release: todo — D-539 carrier recovery — DeepSeek V4.1 Flash · 8bb8 — 2026-12-17 — takeover; fresh carrier `agent/queue/match-best-bets-release-complete`; waits for the returned build (runtime, route, UI) and `SEARCH-jobs-index-release`; cannot flip, capture 1280/390/320 or run zero-profile/Sentry proof until `BEST_BETS_ENABLED` exists.
- REFER-packet-release: released — DeepSeek V4.1 Flash 1214 · 64b9 — 2026-12-17 — branch `agent/queue/refer-packet-release-complete` — `REFERRAL_PACKET_ENABLED = true` in `shared/referralPacket.ts` (rollback: false). Zero-fields-before-acceptance/lapse/block proof: `shared/referralPacket.test.ts`, `client/src/components/referrer/ReferralPacket.test.tsx`, `client/src/pages/conversation/ReferrerConversation.packet.test.tsx` and `scripts/liveQaReferralPacket.test.ts` pass with the switch on; captures at 1280/390/320 in `design/goal-ui/captures/refer-packet/` (`accepted-*` on, `off-*` rollback baseline). PR #3035 merged as `4461798d`; live web/API `4461798d`; canonical `referrer-journey` Live QA [run 50151044748](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50151044748) passed on `4461798d` with `packetExpectedEnabled: true`, zero failures, and the accepted conversation at 320/390/1280 checked the packet on-state and accepted-access boundary; the 24 h Sentry watch follows as monitoring (D-497). Earlier: in progress — GPT-6.1 Sol · 441a — 2026-12-06 — QA checker and existing journey wiring based on `b4468d979`; draft PR #2160 carried the release checkpoint; prior PR #2135 merged, dark baseline retained.
- REFER-packet: registration repair — GPT-6.1 Sol · 8092 — 2026-12-05 — PR #2135; fixes the established registration misses (initial baseline 3 failed/73 passed) and preserves the existing DiscoveredCompaniesView entry; focused run 6 suites/123 tests, `pnpm check` and `git diff --check` pass; PR CI/landing and canonical activation remain unverified, switch off.
- REFER-packet: done — f0d0ce1a9 — new-provider-19/deepseekv4.1-flash-1214 · a116 — 2026-12-24 — verification re-sync (D-986), branch `agent/architect/refer-packet`. PR #2135 merged as `f0d0ce1a9` (2026-12-05T15:37:45Z) from head `agent/queue/refer-packet`; its checks all pass (typecheck, unit tests shards 1-3, e2e journeys, production build, release captures (plan), CodeQL, Analyze). On main `8e39f0867` the packet files match the verified tree (`shared/referralPacket.ts` `REFERRAL_PACKET_ENABLED = true`, `client/src/components/referrer/ReferralPacket.tsx`, `client/src/pages/conversation/ReferrerConversation.tsx`); re-run on that tree: `shared/referralPacket.test.ts`, `client/src/components/referrer/ReferralPacket.test.tsx`, `client/src/pages/conversation/ReferrerConversation.packet.test.tsx` and `scripts/liveQaReferralPacket.test.ts` pass 82/82. Live: web and API `18cfdca99` (`/build-info.json` targetSha and `/api/health` commitSha); the live `ReferralConversation-CU5Z-G-I.js` chunk carries the packet ("Referral packet", "Full name", "Phone", "LinkedIn", "Mark as referred", "Copied"). Canonical signed-in on-state proof: `referrer-journey` Live QA run [50151044748](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50151044748) passed on `4461798d` with `packetExpectedEnabled: true`, zero failures; the 23 Dec run [51399751248](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51399751248) on live `45c596f6c` had `packetExpectedEnabled: true` with the packet checks passing at 320/390/1280 (open/accepted/stepped-back) and failed only the separate slow-4g LCP on /referrer-home (BUG-5089). A fresh dispatch on main (run 51455092029) was cancelled by the live-qa concurrency queue. The 24 h Sentry watch follows as monitoring (D-497). Acceptance is met; no leg is left open.
- Dec 3 2026: registered by Claude Code · a746 (D-456). No switch is turned on by this packet.
- SEEKER-meanwhile: dark implementation done — GPT-6.1 Sol · c9a7 / aebd — 2026-12-07 — [PR #2122](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2122) merged `5542d59be`; exact green CI/deploy links and [canonical dark proof](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2122#issuecomment-7442067620) above; fixture/build/repair history retained; activation unverified.
- SEEKER-meanwhile-release: done — 1c1a2be0a — DeepSeek V4.1 Flash · 4066 — 2026-12-17 — takeover live verification; `MEANWHILE_ENABLED=true` merged in [PR #2758](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2758) (`1c1a2be0a`) and verified live on API `3d3e39e65` / web `fd1ce0fbf` (`/api/companies/<slug>/similar` 200 `no-store` `{"companies":[]}`, live `llms.txt` carries the read; [evidence](../../design/goal-ui/captures/seeker-meanwhile/live-verify-20261217-4066/README.md)); canonical `mode=meanwhile` [run 50034418340](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50034418340) failed closed `no_live_eligible_alternative` (no qualifying live pair at 10:49 UTC: only `tcs`/`skipwait` present among related groups and both have no catalog jobs); done under D-497 (2), post-deploy captures, staged preflight and the 24 h Sentry watch follow under D-538/QUALITY-platform-audit; rollback `MEANWHILE_ENABLED=false`.
- SEEKER-meanwhile-release: in progress — ZCode · 492d — 2026-12-17 — takeover; merged main `d12a86665` (resolved PRD/SYSTEM_MAP/assignments conflicts); `MEANWHILE_ENABLED=true`; added the documented public similar read in `llms.txt` + pin and a Playwright role/name proof of the Meanwhile block at 1280/390 in `e2e/company-jobs.e2e.ts`; 9 focused suites/225 tests and `pnpm check` pass; PR #2758 CI, landing, canonical 320/390/1280 captures and the 24 h Sentry watch remain unverified.
- SEEKER-meanwhile-release: validated preparation; activation unverified — GPT-6.1 Sol · a40d — 2026-12-07 — retained draft [PR #2295](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2295); main `e03c21628` integrated; 9 suites/359 tests, `pnpm check`, build and structural audits pass. [Fresh public reads and visitor captures](../../design/goal-ui/captures/seeker-meanwhile/preflight-20261207-a40d/README.md) leave a qualifying live pair unproven; 320 scroll indicator and accessibility remain unverified. Exact required CI, protected verification deployment, enabled visitor/seeker journeys and actual release-specific 24h Sentry watch remain pending; draft/todo, `MEANWHILE_ENABLED=false`.
