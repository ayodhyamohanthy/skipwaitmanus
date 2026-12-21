# Automated testers (D-409)

Owner, Nov 26 2026: "let an automated manual tester, automation tester, continuous integration run through our
platform and raise bugs ... instead of users signing and never coming back".

## QA-auto-issues (Tier 2)
- `.github/workflows/live-qa.yml`: add `schedule` every 6 hours (`17 */6 * * *`), keep `workflow_run` and
  `workflow_dispatch`; scheduled runs use `mode=navigate` for both demo accounts.
- New `scripts/qa-file-bugs.mjs` (pure, tested): reads `live-qa/summary.json` and the run facts, groups failures by
  route/step into a stable key, and returns create/update/close actions; the workflow applies them with `gh issue`
  (`issues: write`). Title `Live QA: <route or step> (<status>)`, labels `bug`, `automated`; body: run link, web/API
  SHAs, failing check, 4xx/5xx path, console error text (redacted), artifact link. One open issue per key; a later
  passing run closes it with a comment. `release-verify.yml` incidents keep their own flow.
- Server 5xx alerts (`server/errorAlerting.ts`) are out of scope here; a follow-up may file them the same way.
- Tests: `scripts/qaFileBugs.test.ts` (dedupe, update, close, redaction, no PII), workflow contract test.

## PICKER-bug-issues (Tier 2)
- `scripts/next-task.mjs` reads complete pages of open issues through the GitHub REST API. Eligible issues are
  `open AND ((bug AND (automated OR ai-tester)) OR ux-gap)`; dual-labelled issues are one oldest-created-first pool.
  `scripts/nextTaskCore.mjs` hydrates each as synthetic work and hands it out as `FIX BUG #n` after red-main,
  pending and own work, before ordinary new builds, on stable `agent/bug/<n>-<slug>` branches. Existing claim,
  takeover, heartbeat, ownership, CI and landing lifecycle rules remain the source of truth.
- The queue gate verifies the live eligible issue, exact stable branch and non-closing `Refs #n` association. It
  rejects `Fixes`/`Closes`/`Resolves` links in the PR body or commits and refuses an unreadable, closed or mismatched
  issue. A merge leaves the issue open and awaiting later matching QA; only that QA may close it or re-dispatch the
  same issue after a matching post-fix failure.
- **Superseded carriers and fresh rounds (D-548, PICKER-superseded-bug-pr).** A pull request closed as superseded
  (or whose body, closing note or row report records `Superseded ...`, e.g. `Superseded: PR #2877 ...`) is closed for
  good: auto-land never selects it and never enables auto-merge on it, a closed-and-reopened pull request is never
  auto-merged, and the picker never reopens or pushes to the old branch. A bug-issue fix counts as landed through
  another branch's merged PR only when that PR names the issue or the issue's own superseded note names it; an open
  superseded PR is never shown as the row's carrier, and the board prints the PR's real state (`open`, `closed`,
  `closed/reopened`), never the session's report text. When the QA filer's newest comment is `Still failing in ...`
  and its release descends from that merged fix on the side the fix changed, the issue is re-offered only on the fresh
  round branch `agent/bug/<n>-r<k>-<slug>` (k = earlier landed `-r` rounds plus one). Pre-fix, unreadable or
  ambiguous evidence keeps the issue done and awaiting QA.
- **Post-fix QA failure (`PICKER-bug-post-fix-failure`, D-512, D-548):** a merged fix leaves the issue open and
  awaiting matching QA. When the QA filer's (`github-actions[bot]`) newest comment on an open issue reads
  `Still failing in <run>` with ``Release: API `<a>` · web `<w>` ``, the picker hands the issue out again on the next
  fresh round branch `agent/bug/<n>-r<k>-<slug>` (k counts the issue's earlier round landings plus one: `-r1` after
  the first fix lands, `-r2` after the second). The failure must be on a release that descends by git ancestry from
  the landed merge commit on every side the newest fix changed (client paths → web release; server paths → API
  release). A failure before the fix, an unreadable or ambiguous comment or release SHA, a closed issue or a next
  round that already landed keeps the issue done awaiting QA. Only issues with landed fix evidence have their
  comments read, in complete pages, fail closed. The queue gate accepts the base branch or a `-r<k>` branch for the
  same live issue and title slug, and nothing looser.
- `review-gate.mjs` and `scope-check.mjs` recognize synthetic issue branches before the normal CI checks run, so an
  issue fix cannot bypass path-tier review or the existing scope/claim checks merely because it is not in the static
  assignment registry.
- Before writing a claim marker for a live bug issue, the claim loop re-reads that issue's state and requires it still
  open and eligible; an issue closed or relabelled after the open-issue scan is re-picked inside the bounded loop and
  never claimed (`PICKER-bug-issue-claim-reread`).
- Tests: complete pagination and fail-closed reads, bug/UX eligibility and deduplication, unified FIFO routing,
  claim-marker no-double-handout, closed issues, claim-time open re-read, and exact non-closing queue-gate linkage.

### Issue/fix/run acceptance requirements (D-409, D-412, D-414)

