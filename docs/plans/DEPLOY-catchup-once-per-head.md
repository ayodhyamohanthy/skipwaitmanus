# DEPLOY-catchup-once-per-head: the once-per-head guard spends a head on a decision about an older target, so the newest green commit cannot ship on its own (#5808)

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP · P0 (computed from `Fixes incident: #5808`).** [Decision](../decisions/D-PENDING-ceo-review-deploy-catchup-once-per-head-20261227.md) · `agent/queue/deploy-catchup-once-per-head` · no dependencies · owns `scripts/catchUpOncePerHead.mjs`, `scripts/catchUpOncePerHead.test.ts`, this packet, its task row file and `docs/plans/assignments.json`. Implementation needs a separate assignment.

**Human:** a merged fix sits on `main`, its own CI is green, every deploy run reports success, and the site keeps serving the older build. The incident is invisible from the outside — `/api/health/ready` answers `ready` and no workflow is red — and it holds every landing while open (release light 7). A seeker or referrer does not see an error; they just do not get the fix or the page that was merged.

## Evidence (26-27 Dec 2026; main `3b2761dc1`, live release `922e42d7`)

**The incident is open and holds the board.** Issue #5808 (`incident`, created 26 Dec 2026 15:48:06Z) is open. The picker's live-release reader printed `Live release 922e42d7 has red lights 7` at 00:45 IST on 27 Dec 2026. Light 7 is "No open incident" (`docs/plans/ENTERPRISE-PIPELINE.md` §4), so D-212 holds every landing except its explicitly registered repair and documentation-only pull requests (D-520 (5)). No row on main `75071adad` carries `Fixes incident: #5808`, so no registered repair exists yet.

**Runs measured in issue #5808, in order:**

- **14:55:29Z, run 51964332976** (Deploy API catch-up, event head `362a221c5`) reached its decision step and decided about `d1d7357a1f05`, not the head: `catch-up-once: every earlier run for d1d7357a1f05e9295da37a17afb87b005e86b878 skipped before deciding; deciding d1d7357a1f05e9295da37a17afb87b005e86b878 now` / `Deploy API catch-up skipped: no API-path change between live 8a490d504b55 and d1d7357a1f05`.
- **15:07:02Z**, CI on `362a221c5` concluded green (CI run 51963635003).
- **15:07:03Z, run 51965690092** (Deploy API catch-up, same event head `362a221c5`): `catch-up-once: 362a221c56e34a52c9eafffc345fa19105dba7cd was already decided by run 51964332976 (completed/success); skipping this repeat` — nothing dispatched.
- **14:55:58Z bot-dispatched Deploy API run 51964386979** (head `362a221c5`) resolved at 14:57:10Z `deploy-target: ship - production is behind at 8a490d504b55 and this run carries it forward to d1d7357a1f05`, and shipped `d1d7357a` at 15:10:32Z — one commit behind its own head.
- **Twice earlier that evening:** run 51960202520 (head `8a490d504`) decided `81866c7fd` and skipped `no API-path change between live 9d2a74667 and 81866c7fd`; run 51962438446 then reported `8a490d504 was already decided by run 51960202520 (completed/success); skipping this repeat`.

**Code read on main `3b2761dc1`:**

- `scripts/catchUpOncePerHead.mjs:43` takes `event?.workflow_run?.head_sha` as the head, and `:46` lists actions runs for that head (`…/actions/workflows/${workflowFile}/runs?head_sha=${head}&per_page=50`).
- `:65-71` drops only the current run and cancelled runs, orders the rest by `created_at`; `:73-77` skips when a sibling is still in flight; `:81-96` asks the first five earlier runs whether they reached their decision step (`runReachedItsDecision`, `:107-125`: any `Decide whether…` step whose conclusion is not `skipped`); `:98-100` prints `skip=true` naming the first one that did.
- Nothing in that path checks **which commit** the earlier run judged. The three catch-up decisions compute their own target as the newest green main commit (`scripts/deployApiCatchUp.mjs:96-110` — `const target = redHeadTarget`; `deployWebCatchUp.mjs` and `releaseVerifyCatchUp.mjs` likewise), so a run raised for head `H` while `H`'s CI was still in flight judges older green `T`, decides or skips against `T`, and is recorded as `H`'s decision. When `H`'s own CI later concludes green, the catch-up raised by that completion is skipped by the guard; `H` is never judged.
- All three workflows use the guard before their decision step: `.github/workflows/deploy-api-catch-up.yml:48`, `deploy-web-catch-up.yml:56`, `release-verify-catch-up.yml:50`.
- `scripts/catchUpOncePerHead.test.ts` covers unreadable history, an in-flight sibling, a skipped decision, a completed decision, a cancelled run and no head; no test covers an earlier run raised before the head's own CI concluded green.

**Not covered:** the board (1,599 rows on `3b2761dc1`) and open pull requests checked 27 Dec 2026 show no row or pull request for incident #5808 or the once-per-head guard. `QUEUE-catch-up-once-per-head` and `QUEUE-catch-up-any-earlier-run` are done rows that built the guard and its in-flight/cancelled rules; neither changes this gap. The issue says it is for the pipeline owner to pick a shape.

## What to build (`owns`)

