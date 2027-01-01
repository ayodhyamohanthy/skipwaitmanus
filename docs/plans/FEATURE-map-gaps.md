# FEATURE-map-gaps: what the owner's three-sided feature map still needs (D-556)

On Dec 17 2026 the owner shared a feature map. It lists the five things earlier referral platforms missed (verification, outcomes, matching, referrer experience, employer integration), with seeker, referrer and employer features and a build order. His direction: "yes push whats recommended but not built yet".

Already live or queued, and not repeated here:
- verification (D-030, D-494, the continuity chain);
- status and outcomes (`OUTCOME-tracking`, P1);
- My radar (`RADAR-seeker-home`, P1), warm-first routing and the fit packet (P1);
- My referral record and verified work history (P1);
- the ATS receipt proof (live) and ATS submit design (P2);
- the honest vouch;
- the referrer capacity setting (live), which already routes more requests to referrers who ask for more.

## New rows

### PITCH-card (Tier 2, P1)

A reusable "referral-ready" pitch card per target role: skills, current company, target roles, location, notice period and the 3-part factual brief from `PITCH-*`. It is what a referrer forwards. The seeker owns and edits it, it fills the request form, and it never invents anything (D-086). The `PITCH-contracts`, `PITCH-ui` and `PITCH-release` rows are raised to P1. Depends on `PITCH-contracts`.

### REFER-portal-kit (Tier 2, P1)

For the employer's own referral form, one copy-ready block per field: candidate name, email, resume link, role link and the "how do you know them" answer taken from the honest vouch level. The referral is then tracked on SkipWait (the ATS receipt proof and "Referred"). This rides the internal programme rather than replacing it (D-553). Nothing is submitted for the referrer.

### OUTCOME-referrer-notify (Tier 2, P1)

When the seeker reports an interview, offer or hire on a referral, the referrer gets one private notification, for example "Your referral got an interview on 12 Dec". It is sent only with the seeker's consent, at most one notification per event, through the existing email and push consent (D-060). Depends on `OUTCOME-tracking`.

**Built (18 Dec 2026):** `shared/outcomeReferrerNotify.ts` + `server/outcomeReferrerNotify.ts` expose the strict contracts, `decideOutcomeReferrerNotification`, `notifyOutcomeReferrer({ reportId })` and `reconcileOutcomeReferrerNotifications({ limit? })`. Consent comes only from the stored seeker report (`shareWithPartner`); only its latest revision can notify; current eligibility is rechecked under the request lock; the event key makes the notice once per event. The in-app `outcome_update` notice and the email carry no seeker identity; email respects the existing referrer email preference (`notifyNewAsk`), the D-060 one-per-referrer-per-UTC-day cap, and an injected/failed send never loses the durable notice. Push consent is evaluated through the existing push recipient gate and cap but no push event is queued (a new `webPushEvents.kind` needs a migration outside this row). **Wiring** the outcome write path, the route and a scheduled reconcile is queued as `OUTCOME-referrer-notify-wire`.

### REFER-handoff (Tier 2, P2)

A referrer can pass a request to a verified colleague at the same company who knows that team better, with a one-line note. The request keeps its lifecycle and money rules (D-038, D-147), and the colleague decides freely.

**D-577 unblock ruling — owns widened for the mount (December 18, 2026).** `REFER-handoff` was built and tested on `agent/queue/refer-handoff`
(shared contracts, route/store with cross-user/privacy tests, and the `Handoff.tsx` panel; `3e980eb61`, blocked report `96a4137d5`) but
could not land: mounting the panel needs `client/src/components/referrer/ClaimedReview.tsx` and its test, registering the route needs
`server/_core/index.ts` and `POST /api/referrer/handoff` in `REFERRER_ACTION_ROUTES` (`server/referrerSessionGate.ts` and its pin test),
and the D-528 ten-gate refuses a `client/` surface scored honestly below 8/8 while it is unmounted.

