# DEPLOY-incident-4166: incident #4166 repair — bound the Deploy Web API wait, share one main CI concurrency group, and treat a cancelled CI run as no verdict (D-212, D-509, D-520 (5), D-376)

Fixes incident: #4166

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-incident-4166` / Tier 2 |
| Lane / branch | `deploy-incident-4166` / `agent/queue/deploy-incident-4166` |
| Depends on | none |
| Tracked issue | incident #4166 (`Deploy failed: Deploy Web (Cloudflare Pages)`, open, light 7 red) |
| Checked | main `7d776ed02` at review, `627e2292c` on 21 Dec 2026 after all three fixes merged, D-977 |

## Why

Incident #4166 opened at 2026-12-20T23:30:25Z, "Deploy failed: Deploy Web (Cloudflare Pages)": Deploy Web run
`50685083857` (head `0e26cfb762bea1256e24f0a31fcfe1a2d35fd021`, created 21:54:56Z) was cancelled at 23:30:30Z while
its deploy job sat in `Wait for the live API to run this commit` (job started 22:45:46Z, cancelled 23:30:29Z), about
43m41s into the 45-minute `RELEASE_API_WAIT_MINUTES: "45"` budget (`.github/workflows/deploy-pages.yml:118-129`).
The open incident is light 7 red on the live release: `GET https://skipwait.me/` carries
`git-commit` `1bec87b3a29da86596e3085d0322b3ff0c1e2241`, live `GET https://skipwait.me/api/health` answers
`commitSha` `d9d5eb90da9d8a0d5356e5fbb7339b7af5721f92` while main was `7d776ed02`, and
`node scripts/next-task.mjs --claim` printed `Live release 1bec87b3 has red lights 7: landings only are held (D-212)
... Only its explicitly registered repair and documentation-only pull requests may land (D-520 (5))`.

The queue has no registered repair for it:

- `releaseFixTasks` (`scripts/nextTaskCore.mjs:2147-2155`) gives a task repair priority only when its `note` carries
  a standalone `Fixes release: <40-hex>` or `Fixes incident: #<n>` line naming the observed incident
  (`releaseLandingHold`, `:2109-2114`). No row in `docs/plans/assignments.json` carries `Fixes incident: #4166`, so
  the picker has no repair to hand out and auto-land touches no pull request while the release is red (D-212, D-376).
- Three fixes for the same incident were pushed on `fix/*` branches with no row in `docs/plans/assignments.json`; all three merged on main by 01:37:33Z while incident #4166 stays open and live web/API remain `1bec87b3a`/`d9d5eb90d`:
  - PR #4168 `fix/web-api-wait-bound` (head `97c52a04c`) **merged 2026-12-21T00:37:26Z as `45c9c31d3`**: it sets
    `RELEASE_API_WAIT_MINUTES` `"45"` → `"12"` in `.github/workflows/deploy-pages.yml` with its comment and failure
    message, `scripts/rollbackTarget.mjs` header comment and `scripts/rollbackTarget.test.ts` pin;
  - PR #4169 `fix/ci-queue-concurrency` **merged 2026-12-21T01:37:33Z as `1109d451a`**: it changes `.github/workflows/ci.yml:11-15` to
    `group: ci-${{ github.head_ref || github.ref_name }}` so main shares one group with `cancel-in-progress: false`
    and updates the `scripts/ciMarkerSkip.test.ts:267-273` pin;
  - PR #4179 `fix/release-gate-cancelled-runs` **merged 2026-12-21T00:45:19Z as `9110c138a`**: it makes `scripts/require-green-release.mjs`
    treat `cancelled` and `skipped` CI runs as no verdict (the newest real conclusion decides by run id; all-cancelled
    or skipped still refuses and names the dispatch), with `scripts/requireGreenRelease.test.ts` and the
    `.github/workflows/deploy-pages.yml` release-gate comment, with all CI checks green.
- The queue gate no longer refuses branch names: the founder's 20 Dec 2026 instruction removed the queue row
  requirement from the merge path (`scripts/queue-gate.mjs:140-151` returns 0 for every pull request before reading
  the branch), so the `fix/*` PRs pass that check. The real gaps are the missing registered repair (`releaseFixTasks`
  returns `[]`, no picker hand-out and no auto-land exemption under D-212/D-376) and `validateAssignments` requiring
  a row branch to match `agent/<owner>/<slug>` (`scripts/nextTaskCore.mjs:925`), so the repair belongs on
  `agent/queue/deploy-incident-4166`.
