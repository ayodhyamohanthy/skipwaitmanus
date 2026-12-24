# REL-api-sample-truth: one health answer names an instance, not the release

| Field | Value |
|---|---|
| Task / tier | `REL-api-sample-truth` / Tier 2 |
| Lane / branch | `rel-api-sample-truth` / `agent/queue/rel-api-sample-truth` |
| Packet | `docs/plans/REL-api-sample-truth.md` |
| Checked | main `e623838a9`, D-1119 |
| Depends on | none |

## Why

Two readers treat one `/api/health` answer as "the release the API is running": the Deploy Web
target resolver and the release reader's light 5. While a Cloudflare container release rolls
out, more than one version answers, so a single sample can be the older one.

Measured 22 Dec 2026 (UTC):

- `refs/tags/api-runtime` = `a1ab409da` (target commit dated 13:07:45Z): the newest verified
  release was `a1ab409da`.
- Deploy Web run #1724 (head `4653cc59e`, started ~13:28Z, finished 13:37Z) recorded
  `release/web-target` = `b61c9ccf` — a commit 7 behind the tag — because its single
  `web-target` sample answered `b61c9ccf`. The live web has carried `b61c9ccf` since.
- At 13:44:24Z the same endpoint answered `a1ab409da`, `state: ready`.
- Between those readings the picker's auto-land printed `live release b61c9ccf is red on
  light 5; only a registered release fix or a documentation-only pull request lands`, and two
  green pull requests (#4354, #4424) reported themselves held by exactly that light.

A red light 5 bounds every landing (D-212/D-520 (5)), so a reader that reports a *proceeding*
rollout as breakage stops the queue's output while every build stays green.

## What to build (`owns`)

- **`scripts/rollbackTarget.mjs`** — `web-target` stops deciding on one sample:
  - read `refs/tags/api-runtime` (the newest verified release) and sample
    `/api/health/ready` up to 5 times over at most 60 seconds;
  - take the newest sample that is equal to, or an ancestor of, the tag's commit;
  - refuse (fail closed, exit 1, the same wording style as now) when no sample is readable,
    when the tag cannot be read, or when every readable sample is off the tag's line;
  - never return a commit the tag does not contain. A sample that is neither equal to nor an
    ancestor of the tag is a divergence and is never a deploy target.
- **`scripts/nextTaskReleaseCore.mjs`** — the API half of light 5:
  - `green` when the served commit equals the tag;
  - `unknown` when the served commit is an ancestor of the tag and the newest Deploy API run
    is younger than the grace window (60 minutes from its `created_at`);
  - `red` when the served commit is neither equal to nor an ancestor of the tag, or when the
    ancestor outlives the window;
  - the light's `detail` says which of the three it was, in words a person reads, with the
    served commit, the tag and the age of the rollout.
- **`scripts/nextTaskReleaseRead.mjs`** — pass what the rule needs and nothing more: the
  api-runtime commit's ancestry is decided with local git (`merge-base --is-ancestor`), never a
  GitHub read, so this adds no REST cost (D-1113); the Deploy API run's `created_at` is already
  read.
- **Tests, red first** — `scripts/rollbackTarget.test.ts` and `scripts/nextTaskRelease.test.ts`
  (extend the existing files; do not create parallel ones):
  - one sample naming an ancestor of the tag is not the target when a later sample names the
    tag;
  - a sample equal to the tag is the target on the first read (no extra reads);
  - every sample off the tag's line refuses, and the refusal names the divergence;
  - an unreadable health endpoint refuses;
  - light 5: ancestor inside the window is `unknown` (and `releaseLandingHold` does not hold);
    ancestor past the window is `red`; off-line commit is `red`; equal is `green`.
- **This packet** — Status line and evidence.
- **`docs/plans/tasks/1383-REL-api-sample-truth.json`** and
  **`docs/plans/assignments.json`** — the row (`node scripts/taskRows.mjs --write`).

No server, API shape, schema, migration, route, switch, environment key, dependency, price,
money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any session landing work:** a green pull request lands while a release is rolling out, and
  stops landing when the served API is off the tag's line or a rollout has stalled past the
  window.
- **Anyone reading the board:** light 5 says *why* it is not green — "rolling out, 12 min into a
  60 min window" is not the same sentence as "the API serves a commit the release does not
  contain".
- **Truth:** the web is never deployed to a commit the verified release does not contain, and a
  real rollback or divergence is red immediately, not after the window.
- **Failure stays honest:** an unreadable API or tag refuses the deploy, as today.
- **No new cost:** the ancestry checks are local git; no new API reads, no new dependency.

## Acceptance

- Red-first tests fail on the current readers and pass after the change; `pnpm check` and the
  focused suites pass; required CI green on the exact head (D-082).
- A live check on the next API release: while `/api/health` answers an ancestor of
  `refs/tags/api-runtime`, the picker prints light 5 as not-green *and not red*, auto-land is not
  withheld, and no Deploy Web run records a `release/web-target` older than the tag.
- A forced off-line value (a commit not on the tag's line, in a test) is red at once.

## Sources

- Live reads 22 Dec 2026: `refs/tags/api-runtime` = `a1ab409da` (13:07:45Z); `/api/health` =
  `a1ab409da` at 13:44:24Z; live web meta = `b61c9ccf`; `release/web-target` on `4653cc59e` =
  `b61c9ccf` (13:37:11Z).
- Picker auto-land line at 13:11–13:14Z; row reports `AGENT-ACT-trust-score` (PR #4354) and
  `AGENT-ACT-company-claim` (PR #4424) held by light 5.
- Code: `scripts/rollbackTarget.mjs` (`web-target`, `liveApiCommit`), `scripts/nextTaskReleaseCore.mjs`
  (`releaseLights`), `scripts/nextTaskReleaseRead.mjs`, `scripts/autoLand.mjs`,
  `scripts/nextTaskCore.mjs` (`releaseLandingHold`).
- D-1119, D-1113, D-1106, D-212, D-520 (5), D-437, D-082.

## Status

- REL-api-sample-truth: takeover — GPT-6.3 Astra · d71f — 2026-12-23 — Inherited `5bcad7a7f`, rescue `4ae82cb8c`. Both Pages jobs sample against `api-runtime`; light 5 grants 60 minutes only to proven ancestors. Baseline failures: 31/108 on `6a0fe88e1`, 14/108 on `5bcad7a7f`. Exact-head CI and next-rollout live acceptance pending.
