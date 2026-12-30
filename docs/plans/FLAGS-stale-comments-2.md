# FLAGS-stale-comments-2: 27 files still tell readers released switches are off

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-110000.md) · `agent/queue/flags-stale-comments-2` · no dependencies. Implementation needs a separate assignment.

**Human:** A session or the owner reading the source of a released final-version feature is told it is dark — "behind X (off)", "the switch is off on main", "ships false", "stays false", "dark until …", "starts OFF" — while `wrangler.jsonc`, `.github/workflows/deploy-pages.yml` and the `shared/` constants resolve the switch on. Two files contradict a constant or release note in the same file.

## Evidence (30 Dec 2026, origin/main `792c239e16`; code, config, rows and open pull requests read)

- **No dark switch — the recount.** On main `792c239e16` (341 commits after §5.29's `e9905f70c7`) every `= false` constant, every `wrangler.jsonc` `"false"` var, every `deploy-pages.yml` `"false"` build env, every `*_ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration and every client `VITE_*` flag still has a finishing row or a recorded deliberate-off decision. Off in production: `ENABLE_ADMIN_BOOTSTRAP` (`wrangler.jsonc:87`, by design); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:111`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; the server flag is on). Off code constants: `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`, `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). Deliberate-off list unchanged.
- **No switch value changed in the range.** A diff of `wrangler.jsonc`, `.env.example`, `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/clientRouteFlags.ts`, `shared/runtimeFlag.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts` and `client/index.html` over `e9905f70c7..792c239e16` carries two changes: `deploy-pages.yml` (+13 lines, the `DEPLOY-asset-previous-build` "Record the deployment this one replaces" step, no env switch) and `client/index.html` (+10/-3, the `MOBILE-system-dark-mode` pre-paint script reading `prefers-color-scheme` when no stored `sw-theme`, D-70000; no `%VITE_*%` change). No new `= false` constant, `runtimeFlag` declaration, `VITE_*` flag or `wrangler.jsonc` var was added.
- **28 stale comment sites across 27 files (the previous sweep FLAGS-stale-comments/D-22000, `done` 29 Dec, corrected 20 other sites in 17 other files):**
  - `server/chargebeeRoutes.ts:76` — "behind BANDED_SALES_ENABLED (off)" — `wrangler.jsonc:106` `"true"` (BANDED-release, row 0399 done).
  - `server/referrerPersonalLogin.ts:28` — "behind REFERRER_CONTINUITY_ENABLED (off)" — `wrangler.jsonc:118` `"true"`, `deploy-pages.yml:192` `VITE_REFERRER_CONTINUITY_ENABLED: "true"`.
  - `server/_core/workosSession.ts:112` — "(the routes row registers it; REFERRER_CONTINUITY_ENABLED is off)" — same switch on.
  - `server/referrerSearch.ts:1` — "referrer candidate search behind REFERRER_SEARCH_ENABLED (off)" — `shared/clientRouteFlags.ts:11` `true` (RSEARCH-release, row 0897 done).
  - `server/referralCirclesRoutes.ts:95` — "Production gate for the shared switch (REFERRAL_CIRCLES_ENABLED=false)" — `shared/clientRouteFlags.ts:7` `true` (CIRCLE-release, row 0921 done).
  - `server/requestShareRoutes.ts:84` — "Production gate for the shared switch (REQUEST_SHARING_ENABLED=false)" — `shared/requestSharing.ts:4` `true`.
  - `server/languageFunnel.ts:11` — "The switch starts off (LANGUAGE_CAPTURE_ENABLED = false); while it is off the route answers 404" — `shared/languages.ts:30` `true` (D-093-language, row 0719 done).
  - `server/openToReferralsReferrerService.ts:2` — "It is dark until OPEN-release flips OPEN_TO_REFERRALS_ENABLED" — `OPEN-release` row 0297 `done`, `shared/openToReferrals.ts:9` `true`.
  - `client/src/components/referrer-home/OpenCandidates.tsx:2` — "Mounted only while OPEN_TO_REFERRALS_ENABLED is on (the switch is off on main, so nothing renders or fetches)" — `OPEN_TO_REFERRALS_ENABLED` `true` (`shared/openToReferrals.ts:9`).
  - `client/src/components/requests/InterestedInYou.tsx:2` — "Default-off (OPEN_TO_REFERRALS_ENABLED)" — same switch `true`.
  - `client/src/components/requests/OpenToReferralsPrompt.tsx:5` — "The switch ships off: no fetch, no UI." — same switch `true`.
  - `server/privacyErasure.ts:8` — "ERASURE_COMPLETION_ENABLED stays false in shared/privacyErasure.ts." — the `runtimeFlag` default is false while the deployed Worker resolves it on: `wrangler.jsonc:114` `"true"` (`shared/privacyErasure.ts:14-16` explains the override).
  - `server/noShowGate.ts:5` — "so it stays dark until it has" — `wrangler.jsonc:147` `NO_SHOW_BAN_ENABLED: "true"`.
  - `server/_core/index.ts:429` — "one encrypted alert destination per person behind the dark switches" — `shared/alertChannels.ts:11` `ALERTS_CHANNELS_ENABLED = true` (ALERTS-channels-release `done`; `WHATSAPP_ALERTS_ENABLED` stays false under `ALERTS-whatsapp-release`).
  - `server/askInvites.ts:6` — "Behind `BYOR_LINK_ENABLED` (off, D-097)" — `wrangler.jsonc:122` `"true"`, `deploy-pages.yml:162` `VITE_BYOR_LINK: "true"` (BYOR-release, row 0231 done).
  - `server/impactCardRoutes.ts:2` — "Behind SHARE_IMPACT_CARD_ENABLED, off." — `wrangler.jsonc:123` `"true"` (SHARE-impact-card-release done).
  - `server/agentPaymentGrants.ts:6` — "AGENT_PAYMENT_GRANTS_ENABLED stays false until AGENT-PAY-release proves it on the sandbox" — `wrangler.jsonc:115` `"true"`.
  - `shared/jobCatalog.ts:3` — "The catalog ships behind a switch and starts OFF (D-097: a cut ships off until QA turns it on)" — `:11` `JOB_CATALOG_ENABLED = true` (D-174-job-catalog done).
  - `shared/warmSources.ts:8` — "off until WARM-sources-release proves the zero-network-leak journey" — `:9` `WARM_SOURCES_ENABLED = true` (WARM-sources-release row 0161 done).
  - `shared/poolNudges.ts:3` — "every part ships behind this switch, which stays off until QA verifies it" — `:11` `POOL_NUDGES_ENABLED = true`; `:10` records "D-421 (owner, Nov 30 2026): released".
  - `client/src/components/requests/AtsProofBadge.tsx:2` — "While ATS_RECEIPT_PROOF_ENABLED is false (until ATS-CONFIRM-release) this renders nothing" — `shared/atsReferralProof.ts:7` `ATS_RECEIPT_PROOF_ENABLED = true` (ATS-CONFIRM-release row 0911 done).
  - `client/src/App.tsx:105` — "dark until REFERRAL_DRIVES_ENABLED." — `shared/clientRouteFlags.ts:9` `REFERRAL_DRIVES_ENABLED = true`.
  - `client/src/pages/explore/jobLinkPrefill.ts:1` — "behind a code switch that ships false" — `:14` `JOB_LINK_PREFILL_ENABLED = true`.
  - `client/src/pages/explore/useAskComposer.tsx:718` — "the switch ships false, so this makes no request and changes no check until the release row flips it" — same `JOB_LINK_PREFILL_ENABLED` `true`.
  - `client/src/lib/shareFlags.ts:1` — "the referrer impact card ships off" — `deploy-pages.yml:164` `VITE_SHARE_IMPACT_CARD: "true"`, `wrangler.jsonc:123` `SHARE_IMPACT_CARD_ENABLED: "true"`.
  - `client/src/lib/shareFlags.ts:5` — "the seeker win card ships off" — `deploy-pages.yml:172` `VITE_SHARE_WIN_CARD: "true"`.
  - `client/src/lib/flags.ts:1` — "Build-time client flags (D-097). Each ships off; the matching server flag must also be on." — the three flags below it are on: `deploy-pages.yml:162` `VITE_BYOR_LINK`, `:168` `VITE_BONUS_PAGES`, `:174` `VITE_COMPANY_RESPONSE_SIGNAL` all `"true"`.
  - `client/src/lib/oneTap.ts:1` — "One-tap flags (D-095, D-097): each slice ships off until QA verifies it." — `deploy-pages.yml:170` `VITE_ONE_TAP_PAY_SIGNIN: "true"` (AUTH-one-tap-pay-release done).
- **Why it matters (D-153, D-068, D-12100, D-22000).** `OpenCandidates.tsx:2-3` tells a reader the Open-to-referrals section renders nothing on main while it mounts and fetches on `/referrer-home`; `languageFunnel.ts:11` says the route answers 404 while `LANGUAGE_CAPTURE_ENABLED` is true; `shareFlags.ts:1,5` say both cards ship off while both flags are on; `impactCardRoutes.ts:2` says the route is off while `/api/referrer/impact-card` is live; `chargebeeRoutes.ts:76` says banded checkout is off while `BANDED_SALES_ENABLED` is `"true"` and plans are on sale. This is the same class D-12100, D-1505 and D-22000 handled: a comment restating switch state must match the value the config resolves.
- **Prior same-class fixes.** D-12100 added `/api/flags` because "two readers were misled by a comment that restated deployment config"; D-1505 corrected seven row notes; D-22000 corrected 20 other stale comments in 17 files (row 22000 `done`) and did not include any of these 27 files. No row, decision or open pull request names these sites (checked 30 Dec 2026 on `792c239e16`).

## What to build (`owns`)

- **Comments/docstrings only** in these 27 files, each corrected to the live switch value and where it comes from (the config or constant line above), keeping wording that is still true ("false is the one-line rollback") where accurate: `server/chargebeeRoutes.ts`, `server/referrerPersonalLogin.ts`, `server/_core/workosSession.ts`, `server/referrerSearch.ts`, `server/referralCirclesRoutes.ts`, `server/requestShareRoutes.ts`, `server/languageFunnel.ts`, `server/openToReferralsReferrerService.ts`, `server/privacyErasure.ts`, `server/noShowGate.ts`, `server/_core/index.ts`, `server/askInvites.ts`, `server/impactCardRoutes.ts`, `server/agentPaymentGrants.ts`, `shared/jobCatalog.ts`, `shared/warmSources.ts`, `shared/poolNudges.ts`, `client/src/components/referrer-home/OpenCandidates.tsx`, `client/src/components/requests/InterestedInYou.tsx`, `client/src/components/requests/OpenToReferralsPrompt.tsx`, `client/src/components/requests/AtsProofBadge.tsx`, `client/src/App.tsx`, `client/src/pages/explore/jobLinkPrefill.ts`, `client/src/pages/explore/useAskComposer.tsx`, `client/src/lib/shareFlags.ts`, `client/src/lib/flags.ts`, `client/src/lib/oneTap.ts`; plus this packet and its row file.
- Keep every runtime expression, string, value, test contract, switch, config and user-visible copy unchanged. The diff must touch comments/docstrings only (no executable line changed).
- Append `FINAL-open-all` §5.30 recording this recount on main `792c239e16` and the row (if §5.30 is not already present when the row builds; the next free section number then).
- Not in scope: any switch value, config, runtime, copy, test, schema, migration, dependency, price, money, login, identity, privacy, legal text or ranking-order change; the 17 files D-22000 already corrected; `FLAGS-report-defaults` (`shared/flagReport.ts`, `server/flagsRoute.test.ts`).

## 10/10 precheck (D-437)

- **Truth (D-153):** every corrected comment states the same value `wrangler.jsonc` / `deploy-pages.yml` / the constant resolves on the commit; no claim is invented.
- **Any reader:** a session or the owner reading the file sees the live state without opening the config; a comment-only diff cannot change behaviour.
- **Containment:** no runtime code, config, test contract, money, login, identity, privacy, legal or ranking change.
- **No secret, price, private surface or employer claim** is touched.

## Acceptance

- Each of the 28 comment sites states the live switch value (with the config line it comes from) and no longer claims the released switch is off; `git diff` touches comments/docstrings only (no executable line changed).
- `pnpm check` and the tests for the touched modules stay green on the exact head; required CI on the head merged with main is green (D-082).
- `FINAL-open-all` §5.30 records the recount on `792c239e16` and the row.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking change.

## Sources

- Code and config on origin/main `792c239e16`: the 28 sites at `server/chargebeeRoutes.ts:76`; `server/referrerPersonalLogin.ts:28`; `server/_core/workosSession.ts:112`; `server/referrerSearch.ts:1`; `server/referralCirclesRoutes.ts:95`; `server/requestShareRoutes.ts:84`; `server/languageFunnel.ts:11`; `server/openToReferralsReferrerService.ts:2`; `server/privacyErasure.ts:8`; `server/noShowGate.ts:5`; `server/_core/index.ts:429`; `server/askInvites.ts:6`; `server/impactCardRoutes.ts:2`; `server/agentPaymentGrants.ts:6`; `shared/jobCatalog.ts:3,11`; `shared/warmSources.ts:8-9`; `shared/poolNudges.ts:3,10-11`; `client/src/components/referrer-home/OpenCandidates.tsx:2-3`; `client/src/components/requests/InterestedInYou.tsx:2`; `client/src/components/requests/OpenToReferralsPrompt.tsx:5`; `client/src/components/requests/AtsProofBadge.tsx:2-3`; `client/src/App.tsx:105`; `client/src/pages/explore/jobLinkPrefill.ts:1-2,14`; `client/src/pages/explore/useAskComposer.tsx:718-720`; `client/src/lib/shareFlags.ts:1,5`; `client/src/lib/flags.ts:1`; `client/src/lib/oneTap.ts:1`; `wrangler.jsonc:87,106,111,114-115,117-118,122-123,147`; `.github/workflows/deploy-pages.yml:162,164,168,170,172,174,180,191-192`; `shared/clientRouteFlags.ts:5,7,9,11`; `shared/openToReferrals.ts:9`; `shared/atsReferralProof.ts:7`; `shared/languages.ts:30`; `shared/requestSharing.ts:4`; `shared/alertChannels.ts:11-12`; `shared/referrerContinuity.ts:11`; `shared/privacyErasure.ts:14-16`.
- Related decisions and rows: D-110000, D-22000, D-12100, D-1505, D-1259, D-497, D-481, D-153, D-437, D-434, D-200, D-085, D-515; rows FLAGS-report-defaults, FLAGS-stale-comments, OPEN-release, D-093-language, RSEARCH-release, CIRCLE-release, BANDED-release, WARM-sources-release, BYOR-release, ATS-CONFIRM-release, FLYWHEEL-supply-reward.

## Status

- FLAGS-stale-comments-2: registered — DeepSeek · 2cc6 — 2026-12-30 — branch docs/ceo-review-flags-stale-comments-2-20261230; decision D-110000.