These requirements carry forward the bounded November 30 proposal in [#1761](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1761).
[#1765](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1765) merged the unblock-marker repair at
`59de41204e47fe87a2af108f8a1856bb2f06482c`; [#1782](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1782)
merged bug/UX routing at `f41f14c4bac8c35b7b2ae7b8e64bc033564aeea8`. Neither merge certifies the complete repair loop.
The [#1782 post-merge report](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1782#issuecomment-7283129092)
is historical evidence to reconcile with current source, tests and any assigned follow-up before declaring a gap fixed or still present.

- Bind the issue number, claim/stable branch, PR and merged fix commit to the affected route/check, role/viewport,
  QA run/result/artifact links and separate actual web/API release SHAs. A title edit must retain the original claim
  and branch association; it must not dispatch the same issue twice.
- Require non-closing `Refs #n`. Check the final PR body, all included commit messages and manual Development
  closing associations before landing; none may close the issue at merge. [GitHub's linking documentation](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)
  describes these closing paths. The issue supplies evidence, not permission to override a frozen decision.
- Later QA must exercise the affected check on a release proven to contain the merged fix. A later timestamp,
  workflow/head SHA, green build or successful sign-in alone cannot prove that route/check passed.

| Evidence/state | Required action |
| --- | --- |
| Active claim or open fix PR | Preserve the existing claim/lease/takeover route; no duplicate dispatch. |
| Merged fix, issue still open, matching QA pending | Keep open and awaiting QA; suppress duplicate fix work. |
| Matching post-fix QA fails | Correct the same issue through normal ownership and gates. |
| Matching post-fix QA passes | Only the QA closure path closes, linking the check, run, artifacts and actual release identities. |
| Empty `routes`, omitted check, unrelated/pre-fix result, unreadable or ambiguous evidence | Keep open/awaiting QA; infer neither pass nor recurrence. |
| Closed issue | No dispatch. |

Executable acceptance must cover title changes, claim races/deduplication, complete and failed issue reads,
wrong issue/branch references, every premature-closing path, merged-pending-QA suppression, and matched post-fix
pass/fail plus absent, unrelated, ambiguous and pre-fix QA. Verify automated, AI and UX findings within their
actual coverage; keyed role-level results alone do not certify all three. Source repair and exact-release
acceptance remain with their legitimate assigned work. This docs-only reconciliation changes no implementation,
claim, owns or completion status and supplies no new runtime/live proof (D-412).

### D-576 unblock ruling — BUG-2665 post-fix QA failure (December 18, 2026)

`BUG-2665`'s duplicate-dispatch block is cleared (D-576). `PERF-requests-usable` merged as `6906d1615` (PR #2891,
2026-12-17T13:45:03Z), but the QA filer reported `/requests` still over budget at 390 on releases containing that merge:
run 50150118050 (`4461798d`, LCP 6172 ms, commit usable 5715 ms), run 50170159608 (`127a2977`, LCP 5128 ms) and run
50233007217 (API `d5e4f71d` · web `53298aa8`, LCP 8136 ms, commit usable 7600 ms). The table's **Matching post-fix QA
fails** row applies: correct the same issue through normal ownership and gates on its bug branch
(`agent/bug/2665-live-qa-network-seeker-requests-lcp-4096-ms-exceeds-4000-ms`, taken over by `Claude Opus 5.5 · b967`
at `6d294f848`); duplicate suppression applies only while a merged fix awaits matching QA. Only a later matching live
pass closes the issue (D-409). `PICKER-bug-post-fix-failure` (PR #3015, D-548) remains the automatic fresh-round
re-offer carrier. No dependency, switch, price, legal, login, identity, privacy, money or CI change.

## QA-ai-explorer (Tier 3, no repo code required)

Reuse the existing **SkipWait daily QA explorer** routine and its output; never create a duplicate runner or schedule. Its actual scheduler, `skipwaitmanus` environment and `skipwait.me` access remain readback requirements under the current owner hold below. Use existing subscription quota only; do not enable extra usage credits or overage. The [official Claude Code scheduled-task documentation](https://code.claude.com/docs/en/routines) and [cloud routines UI](https://claude.ai/code/routines) are references, not proof that the existing routine is cloud-hosted.

### Setup and acceptance

1. Inspect the existing named routine in its actual scheduler, following the latest owner-device handoff below; an empty cloud-task list does not establish that the routine is absent. Read back its saved prompt plus addendum, enabled daily cadence (02:41 UTC per D-412), environment and network access. Update only a demonstrated prompt gap through the authorized owner-device route; record the actual name, ID and schedule only after reading them there. Do not create a new routine or substitute another scheduler.
2. Keep the task within existing/free subscription quota. Never enable usage credits or metered overage. If quota, environment, network access or task history is unavailable, report the specific item as unverified; do not claim a run or schedule was verified.
3. First inspect saved history and reuse a matching completed November 28–30 run behind the recorded issues, with its durable report, separate actual web/API release identities, Live QA artifact/capture review and issue links or explicit zero-new-finding evidence. Historical coverage does not prove the current release. Use the existing routine's **Run now** only if existing evidence is insufficient, the owner-device hold has been cleared through the authorized route and subscription-only quota permits it; no automatic new run or extra spend.
4. Mark this row done only after the saved prompt, enabled daily schedule, environment/network and subscription-only usage are read back, no duplicate is present, and a matching completed run has the reviewable report and evidence above. Schedule settings or issue output alone are insufficient. Preserve the current owner hold and specify remaining unverified evidence until that readback is supplied; this docs recovery changes no task status or routine setting.

### Acceptance routing receipt (2026-12-01)

- Under D-200/D-373 (6), the existing `QA-ai-explorer` row stays `todo` in its original order and moves only its carrier to `agent/queue/qa-ai-explorer-acceptance`: [PR #1694](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1694), head `6140685e`, merged as `2e86c3e5830cf07e35aa31e05c81375041069c85`, published the prompt/checklist while its body explicitly called the work unfinished/not for landing. Report `fae992795678523ca438210f8b9c4c4d9dac282b` still leaves acceptance unverified. A merged prompt is not a completed external routine.
- **Reuse first:** D-413 (1) records the owner's report that the GitHub connector is on the named **SkipWait daily QA explorer** scheduled task. Preserve that partial evidence; do not invent an absent routine or create a duplicate. Inspect/reuse that task before considering anything else. Remaining readback: exact enabled daily schedule (D-412 (7)(b) specifies 02:41 UTC), saved prompt plus addendum, `skipwaitmanus` environment and `skipwait.me` access, subscription-only usage with credits/overage off, and duplicate-task check; then one completed acceptance run with durable report, actual web/API identities, Live QA artifact/captures and issue links or explicit zero-new-finding evidence. None of that external acceptance was verified or changed by this docs correction.
- Decisions newer than D-409 through D-424 were checked: D-413's connector evidence and D-414 (6)'s bounded UX-gap instruction are incorporated; unrelated release, mobile, Group and search decisions grant this routine no extra action permissions. Original prompt and prior handoffs remain below. [Public coordination](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/811#issuecomment-7300157757).
- Local routing/check results: the inline pure `nextTaskCore.mjs` reproduction passed at fixed `2026-12-01T12:00:00Z`, claimant `GPT-6.1 Sol`, green main, no branches/open PRs/reports, full parsed D-424 register and merged evidence keyed only to the old branch: original row -> CEO/done; changing only its branch -> build `QA-ai-explorer`. All 507 IDs/order, 506 other rows, original prompt/handoffs and prior ledger/cursor are unchanged; only explorer `branch`/`note`/`syncedTo` differ, and `validateAssignments` returns `[]`. `pnpm vitest run scripts/registerShape.test.ts scripts/decisionIdCheck.test.ts scripts/briefContract.test.ts scripts/nextTask.test.ts --maxWorkers=1` passed 254 tests in four files (37.56 s). Existing installed packages were linked only into this worktree; no install/dependency change, runtime build or external acceptance claimed.

### Scheduled-task prompt

Use this prompt in the scheduled Claude Code cloud task:

```text
You are SkipWait's daily, read-only exploratory QA tester. Your goal is to catch broken seeker and referrer journeys before people leave. You may browse public https://skipwait.me pages and create or update only sanitized bug issues in this repository, labelled `bug` and `ai-tester`. You are QA, not a feature builder.

SAFETY AND SCOPE
- At the start of every run, read the current `AGENTS.md`, `docs/BRIEF.md`, `docs/PRD.md`, `docs/DECISIONS.md`, `docs/BUGFREE_GATE.md`, and this packet from the latest readable `origin/main`; note the current main SHA and relevant decision IDs in your report. If those current sources cannot be read, mark affected work unverified and do not invent expected behavior.
- Do not run `scripts/next-task.mjs`, claim work, build, install dependencies, edit application code/configuration, or change repository files. Do not implement a fix or call a draft fix proof.
- Use only clean, signed-out Playwright browser contexts. Never log in to SkipWait, sign up, request or enter a code, use a password/secret, inspect user accounts, or change user state. Never visit admin pages or use settings. Public search form submission is allowed only when it performs read-only search/navigation and does not create or change user state. Do not submit authentication or other action forms, including on sign-in pages, or click anything that sends a message/email, creates/changes a referral request, starts a payment/provider-hosted page, changes settings, or spends money. No social posts or other public messages.
- The only permitted public writes are safe, deduplicated bug issues in this repository. Do not publish personal data, private screenshots, credentials, tokens, cookies, codes, single-use links, query strings, URL fragments, or unfixed security details. Send sensitive/security findings only through the approved protected route; do not include their exploit details in a public issue.
- Do not turn on any usage credits/overage or use anything beyond the existing subscription quota. If access or quota prevents work, report it honestly and stop that portion.

READ-ONLY EXPLORATION
- Open `https://skipwait.me` in fresh signed-out browser contexts at 1280px and 390px. Inspect visible content, navigation, console/page errors, failed network requests, loading/empty/error states, readability, clipping and horizontal overflow. Capture screenshots for both widths.
- Follow journeys through links and controls that only navigate or search. Cover the home page; search; a real company result and its jobs discovered from the visible UI; pricing/plans; seeker sign-in and its public landing; and the referrer sign-in and public landing. Do not guess or construct company slugs, job IDs, request IDs, or other identifiers: discover destinations through the UI. No login, authentication submission or action-form submission; read-only public search is allowed as above. Check that referrer sign-in stays strictly work-email-only; seekers and referrers remain signed out.
- If a journey cannot be reached safely, the visible UI has changed, or the expected behavior is unclear, record it as unverified rather than guessing. Compare expected behavior only with current repo instructions and decisions.

SIGNED-IN LIVE-QA EVIDENCE (ARTIFACT REVIEW ONLY)
- With the repository's existing authenticated `gh` access, find the newest completed successful `Live QA (signed in)` workflow run and inspect its uploaded artifact/captures. Do not request, retrieve, print, expose or use demo passwords, codes, secrets or credentials; never sign in to the site yourself. If the run, artifact, summary or captures are missing, failing, stale or unreadable, mark this portion unverified and state why.
- Record the artifact's actual API SHA and web SHA separately. Also read current public API readiness and served web release identity and compare them to the artifact. Do not substitute the workflow/head SHA for either release SHA. If the identities cannot be read or do not match, mark the artifact stale/unverified; do not claim current signed-in coverage.
- Inspect screenshots for both 1280px and 390px. Use these protected demo-account captures as private review evidence only: never attach or copy private account content into a public issue. A capture with personal/private information is not shareable.

BUG TRIAGE AND PUBLIC ISSUE RULES
- A finding must be a repeatable, observed behavior reproduced twice, with expected vs actual behavior grounded in current repo rules, a route path without query/fragment, reproduction steps, actual API and web SHAs, duplicate-search evidence and the relevant run link. Include safe, public-viewable desktop and mobile screenshot links for the reproduction; inspect each image and verify it contains no private information, token, code, cookie or single-use link. If a safe public screenshot link cannot be provided, do not file a public issue; report the limitation and use the approved protected route when appropriate.
- Before filing, search all open AND closed issues for duplicates by route and behavior, including `bug` issues and existing `ai-tester` issues. If an existing issue matches and the behavior reproduces, update it with current sanitized evidence; if it is closed, reopen/update that issue instead of creating a duplicate. Never close an issue, including when a draft fix exists.
- Before each new issue, establish the number of new `ai-tester` issues created since 00:00 UTC today across all runs and states, using complete paginated issue results. Create at most five new issues total per UTC day; re-count after each creation and stop at five. If access, pagination, task history, or the count is uncertain—or another same-day run is still active—stop creating new issues. Existing issue updates do not count as new issues.
- Each issue must be sanitized, labelled exactly `bug` and `ai-tester`, and include the repeatable repro, expected vs actual behavior and source, safe path, separate observed API/web SHAs, duplicate-search result, run link, and safe desktop/mobile screenshot links. File no unsupported or speculative findings.

REPORT
- Return a durable report in this run's saved history with a pass/fail/unverified matrix for every journey and viewport; the main SHA and instruction/decision paths read; separate actual API/web SHAs; the Live QA run and artifact links plus capture review; actual created/updated issue links, or explicit zero new findings; and any unverified evidence or access limits. Never say all green unless every named check is evidenced. A clean run with no defect is not proof for any untested journey.
```

### Scheduled-task prompt addendum — D-414 (6)

Append this separately to the preserved prompt above when reading back the existing named routine:

```text
UX-GAP ADDENDUM (D-414 (6))
- Alongside bug findings, file only observed, repeatable UX gaps as issues labelled `ux-gap` in this repository, at most two new ux-gap issues per UTC day across all runs and states. Each must state the gap, its proposed 10/10 fix, strongest counterargument and how the fix addresses it; honestly identify any missing evidence rather than rounding up the rating.
- Apply the original safety, twice-reproduced evidence, screenshot/redaction, current-source, duplicate search/reopen/update and no-close rules to these issues too. Before each creation, count all new ux-gap issues since 00:00 UTC using complete paginated results, re-count afterward, and stop new creation when the count/history is uncertain or another same-day run is active.
- The original five-new-bug-issues (`bug` + `ai-tester`) daily cap is unchanged and separate from this two-new-ux-gap cap. Report each count and actual issue links separately. This addendum permits only those sanitized repository UX-gap issues; it grants no other public posting, sign-in, user-state, settings, email, payment or spending permission.
```

### Preflight receipt

- Current-main source checked: `8530dd1d528fa52ad7d4af13001b42763d975fd1`; decisions D-405–D-409 read, with D-406/D-408/D-409 relevant to login and QA scope.
- Read paths: `AGENTS.md`, `COLLABORATION.md`, `docs/BRIEF.md`, `docs/PRD.md`, `docs/DECISIONS.md`, `docs/BUILD_CONTINUITY.md`, `docs/KIT_V4_BUILD_PLAN.md`, `docs/BUGFREE_GATE.md`, `docs/plans/assignments.json`, this packet, `docs/plans/OPS-live-qa-runner.md`, and `.github/workflows/live-qa.yml`.
- Prior repo-only outcome: claim-only commit `91718920e` by GPT-6.1 Sol · 4290; no implementation or PR. Takeover commit `6f86fe5ca` by GPT-6.1 Sol · 6445; no PR exists.
- Goal contribution: detect broken public seeker and referrer paths before users abandon them, using safe, reproducible findings rather than speculative issues.

### Setup verification status (2026-11-26)

- Official reference: [Claude Code scheduled tasks](https://code.claude.com/docs/en/routines); task UI: [claude.ai/code/routines](https://claude.ai/code/routines). The saved-task UI supports enabling/pausing, **Run now**, and run history; schedules count against subscription usage, while usage credits are separate.
- **UNVERIFIED:** this session could not read back the Claude cloud task/environment or verify an enabled daily schedule. Its browser attempt redirected to Claude sign-in and no Claude cloud connector was available; a ZCode cron listing showed unrelated automations and is not evidence about Claude scheduling. This is a per-session access/evidence gap, not proof that no schedule exists and not a global task block.
- **UNVERIFIED / pending:** saved-task settings and duplicate check in the correct cloud environment; first observed completed run with durable report, artifact/capture review, and issue links or zero-finding evidence.

### Takeover receipt (2026-11-26)

- GPT-6.1 Sol · 807e took over on `bd29d6f0b`, preserving GPT-6.1 Sol · 5de2's takeover on `93c3f4dc6`, its main integration `6fd6ab797`, `339b4bf9c` and the partial handoff in report `08dc93244`. Current main `994fb2dd3ecf45ceafeb9fb29f3abfed0730f7e8` was fetched and merged; decisions D-406–D-410 were checked. D-410 concerns `D-178.release` and does not change this packet's scope or acceptance.
- The primary session's read-only browser check of the official [scheduled-task page](https://claude.ai/code/routines) navigated to `claude.ai/logout` in Claude's involuntary reauthentication flow, then fully rendered the Sign in page. A safe screenshot was captured outside the repository. No saved task, environment, cadence, subscription settings or run history was visible, and no Claude cloud connector was available. No settings or schedule were changed and **Run now** was not used.
- The primary session's read-only Claude CLI check found version `2.1.325`, authenticated via API key (`apiProvider: firstParty`), with no subscription login reported. No inference or schedule commands were run and no credential values were read. Authenticated subscription-scheduler access was unavailable in this session.
- **UNVERIFIED:** duplicate-task check, enabled daily schedule, the `skipwaitmanus` environment and network access, subscription-only usage, and the first completed run with its report and evidence. This session will use `--avoid QA-ai-explorer` under D-407 for its authentication limit; the task remains unfinished without a task-wide block.

## Referrer journey mode (QA-referrer-journey-live, D-462 G1-G6)
- `live-qa.yml` mode `referrer-journey`, dispatch only (each run decides demo requests, so it never runs on a schedule
  or after a deploy): `scripts/live-qa-referrer-journey.mjs`, pure helpers in `scripts/liveQaReferrerJourney.mjs`.
- The demo seeker makes two sandbox requests carrying the mode's note; the demo referrer, through the UI only, opens one
  from the inbox, accepts it, opens Mark as referred without confirming it, steps back, and passes the other with
  "Prefer not to say". It then pauses and resumes referral requests, pauses and turns back on the own link, copies the
  link and opens it signed out, which must name the referrer by screen name only. `/referrer-home` and `/inbox` are
  measured on slow 4G against `NETWORK_BUDGET`. Every step is captured at 320, 390 and 1280, with ARIA snapshots of
  the decision screens.
- The referrer's page may write only accept/pass, step back, the pause preference and the own-link pause/resume; Mark
  as referred, messages, screen names, payments and the administrator are refused. A leftover from a crashed run is
  stepped back or withdrawn first; the run's own requests are withdrawn and the referrer's settings restored at the end.
- Failures file keyed bugs per step and width through `scripts/qa-file-bugs.mjs`.

## Matched issue repair evidence

- BUG1756, Refs [#1756](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1756) — GPT-6.1 Sol · 76c7, 2026-12-01: explicit overview grid and preview-only wrapping in `client/src/pages/goal/referrer/GoalReferrer.tsx`; existing local browser run green at four widths (4/4), prior focused suites 46 passed. Sanitized synthetic signed-out captures: [before 320](../../design/goal-ui/captures/bug-1756-referrer-width/before-320x568.png), after [320](../../design/goal-ui/captures/bug-1756-referrer-width/after-320x568.png)/[390](../../design/goal-ui/captures/bug-1756-referrer-width/after-390x664.png)/[1280](../../design/goal-ui/captures/bug-1756-referrer-width/after-1280x800.png); [all eight captures, measurements and reproduction](../../design/goal-ui/captures/bug-1756-referrer-width/README.md). Copy/auth/sign-in unchanged; no API writes. Required CI and canonical post-merge QA remain pending; issue left open under existing D-409.
- [#1759](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1759) — GPT-6.1 Sol · 8bf6, 2026-11-30: the shared job-location parser treats trimmed, case-insensitive `N/A`, `NA`, `TBD`, `none` and `-` as no location/unknown work mode. Greenhouse office fallback uses the same parser; Ashby and Lever preserve unknown unless their provider supplies an explicit workplace type. The defect reproduced twice before editing; 48 adapter tests pass. The existing daily `job-catalog-sync` upserts corrected normalized locations into stored rows; raw provider text stays available as source evidence. No direct database patch or client filtering. Required CI, production catalog refresh and matching post-fix QA remain unverified; the issue stays open.
- [#1798](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1798) — GPT-6.1 Sol · 8735, 2026-11-30: the employer frame renders the existing account menu independently of employer data; [1280](../../design/goal-ui/captures/employer/bug-1798-menu-1280.png)/[390](../../design/goal-ui/captures/employer/bug-1798-menu-390.png) synthetic Chromium captures prove menu access, Escape focus return, preserved navigation and no horizontal overflow. The corrected menu/talent/billing suites pass 57 tests; token audit, migration lint and deploy-filter checks pass. Local typecheck exceeded 900 seconds on the overloaded host; required CI and post-release live QA remain unverified. The issue stays open.
- [#1730](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1730) — GPT-6.1 Sol · fcf6, 2026-12-01: two fresh signed-out pre-fix runs measured 386px document width at 320/360px and Sign in ending at x=386.28px. `DiscoveryFrame` now wraps its navigation and account group when the row cannot fit. Focused Playwright checks pass at 320/360/390/1280 (4/4); public captures: [320](../../design/goal-ui/captures/bug-1730/after-320x568.png), [360](../../design/goal-ui/captures/bug-1730/after-360x568.png), [390](../../design/goal-ui/captures/bug-1730/after-390x664.png), [1280](../../design/goal-ui/captures/bug-1730/after-1280x800.png). `pnpm check` passes. Required CI, exact production release and matching post-merge Live QA remain unverified; the issue stays open.
- BUG1756 continuation — Cline GPT-6 · cd20, 2026-12-01: official takeover `73f400efd`, main `3963363b4` integrated, current dialog selectors repaired red-first. Composed source passes 4/4 Chromium widths and 47 focused referrer/login tests; typecheck, build and audits pass. Refreshed signed-out [captures and measurements](../../design/goal-ui/captures/bug-1756-referrer-width/README.md); exact-head required CI and canonical post-merge QA pending, issue open.


- [#1731](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1731) — Cline GPT-6 · 8fb6, 2026-12-01: the signed-out Microsoft pick reproduced twice on web `e616412a9` at 1280×800 and 390×664. [PR #1823](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1823) already owns its primary request action, preserved company context and waiting/no-charge path behind the off switch; that carrier retains release acceptance. This bug branch fixes the separate unmatched-posting result: a missing directory slug now explains a company-match failure instead of inferring referrer availability or using “referral door”. Existing apply and company-request routes stay intact. Red-first regression, 63 focused tests, typecheck, build, token/migration/deploy audits and [before/after captures](../../design/goal-ui/captures/bug-1731/) pass; the result card has no overflow or page errors at 1280/390. Full-suite execution, required CI and matching post-release QA remain unverified. The issue stays open.

- [#1832](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1832) — GPT-6 · a459, 2026-12-01: both matching Live QA artifacts reproduce the disabled agent-list 404 at 1280/390. An authenticated, no-store availability read returns only the current account's flag/allowlist verdict; `/agents` checks it before reading grants. Existing grant/key/mutation denials and the off switch remain. Twelve regressions failed first; 132 focused checks, integrated typecheck, production build, registry/token/migration/deploy checks and local [1280/390 browser captures](../../design/goal-ui/captures/bug-1832/) pass. The integrated full suite is running; required CI and matching post-release QA remain unverified, and the issue stays open.

- [#1931](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1931) — Cline GPT-6 · 2e41, 2026-12-02: canonical signed-out `/sign-in` reproduced the unsolicited passkey alert twice at 1280/390. Background conditional-autofill capability failures now stay quiet, including a wrapped browser error; explicit passkey actions and real network/verification failures keep their recovery messages. Two added regressions failed first; the local mounted-page browser check passes both widths with usable email, keyboard passkey action, retryable explicit error, no verification of a rejected credential, no overflow and no page errors. [Reproduction, captures and check command](../../design/goal-ui/captures/bug-1931/README.md). Full gate, required CI and matching canonical post-merge QA remain unverified; issue stays open.

- [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) — GPT-6.1 Sol · f1f4, 2026-12-02: location normalization removes work-mode conjunctions without breaking grouped places, preserves comma-list boundaries and trims edge separators. Raw provider text, aliases and city-region labels are retained. Twelve new regressions plus the existing Greenhouse/Ashby/Lever/sync coverage pass (67 tests); typecheck and production build pass. The real mounted CompanyJobs component passes label/count/selection/reset/focus checks at [1280](../../design/goal-ui/captures/bug-1930/locations-1280.png) and [390](../../design/goal-ui/captures/bug-1930/locations-390.png), with no overflow or page errors ([local fixture results](../../design/goal-ui/captures/bug-1930/results.json)). The existing catalog sync upserts corrected locations on its next successful fetch; no direct database patch or client filtering is added. Required CI, deployment, production refresh and matching post-merge QA remain unverified; the issue stays open.

- [#1996](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1996) — GPT-6.1 Sol · 50b4, 2026-12-04:
  the shared provider parser canonicalizes known office spellings and qualified aliases, splits recognized
  city lists and deduplicates each job's cities, including Greenhouse office fallbacks. Unknown/conflicting
  geography and regional scopes stay intact; raw provider text is unchanged. The existing catalog refresh
  replaces old location values without SQL or a client-side patch. Nine focused suites pass 165 tests,
  including a real sync-to-HTTP regression proving one Chicago facet includes all ten matching fixture jobs once.
  After the TypeScript-target compatibility repair, both new suites pass 51 tests; `pnpm check` and `pnpm build` pass.
  The unchanged mounted CompanyJobs surface passes selection/reset, keyboard focus, no-overflow and zero-page-error
  checks at [1280](../../design/goal-ui/captures/bug-1996/chicago-1280.png) and
  [390](../../design/goal-ui/captures/bug-1996/chicago-390.png), using an explicitly local fictional-company fixture.
  Required CI, exact production refresh and matching post-merge QA remain unverified. The issue stays open.

- BUG2090, Refs [#2090](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2090) — GPT-6.1 Sol · 0255, 2026-12-04: `scripts/live-qa-network.mjs` follows the actual phone seeker role choice, fills the scoped seeker email and waits for its email-submit control, not unrelated enabled Google.
  Original navigation timing, 4,000/5,000 ms budgets and guards are unchanged; no UI/auth/money/schema/dependency change.
  Two canonical 390px old-probe runs returned HTTP 200 then timed out at 30,002 ms each, with the chooser persisting and zero email fields; web `b8d22adba` and ready API `ba3aff301` stayed stable.
  The imported repaired `runNetwork` now completes canonical 390px measurement with a capture, LCP 15,400 ms and time-to-commit 19,852 ms: **RED budgets**, not a generic measurement failure.
  The local capture's passkey notice occurred under a GET-only guard; this is not clean-login proof.
  New `scripts/liveQaNetworkSignIn.test.ts` covers role/direct paths, negative budgets and no auth writes; no test-result claim here.
  Original public source: [Actions run 47293705341](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47293705341) and [artifact 15821156984](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47293705341/artifacts/15821156984).
  Required CI and matching post-merge QA remain unverified; the issue stays open.

- BUG2089, Refs [#2089](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2089) — GPT-6.1 Sol · 2684, 2026-12-04:
  preserve published reproduction `1bfb42158` and the original session's synthetic before captures.
  `GoalInbox.tsx` now waits for the server's verified, code-current access verdict before requesting
  the protected referrer bundle; retry also respects that verdict. Own conversations remain independent.
  Existing inbox tests now require ordered admission rather than the premature parallel fetch; regression
  coverage includes unverified/code-required/failed-access retries and loss of verified access.
  The server gate, layout, prices, money, schema and sign-in methods are unchanged. Both inbox suites
  pass 35 tests; the unchanged bundle/server-session suites pass 67. The local browser probe passes
  18/18 scenarios at 1280/390/320: non-verified sessions issue zero protected calls, verified sessions
  read once after access, retry/offline/keyboard/privacy checks pass, with no overflow or page errors.
  Typecheck, production build, token audit, migration lint and deploy-trigger checks pass. Full-suite
  required CI, exact release and matching later Live QA remain unverified; the issue stays open.
  [Scoped evidence](../../design/goal-ui/captures/bug-2089/README.md).

- BUG2088, Refs #2088 — GPT-6.1 Sol · eb98, 2026-12-04: bounded company-only manifest preloads and exact-slug public HTML placeholders;
  red first, 60 focused/adjacent tests, typecheck, build and artifact-isolation checks pass ([receipt](../qa/bug-2088-company-load.md));
  original local synthetic browser checks pass at 390/1280 ([captures, results and harness](../../design/goal-ui/captures/bug-2088/README.md)), not live speed/sign-in proof.
  The earlier issue closed after QA run 47329308441 before this unmerged repair could land; the renewed matching failure is tracked by BUG2117 below, not a reopened BUG2088 or a claimed production improvement.

- BUG2117, Refs [#2117](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2117) — GPT-6.1 Sol · cc84, 2026-12-05:
  the current [network QA run 47423735938](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47423735938)
  records Wipro LCP 6,396 ms and usable action 6,394 ms at 390px on web/API `4ab03d536`.
  Preserve the published `3adee227d` repair from [draft #2107](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2107)
  through a history-preserving merge on the newly claimed eligible carrier, keeping both prior issue receipts.
  Company-only static preloads and an escaped, exact-slug public placeholder remove the loading waterfall;
  detail refresh, final 404, auth, money, layout and the 4,000/5,000 ms budgets stay unchanged.
  Integrated checks pass 6 files / 62 tests, typecheck, production build, token audit, migration lint and deploy-trigger coverage. Fresh production-bundle Chromium proof passes at 390/1280 with the detail GET held, then an authoritative 404, no overflow/uncaught errors/storage writes; this is fixture proof, not live timing. [PR #2120](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2120), exact CI, canonical release and matching post-release QA remain pending.

- BUG2326, Refs [#2326](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2326) — GPT-6.1 Sol · fd32, 2026-12-07:
  the original 390px network run records `/explore` LCP 4,224 ms and usable action 4,217 ms on web/API `628ede1f`.
  Two fresh canonical phone failures on `636ccfc9` show late discovery of 36 Explore scripts; severe local host overload prevents a production-magnitude or improvement claim.
  [Read receipt, timing limits and public 390/1280 captures](../qa/bug-2326-explore-lcp.md) record the completed Explore-only manifest preload repair, red-first evidence and 4 focused files / 95 tests passed (25.16 s); deploy-trigger and diff checks passed.
  Local gzip baseline budgets fail under severe host load; its missing canonical location-typeahead flag requires matching baseline/candidate build flags and permits no equivalence or improvement claim. Integration of fetched main `8e143c448`, full gate, candidate performance, required CI and matching canonical post-fix QA remain pending. The issue stays open.
  Claude Code · db76, 2026-12-10: current main integrated, typecheck repaired (`Array.from`), and a paired local A/B on one build (390px, 150 ms / 200 kB/s, 4× CPU) gives base LCP 4,144–4,408 ms against candidate 3,516–3,588 ms, usable 4,243–4,498 against 3,635–3,707 ms. Required CI, canonical release and matching post-fix QA remain pending.

## Manual seeker UI journey (QA-seeker-journey-live)

`Live QA (signed in)` accepts `mode=seeker-journey` on a carrier branch. It is
manual-only: neither schedule nor deployment triggers sandbox sends. Existing
demo credentials stay in masked Actions environment variables; no credential
input, payment, new identity, administrator access or production switch is added.

The runner drives company/title-plus-city search, covered/uncovered company and
shared entry, the actual composer, offline draft recovery, keyboard Send, sent
state, My Requests and UI withdrawal at 320/390/1280. It binds each send to its
observed free-only quote, upload, unique note and idempotency key. Only the exact
demo referrer can prepare that run's acceptance; production outcome controls
remain refused. Cleanup reconciles the final owner list and request-keyed ledger,
never pre-existing rows; response loss remains a nonzero, visible result.

Artifacts include per-step screenshots, accessible trees, stable API/web SHAs and
`live-qa/seeker-journey/summary.json`. Missing steps cannot pass. The separate
`e2e/seeker-journey.e2e.ts` terminal captures use explicitly fictional local MySQL
state and never certify a received referral.

Original canonical [run 47616712039](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47616712039) ([artifact 15973352510](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47616712039/artifacts/15973352510)) recorded API `8082ea9fa181c40550d895583d4d8b96aef92869` / web `61f4a039c91033f20106666d1ad2d22738ca86ae`, `signIn.ok=false`, `status=null`, `cleanup=null` and no UI captures; its setup failure cause remains unisolated. Second matching [run 47664740132](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47664740132) ([artifact 15993589546](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47664740132/artifacts/15993589546)) recorded stable API `5175a3c816986d837e4cc8c39fc352482b21ac81` / web `97a0d350592c030559a39b673c564f94d4fc3dd5`: summary `signIn.ok=false`, `status=200`, but both seeker/referrer attempts recorded `status=200`, `identityVerified=true`, `failureCode=null`. Its `summary.failureCode=sandbox_referrer_unverified` identifies a post-auth setup refusal; only setup/cleanup failure routes were recorded, with no UI captures or cleanup proof.

Historical CI snapshot [run 47622710116](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47622710116) passed typecheck and production build but failed an existing `scripts/liveQaJourneys.test.ts` workflow-mode list assertion; both stale mode-list assertions were subsequently repaired, while other CI jobs were pending at that snapshot. [PR #2183](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2183) merged at `2026-12-06T16:56:56Z`, final head `741d68cc4ef76f5367a6df138fea14e332a7d76e`, merge `9a7cde3ae23591786758e649b1843bcc1835b0c2`; the merge record does not establish all final CI results. Canonical full UI/cleanup and 10/10 acceptance remain unverified; [#2184](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2184) stays open for matching later QA.

## Status
- BUG2344: fix built — Claude Code · db76 — 2026-12-10 — reproduced twice on live `893127bf` (LCP 4,280/4,796 ms); the company shell no longer preloads the landing-only font and the reveal's brand fonts start with the bundle; paired local slow-4G A/B LCP 3,689 → 3,452 ms over six pairs, red-first tests in three suites ([evidence](../qa/bug-2344-company-lcp.md)). Required CI, release and a passing live QA run remain pending; issue stays open. Earlier (GPT-6.1 Sol · ad72, 2026-12-08): reproduced 6,220/6,540 ms on `f8ef9af5` with the [probe](../../design/goal-ui/captures/bug-2344/capture.mjs).
- BUG2184: local repair validated — GPT-6.1 Sol · a4d4 — 2026-12-07 — two red baseline runs; four focused suites pass 93 tests (5.24 s). Required CI and matching canonical live QA remain unverified; issue stays open.
- QA-auto-issues: in progress — Claude Code · 530c — 2026-11-26 — branch agent/queue/qa-auto-issues. `scripts/qa-file-bugs.mjs` + `scripts/qaFileBugs.test.ts` (10 cases, red first); `live-qa.yml` gains the 6-hour schedule, job-only `issues: write` and the filing step; 20 workflow-scanning suites (481 tests) pass. Live proof is the first scheduled run after landing.
- PICKER-bug-issues: in progress — GPT-6.1 Sol · 751a — 2026-11-30 — dynamic issue hydration, synthetic branch lifecycle, non-closing queue gate and focused tests; exact required CI and post-fix QA proof remain unverified.
- PICKER-bug-issues: GPT-6.1 Sol · 24e8 — 2026-12-05 — [#1761](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1761) reconciles historical requirements with merged #1765/#1782; complete issue/fix/run and canonical acceptance remain unverified.
- QA-ai-explorer: in progress — GPT-6.1 Sol · 807e — 2026-11-26 — branch `agent/queue/qa-ai-explorer`; published prompt and setup checklist preserved, current main `994fb2dd3ecf45ceafeb9fb29f3abfed0730f7e8` merged and D-406–D-410 checked. Daily schedule, duplicate-task check, environment/subscription usage and first completed run remain UNVERIFIED; this session lacks authenticated subscription-scheduler access and will use `--avoid QA-ai-explorer` (D-407).
- QA-ai-explorer: docs routing corrected — GPT-6.1 Sol / OpenCode dd05ede4 — 2026-12-01 — [#1694](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1694) prompt history retained; existing row gets a fresh acceptance carrier and reuse-first/D-414 addendum; external schedule/environment/subscription/duplicate and completed-run acceptance remain UNVERIFIED, with no build claim or routine action.
- QA-ai-explorer: waits for the owner — Claude Code · 77ec — 2026-12-01 — took over the quiet claim (7616, 2982 could not sign in to Claude). Verified from GitHub: the routine runs and files issues: [#1730](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1730)/[#1731](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1731) on Nov 28, [#1756](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1756)/[#1757](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1757) on Nov 29, [#1759](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1759)/[#1760](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1760) on Nov 30, each at about 02:49-02:53 UTC, labelled `ai-tester` and `bug` or `ux-gap`, with a 10/10 fix and a not-already-covered check. Read from the owner's account in a Claude Code session: the only cloud scheduled task is "Hourly agent supervision", so "SkipWait daily QA explorer" is not a cloud task (no duplicate there) and is most likely a Claude desktop app scheduled task, which no cloud session can read or edit. Not verified: the exact schedule, environment and network, subscription-only usage, and a run on Dec 1 (no issue filed; zero findings or no run). D-414 (6) asks for two ux-gaps a day; each run so far filed one. **Owner step (D-430 (4): only the owner's device can do it):** in the Claude desktop app, open the "SkipWait daily QA explorer" scheduled task and (1) confirm it is daily and enabled, (2) add the D-414 (6) line "file up to two ux-gap issues per run", (3) confirm it uses the subscription, not an API key. Then set this row back to `todo` with a one-line note, and the next run's issues are the acceptance proof.

- Dec 9 2026, Claude Code: `QA-ai-explorer` done. The schedule readback that was parked at the owner was read from a Claude Code session (`list_triggers`): routine "SkipWait daily QA explorer" is enabled, runs daily at 02:41 UTC, and its prompt carries the D-414 (6) limit of two ux-gap issues a day. Its Dec 9 run (02:41-02:50 UTC) succeeded and filed issues #2381, #2382, #2386 and #2387, labelled `ai-tester`. A second, older routine, "SkipWait daily AI tester" (daily 08:17 UTC), also files `ai-tester` issues; both search for duplicates first.
- BUG2661: fix built — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 2839 — 2026-12-17 — branch agent/bug/2661-live-qa-network-public-explore-lcp-4408-ms-exceeds-4000-ms — /explore's AskDrawer and useAskComposer now load in a lazy ExploreAskDrawer chunk instead of Explore's static graph (Explore.tsx keeps the drawer API via a small ref/prop handoff; the composer's first-open behavior is unchanged). Production build explore.html preloads dropped 39 → 20 modules (60.9 → 21.4 KB Brotli/gzip; useAskComposer 22 KB-gzip and its drawer deps gone from first paint). Local slow-4G A/B on a production build, 390px, Brotli assets: baseline runs 4388/4320 ms serving the landing index.html and 3444/3396 ms serving explore.html; after 3188/3172 ms serving explore.html. Focused explore + drawer tests 56/56 plus the new static lazy-graph pin pass; check, token audit, migration lint, deploy triggers and build pass. Required CI, deploy and a matching live network-public QA run remain; #2661 stays open (D-409 refs only). Update — Claude Opus 5.5 · 6381 — 2026-12-17: merged current main and resolved the duplicate to main's implementation; the same lazy ExploreAskDrawer fix is already on main via PR #2877 (merge c3254be37). This branch keeps the regression pin and this QA record; live network-public QA still needed.
- BUG2843: already fixed on main — DeepSeek V4.1 Flash 1214 · 64b9 — 2026-12-17 — branch agent/bug/2843-main-red-outcome-counts-test-fails-after-the-seo-company-door-release — PR #2856 (`d2b77b7e9`, SEO-door stub for `companyOutcomes.test.tsx`) and PR #2859 (`45e94e29e`, install-bar journey) merged 11:25Z/11:53Z; no duplicate fix. Verified on main `20ab0012`: `client/src/pages/explore/companyOutcomes.test.tsx` 9/9 pass; main CI run 50111295479 on `39031eba` green including all three unit shards and e2e journeys. Issue #2843 stays open awaiting a matching post-fix live QA run (D-409).
- BUG3150: fix built — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · ea00 — 2026-12-18 — [PR #3165](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3165) (`agent/bug/3150-auto-land-never-merges-a-green-pr-whose-first-mergeability-read-is-unknown-cloud`); reproduced twice before editing (auto-merge 422 after an `u
- BUG2665: fix built — Claude Opus 5.5 · b967 — 2026-12-18 — [PR #3271](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3271) (`agent/bug/2665-live-qa-network-seeker-requests-lcp-4096-ms-exceeds-4000-ms`); D-576 cleared the duplicate block, so this is normal bug work. index.html now starts `/requests`' three reads (mine, open-referral interests, Skippy access) at HTML parse when signed in; the fetchers take each early answer once; 8 new tests (5 red-first), 64 files / 590 focused tests pass. Paired local slow-4G A/B (390): LCP 3,984 → 3,434 ms and commit usable 3,780 → 3,441 ms in two after-runs, 4/4 GREEN ([evidence](../qa/bug-2665-requests-reads.md)). Required CI green on `80dfb2054`; landing and a matching live QA run remain unverified; #2665 stays open for the QA filer.nknown` first read), then auto-land re-reads once and merges immediately over REST only when the fresh read is clean, open, unmerged, on the same head SHA and not a draft; red-first `scripts/autoLand.test.ts` 30/30 plus check, token audit, migration lint, deploy triggers and build pass; required CI, merge and matching post-fix QA remain unverified; #3150 stays open.
- BUG3365: fix built — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 8df7 — 2026-12-19 — branch `agent/bug/3365-live-qa-seeker-ask-account-menu-button-account-menu-is-not-visible` — reproduced from live QA run 50362726852 (`summary.json`: seeker `/ask` and `/settings` at 1280/390 read `404 GET /assets/GoalVerifiedMark-CcON_A1a.js`, the lazy route never mounted, the Account menu check failed; live HTML was `ee796253` while the chunk was still propagating after Deploy Web run 50359737736 completed, and the asset answers 200 now). `scripts/liveQaWaitForDeploys.mjs` now also checks the live release after deploy runs end: it reads `/`, its entry JS and every `/assets/*.js|css` the two name, waits while any answers non-200 within the existing 15-minute bound, and reports timeout (`settled=false`) when still missing. Red-first `scripts/liveQaWaitForDeploys.test.ts` 16/16 pass after merging main's #3366 propagation-grace fix (2 new tests failed before the change); live `pendingLiveAsset` returns ready (`null`) on `https://skipwait.me` in 8.5 s. Required CI, landing and a matching post-deploy live QA run remain pending; #3365 stays open (D-409 refs only).
- BUG3372: fix built — DeepSeek V4.1 Flash 1214 · 7069 — 2026-12-19 — branch `agent/bug/3372-live-qa-the-run-wrote-no-summary`; reproduced on runs 50363103612, 50372850069 and 50372949477 (15-minute deploy-settle bound → capture skipped cleanly with `settled=false` → `File bugs for failures` / `File accessibility bugs` ran with no summary and filed `run:no-summary` #3372). Both bug-filing steps now skip when the settle step explicitly reported `settled=false`; a real crash or timeout still files. Red-first pin in `scripts/liveQaWaitForDeploys.test.ts`; focused suites 43/43 pass; required CI and a matching live QA run remain unverified, issue stays open (Refs #3372).
- BUG3397: fix built — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 4231 — 2026-12-19 — [PR #3414](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3414) (`agent/bug/3397-jobs-search-ranks-sales-development-representative-first-for-dev`); reproduced twice live (`dev` matched Development/Device and `design` matched Designated at role ranks; the shared ranking and the full-text boolean query both used word-start prefixes for synonym stems). `shared/jobTitleTerms.ts` now reads synonym stems (`dev`, `design`, `sde`, `mgr`) as whole words with `design = designer`, keeping longer synonyms (`developer`, `designer`, `engineering`) and `DevOps` compounds, and `server/jobTitleFulltext.ts` keeps whole-word terms exact; red-first ranking tests in `shared/jobTitleTerms.test.ts` (6 new) and `server/search.test.ts` (top-10 lists for `dev`, `developer`, `design`, `product design`), before/after lists on #3397. Focused 4 files / 229 tests plus 47 route tests, `pnpm check`, token audit, migration lint and deploy triggers pass; full gate on merged main (`190543897`): `pnpm check` and `pnpm build` exit 0, full vitest 24,128 passed with 6 unrelated environment flakes (three known macOS `/var` vs `/private/var` script tests; two rate-limit tests and one component timer test passed in isolation); required CI, deploy and live readback remain unverified, issue stays open (Refs #3397).
- BUG3528: fix built — DeepSeek V4.1 Flash 1214 · 5818 — 2026-12-19 — branch `agent/bug/3528-live-qa-network-public-jobs-lcp-4232-ms-exceeds-4000-ms` — reproduced twice on live `3665fafca` (LCP 3128/4008 ms, commit usable 5808/6974 ms at 390). `functions/jobs/index.ts` served the company-graph `/app-shell` for the server-rendered `/jobs` list, so the `/jobs` lazy page graph (`JobExplorer` → `JobsResultsPage`) was not preloaded; `scripts/prerender-public-pages.tsx` now writes `jobs-shell.html` from the `/jobs` route template and the Function fetches `/jobs-shell`. Paired local slow-4G A/B (390): commit usable 6564 → 3189 ms and 3679 → 3177 ms, LCP 2524 → 1604 ms and 1660 → 1608 ms ([evidence](../qa/bug-3528-jobs-shell.md)). Focused 4 files / 106 tests pass; check, token audit, migration lint, deploy triggers and build pass. Required CI, deploy and a matching live network-public QA run remain; #3528 stays open (D-409 refs only).
- BUG3632: fix built — new-provider-19/deepseekv4.1-flash-1214 · 11ea — 2026-12-19 — branch `agent/bug/3632-live-qa-network-public-explore-wipro-required-network-check-did-not-run` — reproduced twice from live QA run 50487111563 (12:25:28Z on `e6587d164`): Deploy API/Web were rolling, `/api/health/ready` did not answer ready, `releaseOf` returned `{ api: null, web: null }`, and the expected-route loop fabricated "Required network check did not run" for all six public routes (including `/explore/wipro`) plus the two seeker routes; the previous scheduled run 50448562678 measured `/explore/wipro` green (LCP 2524 ms, commit 4409 ms). `scripts/live-qa-network.mjs` now records an unreadable release as `/run` and `/release` only, never the per-route cascade, and marks the public role `complete: false` so `qa-file-bugs.mjs` never closes its open route issues as passed; a measured run still flags any expected route it missed. Red-first `scripts/liveQaNetwork.test.ts` (1 failed before the change); focused `liveQaNetwork` + `qaFileBugs` 52/52 pass. Required CI, deploy and a matching live network QA run remain; #3632 stays open (D-409 refs only).
- BUG3634: duplicate of the aborted network QA run cascade — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — branch `agent/bug/3634-live-qa-network-public-sign-in-required-network-check-did-not-run` — live QA run 50487111563 (12:25:28Z on `e6587d164`) aborted before measuring because Deploy API and Deploy Web were rolling (created 12:17:51Z, completed 12:49:14Z / 12:49:28Z) and `/api/health/ready` did not answer ready, so `scripts/live-qa-network.mjs` read `release: { api: null, web: null }` and every expected route (including `/sign-in` at 390px) got "Required network check did not run". There is no `/sign-in`-specific defect: the previous scheduled run 50448562678 measured `/sign-in` (LCP 1948 ms, commit 4188 ms, no fails). Superseded: PR #3641 (BUG-3629: deploy-settle wait and a stable-release retry for the network QA), PR #3639 (BUG-3628: deploy-settle wait), PR #3642 (BUG-3630: one run-level bug instead of the per-route cascade) and PR #3643 (BUG-3632: no per-route cascade when the release is unreadable). This branch carries no duplicate code; issue #3634 closes itself when a later live QA network run passes (D-409).
- BUG3629: fix built — Claude Code · 7b00 — 2026-12-19 — branch `agent/bug/3629-live-qa-network-public-release-exact-ready-releases-were-missing-or-changed-duri` — reproduced from the 12:17 UTC scheduled live QA run 50487111563 (`summary.json`: release api/web `null`; `/run` "Network QA could not complete; no passing proof"; `/release` "Exact ready releases were missing or changed during QA"; every route "Required network check did not run") and run 50062405100 (issue #2882: API `1f69e189` / web `2c84dc36` read at the start, `/release` failed at the end). The `network` job in `.github/workflows/live-qa.yml` never had the deploy-settle guard its sibling jobs got (D-591, #3278, #3372): it now has `actions: read`, the "Wait for deploys to settle" step, capture gated on `steps.settle.outputs.settled == 'true'`, bug filing on `settled != 'false'`, and `timeout-minutes: 30`. `scripts/live-qa-network.mjs` now retries the whole run up to three times on one stable ready release (web or API drift, or an unreadable release), waits 20 s between attempts and never retries when the attempt's own sandbox request cleanup was not confirmed (mirrors a11y #3139 and seeker-journey #2888). Red-first tests in `scripts/liveQaNetwork.test.ts` (7 failed before); focused suites 47/47 and live QA workflow, sign-in, settle and a11y suites 144/144; `pnpm check` clean. Refs #3629; the issue stays open for a later matching live QA network run (D-409).
- BUG3631: duplicate of the aborted network QA run cascade — DeepSeek V4.1 Flash 1214 · 9215 — 2026-12-19 — branch `agent/bug/3631-live-qa-network-public-explore-required-network-check-did-not-run` — live QA run 50487111563 (12:25:28Z on `e6587d164`) aborted before measuring because Deploy API and Deploy Web were rolling (created 12:17:51Z, completed 12:49:14Z / 12:49:28Z) and `/api/health/ready` did not answer ready, so `scripts/live-qa-network.mjs` read `release: { api: null, web: null }` and every expected route (including `/explore` at 390px) got "Required network check did not run". There is no `/explore`-specific defect: the previous scheduled run 50448562678 measured `/explore` (no fails). Root cause fixed on main by PR #3639 (BUG-3628: the network job waits for deploys to settle before measuring and skips bug filing on a settle timeout) and PR #3642 (BUG-3630: one run-level bug instead of the per-route cascade when the release is unreadable). This branch carries no duplicate code; issue #3631 closes itself when a later live network QA run passes (D-409).
- BUG3635: duplicate of the aborted network QA run cascade — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · d14c — 2026-12-20 — branch `agent/bug/3635-live-qa-network-public-offline-required-network-check-did-not-run` — live QA run 50487111563 (12:25:28Z on `e6587d164`) aborted before measuring: `summary.json` held `release: { api: null, web: null }` and every route, including `/offline` at 390px, read "Required network check did not run" beside `/run` and `/release`. The previous scheduled run 50448562678 (05:23:28Z on `3665fafca`) measured `/offline` at 390px with status 200 and `fails: []` (release `cf8a469544527ab6d3fef3df1bbf14f4ee3a3342`; only `/jobs` filed a bug), so there is no `/offline`-specific defect. Superseded on main by PR #3639 (BUG-3628: the network job waits for deploys to settle before measuring and skips bug filing on a settle timeout), PR #3642 (BUG-3630: one run-level bug instead of the per-route cascade when the network run aborts) and PR #3643 (BUG-3632: no per-route cascade when the release is unreadable); the recent scheduled run 50541770541 (21:26Z on `0908319ac`) shows the settle step reporting `settled=false` and the capture skipped cleanly with no cascade. PR #3646 on this branch was closed as a duplicate; this branch carries no duplicate code; issue #3635 stays open until a later live network QA run passes (D-409).
