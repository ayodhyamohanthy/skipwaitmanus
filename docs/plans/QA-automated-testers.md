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

### Dispatch and merge contract (D-409, D-412, D-414 (6))

- Eligible means `open AND ((bug AND (automated OR ai-tester)) OR ux-gap)`. Read real issues through the existing
  REST API with complete pagination; unreadable, incomplete or ambiguous results refuse the affected dispatch/gate,
  never imply an empty pool or permission. Arbitrary manual/unlabelled bugs and `bug` alone are not eligible.
- Deduplicate by issue number, including dual-label/dual-class matches, into ONE oldest-created-first pool.
  `scripts/nextTaskCore.mjs` hands eligible fix work out as `FIX BUG #n` after red main and own unfinished work,
  before new builds; preserve branch `agent/bug/<n>-<slug>`. Existing claim markers, first-push-wins races,
  leases/takeovers, ownership, holds and every landing/required-CI gate still apply.
- The issue is evidence, not approval for changes to prices, plan contents, money rules, legal text, login,
  settings, secrets, spending, redesigns, fairness, identity/privacy or any other owner-reserved matter.
- For the issue-fix queue-gate exception, require the exact non-closing PR-body reference `Refs #n`, bound to a
  fetched eligible issue in this repository and its actual claimed `agent/bug/<n>-<slug>` branch. A wrong issue ID,
  invented/missing/closed issue or unclaimed/mismatched branch does not qualify. Do NOT use `Fixes #n` or another
  closing keyword. PR bodies, included commit messages and manual Development closing associations must not close
  the issue at merge before QA; reject such auto-closing associations before landing.