**Shape chosen (issue #5808's second direction): a run for head `H` counts as `H`'s decision only when it was created at or after `H`'s own CI first concluded green.**

- **`scripts/catchUpOncePerHead.mjs`**:
  - read the CI workflow runs for the event head (`GET ${api}/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${head}&per_page=50`, bearer `GITHUB_TOKEN`, the same headers and 20 s `AbortSignal.timeout` as the existing run list) and take `greenAt` as the `updated_at` of the earliest run with `conclusion === "success"`;
  - count an earlier catch-up run for `H` as a decision only when `Date.parse(run.created_at) >= Date.parse(greenAt)` — a run created before `H`'s own CI was green could only have judged an older target; runs created at or after `greenAt` keep today's rules exactly (reached its `Decide whether…` step and did not skip);
  - if the CI runs cannot be read (non-2xx, timeout, malformed body, no green run at all), fail open: `skip=false` and a clear stderr line, the same rule as every other error path in the script;
  - keep the in-flight sibling skip, the "a skipped decision does not consume the head" rule, the cancelled-run rule and the `event`-names-no-head path unchanged.
- **`scripts/catchUpOncePerHead.test.ts`** (red first):
  - the #5808 ordering: an earlier run for `H` created at 14:55:29Z that reached its decision step (having judged an older target) and `H`'s own CI run concluding success at 15:07:02Z → `skip=false`, this run decides `H`;
  - an earlier run for `H` created after `H`'s own CI concluded green (say 15:07:04Z) and that reached its decision step → `skip=true`, a repeated CI completion for `H` still does not decide twice;
  - unreadable CI runs for `H` → `skip=false`;
  - the six existing cases stay green unchanged.
- **`docs/plans/DEPLOY-catchup-once-per-head.md`**, **`docs/plans/tasks/1485-DEPLOY-catchup-once-per-head.json`**, **`docs/plans/assignments.json`** — row state only (the note carries the line `Fixes incident: #5808`, which is what makes this row the incident's registered repair under `releaseFixTasks` in `scripts/nextTaskCore.mjs:2430-2438` and computes its P0 level at `scripts/nextTaskPriority.mjs:139-141`).

**Not in scope:** changing the target resolver or #4596's target-not-tip decision (`deployApiCatchUp.mjs`, `deployWebCatchUp.mjs`, `releaseVerifyCatchUp.mjs`), the workflow gates, the dispatch steps, the release verifier, or simplifying the guard back to one run per head. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change. No edit to `docs/plans/QUEUE-catch-up-once-per-head.md` or the done packets.

## 10/10 precheck (D-437)

- **Every catch-up workflow:** the fix is in the shared guard, so Deploy API catch-up, Deploy Web catch-up and Release verify catch-up all take the same ordering rule; each keeps its own target resolver and gates unchanged.
- **The #5808 case:** a head `H` that reaches green while an earlier in-flight-window catch-up already judged `T` gets its own decision and ships by itself on the next catch-up, with no newer commit needed.
- **No pile-up regression:** repeated CI completions for `H` after `H`'s CI is green still produce one decision (the D-865 invariant); an in-flight sibling still skips the repeat; a skipped decision still does not consume `H`; a cancelled run is ignored; any unreadable input fails open to `skip=false`.
- **Error, timeout, offline:** every new read is wrapped by the same fail-open rule (`skip=false`); no new exception path and no new required secret.
- **Truth:** no copy or user-facing claim changes; the pipeline report stays honest because `H` is judged by its own decision instead of being reported as already decided.

## Acceptance

- Red-first tests fail before the change and pass after: `pnpm vitest run scripts/catchUpOncePerHead.test.ts`; `pnpm check` and the focused `scripts/` suites pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live proof after landing: a green main commit whose CI completes after an earlier catch-up decided an older target is shipped by its own catch-up without a newer commit or a manual dispatch (`deploy-target: ship` names its head), and incident #5808 closes with release light 7 green.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue #5808 (open, labelled `incident`, created 26 Dec 2026 15:48:06Z) and its four measured runs; the picker's release-lights read `Live release 922e42d7 has red lights 7` (27 Dec 2026 00:45 IST); board 1,599 rows on main `3b2761dc1`; main `75071adad` recheck (no `Fixes incident: #5808` row).
- `scripts/catchUpOncePerHead.mjs:43,46,65-71,73-77,81-100,107-125`; `scripts/catchUpOncePerHead.test.ts`; `scripts/deployApiCatchUp.mjs:96-110`; `scripts/deployWebCatchUp.mjs`; `scripts/releaseVerifyCatchUp.mjs`; `.github/workflows/deploy-api-catch-up.yml:48`; `.github/workflows/deploy-web-catch-up.yml:56`; `.github/workflows/release-verify-catch-up.yml:50`; `scripts/nextTaskCore.mjs:2430-2438`; `scripts/nextTaskPriority.mjs:139-141`; `docs/plans/ENTERPRISE-PIPELINE.md` §4.
- D-212, D-520 (5), D-509, D-1275, D-153, D-434, D-200, D-085.

## Status

- DEPLOY-catchup-once-per-head: todo — registered by CEO review (decision file `D-PENDING-ceo-review-deploy-catchup-once-per-head-20261227`, 27 Dec 2026) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 190e — no implementation yet.
