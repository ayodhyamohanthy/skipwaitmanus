# Fixed bug issues: live verification 4 (QA-verify-unmarked-fixed-bug-issues, D-884)

Three open issues (#2823, #3449, #3404) are fixed in code on `main` and already in the live canonical
release but still open because no queue row or QA marker can close them. Each is checked below against
live skipwait.me and its live API; every issue is closed only where the check passes. No issue is closed
on code reading alone.

| Field | Value |
|---|---|
| Checked | 2026-12-20, 12:10–12:20 UTC |
| Live API | `47fb0d2009d57b06c929d75656ef3399380457b7` (`GET /api/health`, `schemaReconciled: true`, `schemaReconcileState: "ready"`) |
| Live web | `cb156940c7b8b99cb02c63b44bb9074c69a4988f` (`<meta name="git-commit">` on `/`) |
| Method | `curl` for the HTML pages, a fresh Playwright headless Chromium context per width (no saved location, connection country India) for `/jobs?page=2` and `/jobs?page=3`, the shipped Vitest file on the tree, and GitHub Actions runs |
| Release contents | Every fixing commit is an ancestor of both live SHAs (`git merge-base --is-ancestor`): `45e94e29e`, `fa92e9c46`, `2822fce0f` |
| CI on live | CI `50606162301` success on live web `cb156940c`; CI `50618589234` success on `db05237f3` (contains PR #2859), all four `e2e journeys` shards success |

## One row per issue

| Issue | Live check | Result | Live release SHA | Date | Fixing PR | Outcome |
|---|---|---|---|---|---|---|
| #2823 | Latest green main CI run on a commit containing PR #2859 (`45e94e29e` is an ancestor of `db05237f3`): CI `50618589234` success, `e2e journeys (shard 1/4)`–`(shard 4/4)` and the `e2e journeys` aggregator all success; CI `50606162301` on live web `cb156940c` also success | all four e2e shards pass on main (the failure was main-only) | web `cb156940c`, API `47fb0d200` | 2026-12-20 | #2859 (`45e94e29e`) | verified fixed, closed |
| #3449 | Fresh Playwright contexts at 1280×800 and 390×844, no saved location, India default: `/jobs?page=2` and `/jobs?page=3` | both widths settle at `/jobs?location=India&page=2` / `page=3`, 2,984 jobs, pager marks `2` / `3` current; shipped `client/src/pages/jobs/jobsLocationDefault.test.tsx` 5/5 pass | web `cb156940c`, API `47fb0d200` | 2026-12-20 | #3451 (`fa92e9c46`) | verified fixed, closed |
| #3404 | `curl` status and job list on the twelve reported pages plus the 1password control | all 13 answer **200** with "Jobs at &lt;Company&gt;" and a job row (Cloudflare, Databricks, Datadog, Deliveroo, Elastic, Flexport, GoDaddy, HelloFresh, Helsing, JFrog, SpaceX, Verkada, 1Password); #2912 is the closed duplicate | web `cb156940c`, API `47fb0d200` | 2026-12-20 | #3424 (`2822fce0f`) | verified fixed, closed |

## Detail

### #2823 — Main red: install bar e2e fails at 320x568

- **Live-release evidence:** PR #2859 (`45e94e29e`) is an ancestor of both live SHAs. Main CI run
  `50618589234` on `db05237f3` (which contains `45e94e29e`) concluded **success**, with
  `e2e journeys (shard 1/4)`, `(shard 2/4)`, `(shard 3/4)`, `(shard 4/4)` and the `e2e journeys`
  aggregator all success. Main CI run `50606162301` on the live web commit `cb156940c` also concluded
  success. The failure was main-only, so the green main run is the check.
- **Fix:** PR #2859 (`45e94e29e`). **Outcome:** verified fixed.

### #3449 — Live QA: /jobs page=2 resets to page 1 under country default

- **Live-release evidence:** fresh Playwright Chromium contexts at 1280×800 and 390×844 with no saved
  location (India default):
  - `/jobs?page=2` → `https://skipwait.me/jobs?location=India&page=2`, `2,984 jobs match this search`,
    pager `Previous 1 2 3 4 … 60 Next` with `2` marked current.
  - `/jobs?page=3` → `https://skipwait.me/jobs?location=India&page=3`, `2,984 jobs match this search`,
    pager `Previous 1 2 3 4 5 … 60 Next` with `3` marked current.
  - Shipped `client/src/pages/jobs/jobsLocationDefault.test.tsx`: 5/5 pass.
- **Fix:** PR #3451 (`fa92e9c46`). **Outcome:** verified fixed.

### #3404 — Twelve company pages answer 503: a failing board is refused before the stale-board open read runs

- **Live-release evidence:** `curl -s -o /dev/null -w '%{http_code}' https://skipwait.me/explore/<slug>`
  on the twelve reported pages plus the 1password control: all **200**, each page carrying its
  "Jobs at &lt;Company&gt;" heading and a job row ("Request now · goes to &lt;Company&gt; employees as
  they join"). #2912 is the closed duplicate.
- **Fix:** PR #3424 (`2822fce0f`). **Outcome:** verified fixed.
