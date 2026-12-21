# DEPLOY-incident-4166: incident #4166 repair — bound the Deploy Web API wait, share one main CI concurrency group, and treat a cancelled CI run as no verdict (D-212, D-509, D-520 (5), D-166)

Fixes incident: #4166

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-incident-4166` / Tier 2 |
| Lane / branch | `deploy-incident-4166` / `agent/queue/deploy-incident-4166` |
| Depends on | none |
| Tracked issue | incident #4166 (`Deploy failed: Deploy Web (Cloudflare Pages)`, open, light 7 red) |
| Checked | main `7d776ed02` (reads 21 Dec 2026), D-977 |

## Why

Incident #4166 opened at 2026-12-20T23:30:25Z, "Deploy failed: Deploy Web (Cloudflare Pages)": Deploy Web run
`50685083857` (head `0e26cfb762bea1256e24f0a31fcfe1a2d35fd021`, created 21:54:56Z) was cancelled at 23:30:30Z while
its deploy job sat in `Wait for the live API to run this commit` (job started 22:45:46Z, cancelled 23:30:29Z), about
43m41s into the 45-minute `RELEASE_API_WAIT_MINUTES: "45"` budget (`.github/workflows/deploy-pages.yml:118-129`).
The open incident is light 7 red on the live release: `GET https://skipwait.me/` carries
`git-commit` `1bec87b3a29da86596e3085d0322b3ff0c1e2241`, live `GET https://skipwait.me/api/health` answers
`commitSha` `d9d5eb90da9d8a0d5356e5fbb7339b7af5721f92` while main is `7d776ed02`, and
`node scripts/next-task.mjs --claim` printed `Live release 1bec87b3 has red lights 7: landings only are held (D-212)
... Only its explicitly registered repair and documentation-only pull requests may land (D-520 (5))`.

The queue has no registered repair for it:

- `releaseFixTasks` (`scripts/nextTaskCore.mjs:2147-2155`) gives a task repair priority only when its `note` carries
  a standalone `Fixes release: <40-hex>` or `Fixes incident: #<n>` line naming the observed incident
  (`releaseLandingHold`, `:2109-2114`). No row in `docs/plans/assignments.json` carries `Fixes incident: #4166`, so
  the picker has no repair to hand out and auto-land will not land one.
- Three fixes for the same incident are already pushed but unlanded, each on a branch the queue gate refuses because
  none is a registered row branch (`scripts/queue-gate.mjs:73-88` accepts only `agent/queue/<row>` named in
  `assignments.json`, `agent/bug/<issue>-<slug>`, docs-only, `dependabot/*`, or the owner's `owner-direct` label;
  `validateAssignments` requires row branches to match `agent/<owner>/<slug>`, `scripts/nextTaskCore.mjs:925`):
  - PR #4168 `fix/web-api-wait-bound` (head `97c52a04c`): `.github/workflows/deploy-pages.yml` sets
    `RELEASE_API_WAIT_MINUTES` `"45"` → `"12"` with its comment and failure message, `scripts/rollbackTarget.mjs`
    header comment and `scripts/rollbackTarget.test.ts` pin;
  - PR #4169 `fix/ci-queue-concurrency` (head `61eb95d51`): `.github/workflows/ci.yml` changes the concurrency group
    to `ci-${{ github.head_ref || github.ref_name }}` so main shares one group with `cancel-in-progress: false`; it
    does not yet update `scripts/ciMarkerSkip.test.ts:267-273`, which still pins the old
    `ci-${{ github.ref == 'refs/heads/main' && github.sha || github.ref }}` group;
  - PR #4179 `fix/release-gate-cancelled-runs` (head `c0a1a67fe`): `scripts/require-green-release.mjs` treats
    `cancelled` and `skipped` CI runs as no verdict (the newest real conclusion decides by run id; all-cancelled or
    skipped still refuses and names the dispatch), `scripts/requireGreenRelease.test.ts`, and the
    `.github/workflows/deploy-pages.yml` release-gate comment.
- The failure still reproduces on the live queue (reads 2026-12-21 ~00:10Z): Deploy Web run `50692579415` (head
  `2880bd2c3`, created 23:06:44Z) failed at 23:48:56Z at `Require green CI on this exact commit` because that
  commit's only CI run `50692579408` was cancelled at 23:48:25Z; main CI runs `50693121427`, `50693710739`,
  `50693993741`, `50695345065` and `50696150570` also concluded cancelled, while `50696215061` (`44653a1ad`),
  `50696812761` (`8f4b3a928`), `50697596091` (`07cb3256c`), `50698176117` (`e5a5719c4`) and `50698970443`
  (`22bc6a1c1`) sat queued or in progress. `.github/workflows/ci.yml:11-15` still keys each main commit to its own
  group (`ci-<sha>`), so a fast main queues one full run per merge.

## What to build (`owns`)

