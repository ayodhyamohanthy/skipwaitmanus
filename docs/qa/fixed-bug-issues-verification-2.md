# Fixed bug issues: live verification 2 (QA-verify-newer-fixed-bug-issues, D-703)

Twelve newer open `bug` issues are fixed in code on `main` but still open because nobody verified the fix on
the live canonical release. Each is checked below against live skipwait.me and its live API; the shipped
test, script and CI fixes are checked by running the exact shipped check on the live release SHA
(`ad00f0649`, checked out detached) and through its GitHub Actions run. Every issue is closed only where
the check passes. No issue is closed on code reading alone.

| Field | Value |
|---|---|
| Checked | 2026-12-19, 03:00–03:50 UTC |
| Live API | `ad00f0649c019cccd518a2806c4b55d6346924b6` (`GET /api/health`, `schemaReconciled: true`, `schemaReconcileState: "ready"` at 03:50 UTC) |
| Live web | `ad00f0649c019cccd518a2806c4b55d6346924b6` (`<meta name="git-commit">` on `/explore`, 03:50 UTC) |
| Method | `curl` for the API and HTML, this chat's browser at 1280×800 and 393×852, a detached worktree at the live release SHA `ad00f0649` for shipped test/script checks, the GitHub Actions API and `gh` |
| Release contents | Every fixing commit is an ancestor of `ad00f0649`: `c881959dc`, `c19013f26`, `7535842b5`, `53298aa8e`, `028794960`, `2f33e417d`, `2b61b9657`, `ff9953a5a`, `f358533c8`, `c27e00778`, `b9a58c939`, `1204537fb` |

## One row per issue

| Issue | Live check | Result | Live release SHA | Date | Fixing PR | Outcome |
|---|---|---|---|---|---|---|
| #3402 | Browser at 1280×800, `https://skipwait.me/explore?q=senior+product+designer`: measure the "Search companies" box | 588 px wide, holds the full "senior product designer", own row (y=278; location y=327) | `ad00f0649` | 2026-12-19 | #3403 `c881959dc` | verified fixed |
| #3397 | `GET https://skipwait.me/api/jobs/results?q=dev` (and `developer`, `design`, `product design`): top ten titles | 11,566 for `dev`; top ten all engineering/developer roles, no "Sales Development Representative" or "Business Development"; `design` and `product design` top ten all design roles | `ad00f0649` | 2026-12-19 | #3414 `c19013f26` | verified fixed |
| #3164 | GitHub open pull requests with `changed_files: 0` (100 read), plus the shipped `scripts/nextTaskEmptyPull.test.ts` on the live release SHA | no open zero-file PR exists today (`[]`); guard 11/11 pass | `ad00f0649` | 2026-12-19 | #3212 `7535842b5` | verified fixed |
| #3152 | Shipped `client/src/components/push/webPushControls.test.tsx` on the live release SHA, repeated 4 times | 18/18 each run | `ad00f0649` | 2026-12-19 | #3153 `53298aa8e` | verified fixed |
| #3150 | Shipped `scripts/autoLand.test.ts` on the live release SHA | 32/32 pass (unknown → re-read clean → merge now) | `ad00f0649` | 2026-12-19 | #3165 `028794960` | verified fixed |
| #3148 | CI run `50435609393` on the live release SHA, `e2e journeys` job `155619376055` | completed/success: all four `e2e/device-auto-prompt.e2e.ts` tests pass; 849 e2e passed | `ad00f0649` | 2026-12-19 | #3149 `2f33e417d` | verified fixed |
| #3041 | Shipped `client/src/pages/explore/askDrawer.reasonsCoach.test.tsx` on the live release SHA, repeated 4 times | 5/5 each run | `ad00f0649` | 2026-12-19 | #3043 `2b61b9657` | verified fixed |
| #3039 | Shipped `server/sentryPrivacy.test.ts` on the live release SHA, repeated 4 times | 3/3 each run | `ad00f0649` | 2026-12-19 | #3040 `ff9953a5a` | verified fixed |
| #2843 | Shipped `client/src/pages/explore/companyOutcomes.test.tsx` on the live release SHA, repeated 4 times | 9/9 each run | `ad00f0649` | 2026-12-19 | #2989 `f358533c8` | verified fixed |
| #2804 | Live API and web release SHAs; CI runs on `main`; CI run on the live release SHA | live API/web `ad00f0649`; CI `50435609393` success on it; recent main CI runs: 13 success, 0 cancelled, 1 running | `ad00f0649` | 2026-12-19 | #2805 `c27e00778` | verified fixed |
| #2240 | `docs/plans/assignments.json` size at the live release SHA; bounded read `readGitOutput(["show","origin/main:docs/plans/assignments.json"])`; `node scripts/scope-check.mjs QA-verify-newer-fixed-bug-issues` | registry 1,678,332 bytes (> 1 MiB); read 1,684,887 bytes in 267 ms, no ENOBUFS; scope-check 0 ENOBUFS; `scripts/provenanceGitOutput.test.ts` 16/16 | `ad00f0649` | 2026-12-19 | #2365 `b9a58c939` | verified fixed |
| #3049 | Browser at 393×852 on `https://skipwait.me/explore?q=designer`: install bar visible, press Escape; plus shipped `client/src/components/install/installBar.test.tsx` on the live release SHA, repeated 4 times | bar "Save SkipWait to your home screen" visible; Escape stored dismissal `1797652161187` and the bar is gone on the next commit; test 17/17 each run | `ad00f0649` | 2026-12-19 | #3050 `1204537fb` | verified fixed |