Ruling (D-577): `REFER-handoff` owns the whole mount and wiring slice — the existing owns stay and gain
`server/_core/index.ts`, `server/referrerSessionGate.ts`, `server/referrerSessionGate.test.ts`,
`client/src/components/referrer/ClaimedReview.tsx`, `client/src/components/referrer/claimedReview.test.tsx`,
`client/src/components/goal/goalBoundary.test.ts`, `client/src/components/referrer-review/handoff.test.tsx`,
`docs/plans/GOAL_UI_COVERAGE.md`, `docs/SYSTEM_MAP.md` and `design/goal-ui/captures/refer-handoff/**`. The row mounts `Handoff`
in the held-request review surface, registers and gates the route, captures 1280/390 states, runs the sandbox journey, records the
10/10 Gauge/Agent evidence, and flips `REFER_HANDOFF_ENABLED` only after its own proof (`false` is the rollback). The branch-only
`REFER-handoff-wire` carrier is closed as carried here and is not added to main. No price, plan, money, refund, login, identity,
privacy or legal-text change; D-038/D-147 lifecycle and credit rules stay; the colleague decides freely.

**Mounted and switched on (18 Dec 2026, D-577):** `registerReferHandoffRoutes` is registered in `server/_core/index.ts`,
`POST /api/referrer/handoff` is listed in `REFERRER_ACTION_ROUTES` so the referrer session gate guards it, and `Handoff` is
mounted in `client/src/components/referrer/ClaimedReview.tsx` (trigger "Hand off to a colleague", one-line form, honest
confirmation that disables the old holder's decision buttons, plain refusal). `REFER_HANDOFF_ENABLED` is `true` in
`shared/referHandoff.ts`; `false` is the one-line rollback that hides the panel and answers the route 404. Captures 1280/390 and
`capture.mjs`/`PROOF.md` are in `design/goal-ui/captures/refer-handoff/` (zero overflow, zero page errors). Focused tests:
`shared/referHandoff.test.ts`, `server/referHandoffRoutes.test.ts`, `server/referrerSessionGate.test.ts`,
`client/src/components/referrer/claimedReview.test.tsx`, `client/src/components/referrer-review/handoff.test.tsx`, goal boundary
and coverage. The live D-393 sandbox journey and canonical exact-release check follow the deployed merge (D-547).

### COMPANY-reply-signal (Tier 2, P2)

On a company page, a company-level signal such as "Insiders here usually reply within N days". It is banded, dated and shown only at 3 or more decisions (D-086 floor). It never names or ranks a referrer.

### REFERRAL-proof-link (Tier 1, P2)

An employer-checkable proof that an external referral is real: verified employee at the company, the timestamp and the role. It is created only with the referrer's and the seeker's consent, and it shows no personal data beyond what both agreed to. This is the base of the "Is this person really at X?" check (docs/VISION.md).

**D-569 ruling (owns widened):** two-sided consent and immediate revocation use a durable `referralProofLinks` row: the accepted or referred request, company, role, both canonical persons, both consent records, created, expiry and revoked timestamps. Only the SHA-256 hash of the random link token is stored. Every public read re-checks the row and current eligibility; either side's revocation takes effect on the next read. Only what both agreed is shown (company, role, verified-employee marker, timestamp; never names, emails or outcomes). Token routes answer `private, no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow, noarchive`; the token is scrubbed from telemetry; erasure removes or revokes the rows; the guarded additive migration (next free number against main and open reservations; main is at 0166 and PR #3014 holds 0167) is verified apply-twice. Owns added: `drizzle/schema.ts`, `drizzle/deploy/*_referral_proof_links.sql`, `e2e/referral-proof-links-migration.e2e.ts`, `server/schemaReconcile.ts`, `server/privacyErasureSteps.ts`, `server/privacyErasureSteps.test.ts`, `shared/telemetryScrub.ts`, `shared/telemetryScrub.test.ts`, `docs/SYSTEM_MAP.md`.

### EMPLOYER-program-design (Tier 2, P3, design)

A design packet for employer referral-programme management: eligible roles, bonus rules, approval flow, analytics (source quality, time to hire) and any leaderboard the employer runs for its own staff. Pricing and agreements stay with the owner (D-219 (7), D-434 (3)). No code.

## Changed from the map, and why

| From the map | Instead |
|---|---|
| Per-referrer response time and interview rate shown to seekers. This ranks named employees, breaks referrer privacy and D-176, and turns unpaid help into a scorecard. | `COMPANY-reply-signal` (company level, banded) and each referrer's private record (D-552). |
| "Fast responders rank higher, slow ones drop". This pressures unpaid helpers (D-454) and drives away supply. | The existing capacity setting: referrers who ask for more get more. |
| Public badges and leaderboards (D-176, referrer privacy). | The referrer chooses to share their record and verified history by link (D-553). Employer-run leaderboards for their own staff belong in `EMPLOYER-program-design`. |

## The giving record as the sticky asset (D-557, amends D-556 (2)(c))

The referrer's giving record is the asset SkipWait is built around: private in My referral record and portable across employers. With `GIVING-card` (P1) the referrer can choose to make it public: "Referred 30 · 12 interviews · 5 hired". It is opt-in and can be turned off at any time, it shows on the referrer's own link, as a LinkedIn line and beside their name for seekers at their company, and each count says whether it is verified or reported. Nothing is ranked or sorted by hire rate, and a referrer who has not opted in is never shown.

Owns:
- `shared/givingCard.ts` and its test
- `server/givingCardRoutes.ts` and its test
- `client/src/components/giving-card/**`
- `server/_core/index.ts` (mount only)

## The outcome graph is the moat (D-558)

Verification plus the outcome graph (verified referrer, referral, interview, offer, hire) is the business; the marketplace is its surface. Outcomes stay private and consented, and a link in the chain is marked verified only with proof (work email, ATS receipt, or reports from both sides).

### OUTCOME-capture (Tier 2, P1)

After "Referred", the seeker and the referrer each get a timed, consented, one-tap "any news?" prompt (for example at 14, 30 and 60 days). It follows the D-060 caps and existing preferences, stops at the first outcome, and is idempotent and reconciled.

Owns:
- `server/outcomeCapture.ts` and its test
- `shared/outcomeCapture.ts`
- `client/src/components/outcome-capture/**`

It depends on `OUTCOME-tracking`.

`REFERRAL-proof-link` moves from P2 to P1.

## Status

- OUTCOME-capture: built — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-18 — branch `agent/queue/outcome-capture` — `shared/outcomeCapture.ts` (14/30/60-day schedule, stop at the first reported outcome, no-news continues, D-060 one prompt per person per UTC day, durable event key, honest seeker/referrer copy, private one-tap answer write) + `server/outcomeCapture.ts` (sweep over referred requests with injectable deps, idempotent notification claim, one transactional email with the direct link, failure counts) + `client/src/components/outcome-capture/OutcomeCapturePrompt.tsx` (one-tap prompt over the existing outcome API, loading/offline/error/conflict/step-up states, sharing off). Tests: `server/outcomeCapture.test.ts` (11) and `outcomeCapture.test.tsx` (6). Wiring done by `OUTCOME-capture-wire` (D-985): `outcome-capture-sweep` registered in the scheduled job registry and the prompt mounted in both conversations; live `GET /api/health/jobs` names `outcome-capture-sweep` (`overdue: false`, 42 jobs) and the 1280x900/390x844 captures for the seeker and referrer are in `design/goal-ui/captures/outcome-capture-wire/` from `e2e/outcome-capture-wire.e2e.ts` (D-60000000000000000000000, done).
- GIVING-card: done — DeepSeek V4.1 Flash 1214 Uncensored (BitLLM) · eee8 — 2026-12-18 — branch agent/queue/giving-card (`469dfa090`): strict contract + counts, owner/public routes, 0169 opt-in columns, goal-native card/settings/link/conversation mounts; captures 1280/390 in `design/goal-ui/captures/giving-card/`; required CI and live check follow merge (D-547). Make-green takeover — Claude Code · db76 — 2026-12-18: CI failed only the ten-gate (Gauge line without an evidence link, no Agent line), now in the PR body; the new public reads `/api/giving-card/link/:linkCode` and `/vanity/:companySlug/:vanityAlias` carried the private link code and vanity alias to Sentry unscrubbed (FND-4), so `shared/telemetryScrub.ts` scrubs both and the completeness test now scans `server/givingCardRoutes.ts`.
- PITCH-card: built — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 2ba1 — 2026-12-18 — branch `agent/queue/pitch-card` — `shared/pitchCard.ts` + tests (strict card contract: target role, skills, current company, target roles, location, notice period and the required 3-slot factual brief composed from the seeker's own words through PITCH-contracts with no invented fallback; versioned device store codec; request-form reasons clipped to 140), `server/pitchCardRoutes.ts` + tests (`GET /api/pitch-card`, session-gated, private no-store, returns only the caller's own real profile facts with honest empties), `client/src/components/pitch-card/` + tests (editor beside Why me in `Ask.tsx` and `AskDrawer.tsx`: prefill from real profile facts without overwriting edits, save one card per target role on the device, Use in this request, Copy card, Remove, loading/error/offline states), goal boundary and coverage catalogue rows registered; local captures at 1280/390/320 (0 overflow, 0 serious axe) in `design/goal-ui/captures/pitch-card/`; required CI and the live check remain pending.
- REFER-handoff: done — 418391ff0 — DeepSeek V4.1 · fc02 — 2026-12-18 — branch agent/queue/refer-handoff (PR #3267) — D-577 mount: `registerReferHandoffRoutes` registered in `server/_core/index.ts`, `POST /api/referrer/handoff` in `REFERRER_ACTION_ROUTES` (session-gate pin), `Handoff` mounted in `ClaimedReview.tsx` behind `REFER_HANDOFF_ENABLED=true` (false rollback); 148 focused tests pass (shared 15, server route/store 27, session gate 77, claimed review 14, panel 8, goal boundary and coverage); 1280/390 captures + `PROOF.md` in `design/goal-ui/captures/refer-handoff/` (8/8 states, 0 overflow, 0 errors); sandbox journey and exact-release live check follow the deployed merge (D-547).
- EMPLOYER-program-design: done — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-18 — branch `agent/queue/employer-program-design` — design packet `docs/plans/EMPLOYER-program.md`: eligible roles, employer-owned bonus rules, programme approval flow, aggregate-only analytics at the k=3 floor and an opt-in private leaderboard for the employer's own staff; no code, no price, agreement or legal change; pricing, agreements and legal text stay with the owner.
- REFER-portal-kit: built, PR open — Claude Code · db76 (took over from DeepSeek v4.1 Flash · d567) — 2026-12-18 — branch agent/queue/refer-portal-kit. `shared/portalKit.ts` orders the accepted packet the way referral forms ask and builds one paste-ready block; `PortalKit.tsx` adds "Copy all details" and the honest email line inside the referral packet; tracking stays the existing "Mark as referred" and ATS receipt proof. Captures: `design/goal-ui/captures/portal-kit/`. Live check after deploy (D-547).
- REFERRAL-proof-link: built — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 9aee — 2026-12-18 — branch `agent/queue/referral-proof-link` — `shared/referralProof.ts` (strict contracts, 90-day lifetime, safe public labels, stored-row lifecycle), `server/referralProofStore.ts` (HMAC-derived token never stored, SHA-256 hash only, two-sided consent, immediate revoke by either side, full eligibility re-check on every read and action: current acceptance epoch + referred proof, suspended/review accounts, blocks across all aliases, sandbox exclusion, listed company with verified work email), `server/referralProofRoutes.ts` (signed-in list/create/consent/revoke and public `GET /api/referral-proofs/:token`; trusted JSON POSTs, token headers, 60/min IP rail, token URL redaction), `client/src/pages/goal/referral-proof/` (`/referral-proof` participant page and `/proof/:token` public page with loading/empty/error/offline states), migration `0170_referral_proof_links.sql` + drizzle schema + schemaReconcile + privacy erasure + telemetry scrub + middleware route/header entries. Proof: `shared/referralProof.test.ts` (9), `server/referralProofStore.test.ts` (15), `server/referralProofRoutes.test.ts` (12), `client/src/pages/goal/referral-proof/referralProof.test.tsx` (7), telemetry and erasure additions (45 pass), real-MySQL 8 `e2e/referral-proof-links-migration.e2e.ts` (2, apply-twice + 19 refused rows), `pnpm check`, design-token audit, migration lint, deploy-trigger check, route coverage (14) and goal boundary (79) pass; 1280/390 built-page captures, required CI, landing and live release acceptance remain unverified.
- OUTCOME-referrer-notify: done — 9745e8eff — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0105 — 2026-12-18 — `shared/outcomeReferrerNotify.ts` and `server/outcomeReferrerNotify.ts`: strict report/copy/decision contracts; one stable event key per referral acceptance epoch and outcome value (`outcome-update:<requestId>:<acceptEventId>:<value>`); consent read only from the stored seeker report (`shareWithPartner`), its latest revision only, current outcome eligibility rechecked under the request lock; one in-app `outcome_update` referral notice with no seeker data ("Your referral got an interview on 12 Dec."); one email per referrer per UTC day under the existing referrer email preference (`notifyNewAsk`) and D-060 cap; push consent reported from the existing push recipient gate/cap without inventing a push event kind; replay-safe insert and bounded `reconcile()`; 18 focused tests. Wiring into the outcome write path, the route and a reconcile job is the queued follow-up `OUTCOME-referrer-notify-wire` (its files are outside this row's owns).
- OUTCOME-referrer-notify-wire: done — 3975a0713 — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-18 — `server/referralOutcomeStore.ts` calls `notifyOutcomeReferrer({ reportId })` fire-and-forget after the write transaction commits for a new shared seeker interview/offer/hired report (private, non-outcome, referrer, replay and failed writes send nothing; notifier failures are captured); hourly bounded `outcome-referrer-notify-reconcile` job (limit 100) registered before `open-referrals-sweep` in `server/scheduledJobRegistry.ts` and `shared/scheduledJobs.ts`. Focused tests 249 across 18 files and real-MySQL outcome e2e 6/6 pass; live sandbox-pair e2e remains unverified.
- COMPANY-reply-signal: done — Claude Code · da3b — 2026-12-18 — branch `agent/queue/company-reply-signal` (`8af73ce00`): `shared/companyReplySignal.ts` (strict Zod `insufficient` | `shown` with `band`, `decisions` and UTC `asOf`; D-086 floor of 3 decisions in the last 90 days; coarse day bands 1, 3, 7, 14, 30, 60, 90 or "longer"; median only; no referrer, name, rank or exact duration) + `server/companyReplySignal.ts` (`loadCompanyReplySignal`: earliest approve or pass per request at the company's owned domains, earliest over the whole event history before the 90-day window judges it; `GET /api/companies/:slug/reply-signal`: 404 off, 400 bad slug, 404 unknown company, sanitised 503) + `client/src/pages/explore/CompanyReplySignal.tsx` (one quiet section under the company facts; loading, insufficient, malformed, failing and offline reads render nothing; the page's next step never waits on it) mounted on `ExploreCompany`; 29 focused tests (shared 11, server 13, component 5), `client/src/pages/explore.test.tsx` reads and `llms.txt` updated. Required CI and the live check follow merge (D-547).
