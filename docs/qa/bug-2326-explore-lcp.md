# BUG2326 Explore load evidence — Refs #2326

Status: Claude Code · db76 — 2026-12-10 — current main integrated, typecheck repaired, paired local A/B passes both budgets; required CI, canonical release and matching post-fix QA remain pending. Earlier status (GPT-6.1 Sol · fd32, 2026-12-07): source repair and focused validation complete.

## Claim and read receipt

- Task: [#2326](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2326), signed-out `/explore` phone LCP. Stable branch: `agent/bug/2326-live-qa-network-public-explore-lcp-4224-ms-exceeds-4000-ms`.
- Claim: `edc4004cbab9fb8e939fd98c479f2e5411dce370`; its parent and main observed at claim: `636ccfc982e68c71b68301d636fd4708818900d5`. No earlier BUG2326 implementation existed at that claim; this is not the latest fetched-main identity.
- Read: `AGENTS.md`, `COLLABORATION.md`, `docs/BRIEF.md`, `docs/PRD.md`, `docs/DECISIONS.md`, `docs/BUILD_CONTINUITY.md`, `docs/KIT_V4_BUILD_PLAN.md` relevant process/queue/gates, `docs/BUGFREE_GATE.md`, `docs/agents/TURN-CAPPED-CLIENTS.md`, `docs/PSYCHOLOGY.md` and [QA packet](../plans/QA-automated-testers.md).
- Checked D-474–D-478: offer/pricing, feature execution, network growth, shell/search layouts and private scoring do not broaden this load repair. D-409/D-412 retain issue-only bug work, required CI and later matching-QA acceptance; use non-closing `Refs #2326` and keep the issue open awaiting that QA.
- Historical idea source: earlier unpublished work in [PR #2102](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2102), `a40b911e`. Its original [#2087](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2087) auto-closed before its repair landed; neither supplies BUG2326 implementation or production-fix proof.
- This records existing failure evidence and the bounded repair. No new policy, numbered decision, runtime contract or copy change calls for edits to `AGENTS.md`, BRIEF or PRD; implementation status/evidence belongs here and in the PR.

## Person and 10/10 precheck

Human: a seeker opening Find on a slow phone wants to search immediately, fears a broken page and wasted effort, and expects accurate company information. Reduce waiting effort using the Fogg Behavior Model, “Effort is the enemy,” cited in [PSYCHOLOGY](../PSYCHOLOGY.md#principles-we-use-and-what-each-means-here). They would thank us for loading the existing search sooner; growth loop L1 benefits from fewer abandoned searches.

Acceptance requires the same heading, search, copy, layout and actions on every supported device/locale and direct/query/navigation entry, with keyboard and screen-reader access preserved. Current public facts without JavaScript and loading, empty, error, retry and offline states remain intact. Only Explore's required static assets load together; other routes retain their loading boundaries. Slow-phone LCP must be ≤4,000 ms and usable action ≤5,000 ms. Authentication, privacy, consent, prices, money and paid sends are unaffected. These are acceptance criteria, not a completed 10/10 score.

## Original and fresh canonical evidence

- Original [run 47780533421](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47780533421), [artifact 16042950317](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47780533421/artifacts/16042950317): `/explore`, HTTP 200, 390px, LCP **4,224 ms**, usable action **4,217 ms**; actual web and API both `628ede1f847fb6669bc6476ab944428ba486398e`.
- Fresh read-only diagnostic collection, 2026-12-07 12:44:10–12:46:09 UTC: actual canonical web and ready API both `636ccfc982e68c71b68301d636fd4708818900d5`, stable across initial/final reads. Every document returned HTTP 200.
- Chromium `151.0.7922.34`, installed Playwright 1.62.1, Node v22.23.2; fresh signed-out contexts, service workers blocked, cache disabled. Exact throttle: **150 ms latency, 200,000 B/s download, 93,750 B/s upload, 4× CPU**. The existing readiness predicate is polled every 50 ms, followed by the same 1,500 ms sample delay; every POST is refused.

| Sample | Viewport | LCP ms | Usable action ms | Result |
| --- | --- | --- | --- | --- |
| Fresh canonical 1 | 390×844 | 19,500 | 19,486 | Both budgets fail |
| Fresh canonical 2 | 390×844 | 20,328 | 20,311 | Both budgets fail |
| Fresh canonical 3 | 1280×800 | 17,160 | 17,276 | Both fail; supplementary desktop evidence |

The 12-logical-CPU host had one-minute load averages around **160–977**. The two phone failures reproduce under the requested settings, but their magnitude does not represent normal production performance. They cannot establish a paired improvement or a clean comparison with the original Actions run.

Inspected public full-page captures: [before 390](../../design/goal-ui/captures/bug-2326/before-390.png) and [before 1280](../../design/goal-ui/captures/bug-2326/before-1280.png). Both contain only signed-out public directory/consent UI, with no private account content or entered query. No horizontal overflow or uncaught page errors was observed; refused telemetry and blocked service-worker registration explain the expected console failures.

## Attribution and bounded candidate

| Navigation-relative observation | Phone 1 | Phone 2 |
| --- | --- | --- |
| Main script response complete | 4,410 ms | 3,623 ms |
| First lazy Explore request | 11,955 ms | 12,425 ms |
| Explore entry response complete | 12,860 ms | 13,455 ms |
| All four Instrument Sans weights loaded | 15,200 ms | 16,231 ms |
| Company directory response complete | 19,890 ms | 20,715 ms |

The **36 lazy JavaScript requests** are absent from initial HTML preload hints and start only after entry startup. The directory response finishes after LCP, so this evidence does not identify the directory GET as the first-action blocker. Unused landing-font preloads add traffic, but the host-limited trace does not isolate fonts as the cause of the final paint.

The sole LCP candidate in each run is the existing `CookieWords` consent paragraph. That identifies a paint witness; it is no reason to alter consent text, omit consent or change the measurement.

The completed source repair, inspected by the primary, adapts PR #2102's strict Vite-manifest traversal in `scripts/routePreload.ts`: add JavaScript/CSS preloads to `/explore` only, exclude dynamic descendants and entry duplicates, and reject unsafe or missing required graphs before writes. The existing company helper is unchanged; the Pages deployment filter watches the new helper. Component copy, layout, controls, data reads and separate landing/global boot/font behavior are unchanged. This source result is not a release or performance pass.

## Immutable local gzip baseline

The outside-repository `LOCAL_BASELINE.md` report records the immutable baseline built as `edc4004cb`, deterministic gzip level 6 and identical frozen public GET fixtures for the later candidate. Samples used the same throttle/readiness logic as above, 2026-12-07 13:03:12–13:04:34 UTC:

| Baseline sample | Viewport | LCP ms | Usable action ms |
| --- | --- | --- | --- |
| Local 1 | 390×844 | 10,928 | 10,917 |
| Local 2 | 390×844 | 10,428 | 10,412 |
| Local 3 | 1280×800 | 9,364 | 9,360 |

All three fail both budgets; host load remained **311–955** on 12 logical CPUs. Candidate measurements are pending. The baseline was built without canonical's location-typeahead flag, so `LocationBox` is absent and its entry bundle is smaller. Baseline/candidate build flags must match, along with compression and frozen fixtures. These results establish neither canonical equivalence nor improvement.

## Focused validation and remaining proof

- Baseline `pnpm build` passed in **324.88 s**. Its immutable `dist` copy stays outside the repository; no build artifacts belong in this change.
- The initial output regression was **RED**: expected Explore plus its static dependencies, received only shell/shared hints. Historical unchanged company controls: **16 passed, 13 skipped**.
- Primary-reported focused validation: `pnpm vitest run scripts/routePreload.test.ts scripts/companyPagePreloads.test.ts scripts/prerenderOutput.test.ts scripts/prerenderPublicPages.test.ts --maxWorkers=1` passed **4 files / 95 tests** in **25.16 s**. `node scripts/check-deploy-triggers.mjs` and `git diff --check` passed. This docs worker did not rerun tests or build.
- The primary subsequently fetched main `8e143c448` and will integrate it before the full gate. Integrated typecheck, candidate production build, built-asset isolation, desktop/phone behavior and controlled baseline/candidate performance comparison remain pending; other gate work waits for that integration. Prefer alternating immutable builds on a quiet runner with matching build flags, compression and frozen API behavior.
- Exact required CI, protected landing, canonical release identities proving inclusion of the repair and later matching `/explore` network QA remain pending. Keep #2326 open; no passing performance, final gauge/agent score or canonical-fix claim is made.

Only sanitized findings and reviewed public screenshots are retained here. Raw request logs, local diagnostic paths, credentials, test passwords and user queries are excluded.

## Paired candidate A/B on current main (Claude Code · db76, 2026-12-10)

- Branch head after merging main `5676756cb` without conflicts. The fd32 helper failed `pnpm check` (TS2802, spreading a `Set`); it now uses `Array.from`, as `companyPagePreloads` does. Output is unchanged.
- Checks: `pnpm check` passes; 4 focused files / 95 tests pass (`routePreload`, `companyPagePreloads`, `prerenderOutput`, `prerenderPublicPages`); `node scripts/check-deploy-triggers.mjs` passes; `pnpm build` passes.
- Built output: `explore.html` carries 38 `modulepreload` hints, starting with the Explore entry chunk; `index.html` carries none, so the landing and every other prerendered page are unchanged. `app-shell.html` keeps the company graph.
- Method: one production build, so both variants serve the same assets with the same flags. The base page is `explore.html` with only the added `modulepreload` links removed, which is the page `main` serves. A local Node server sends gzip level 6, `no-store`, and answers `/api/*` with 503 the same way for both. Chromium through Playwright: 390×844, service workers blocked, cache disabled, 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, LCP from a buffered `PerformanceObserver`, usable when the search field is attached. The variants ran in alternation on a quiet 4-CPU host (load average about 0.9).

| Pair | Base LCP ms | Base usable ms | Candidate LCP ms | Candidate usable ms |
| --- | --- | --- | --- | --- |
| 1 | 4,408 | 4,498 | 3,516 | 3,635 |
| 2 | 4,144 | 4,243 | 3,528 | 3,702 |
| 3 | 4,148 | 4,264 | 3,588 | 3,707 |

The base reproduces the live failure range (4,064–4,284 ms in the issue's recent runs). The candidate is 560–892 ms faster and under the 4,000 ms LCP and 5,000 ms usable budgets in every pair. This is local proof with the API stubbed, not canonical timing. The issue stays open until a later matching live QA run passes (D-409).