- The failure still reproduced on the live queue (reads 2026-12-21 ~00:10Z): Deploy Web run `50692579415` (head
  `2880bd2c3`, created 23:06:44Z) failed at 23:48:56Z at `Require green CI on this exact commit` because that
  commit's only CI run `50692579408` was cancelled at 23:48:25Z; main CI runs `50693121427`, `50693710739`,
  `50693993741`, `50695345065` and `50696150570` also concluded cancelled, while `50696215061` (`44653a1ad`),
  `50696812761` (`8f4b3a928`), `50697596091` (`07cb3256c`), `50698176117` (`e5a5719c4`) and `50698970443`
  (`22bc6a1c1`) sat queued or in progress.

## What to build (`owns`)

One registered incident repair on `agent/queue/deploy-incident-4166`. Before editing, read current main and PRs #4168,
#4169 and #4179; never revert a landed fix. All three merged on main by 01:37:33Z (`45c9c31d3`, `9110c138a`,
`1109d451a`): first `git show` them and run the focused tests; restore anything missing from those commits, and if a fix
is absent or reverted, land that missing piece on this row branch as the registered #4166 repair. Then verify the live
recovery and close the row:

1. **Bound the web deploy's API wait (PR #4168, on main `45c9c31d3`).** Verify `.github/workflows/deploy-pages.yml`
   has `RELEASE_API_WAIT_MINUTES: "12"` in the `Wait for the live API to run this commit` step with the 12-minute
   comment and did-not-converge message, `scripts/rollbackTarget.mjs` header says (12), and
   `scripts/rollbackTarget.test.ts:285` pins `"12"`; restore only anything missing. Keep the fail-closed rule: no 200
   `state: "ready"` in time skips the Pages deploy and the live web keeps its release; the web catch-up re-dispatches
   after the API converges.
