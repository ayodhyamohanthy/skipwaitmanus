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

## December 5 ea07 — retained audit and exact-source CI

GPT-6.1 Sol · ea07: published integrated source
`7495dffa8ef6e1ffc8e968dc19f344ab52632719`, main parent
`f3e635e06831d2029e9059d69c1c518819e8a974`.
[Draft PR #2145](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2145)
supersedes the historical "No PR opened" status above; acceptance is incomplete.
[CI 47531757638](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47531757638)
completed **success** for that exact source: typecheck, build, all three unit
shards, unit aggregate, E2E journeys and capture plan passed; release captures
were skipped. This is not source-matrix, UI or release proof.

Parent-verified local checks on that source: frozen install **exit 0**, seven
focused files **156 tests / exit 0**, `pnpm check` **exit 0** and audit harness
**11/11 / exit 0**. Task-delta diff check passed; the broader merge whitespace
check exited 2 on inherited-main lines only (`FLYWHEEL.md:255`,
`SEARCH-board-discovery.md:308`). The local build is **pending**. The full local
suite was not rerun in this continuation; the earlier **TIMEOUT / NOT PASS**
remains. Receipt schema/source validation and this evidence step's read-only
`receiptSchema`, `observedCoverage`, source-digest and totals reconciliation
passed **exit 0**, without network reads or another test/typecheck run.

The new immutable [receipt](sandbox-results-2026-12-05-ea07.json) covers
**2026-12-05T14:42:42.921Z–2026-12-05T14:43:48.380Z**, `completed=true`.
Source start/end and actual HEAD matched the published source above, with no
tracked or untracked code changes: **962 files**, code SHA-256
`380ee925fbcea2c1acee44ac605008310b17a5b56e7fa28a29529dab68994cfa`,
audit SHA-256 `a67d4f98fd5894211350621f0e88b40e019427792920cbe39a2233f912dfbf7f`.
The network audit command **exited 1** with
**AssertionError: Required matrix NOT demonstrated: complete-jobposting, restricted-linked-unread (`2 !== 0`)**.
The receipt's `assertionErrors=[]` does not include that final coverage assertion;
it is not a claim that every assertion passed.

| Company / domain | State | Detected readable provider | Guarded attempts |
| --- | --- | --- | --- |
| Monzo / monzo.com | found | Greenhouse | 3 |
| Netflix / netflix.com | found | none detected | 6 |
| n8n / n8n.io | found | Ashby | 3 |
| Workable / workable.com | found | none detected | 7 |
| Personio / personio.com | degraded | none detected | 4 |
| Teamtailor / career.teamtailor.com | found | Teamtailor | 3 |
| Recruitee / recruitee.com | degraded | none detected | 8 |
| Automattic / automattic.com | found | none detected | 8 |
| Spotify / lifeatspotify.com | found | none detected | 5 |
| Example / example.com | none | none detected | 10 |

**57 guarded attempts; 7 found / 2 degraded / 1 none; 20 local-route HTTP 200s**
(first and settled responses, not canonical requests). Policy errors **0**;
serialized assertion errors **0**; restricted-host and production-host reads **0**.
Both `personio.com` and `www.personio.com` returned **429** for `/robots.txt`, with
**0 subsequent reads** on either host. All `completeSchemaJobs` values are null.
Observed coverage proves Greenhouse/Ashby, Teamtailor and `example.com`'s none
case only; intended example labels and found links prove no additional cases.

Next missing proof: complete JobPosting and restricted-linked-unread examples,
the full worldwide lookup timeout/retry provider journey, signed-in desktop/phone
journeys and 1280/390 captures, canonical API/readiness and the 24 h Sentry watch.
The receipt's `worldwideTimeoutRetry` remains **PENDING**; the separate deterministic
retry test proves the production code path, not a provider journey.
`CAREERS_SITE_ENABLED=false`; UI, canonical and release acceptance remain unverified.

## December 6 cc3a — exact-head CI recovery and bounded source research

Official make-green takeover `0a833c3dd`, session `GPT-6.1 Sol · cc3a`, preserves
the draft PR and all prior repairs/receipts. Current main `af18cfb00` is merged
with both sides of the packet conflict retained. The prior complete CI
[47545398289](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47545398289)
passed on `9379478af`, not on the later takeover markers or this integration.
No source, UI, switch, dependency, schema, money, sign-in or provider rule changed
in this continuation. The new clone immediately linked existing `node_modules`;
no install ran and no predecessor's unpublished work was copied.

Local verification before the final documentation update: the worldwide lookup
caller suite passed **27/27**; brief/register contracts passed **61/61**. Design
tokens (**510 files**), deploy-trigger coverage and changed-document whitespace
passed. A larger focused Vitest invocation and typecheck each **timed out after
300 seconds**, without a final summary; neither is a pass. Observed machine load
was 375. Chromium could not start: the managed browser reported no DevTools
endpoint within 30 seconds. No screenshot or canonical UI proof is claimed.

The final focused rerun passed **9 files / 217 tests** (seven careers/client
suites plus brief/register contracts). The audit harness passed **10/11**;
its existing-receipt child exceeded its unchanged 60-second subprocess timeout
and returned no exit status, failing the `status === 1` assertion. No test or
timeout was weakened. This separate harness run is **NOT PASS**; its earlier
11/11 receipts remain historical. Required CI and release acceptance remain
separate from these local results.

Bounded real-source research found [openDAQ's own careers page](https://opendaq.com/careers/)
with two complete JobPosting pages from its single sitemap. The exact detector
through `createPermissionAudit(careerIo)` completed in **6,393 ms**, six guarded
requests, **zero audit errors**. The [retained research receipt](jobposting-research-2026-12-06-cc3a.json)
records the paths, policy/response hashes, timing and two parsed job links; it is
not a full-matrix receipt or an exact committed-candidate release audit.

Source permission remains a separate gate: [openDAQ's terms](https://opendaq.com/legal/),
read December 6, allow professional research but restrict redistribution and
reuse without permission. This proves the research/parser path, **not production
republication permission**; do not treat it as an approved production source.
A NativeLink candidate had no JobPosting in its actual job HTML. A CERN careers
candidate selected from official SmartRecruiters links timed out without a
retained detector receipt; it was not retried, and proves no restricted-board
coverage. No prohibition, redirect guard, one-hour backoff or pacing was relaxed.

The complete permitted source matrix, actual browser/device journeys, public
HTML parity, canonical release/readiness and the 24-hour Sentry watch remain
unverified. `CAREERS_SITE_ENABLED=false`; #2145 stays draft. Exact-head green CI
will certify this integration only, not authorize activation or a release claim.

## December 11 ff4e — required CI audit harness checkpoint

On runtime base `d8c52a54457340d7af2526a54f222ea9318b65dd`, the existing Node
harness now runs after install, before Vitest, in substantive shard 1 of the
required test matrix. The exact guard is
`${{ steps.classify.outputs.marker_only != 'true' && matrix.shard == 1 }}`;
there is no continue-on-error. Required jobs, classifier, Vitest and aggregate
contracts are retained. The capture-isolation matcher normalizes only the exact
audit-test source path; twelve fixtures retain detection of capture-job
references, dependency/output inputs and other capture source paths.

Actual local commands and results (repository root):

- `pnpm vitest run scripts/ciMarkerSkip.test.ts -t 'runs the careers-site audit harness only in substantive shard 1 after install'`:
  **exit 1; 1 failed / 39 skipped**, before wiring; the named step was missing.
- `pnpm vitest run scripts/ciMarkerSkip.test.ts`, immediately after wiring:
  **exit 1; 38 passed / 2 failed**. The original `/capture/i` assertion rejected
  the test's `captures/` source path; the new command assertion also incorrectly
  required a trailing newline removed by `stepNamed()`. Exact-path normalization
  preserves the original matcher; an exact run-line array corrects the new assertion.
- `pnpm vitest run scripts/ciMarkerSkip.test.ts`, after those corrections:
  **exit 0; 41/41 tests**, including all original 39 tests and two new tests.
- `node scripts/check-deploy-triggers.mjs`: **exit 0**,
  `workflow path filters cover every build input`.
- `pnpm tsx --test design/goal-ui/captures/search-careers-site-release/sandbox-audit.test.ts`:
  **exit 0; 11/11 unchanged tests**, 16.62 s total. Existing-receipt preservation
  completed in 6.68 s; its 60 s timeout is unchanged, with no retry needed.
- `git diff --check`: **exit 0** before this evidence update.

An initial `pnpm --dir <assigned-worktree> vitest run ...` invocation returned
**exit 243 / EACCES** before Vitest ran; the repository-root commands above
provide the actual red/green evidence. No dependencies were installed.
The earlier runtime check/build/static results are not rerun or claimed anew.
No real-source audit ran. Source matrix, browser journeys/captures, exact required
CI and canonical release remain unverified; `CAREERS_SITE_ENABLED=false`.
The separate audit-wrapper robots-redirect defect remains for a subsequent fix.

## December 11 ff4e — observed robots-redirect bookkeeping repair

Worker checkpoint starts at `22232ce654c28685341f8ec91446dcf22c311ea1` on the
existing acceptance carrier. Only the audit wrapper/tests, this appended evidence
and the current ff4e packet status change. The wrapper records exact observed
same-site redirect destinations, carries the original robots origin(s), and
consumes terminal tracking. Terminal text/hash or 404 applies only to those
origins; unfinished/failed/unsafe/looping chains grant nothing. Attempt identity
prevents an older concurrent result from restoring a superseded policy. No
wrapper-generated network read, production redirect-limit change or receipt
schema change; all 11 original harness tests and the 60 s receipt timeout remain.

Actual commands (repository root) and results:

- `pnpm tsx --test design/goal-ui/captures/search-careers-site-release/sandbox-audit.test.ts`:
  red first on the original wrapper **exit 1; 7 failed / 11 passed**, with
  `robots_missing` at redirected path/query reads or the original apex page.
  First repair **exit 0; 18/18**, including byte-exact receipt preservation.
- `pnpm tsx --test --test-name-pattern='older in-flight' design/goal-ui/captures/search-careers-site-release/sandbox-audit.test.ts`:
  additional concurrency reproduction **exit 1; 1 failed**, `Missing expected rejection`.
- Final full harness command above: **exit 0; 19/19**, 55.18 s total;
  receipt preservation 26.33 s with its unchanged 60 s subprocess timeout.
  Fixtures use `permittedCareerRead` for apex/www, path/query and multihop text/404;
  exact base-call arrays prove no additional reads. Disallow, restricted/unsafe
  preflight, failure/refusal, consumed paths, converging origins and concurrent
  stale results retain closed failure behavior.
- `pnpm vitest run scripts/ciMarkerSkip.test.ts`: **exit 0; 41/41**, 6.59 s.
- `git diff --check`: **exit 0** before this evidence update.

- Standalone `node --input-type=module` compiler-API check, `ts.createProgram`
  rooted at both audit files with parsed `tsconfig.json` options and no emit:
  initial run **exit 1; 8 diagnostics**, one fixture Map inference error plus
  seven diagnostics from the omitted target defaulting to ES5. After explicit
  `Map<string, GuardedTextResult | Error>` typing, the same check with
  `target: ts.ScriptTarget.ES2022` **exit 0; 0 diagnostics**. Both runs exceeded
  their foreground windows and their completed logs were retained; no tsconfig
  change. TypeScript is already installed; design harnesses are excluded by the
  repository tsconfig.
- `pnpm tsx --test --test-name-pattern='failed terminal reads' design/goal-ui/captures/search-careers-site-release/sandbox-audit.test.ts`:
  **exit 0; 1/1** after the type-only annotation.

No full runtime check/build was repeated. No real-source probe ran. The source
matrix, browser journeys/captures, exact required CI, activation and canonical
acceptance remain unverified; `CAREERS_SITE_ENABLED=false`. The 24-hour watch
follows a proven flip.

## December 16 ZCode · 71bf — release flip and passing sandbox matrix

Main `259dab271` (D-523) → merged main `0d8b47e63`. `CAREERS_SITE_ENABLED = true`
(`shared/careersSite.ts`); `false` stays the one-line rollback. Pin updates:
`server/careersSiteRoutes.test.ts` (default route answers 200, `enabled: false` still
404s with no check), `client/src/pages/explore/careersPageLink.test.tsx` (default on,
off rollback still makes no request and renders no link), and
`server/discoveredCompanyJobs.careersFreshness.test.ts` (default now true; the off case
passes `careersSite: false`). Red first with the switch still false: 3 failed / 30
passed; after the flip: 5 files / 71 tests passed.

**Sandbox matrix (not production), switch on (`productionSwitch: true`):**
`sandbox-results-2026-12-16-71bf.json`, session `ZCode · 71bf`, 21 companies,
125 guarded read attempts, **0 policy errors, 0 assertion errors**, all five
categories covered, 0 restricted-host requests, cache repeat made 0 reads, source
digest unchanged start→end (`3200b9c88`).

- classic: monzo.com (greenhouse), descope.com (greenhouse), palantir.com (lever),
  fly.io (lever), n8n.io, clerk.com, workos.com (ashby)
- extended tenants: netguru.com, humanmade.com (workable); sendcloud.com,
  qovery.com, bunny.net (teamtailor); teamleader.eu, bunq.com (recruitee)
- complete JobPosting: wpmudev.com (2 jobs), awsm.in (1 job)
- restricted linked-unread: zendesk.com, wpengine.com (workday), xwp.co (rippling) —
  link kept, board never requested
- no careers page: example.com
- go-neutrinos (`neutrinos.com`, D-496): official careers page found
  (`https://www.neutrinos.com/careers/`), no readable board; Keka never requested.

Every recorded read carries the host, path, robots permission/hash and outcome; each
allowed read follows a robots response or a recorded 404.

Audit-wrapper repair found by this run (audit-only, no runtime change): an apex
`/robots.txt` that redirects to `www.<domain>/robots.txt` now credits the origin whose
`/robots.txt` was actually fetched (the memoised response production reuses); the
wrapper test pins apex + www allowed, a never-fetched third origin still
`robots_missing`. Red first: 1 failed; after: 19/19 harness tests. `fastmail.com`
(a free-email domain the route correctly rejects as a company) left the matrix.

First view after the 12 s lookup deadline still answers degraded/retry and the retry
reads the finished check: `server/discoveredCompanyJobs.careersRetry.test.ts` (1/1).
Per-process cache: one check per viewed company per container per 24 h (125 reads for
21 companies in this cold run).

Local gate on merged tree: focused 10 files / 241 tests, `tsc --noEmit` 0, `pnpm build`
0, token audit OK (592 files), migration lint OK, deploy triggers OK.
Full suite, required CI, deploy, 1280/390 captures and the 24 h watch follow the PR.

## December 16 DeepSeek 4.1 Flash · 119b — takeover and switch-on pin repairs

Took over `agent/queue/search-careers-site-release-complete` from ZCode · 71bf;
salvaged the uncommitted PROOF.md (`11f2d020e`) and merged main `37fb47b05` /
`eb1a4d803` (`107d6b88d`, `ea6decf1f`). Full CI on PR #2709 found two switch-on
interactions the focused run missed:

- `server/jobSources/careerBoards.test.ts` (Swiggy): robots.txt answering 403 made
  the careers-site check report degraded and turned the settled `none` lookup back
  into endless `degraded`. `server/careersSite.ts` now treats a robots.txt that
  definitively refuses our crawler or redirects away as nothing to read here
  (D-500), while page-stage failures and the one-hour host backoff stay degraded
  and uncached (pinned by `server/careersSite.release.test.ts`). New regression
  test in `server/careersSite.test.ts`.
- `e2e/company-jobs.e2e.ts`: the synthetic preview now answers the new
  `GET /api/careers-site` read with `careersUrl: null`.

Re-verified: 7 focused suites / 110 tests pass (including `careerBoards.test.ts`
and `careersSite.release.test.ts`), `pnpm check` 0, `pnpm build` 0, token audit,
migration lint, deploy triggers and `git diff --check` pass. Local full suite:
20,248 passed, 4 failed in one parallel run; `profileRoutes.test.ts`,
`accountSessions.test.ts` and `adminActivity.test.ts` pass individually (the
PR's exact-head CI is the authoritative full run). Manual e2e needs the CI MySQL
service; PR CI runs it.
