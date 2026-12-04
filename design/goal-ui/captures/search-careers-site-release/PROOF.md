# SEARCH-careers-site-release — local repair, audit and retry proof

2026-12-04 · GPT-6.1 Sol · c794. **Not release-ready; `CAREERS_SITE_ENABLED=false`.**

## Baseline and preservation

Takeover main `284246b60`; merge `e267564bd`;
repair/source checkpoint `1c4b6b87543a04576995d54b4e1ed096c4f47f78`;
integrated verification HEAD `f304efef67e1e4175ba9de5644f0a31fc6e4d709`.
Prior Codex · 5e18 unpublished work was inspected read-only and preserved;
predecessor receipts were not accepted as complete matrix or release proof.
The primary session independently reviewed the repair, audit script/test/receipt
and `server/discoveredCompanyJobs.careersRetry.test.ts`.

## Replay commands

Recorded primary-session checks; replay from the repository root. The real audit
makes guarded reads and regenerates its receipt; preserve the original before rerunning.

```sh
pnpm install --frozen-lockfile --offline --ignore-scripts --package-import-method=clone-or-copy --reporter=append-only
pnpm check
pnpm build
node scripts/design-token-audit.mjs
bash scripts/lint-deploy-migrations.sh
node scripts/check-deploy-triggers.mjs
pnpm vitest run server/careersSite.release.test.ts server/careersSiteDetect.test.ts server/careersSite.test.ts
pnpm vitest run server/discoveredCompanyJobs.careersRetry.test.ts server/careersSite.test.ts server/careersSiteDetect.test.ts server/careersSiteJsonLd.test.ts --reporter=dot
pnpm vitest run server/careersSite.test.ts server/careersSiteDetect.test.ts server/careersSiteJsonLd.test.ts server/careersSite.release.test.ts server/discoveredCompanyJobs.careersRetry.test.ts server/careersSiteRoutes.test.ts client/src/pages/explore/careersPageLink.test.tsx --maxWorkers=1
pnpm tsx --test design/goal-ui/captures/search-careers-site-release/sandbox-audit.test.ts
pnpm tsx design/goal-ui/captures/search-careers-site-release/sandbox-audit.ts
LANG=en_US.UTF-8 pnpm vitest run --maxWorkers=1
GITHUB_HEAD_REF=agent/queue/search-careers-site-release node scripts/scope-check.mjs SEARCH-careers-site-release
git diff --check
```

## Deterministic and integrated results

- Red first: **9 failed / 72 passed**, then extended **36 failed / 81 passed**.
- Three-file release/detect/site selection: **117/117**; different four-file
  retry/site/detect/JsonLd selection: **123/123**, excluding eight release cases.
- Final seven-file rerun: **156/156**, including release and retry; harness: **8/8**.
  Vitest selections overlap each other and the **19 affected files / 309 passed**; never add them.
- Fixtures reject products/tracking/static assets, retain genuine tenant/embed and
  multilingual evidence, and cover uncached uncertainty, backoff and all-404 caching.
- Retry test: degraded at the real 12 s deadline, site check finishes at 13 s,
  retry lists two jobs with the original `checkedAt`; cached lookup repeats no
  sitemap/job-page reads. Deterministic production-path proof, not a provider journey.
- Typecheck, build, token audit (**503 files, 233 approved + 3 brand tokens**),
  migration lint (**GNU Bash 5.3.20**), deploy-trigger check and diff check: **exit 0**.
- Supported-carrier scope check: **exit 0, four full-edit notices**, committed diff
  only; rerun after committing audit/retry additions. Earlier local-alias check failed.
- Full suite: **TIMEOUT after 1,200 s (1,200,000 ms), NOT PASS**. Partial observation:
  **28 completed files, 1,346 passed, 1 skipped, 0 reported failures**; no final
  summary or process exit code. No retry; neither a complete gate nor proof main is red.
- Existing build warnings: undefined `%VITE_GIT_COMMIT_SHA%`,
  `%VITE_ANALYTICS_ENDPOINT%`, `%VITE_ANALYTICS_WEBSITE_ID%`; chunks over 500 kB.

## Real-provider audit — INCOMPLETE

One run, **exit 1**. Primary independently validated the original receipt read-only
(schema, HEAD and both source digests), retaining [`sandbox-results.json`](sandbox-results.json)
verbatim with no provider rerun. Identical start/end snapshots cover **947 files**,
code SHA-256 `0f52ac1c872da72c18835c87042708eb09722c55ea3e876dab6931459032082d`.
The audit script/tests were untracked then; the later retry test is not covered.
This is not an exact fully committed-candidate receipt. Generated receipt only:

- **10 companies, 80 guarded attempts: 3 found, 6 degraded, 1 none; 20 local HTTP 200s.**
- **0 policy errors / restricted attempts**; **0 proven provider, complete JobPosting
  or restricted-linked cases**. Only `example.com` covers no-careers; labels are not proof.
- Found links (Netflix, Workable, IKEA) do not prove tenant or matrix completeness.
  Personio apex/www robots returned 429; retry made no further attempt on those hosts.

## Remaining acceptance and safe publication plan

Finish proper provider examples without relaxing robots, redirect refusal or one-hour
backoff. Full gate/exact-head CI, canonical API/readiness, signed-in desktop/phone
journeys, 1280/390 captures and the 24 h Sentry watch remain pending. Local checks are not release proof.
**Branch checkpoint only; no PR while acceptance is incomplete:** autoLand can promote
a draft after 2 h quiet and newer CI can clear a red report; neither is a safety hold.
Primary plans to push the checkpoint, then dispatch existing `ci.yml` on the branch
for the free full gate; **planned, not run**. Keep the claim active until session handoff;
no new global blocker or assignment edit. Future landing still requires the normal
protected PR and exact required green CI. This applies existing policy, not a new decision.
No export/API, migration, money, UI, dependency, source-permission, legal or activation change.