2. **Stop the main CI queue growing (from PR #4169, head `10d249f1a`).** If not already on main, apply
   `.github/workflows/ci.yml:11-15`: `group: ci-${{ github.head_ref || github.ref_name }}` with
   `cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}` unchanged so a started main run is never cancelled
   and a newer pending run replaces an older pending run; update the comment to say `github.head_ref` is the branch on
   a pull request, `github.ref_name` is `main` on a main push, and `ref_name` alone is `<pr>/merge` on a pull request;
   update the concurrency pin in `scripts/ciMarkerSkip.test.ts:267-273` and keep its trigger and runner pins.
3. **Cancelled CI is no verdict (from PR #4179, head `c0a1a67fe`).** If not already on main, apply
   `scripts/require-green-release.mjs`: ignore `cancelled` and `skipped` runs when deciding; the newest remaining run
   by run id decides (an older green never hides a newer red); a commit whose every run was cancelled or skipped
   still refuses, with the reason telling the operator to dispatch the CI workflow on main for that sha and re-run
   the workflow; a real failure, neutral, action_required, stale, startup_failure or missing conclusion stays red;
   missing, pending and timeout behavior unchanged. Update the `.github/workflows/deploy-pages.yml` release-gate
   comment (`:41-45`) and `scripts/requireGreenRelease.test.ts` (cancelled/skipped only refused with the dispatch
   instruction; green plus cancelled/skipped green in either order; a newer real failure still red; keep every
   existing refusal case).
4. **Row bookkeeping and close-out.** Update this packet's Status line and the row file's status in the landing PR
   (D-942 own-row rule) and emit `--report landed` with the merge commit. If all three fixes are already on main and
   the release has recovered, the row's work is the verification: prove the three changes on main with `git show`,
   the focused tests, required CI, the next Deploy Web run, the closed incident #4166 and green light 7, then set the
   row done.

No other files are in this row. No application runtime, schema, migration, switch, environment key, dependency,
provider call, price, money, login, identity, privacy, legal or ranking-order change. After this repair lands the
existing `fix/*` PRs #4169 and #4179 may be closed or marked superseded by the row's landing report if they have not
merged.

## 10/10 precheck (D-437)

- **Any operator and deploy path:** a Deploy Web run that waits on a slow API gives up after 12 minutes instead of
  holding a runner for 45; failing closed keeps the live web on the release its API runs, and the web catch-up ships
  it once the API converges.
- **Any main commit:** main CI no longer queues an unbounded run per merge; a commit whose only CI run was cancelled
  gets the exact dispatch instruction instead of a false red, while a run that actually failed still refuses.
- **Truth and failures:** cancelled or skipped reaches no verdict; every refusal still names its reason; no test or
  gate is weakened.
- **Money and consent:** no price, plan, payment, login, identity, privacy or legal change.

## Acceptance

- Red-first tests: the new `scripts/requireGreenRelease.test.ts` cases fail before the verdict change and pass after;
  the updated `scripts/rollbackTarget.test.ts` and `scripts/ciMarkerSkip.test.ts` pins fail before their workflow edits
  and pass after.
- `npx vitest run scripts/requireGreenRelease.test.ts scripts/rollbackTarget.test.ts scripts/ciMarkerSkip.test.ts
  scripts/deployWebCatchUp.test.ts scripts/deployApiCatchUp.test.ts scripts/releaseSmoke.test.ts
  scripts/nextTaskRelease.test.ts` passes on the branch merged with current main.
- `pnpm check`, `node scripts/check-deploy-triggers.mjs`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh` and `pnpm build` pass on the branch merged with current main.
- Required CI green on the exact head; the PR lands as the registered incident repair for #4166 (D-212, D-376,
  D-520 (5)); after merge, the next Deploy Web run does not fail on a cancelled CI run, production advances past
  `1bec87b3a`, the open incident #4166 closes when the release verifies, and light 7 turns green.
- If all three fixes are already on main, the row proves that state and closes with the evidence instead of
  re-landing them.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal change.

## Sources

- Incident #4166 (open, opened 2026-12-20T23:30:25Z, `Deploy failed: Deploy Web (Cloudflare Pages)`, body: Deploy
  cancelled — workflow Deploy Web (Cloudflare Pages), commit `0e26cfb76`, run `50685083857`).
- Deploy Web run `50685083857` (created 21:54:56Z, deploy job started 22:45:46Z, `Wait for the live API to run this
  commit` cancelled 23:30:29Z, run completed cancelled 23:30:30Z); Deploy Web run `50692579415` (head `2880bd2c3`,
  created 23:06:44Z, failed 23:48:56Z at `Require green CI on this exact commit`); CI run `50692579408` (head
  `2880bd2c3`, created 23:06:44Z, cancelled 23:48:25Z); main CI runs queued/in progress at ~00:10Z on `44653a1ad`,
  `8f4b3a928`, `07cb3256c`, `e5a5719c4` and `22bc6a1c1`.
- PR #4168 (`fix/web-api-wait-bound`, merged `45c9c31d3`, 00:37:26Z); PR #4179 (`fix/release-gate-cancelled-runs`,
  merged `9110c138a`, 00:45:19Z); PR #4169 (`fix/ci-queue-concurrency`, merged `1109d451a`, 01:37:33Z).
- Live reads 21 Dec 2026 ~00:09Z: `GET https://skipwait.me/api/health` (`commitSha
  d9d5eb90da9d8a0d5356e5fbb7339b7af5721f92`); `GET https://skipwait.me/` (`git-commit
  1bec87b3a29da86596e3085d0322b3ff0c1e2241`). Main at review `7d776ed02`, `627e2292c` after all three fixes merged.
- Code on main `7d776ed02`: `.github/workflows/ci.yml:11-15`, `.github/workflows/deploy-pages.yml:24-26,41-45,118-139`,
  `scripts/queue-gate.mjs:73-88,140-151`, `scripts/nextTaskCore.mjs:925,2109-2115,2147-2155`,
  `scripts/ciMarkerSkip.test.ts:267-273`, `scripts/rollbackTarget.test.ts:285`.
- Decisions: D-212, D-376, D-520 (5), D-509, D-370, D-166, D-942, D-200, D-085.

## Status

- DEPLOY-incident-4166: done — DeepSeek V4.1 Flash · 031b — 2026-12-21 — branch agent/queue/deploy-incident-4166 — verified the three incident fixes on main: 45c9c31d3 (Deploy Web API wait 45 to 12 minutes, deploy-pages.yml:137), 9110c138a (cancelled/skipped CI runs are no verdict, require-green-release.mjs:97-107) and 1109d451a (one main CI concurrency group, ci.yml:23, ciMarkerSkip.test.ts pin); 8 focused test files / 339 tests pass including server/deployTipOnly.test.ts; pnpm check, design-token audit, deploy-trigger check, migration lint and pnpm build pass; Deploy Web run 50733550461 succeeded (release-gate and deploy) and served web 528555206, incident #4166 closed 2026-12-21T05:19:24Z with 0 open incidents, live API 2f9c8e223.