One registered incident repair on `agent/queue/deploy-incident-4166`, taking over the content of the three branches
above. Rebuild their commits on this row branch and keep the existing `fix/*` PRs (#4168, #4169, #4179) as evidence,
not as a second landing path.

1. **Bound the web deploy's API wait (from PR #4168).** `.github/workflows/deploy-pages.yml`: in the
   `Wait for the live API to run this commit` step (`:118-129`) set `RELEASE_API_WAIT_MINUTES: "12"`, update the
   comment to 12 minutes and name the reason (one web deploy held a runner for 43m41s while 95 runs queued behind it),
   and update the did-not-converge message (`:139`) to 12 minutes. Keep the fail-closed rule: no 200
   `state: "ready"` in time skips the Pages deploy and the live web keeps its release; the web catch-up re-dispatches
   after the API converges. `scripts/rollbackTarget.mjs:25` header comment to (12); `scripts/rollbackTarget.test.ts:285`
   pin to `"12"` while keeping the classify/wait/deploy order and fail-closed assertions.
2. **Stop the main CI queue growing (from PR #4169).** `.github/workflows/ci.yml:11-15`: share one concurrency group
   for main and for a branch with its pull request, `group: ci-${{ github.head_ref || github.ref_name }}`, with
   `cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}` unchanged so a started main run is never cancelled
   and a newer pending run replaces an older pending run. Update the comment to say `github.head_ref` is the branch on
   a pull request, `github.ref_name` is `main` on a main push, and `ref_name` alone is `<pr>/merge` on a pull request.
   Update the concurrency pin in `scripts/ciMarkerSkip.test.ts:267-273` to the new block; keep its trigger and job
   runner pins unchanged.
3. **Cancelled CI is no verdict (from PR #4179).** `scripts/require-green-release.mjs`: ignore `cancelled` and
   `skipped` runs when deciding; the newest remaining run by run id decides (an older green never hides a newer red);
   a commit whose every run was cancelled or skipped still refuses, with the reason telling the operator to dispatch
   the CI workflow on main for that sha and re-run the workflow; a real failure, neutral, action_required, stale,
   startup_failure or missing conclusion stays red; missing, pending and timeout behavior unchanged. Update the
   `.github/workflows/deploy-pages.yml` release-gate comment (`:41-45`) and `scripts/requireGreenRelease.test.ts`
   (cancelled/skipped only refused with the dispatch instruction; green plus cancelled/skipped green in either order;
   a newer real failure still red; keep every existing refusal case).
4. **Row bookkeeping.** Update this packet's Status line and the row file's status in the landing PR (D-942 own-row
   rule) and emit `--report landed` with the merge commit.

No other files are in this row. No application runtime, schema, migration, switch, environment key, dependency,
provider call, price, money, login, identity, privacy, legal or ranking-order change. After this repair lands the
existing `fix/*` PRs #4168, #4169 and #4179 may be closed or marked superseded by the row's landing report.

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
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal change.

## Sources

- Incident #4166 (open, opened 2026-12-20T23:30:25Z, `Deploy failed: Deploy Web (Cloudflare Pages)`, body: Deploy
  cancelled — workflow Deploy Web (Cloudflare Pages), commit `0e26cfb76`, run `50685083857`).
- Deploy Web run `50685083857` (created 21:54:56Z, deploy job started 22:45:46Z, `Wait for the live API to run this
  commit` cancelled 23:30:29Z, run completed cancelled 23:30:30Z); Deploy Web run `50692579415` (head `2880bd2c3`,
  created 23:06:44Z, failed 23:48:56Z at `Require green CI on this exact commit`); CI run `50692579408` (head
  `2880bd2c3`, created 23:06:44Z, cancelled 23:48:25Z); main CI runs queued/in progress at ~00:10Z on `44653a1ad`,
  `8f4b3a928`, `07cb3256c`, `e5a5719c4` and `22bc6a1c1`.
- Live reads 21 Dec 2026 ~00:09Z: `GET https://skipwait.me/api/health` (`commitSha
  d9d5eb90da9d8a0d5356e5fbb7339b7af5721f92`); `GET https://skipwait.me/` (`git-commit
  1bec87b3a29da86596e3085d0322b3ff0c1e2241`). Main at registration `7d776ed02`.
- PRs #4168 (`fix/web-api-wait-bound`, head `97c52a04c`), #4169 (`fix/ci-queue-concurrency`, head `61eb95d51`) and
  #4179 (`fix/release-gate-cancelled-runs`, head `c0a1a67fe`); branches `fix/web-api-wait-bound`,
  `fix/ci-queue-concurrency`, `fix/release-gate-cancelled-runs`.
- Code on main `7d776ed02`: `.github/workflows/ci.yml:11-15`, `.github/workflows/deploy-pages.yml:24-26,41-45,118-139`,
  `scripts/queue-gate.mjs:73-88`, `scripts/nextTaskCore.mjs:925,2109-2115,2147-2155`,
  `scripts/ciMarkerSkip.test.ts:267-273`, `scripts/rollbackTarget.test.ts:285`.
- Decisions: D-212, D-376, D-520 (5), D-509, D-370, D-166, D-942, D-200, D-085.

## Status

Registered by CEO review (D-977, 21 Dec 2026) on main `7d776ed02`; status `todo`, not built.