## Detail

### #3402 — Explore search box squeezed the search words to 18px on desktop

- **Live check:** in this chat's browser at 1280×800 on
  `https://skipwait.me/explore?q=senior+product+designer`, the "Search companies" combobox is
  **588 px** wide (`x=294`, `y=278`, `h=48`) and holds the full "senior product designer"; "Your location"
  is on its own row below it (`y=327`, 470 px). The reported ~74 px box with 18 px of text is gone; the
  dual bar stacks inside the card (`@container` / `@3xl:flex-row`).
- **Fix:** `client/src/pages/Explore.tsx`, PR #3403 (`c881959dc`). **Outcome:** verified fixed.

### #3397 — Jobs search ranks 'Sales Development Representative' first for 'dev'

- **Live check:** `GET https://skipwait.me/api/jobs/results?q=dev` → total **11,566**; top ten:
  ServiceNow Engineer, Infrastructure Security Engineer, Sr. Backend Engineer, GTM Engineer (Temporary),
  Sr. Forward Deployed Engineer, Sr. Staff Software Engineer - Legal Technology, Senior Developer, Machine
  Identity, Staff Software Engineer, Gustie Assist, Support Engineer, AI Support Engineer, Ads - Singapore
  (Weekend Shift). No "Sales Development Representative" or "Business Development" is in the top ten.
- `q=developer` → total 11,621; top ten engineering/developer roles. `q=design` → total 812; top ten are
  design roles (no "Designated"). `q=product design` → total 323; top ten are all Product Designer roles.
- **Fix:** `server/jobTitleFulltext.ts`, `shared/jobTitleTerms.ts`, PR #3414 (`c19013f26`).
  **Outcome:** verified fixed.

### #3164 — Picker handed out LAND for an open pull request that changes no files

- **Live check:** `GET /repos/ayodhyamohanthy/skipwaitmanus/pulls?state=open&per_page=100` filtered to
  `changed_files == 0` returns **none** today (`[]`), so no zero-file pull request can be handed out on the
  live board at this time. On the live release SHA `ad00f0649`, the shipped guard
  `scripts/nextTaskEmptyPull.test.ts` passes **11/11**: an open zero-file PR is never LAND or make-green,
  auto-land never queues it, and it is offered only as a build takeover.
- **Fix:** `scripts/nextTaskCore.mjs`, `scripts/autoLand.mjs`, `scripts/next-task.mjs`, PR #3212
  (`7535842b5`). **Outcome:** verified fixed on the live release.

### #3152 — Flaky unit test: push quiet-hours fields overwrite an early edit

- **Live release SHA check:** on `ad00f0649` (contains `53298aa8e`),
  `client/src/components/push/webPushControls.test.tsx` passes **18/18** in each of **4 consecutive runs**,
  including "saves changed quiet hours with the explicit timezone and refuses equal boundaries" and the
  MutationObserver regression test that fails 3/3 before the fix.
- **Live surface:** the settings component is on `/goal/settings` (Notifications), which requires sign-in, so
  the live browser journey is not reachable in this session; the defect was the component render race the
  shipped test drives.
- **Fix:** `client/src/components/push/WebPushControls.tsx` (`showReady` in one update), PR #3153
  (`53298aa8e`). **Outcome:** verified fixed.

### #3150 — Auto-land never merges a green PR whose first mergeability read is 'unknown' (cloud REST)

- **Live release SHA check:** on `ad00f0649` (contains `028794960`), `scripts/autoLand.test.ts` passes
  **32/32**, including the unknown → re-read clean → `PUT /pulls/{n}/merge` with the head SHA pinned, and
  every other hold unchanged.
- **Fix:** `scripts/autoLand.mjs`, PR #3165 (`028794960`). **Outcome:** verified fixed.

### #3148 — Flaky e2e on main: device-auto-prompt races One Tap against the cookie notice and the passkey visit

- **Live release check:** CI run **50435609393** on the live release SHA `ad00f0649`, job `e2e journeys`
  **155619376055** completed/success with **849** e2e passed, including all four
  `e2e/device-auto-prompt.e2e.ts` tests:
  - "D-510: first visit shows Google One Tap once and signs the seeker in";
  - "D-510: the prompt still initializes while the cookie notice is up";
  - "D-510: a dismissed prompt stays quiet for 14 days on this device";
  - "D-510: a virtual-authenticator passkey signs the seeker in on arrival".
- **Fix:** `e2e/device-auto-prompt.e2e.ts`, PR #3149 (`2f33e417d`). **Outcome:** verified fixed.

### #3041 — Flaky: reasons-coach drawer test counts every fetch call

