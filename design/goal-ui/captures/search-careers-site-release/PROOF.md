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

Recorded historical primary-session checks; replay from the repository root. For a
new run, the audit requires the current session and a fresh sibling receipt filename.
It refuses an existing file before outbound work, preserving earlier evidence.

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
pnpm tsx design/goal-ui/captures/search-careers-site-release/sandbox-audit.ts --session "Cline GPT-6 · 63e0" --receipt sandbox-results-2026-12-05-63e0.json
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
- Supported-carrier scope at fully committed `385cd6833`: **exit 0, five full-edit
  notices**. Earlier **four notices** covered the prior committed diff only;
  the earlier local-alias check failed.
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

## Remaining acceptance and published CI checkpoint

Finish proper provider examples without relaxing robots, redirect refusal or one-hour
backoff. The provider matrix, canonical API/readiness, signed-in desktop/phone
journeys, 1280/390 captures and the 24 h Sentry watch remain incomplete/unverified.
**No PR opened**; autoLand has no PR to land. Source/verification artifacts are
committed and pushed on `agent/queue/search-careers-site-release`.
Primary confirmed [CI 47378586107](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47378586107) **success**
for exact `385cd6833640589ba341d6650ab807cb88cff7ad` only, not the later docs head.
E2E journeys, typecheck, build, all three unit shards and the unit aggregate passed.
Captures and plans skipped: not UI/provider-matrix/release proof; the local timeout above remains.
`CAREERS_SITE_ENABLED=false`; future landing still needs completed acceptance,
a protected PR and exact required green CI on that candidate; no global block added.
No export/API, migration, money, UI, dependency, source-permission, legal or activation change.


## December 5 continuation and receipt generator repair

Cline GPT-6 · 63e0 resumed the official carrier at `a10d7b489` after five
25-second clone-lock retries. Main `c5b761ecc` is integrated at `4bc078c40`;
current instructions, continuity, BRIEF/PRD/AGENTS, collaboration, queue and
D-464–D-468 were read. Original worktrees and the December 4 receipt are retained.
Both new worktrees use the owner's shared node_modules symlink; no install ran.

The old audit generator always labelled new output as GPT-6.1 Sol · c794 and
replaced its only receipt. A new regression failed (8 passed / 1 failed), then
explicit validated `--session` / `--receipt` arguments, strict rejection of
unknown or duplicate options, and exclusive initial creation fixed the generator.
The old receipt still parses. A subprocess proves an existing receipt returns
EEXIST before outbound work and remains byte-exact. Eleven harness tests pass.

The seven preserved release/site/detector/JSON-LD/retry/route/client suites pass
156 tests on the integrated tree; `pnpm check`, `pnpm build` and diff checks pass.
Build warnings remain non-fatal and match the earlier token/chunk warnings.
Guarded preliminary reads identify Monzo's Greenhouse board, n8n's Ashby board
and the real Teamtailor tenant. These targeted checks are example selection,
not the complete matrix, catalog ingestion or canonical acceptance. The complete
matrix must still run from a committed source and retain its own exact receipt.
`CAREERS_SITE_ENABLED=false`; no production activation or completed release.
