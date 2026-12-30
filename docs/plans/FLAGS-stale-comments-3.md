# FLAGS-stale-comments-3: 20 more files still tell readers released switches are off

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-250000.md) · `agent/queue/flags-stale-comments-3` · no dependencies. Implementation needs a separate assignment.

**Human:** A session or the owner reading the source of a released final-version feature is told it is dark — "(off)", "starts false", "Off (X false)", "default off", "flag off", "Switch off:", "until its release proof passes" — while `wrangler.jsonc`, `.github/workflows/deploy-pages.yml` and the `shared/` constants resolve the switch on. These 20 files were not included in the §5.28/D-22000 or §5.30/D-110000 sweeps.

## Evidence (30 Dec 2026, origin/main `fff32849f7`; code, config, rows and open pull requests read)

- **No dark switch — the recount.** On main `fff32849f7` (125 commits after §5.32's `31133ec6bb`), every `= false` constant, every `wrangler.jsonc` `"false"` var, every `deploy-pages.yml` `"false"` build env, every `*_ENABLED`/`ENABLE` env name read in code, every `runtimeFlag` declaration and every client `VITE_*` flag still has a finishing row or a recorded deliberate-off decision. Off in production: `ENABLE_ADMIN_BOOTSTRAP` (`wrangler.jsonc:90`, by design); `GROUP_PLAN_ENABLED` (`wrangler.jsonc:114`) and `VITE_GROUP_PLAN` (`deploy-pages.yml:180`) under `GROUP-release` (owner); `VITE_REASONS_COACH_ENABLED` (`deploy-pages.yml:191`) under `REASONS-coach-release` (owner; the server flag is on). Off code constants: `WHATSAPP_ALERTS_ENABLED` (`shared/alertChannels.ts:12`, `ALERTS-whatsapp-release`, owner), `PAY_FORWARD_INSIDER_ENABLED` (`shared/payForwardInsider.ts:4`, `PAYFORWARD-ui-release`, todo), `GROUP_PLAN_PAGES_ENABLED` (`shared/groupPlanPages.ts:12`, `GROUP-release`, owner), `REACH_TELEMETRY_ENABLED` (`shared/reach.ts:6`, `REACH-dashboard`, owner) and `JOIN_COVERAGE_NOTICE_ENABLED` (`shared/joinCoverageNotice.ts:8`, `runtimeFlag` default false, `JOIN-coverage-notice-release`, owner). Deliberate-off list unchanged.
- **No switch value changed in the range.** A diff of `wrangler.jsonc`, `.env.example`, `.github/workflows/deploy-pages.yml`, `server/billingSettings.ts`, `shared/clientRouteFlags.ts`, `shared/runtimeFlag.ts`, `shared/flagReport.ts`, `server/flagsRoute.ts` and `client/index.html` over `31133ec6bb..fff32849f7` is empty; no new `= false` constant, `runtimeFlag` declaration, `VITE_*` flag or `wrangler.jsonc` var was added.
- **20 stale comment sites across 20 files (the previous sweeps FLAGS-stale-comments/D-22000 and FLAGS-stale-comments-2/D-110000 corrected 20 + 28 other sites in 34 other files; none of these 20 was owned):**
  - `server/accountLanguage.ts:6` — "The capture switch starts false" — `shared/languages.ts:30` `LANGUAGE_CAPTURE_ENABLED = true` (D-093-language, row 0719 done).
  - `server/companyDemandRoutes.ts:7` — "Both switches start false (shared/companyDemand.ts)" — `shared/companyDemand.ts:17,19` `COMPANY_DEMAND_PUBLIC_ENABLED = true`, `COMPANY_DEMAND_ADMIN_ENABLED = true`.
  - `server/companyDirectoryRoutes.ts:412` — "Both switches start false." — same two switches `true` (`shared/companyDemand.ts:17,19`).
  - `server/companySeoRefresh.ts:6` — "Off (COMPANY_SEO_ENABLED false): nothing is read or written." — `shared/companySeo.ts:10` `COMPANY_SEO_ENABLED = true`.
  - `server/companySeoRoutes.ts:5` — "Off (COMPANY_SEO_ENABLED false): every route answers 404 before any directory, store or source read." — same `true`.
  - `server/careersSiteRoutes.ts:5` — "Off (CAREERS_SITE_ENABLED false): 404, nothing read." — `shared/careersSite.ts:12` `CAREERS_SITE_ENABLED = true` (SEARCH-careers-site-release, row 0040 done).
  - `server/db.ts:6754` — "FIRSTVISIT-preference-routing (packet §2.5), default off" — `wrangler.jsonc:132` `REFERRER_PREFERENCE_ROUTING_ENABLED: "true"`.
  - `server/discoveredCompanyJobs.ts:205` — "Off (CAREERS_SITE_ENABLED false): the company's own site is not checked and the lookup is unchanged." — `shared/careersSite.ts:12` `CAREERS_SITE_ENABLED = true`.
  - `server/discoveredJobsRoutes.ts:5` — "Off (DISCOVERED_JOBS_ENABLED false): 404, nothing read." — `shared/discoveredJobs.ts:17` `DISCOVERED_JOBS_ENABLED = true`.
  - `shared/companyDemand.ts:3` — "Two switches, both false until the release row (D-223 (3))." — both `true` at `:17,19`.
  - `shared/subscriptionManagement.ts:105` — "Behind BANDED_SALES_ENABLED (default off)." — `wrangler.jsonc:109` `"true"` (BANDED-release, row 0399 done).
  - `client/src/components/continuity/ReferrerFindNudge.tsx:1-2` — "Behind REFERRER_CONTINUITY_ENABLED (off)" — `wrangler.jsonc:121` `"true"`, `deploy-pages.yml:192` `VITE_REFERRER_CONTINUITY_ENABLED: "true"`, `shared/referrerContinuity.ts:11` runtimeFlag default false.
  - `client/src/components/referrer/InsiderPrepNoteCard.tsx:6` — "Hidden behind INSIDER_PREP_NOTE_ENABLED until its release proof passes." — `shared/insiderPrepNote.ts:4` `INSIDER_PREP_NOTE_ENABLED = true` (PREP-ui-release, row 0929 done).
  - `client/src/components/referrer-review/VouchEvidence.tsx:22` — "Switch off: no UI renders and no request is made (D-572 §3.1)." — `shared/vouchEvidence.ts:11` `VOUCH_EVIDENCE_ENABLED = true` (VOUCH-ui, row 0176 done).
  - `client/src/components/ask/EvidenceChoices.tsx:4-5` — "Switch off renders nothing and useAskComposer sends no evidence field." — same `VOUCH_EVIDENCE_ENABLED = true`; guard at `:55` is `if (!VOUCH_EVIDENCE_ENABLED || !choices) return null`.
  - `client/src/index.css:526` — "Referrer impact card (slice C, flag off)." — `deploy-pages.yml:164` `VITE_SHARE_IMPACT_CARD: "true"`, `wrangler.jsonc:126` `SHARE_IMPACT_CARD_ENABLED: "true"`.
  - `client/src/lib/planFamilyFlag.ts:7` — "Billing stays off: no plan checkout exists for the banded model" — `wrangler.jsonc:109` `BANDED_SALES_ENABLED: "true"` (banded checkout on sale since #1664, D-370).
  - `client/src/pages/explore/CareersPageLink.tsx:6` — "Off (CAREERS_SITE_ENABLED false): no request and no link." — `shared/careersSite.ts:12` `true`.
  - `client/src/pages/explore/JobLinkFromPosting.tsx:3-4` — "Ships silent because the switch in jobLinkPrefill.ts is false." — `client/src/pages/explore/jobLinkPrefill.ts:14` `JOB_LINK_PREFILL_ENABLED = true`.
  - `client/src/pages/goal/settings/AccountSection.tsx:2` — "behind REFERRER_CONTINUITY_ENABLED; off by default" — `wrangler.jsonc:121` `"true"` (the runtimeFlag default is false).
- **Why it matters (D-153, D-068, D-12100, D-22000, D-110000).** `ReferrerFindNudge.tsx:1-2` says the Find/discovery continuity nudge is behind a switch that is `(off)` while `wrangler.jsonc:121` sets it `"true"`; `CareersPageLink.tsx:6` and `careersSiteRoutes.ts:5` say the careers-page link is off while `CAREERS_SITE_ENABLED` is `true` and its release row is `done`; `planFamilyFlag.ts:7` says billing is off while banded checkout is on sale; `VouchEvidence.tsx:22` and `EvidenceChoices.tsx:4-5` say the evidence UI renders nothing while `VOUCH_EVIDENCE_ENABLED` is `true`. This is the same class D-12100, D-1505, D-22000 and D-110000 handled: a comment restating switch state must match the value the config resolves.
- **No row or open pull request covers these sites** (30 Dec 2026 on `fff32849f7`): `FLAGS-stale-comments` (row 22000, done) owns 17 other files; `FLAGS-stale-comments-2` (row 110000, done, merged `47fd77c4b4`) owns 27 other files; `FLAGS-report-defaults` owns `shared/flagReport.ts` and `server/flagsRoute.test.ts` only; open pull requests touch `companySeo*` test/helper files but not these comment lines.

## What to build (`owns`)

- **Comments/docstrings only** in these 20 files, each corrected to the live switch value and where it comes from (the config or constant line above), keeping wording that is still true ("false is the one-line rollback" / "while it is false …") where accurate: `server/accountLanguage.ts`, `server/companyDemandRoutes.ts`, `server/companyDirectoryRoutes.ts`, `server/companySeoRefresh.ts`, `server/companySeoRoutes.ts`, `server/careersSiteRoutes.ts`, `server/db.ts`, `server/discoveredCompanyJobs.ts`, `server/discoveredJobsRoutes.ts`, `shared/companyDemand.ts`, `shared/subscriptionManagement.ts`, `client/src/components/continuity/ReferrerFindNudge.tsx`, `client/src/components/referrer/InsiderPrepNoteCard.tsx`, `client/src/components/referrer-review/VouchEvidence.tsx`, `client/src/components/ask/EvidenceChoices.tsx`, `client/src/index.css`, `client/src/lib/planFamilyFlag.ts`, `client/src/pages/explore/CareersPageLink.tsx`, `client/src/pages/explore/JobLinkFromPosting.tsx`, `client/src/pages/goal/settings/AccountSection.tsx`; plus this packet and its row file.
- Keep every runtime expression, string, value, test contract, switch, config and user-visible copy unchanged. The diff must touch comments/docstrings only (no executable line changed).
- Append `FINAL-open-all` §5.33 recording this recount on main `fff32849f7` and the row (if §5.33 is not already present when the row builds; the next free section number then).
- Not in scope: any switch value, config, runtime, copy, test, schema, migration, dependency, price, money, login, identity, privacy, legal text or ranking-order change; the 17 files D-22000 already corrected; the 27 files D-110000 already corrected; `FLAGS-report-defaults`.

## 10/10 precheck (D-437)

- **Truth (D-153):** every corrected comment states the same value `wrangler.jsonc` / `deploy-pages.yml` / the constant resolves on the commit; no claim is invented.
- **Any reader:** a session or the owner reading the file sees the live state without opening the config; a comment-only diff cannot change behaviour.
- **Containment:** no runtime code, config, test contract, money, login, identity, privacy, legal or ranking change.
- **No secret, price, private surface or employer claim** is touched.

## Acceptance

- Each of the 20 comment sites states the live switch value (with the config line it comes from) and no longer claims the released switch is off; `git diff` touches comments/docstrings only (no executable line changed).
- `pnpm check` and the tests for the touched modules stay green on the exact head; required CI on the head merged with main is green (D-082).
- `FINAL-open-all` §5.33 records the recount on `fff32849f7` and the row.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking change.

## Sources

- Code and config on origin/main `fff32849f7`: the 20 sites listed above; `wrangler.jsonc:90,109,114,117-122,125,126,132,150`; `.github/workflows/deploy-pages.yml:164,180,183-185,191-193`; `shared/languages.ts:30`; `shared/companyDemand.ts:17,19`; `shared/companySeo.ts:10`; `shared/careersSite.ts:12`; `shared/discoveredJobs.ts:17`; `shared/insiderPrepNote.ts:4`; `shared/vouchEvidence.ts:11`; `shared/referrerContinuity.ts:11`; `client/src/pages/explore/jobLinkPrefill.ts:14`.
- Related decisions and rows: D-250000, D-110000, D-22000, D-12100, D-1505, D-1259, D-497, D-481, D-153, D-437, D-434, D-200, D-085, D-515; rows FLAGS-stale-comments, FLAGS-stale-comments-2, D-093-language, PREP-ui-release, VOUCH-ui, SEARCH-careers-site-release, D-086-demand-list, SEO-company-backend, SHARE-impact-card-release, BYOR-release, ATS-CONFIRM-release, BANDED-release, AUTH-one-tap-pay-release, WARM-sources-release, FLAGS-report-defaults.

## Status

- FLAGS-stale-comments-3: registered — DeepSeek · f64a — 2026-12-30 — branch docs/ceo-review-flags-stale-comments-3-20261230-f64a; decision D-250000.
- FLAGS-stale-comments-3: done — 20e9aaa13a — ZCode · ad8d — 2026-12-30 — branch agent/queue/flags-stale-comments-3. Corrected all 20 stale switch-state comments in the 20 owned files to the live values (comment-only diff, no executable line changed) per D-250000 and the packet; FINAL-open-all §5.33 was already present on main from the registration. Evidence: `pnpm check` exits 0 and focused vitest 22 files / 397 tests pass on the branch merged with main; required CI on the exact head is the proof of record.