- **Live release SHA check:** on `ad00f0649` (contains `2b61b9657`),
  `client/src/pages/explore/askDrawer.reasonsCoach.test.tsx` passes **5/5** in each of **4 consecutive
  runs**, including "counts only coaching requests when the job link's debounced preview read lands between
  two presses (#3041)".
- **Fix:** the test counts only `/api/ask/reasons-coach` calls, PR #3043 (`2b61b9657`).
  **Outcome:** verified fixed.

### #3039 — Sentry privacy test fails when a random port or id contains a payment test value

- **Live release SHA check:** on `ad00f0649` (contains `ff9953a5a`), `server/sentryPrivacy.test.ts` passes
  **3/3** in each of **4 consecutive runs**; only the known-random tokens (ephemeral port, hex ids, epoch
  and ISO timestamps) are normalised before the `not.toContain` checks.
- **Fix:** `server/sentryPrivacy.test.ts`, PR #3040 (`ff9953a5a`). **Outcome:** verified fixed.

### #2843 — Main red: outcome counts test fails after the SEO company door release

- **Live release SHA check:** on `ad00f0649` (contains `f358533c8`),
  `client/src/pages/explore/companyOutcomes.test.tsx` passes **9/9** in each of **4 consecutive runs**; the
  pre-SEO pin was dropped so the file follows the released SEO door (the live `/explore/company` pages are
  served from the live release with `<meta name="git-commit" content="ad00f0649…">`).
- **Fix:** `client/src/pages/explore/companyOutcomes.test.tsx`, PR #2989 (`f358533c8`).
  **Outcome:** verified fixed.

### #2804 — Main CI runs cancel each other, so no release deploys

- **Live check:** live API and live web both report `ad00f0649c019cccd518a2806c4b55d6346924b6` at
  03:50 UTC, and CI run **50435609393** (push on `main` at `ad00f0649`) completed/success, with its Deploy
  API and Deploy Web runs. The recent main CI runs are **13 success, 0 cancelled** (and 1 still running):
  `01a64d076` success, `76bb3305f` success, `521a9abaa` success, `3fdc31915` and `a99dd7a28` in progress.
  Main commits keep their own CI group and run to the end.
- **Fix:** `.github/workflows/ci.yml` (`ci-${{ github.ref == 'refs/heads/main' && github.sha || github.ref }}`,
  `cancel-in-progress` only off `main`), PR #2805 (`c27e00778`). **Outcome:** verified fixed.

### #2240 — Scope and queue checks exceed the default git stdout buffer

- **Live release SHA check:** on `ad00f0649`, the task registry `docs/plans/assignments.json` is
  **1,678,332 bytes** (above the 1 MiB default `execFileSync` stdout buffer). Reading the current registry
  through the shipped bounded reader (`readGitOutput(["show","origin/main:docs/plans/assignments.json"])`
  from `scripts/provenanceGitOutput.mjs`) returns **1,684,887 bytes** in 267 ms with no ENOBUFS;
  `node scripts/scope-check.mjs QA-verify-newer-fixed-bug-issues` exits with no ENOBUFS output (0 lines);
  `scripts/provenanceGitOutput.test.ts` passes **16/16**.
- **Fix:** `scripts/provenanceGitOutput.mjs` used by `scripts/branch-cleanup.mjs`,
  `scripts/classifyCiChange.mjs` and `scripts/deployWebCatchUp.mjs` (64 MiB bounds), PR #2365
  (`b9a58c939`). **Outcome:** verified fixed.

### #3049 — Flaky: install bar 'Escape closes the bar like Close' asserts before the close finishes

- **Live check:** in this chat's browser at 393×852 on `https://skipwait.me/explore?q=designer`, the
  install bar "Save SkipWait to your home screen" (with "Add to home screen" and "Close") was visible.
  Pressing Escape ran the bar's close (dismissal stored as `1797652161187` in
  `skipwait-install-bar-dismissed-v1`) and the bar is **gone** on the next commit; no bar remains.
- **Live release SHA check:** on `ad00f0649` (contains `1204537fb`),
  `client/src/components/install/installBar.test.tsx` passes **17/17** in each of **4 consecutive runs**,
  including "Escape closes the bar like Close".
- **Fix:** `client/src/components/install/InstallBar.tsx` (Escape listener attached in the layout effect
  that paints the bar), PR #3050 (`1204537fb`). **Outcome:** verified fixed.

## Outcome

- **Closed with this evidence (12):** #3402, #3397, #3164, #3152, #3150, #3148, #3041, #3039, #2843,
  #2804, #2240, #3049. Each has one evidence comment naming the live release SHA and the check.
- **Left open:** none. No issue still reproduced: the live checks above pass. Where a live signed-in UI
  was needed (#3152) or no open zero-file pull request existed (#3164), the limit is stated in that issue's
  entry and the exact shipped check was run at the live release SHA (`ad00f0649`).
- No issue was closed on code reading alone, and no code, schema, migration, route, switch, environment
  key, dependency, price, money, login, identity, privacy or legal text changed (docs-only).