- [GitHub's official linking documentation](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)
  (checked 2026-11-30) confirms closing keywords in PR descriptions/commit messages and manual Development links
  can close an issue when merged into the default branch (`main` here). Use non-closing references only.

### Durable issue/fix/run acceptance

Persist the association of issue number, claim/branch, PR and merged fix commit with the affected route/check
(role/viewport where relevant), QA run/result/artifacts and separate actual web/API release SHAs. Matching QA must
exercise the affected check on a release proven to contain that fix; a timestamp, workflow head or green build
alone is insufficient. Older/pre-fix QA is never recurrence or passing proof; wrong-route/check/release results
are not proof either.

| Durable state/evidence | Required action |
| --- | --- |
| Eligible, unclaimed, no active fix or awaiting-QA association | Dispatch once through the normal claim race. |
| Active fix claim or open fix PR | No duplicate dispatch; existing ownership/lease/takeover rules govern. |
| Fix merged, issue open, awaiting later matching QA | Suppress duplicate fix dispatch; keep open/awaiting QA, never close on merge. |
| Later matching QA on a release containing the fix fails | The SAME issue becomes eligible for corrective fix work under normal claims/gates; do not create a duplicate issue. |
| Later matching QA on a release containing the fix passes | Only the QA closure path closes, with the matched run, check, release identities and evidence links. |
| QA absent, unreadable or ambiguous; only unrelated or pre-fix QA available | Keep open/awaiting QA; do not infer pass, recurrence or a new fix dispatch. |
| Issue closed | No dispatch. |

Existing `scripts/qa-file-bugs.mjs` only handles keyed automated issues with role-level closure; it does not prove
all AI/UX routes/checks or fix-containing releases were tested. This docs ruling neither changes nor certifies
that runtime. Source implementation and executable acceptance remain the builder's work on the normal task
branch; a docs-only ruling is not task completion (D-412 (4)(b)).

Required implementation tests (not proof supplied by this ruling):
- Ordinary automated/AI bugs, UX-only issues, false label combinations and closed issues; dual-label/class dedupe,
  unified FIFO after red main/own work, claim races and no double hand-out.
- Complete REST pagination and failure refusal; exact `Refs #n` issue/claim/branch binding, wrong-ID rejection and
  no early closure through PR bodies, commit messages or manual Development associations.
- Merged-pending-QA suppression; matched post-fix pass/fail, unrelated route/check/release, absent/unreadable/
  ambiguous and pre-fix QA, including older failures never creating recurrence. Preserve money/privacy checks and
  every required-CI gate; never weaken them to make the loop pass.

## QA-ai-explorer (Tier 3, no repo code required)

A daily Claude Code cloud session in the existing `skipwaitmanus` environment, with network access to `skipwait.me`. Inspect and reuse the existing "SkipWait daily QA explorer" routine; never create a duplicate runner or schedule. Use existing subscription quota only; do not enable extra usage credits or overage. See [official Claude Code scheduled-task documentation](https://code.claude.com/docs/en/routines) and manage tasks at [claude.ai/code/routines](https://claude.ai/code/routines). Scheduled tasks use subscription usage; usage credits are separate and must remain off.

### Current outcome (checked 2026-11-30)

[PR #1694](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1694) (merged Nov 26 at `2e86c3e5830cf07e35aa31e05c81375041069c85`) published docs only with remote acceptance UNVERIFIED; [D-412 (7)(b) and D-413 (1)](../DECISIONS.md) subsequently record the existing 02:41 UTC "SkipWait daily QA explorer" routine and owner-confirmed GitHub connector, while [#1731](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1731) (Nov 28), [#1757](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1757) (Nov 29) and [#1760](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1760) (Nov 30) prove rated `ai-tester` + `ux-gap` output with 10/10 fixes.
Those issue bodies link no saved completed-run report or capture/artifact review, so current saved-prompt/configuration/subscription/release readback and completed-run acceptance remain **UNVERIFIED**—preserve and reuse the existing routine/output, not a new runner.

### Setup and acceptance

1. In the official scheduled-task UI, inspect and reuse "SkipWait daily QA explorer" for this repository; do not create a new routine or substitute another scheduler. Read back its actual saved prompt against this packet, enabled daily cadence (02:41 UTC per D-412), `skipwaitmanus` environment and `skipwait.me` network access; update only the approved prompt if needed through the normal authorized route. Record the actual saved name, ID and schedule only after reading them there; issue output alone is not saved-configuration proof.
2. Keep the task within existing/free subscription quota. Never enable usage credits or metered overage. If quota, environment, network access or task history is unavailable, report the specific item as unverified; do not claim a run or schedule was verified.
3. First inspect saved history and reuse/link an existing matching completed Nov 28–30 run behind the observed issues, with its durable report, Live QA artifact/capture review, separate actual API/web release identities and issue links. Verify the report's tested releases and artifact identities, without treating historical coverage as current. Use the existing routine's **Run now** only if existing-run evidence is insufficient and normal permission and subscription-only quota allow it; it is not a mandatory new run and never a reason to create a duplicate.
4. Mark this row done only after the saved prompt, enabled daily schedule, environment/network and subscription-only usage are read back, no duplicate is present, and a matching completed run has a reviewable report, release identities, Live QA artifact/capture review and actual issue links or explicit zero-finding evidence. Prefer that existing completed-run proof; schedule settings or issue output alone are insufficient. Otherwise keep only the specific remaining acceptance unverified, preserving the proven routine/output.

### Scheduled-task prompt

Use this prompt in the scheduled Claude Code cloud task:

```text
You are SkipWait's daily, read-only exploratory QA tester. Your goal is to catch broken seeker and referrer journeys before people leave. You may browse public https://skipwait.me pages and create or update only sanitized functional-bug issues labelled `bug` and `ai-tester`, or UX-gap issues labelled `ux-gap` and `ai-tester`, in this repository. You are QA, not a feature builder.

SAFETY AND SCOPE
- At the start of every run, read the current `AGENTS.md`, `docs/BRIEF.md`, `docs/PRD.md`, `docs/DECISIONS.md`, `docs/BUGFREE_GATE.md`, and this packet from the latest readable `origin/main`; note the current main SHA and relevant decision IDs in your report. If those current sources cannot be read, mark affected work unverified and do not invent expected behavior.
- Do not run `scripts/next-task.mjs`, claim work, build, install dependencies, edit application code/configuration, or change repository files. Do not implement a fix or call a draft fix proof.
- Use only clean, signed-out Playwright browser contexts. Never log in to SkipWait, sign up, request or enter a code, use a password/secret, inspect user accounts, or change user state. Never visit admin pages or use settings. Public search form submission is allowed only when it performs read-only search/navigation and does not create or change user state. Do not submit authentication or other action forms, including on sign-in pages, or click anything that sends a message/email, creates/changes a referral request, starts a payment/provider-hosted page, changes settings, or spends money. No social posts or other public messages.
- The only permitted public writes are safe, deduplicated bug or UX-gap issues in this repository. Do not publish personal data, private screenshots, credentials, tokens, cookies, codes, single-use links, query strings, URL fragments, or unfixed security details. Send sensitive/security findings only through the approved protected route; do not include their exploit details in a public issue.
- Do not turn on any usage credits/overage or use anything beyond the existing subscription quota. If access or quota prevents work, report it honestly and stop that portion.

READ-ONLY EXPLORATION
- Open `https://skipwait.me` in fresh signed-out browser contexts at 1280px and 390px. Inspect visible content, navigation, console/page errors, failed network requests, loading/empty/error states, readability, clipping and horizontal overflow. Capture screenshots for both widths.
- Follow journeys through links and controls that only navigate or search. Cover the home page; search; a real company result and its jobs discovered from the visible UI; pricing/plans; seeker sign-in and its public landing; and the referrer sign-in and public landing. Do not guess or construct company slugs, job IDs, request IDs, or other identifiers: discover destinations through the UI. No login, authentication submission or action-form submission; read-only public search is allowed as above. Check that referrer sign-in stays strictly work-email-only; seekers and referrers remain signed out.
- If a journey cannot be reached safely, the visible UI has changed, or the expected behavior is unclear, record it as unverified rather than guessing. Compare expected behavior only with current repo instructions and decisions.

SIGNED-IN LIVE-QA EVIDENCE (ARTIFACT REVIEW ONLY)
- With the repository's existing authenticated `gh` access, find the newest completed successful `Live QA (signed in)` workflow run and inspect its uploaded artifact/captures. Do not request, retrieve, print, expose or use demo passwords, codes, secrets or credentials; never sign in to the site yourself. If the run, artifact, summary or captures are missing, failing, stale or unreadable, mark this portion unverified and state why.
- Record the artifact's actual API SHA and web SHA separately. Also read current public API readiness and served web release identity and compare them to the artifact. Do not substitute the workflow/head SHA for either release SHA. If the identities cannot be read or do not match, mark the artifact stale/unverified; do not claim current signed-in coverage.
- Inspect screenshots for both 1280px and 390px. Use these protected demo-account captures as private review evidence only: never attach or copy private account content into a public issue. A capture with personal/private information is not shareable.

BUG / UX-GAP TRIAGE AND PUBLIC ISSUE RULES
- Each functional bug or UX gap must be a repeatable, observed behavior reproduced twice, with expected vs actual behavior grounded in current repo rules, a route path without query/fragment, reproduction steps, actual API and web SHAs, duplicate-search evidence and the relevant run link. Include safe, public-viewable 1280px and 390px screenshot links for the reproduction; inspect each image and verify it contains no private information, token, code, cookie or single-use link. If a safe public screenshot link cannot be provided, do not file a public issue; report the limitation and use the approved protected route when appropriate.
- Before filing, search all open AND closed issues for duplicates by route and behavior, including `bug`, `ux-gap` and existing `ai-tester` issues. If an existing issue matches and the behavior reproduces, update it with current sanitized evidence; if it is closed, reopen/update that issue instead of creating a duplicate. Never close an issue, including when a draft or merged fix exists.
- Before each new issue, separately count new functional-bug issues (`bug` + `ai-tester`) and UX-gap issues (`ux-gap` + `ai-tester`) created since 00:00 UTC today across all runs and states, using complete paginated issue results. Create at most five new BUGS and two new GAPS per UTC day, with separate class-specific counters; neither class consumes the other's allowance. Re-read/re-count both after each creation and stop creating that class at its cap. If access, pagination, task history, or either count is uncertain—or another same-day run is still active—stop creating new issues. Existing issue updates do not count as new issues.
- Each issue must be sanitized, labelled exactly `bug` and `ai-tester` for a functional bug or `ux-gap` and `ai-tester` for a UX gap, and include the repeatable repro, expected vs actual behavior and source, safe path, separate observed API/web SHAs, duplicate-search result, run link, and safe desktop/mobile screenshot links. File no unsupported or speculative findings.
- Each UX gap also needs an honest score, its strongest counterargument addressed in the proposal, and a concrete 10/10 fix. If the proposal still falls short, state exactly what is missing and how to close it; never round up. A finding or recommendation does not approve an unsupported feature, redesign, or change to prices, legal text, login, settings, secrets, spending, fairness or other owner reservations.

REPORT
- Return a durable report in this run's saved history with a pass/fail/unverified matrix for every journey and viewport; the main SHA and instruction/decision paths read; separate actual API/web SHAs; the Live QA run and artifact links plus capture review; actual created/updated issue links, or explicit zero new findings; and any unverified evidence or access limits. List observed sub-10/10 gaps with their concrete fixes even when filing is limited. Never say all green unless every named check is evidenced. A clean run with no defect is not proof for any untested journey.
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

## Status
- QA-auto-issues: in progress — Claude Code · 530c — 2026-11-26 — branch agent/queue/qa-auto-issues. `scripts/qa-file-bugs.mjs` + `scripts/qaFileBugs.test.ts` (10 cases, red first); `live-qa.yml` gains the 6-hour schedule, job-only `issues: write` and the filing step; 20 workflow-scanning suites (481 tests) pass. Live proof is the first scheduled run after landing.
- PICKER-bug-issues: contract reconciled, implementation pending — GPT-6.1 Sol · 24e8 — 2026-11-30 — official unblock claim [7db0d8b1f](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/7db0d8b1f); eligibility, non-closing linkage and post-fix QA contract updated; source implementation/tests and exact-release acceptance remain unverified, not task done.
- QA-ai-explorer: in progress — GPT-6.1 Sol · 807e — 2026-11-26 — branch `agent/queue/qa-ai-explorer`; published prompt and setup checklist preserved, current main `994fb2dd3ecf45ceafeb9fb29f3abfed0730f7e8` merged and D-406–D-410 checked. Daily schedule, duplicate-task check, environment/subscription usage and first completed run remain UNVERIFIED; this session lacks authenticated subscription-scheduler access and will use `--avoid QA-ai-explorer` (D-407).
- QA-ai-explorer follow-through — GPT-6.1 Sol · 24e8 — 2026-11-30 — proposed [D-418 ruling](../DECISIONS.md) preserves the existing routine/UX output; fresh carrier `agent/queue/qa-ai-explorer-ux-gaps` collects only remaining saved-prompt/configuration readback and matched completed-run evidence, still **UNVERIFIED**, not a new runner or deployed-config/QA-completion claim.
