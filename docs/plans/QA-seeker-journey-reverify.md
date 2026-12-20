# QA-seeker-journey-reverify: re-run the manual seeker-journey live QA on the current head to verify the merged fixes and close #3844 and #3868 (D-409)

| Field | Value |
|---|---|
| Task / tier | `QA-seeker-journey-reverify` / Tier 2 |
| Lane / branch | `qa-seeker-journey-reverify` / `agent/queue/qa-seeker-journey-reverify` |
| Tracked issues | #3844, #3868 |
| Checked | main `2c7fef07f`, D-860 |

## Why

Two open auto-closing live QA issues from the manual `seeker-journey` mode have no queue row and no open pull request:

- **#3844** (open, `bug`, `automated`, created 2026-12-20T03:00:47Z): "Live QA: seeker-journey /ask#quote — Could not prove: The visible one-referral price matches the free-only allocation" at 320px, run [50572994069](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50572994069) (2026-12-20T02:57:18Z, head `7830dd953`, release API `4834fab2`, web `e2f7ca72`). The live web `e2f7ca72` did not include the smooth-scroll fix yet.
- **#3868** (open, `bug`, `automated`, created 2026-12-20T04:29:48Z): "Live QA: seeker-journey /ask#sent — Could not prove: One UI request, one quoted debit, and its actual sent state" at 320px, run [50580635378](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50580635378) (2026-12-20T04:25:07Z, head `af7d8104d`, release API `4834fab2`, web `4260c892`). The BUG-3868 fix was not in that head.

Both fixes are merged and live:

- `QA-seeker-journey-smooth-scroll` (PR #3851, commit `4350cb797`, merged 2026-12-20T01:39Z): `scripts/live-qa-seeker-journey.mjs:121` creates the contexts with `reducedMotion: "reduce"`, so the keyboard walk's focus snapshot sees the Send button.
- BUG-3868 (PR #3873, commits `ceb3262f3` and `f4fef3e6f`, merged 2026-12-20T04:37Z): the run admits the demo seeker's prefilled contact email and its own uploaded file name in the upload projection.
- Live web `aa70aba2f` includes all three commits (ancestry checked); live API `de39dc424`.

No manual `seeker-journey` run has been dispatched since 50580635378 (04:25Z), so the issues stay open: D-409 says each closes itself when a later live QA run passes for this role and page. No queue row names #3844 or #3868: `QA-seeker-journey-live` (todo, D-462) is the older runner-build row, and `QA-scheduled-capture-starvation` (D-848) covers the scheduled navigate/a11y/network runs, not the manual `seeker-journey` mode.

## What to build (`owns`)

- **Dispatch the manual run on the current head:** `gh workflow run live-qa.yml -f mode=seeker-journey --ref main` (the workflow's `seeker-journey` job runs only on `workflow_dispatch` with `inputs.mode == 'seeker-journey'`; the demo credentials stay in Actions secrets). Wait for the run to finish and read the `seeker-journey` job conclusion and its `summary.json` artifact.
- **If the run passes:** the two issues close themselves (D-409); confirm both are closed, and record in `docs/qa/seeker-journey-reverify.md` the run link, head SHA, release API/web SHAs, the `summary.json` route results and the closed issue numbers.
- **If the run fails:** record the failing step, width, snapshot and summary in `docs/qa/seeker-journey-reverify.md`, leave the issues open, and register the fix row or report the exact failure — do not close the issues by hand and do not weaken the QA script in this row.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No product, copy, price, money, login, identity, privacy, legal, schema, migration, switch, environment key, dependency or ranking change. No QA-script change in this row.

## 10/10 precheck (D-437)

- **The seeker-journey live QA on the current head** completes the quote and sent steps at 320, 390 and 1280 and the two auto-closing issues close on the real passing run.
- **Truth:** the evidence is the actual run's `summary.json` and job conclusion, never a hand-closed issue or a canned reply.
- **Failure stays honest:** a failing run is recorded with its exact step and snapshot and a fix row is registered.
- **No new cost or risk:** one manual Actions dispatch using the existing workflow and secrets; no new provider, dependency, table, key or paid service.
- **Reversible:** docs only.

## Acceptance

- A manual `Live QA (signed in)` `seeker-journey` run on the current head completes; `docs/qa/seeker-journey-reverify.md` records the run link, head SHA, release SHAs and summary; #3844 and #3868 are closed by the passing run (or the failure is recorded and a fix row is registered).
- `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No product, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issues #3844 and #3868; runs 50572994069 and 50580635378 (`summary.json`, `quote-320.yml`, `sent-320.yml`); `scripts/live-qa-seeker-journey.mjs:121`; PR #3851 (`4350cb797`); PR #3873 (`ceb3262f3`, `f4fef3e6f`); live web `aa70aba2f`; live API `de39dc424`; `.github/workflows/live-qa.yml:264-265`; D-409, D-848, D-462, D-437, D-434, D-200, D-085.

## Status

- QA-seeker-journey-reverify: done — 4492060e3 — Kimi k3.1 pro · 6381 — 2026-12-20 — branch agent/queue/qa-seeker-journey-reverify — manual Live QA (signed in) seeker-journey run [50603670608](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50603670608) on main head `4492060e3`: `seeker-journey` job success (08:48:03Z–08:53:04Z), release API/web `22e0c47bdd6a802c80bfc0f57117bd8ff30dca5d` (`stableRelease: true`), `summary.json` 38 routes / 0 failures; `quote` and `sent` pass at 320, 390 and 1280; #3868 closed by the run's bug-filing step at 08:52:51Z and #3844 is closed (08:28:30Z); evidence in `docs/qa/seeker-journey-reverify.md`; docs-only.
