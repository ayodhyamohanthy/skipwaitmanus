# DEPLOY-incident-close-all: two duplicate "Deploy failed: Deploy Web" incidents stay open because the notify step closes only one on success, so light 7 holds every landing

| Field | Value |
|---|---|
| Task / tier | `DEPLOY-incident-close-all` / Tier 2 |
| Lane / branch | `deploy-incident-close-all` / `agent/queue/deploy-incident-close-all` |
| Depends on | none (shares `.github/workflows/deploy-pages.yml` and `deploy-api.yml` with no open row, D-827) |
| Tracked issue | #3846, #3847 (open, incident) |
| Checked | main `4260c8921` (live read 2026-12-20), D-827 |

## Why

D-212's light 7 ("No open incident") is red while any open `incident` issue exists, and a red
light 7 holds every landing (`scripts/nextTaskReleaseCore.mjs:22-40`; the picker printed
"Live release e2f7ca72 has red lights 7: landings only are held (D-212)"). Two duplicate
`Deploy failed: Deploy Web (Cloudflare Pages)` incidents are open for the same failed run:

- **#3846** (created 2026-12-20T03:03:57Z) — body `Deploy failure — workflow: Deploy Web (Cloudflare Pages), commit: f4927d3953279cc07c29029804f3cc8a19241564, run: …/actions/runs/50567990942` plus the "API did not converge … the web was NOT deployed (REL-rollback-skew)" line; created by the "Record that the web was not deployed because the API did not converge" step (`deploy-pages.yml:127-149`).
- **#3847** (created 2026-12-20T03:03:58Z) — the same marker line only; created by the "Notify sync status" step (`deploy-pages.yml:180-215`).

Both steps ran on the same failed run and each created an incident because neither saw the
other's issue yet (the "Record…" step lists open incidents by exact title; the notify step lists
them through `actions/github-script` and creates when `open.find(ours)` is undefined).

On the next successful Deploy Web, the "Notify sync status" step closes only the first matching
open incident (`const existing = open.find(ours); … if (existing) { … state: 'closed' }`,
`deploy-pages.yml:194-201`, the same in `deploy-api.yml:485-492`), and the release verify
"Release verified" step closes only `Release not verified: ` incidents
(`.github/workflows/release-verify.yml:100-108`). So one duplicate stays open, light 7 stays red
and every landing stays held (D-212) until a second successful deploy happens to close it.

Live on 20 Dec 2026 (main `4260c8921`):

| Read | Answer |
|---|---|
| `gh issue list --label incident --state open` | #3846 and #3847, both `Deploy failed: Deploy Web (Cloudflare Pages)`, both for commit `f4927d395`, run 50567990942 |
| `gh run list --workflow "Deploy Web (Cloudflare Pages)"` | last success `e2f7ca72c` (00:46:49Z); `f4927d395` failed 02:01:06Z, `d4e25aed0` failed 03:00:20Z; newer runs cancelled or in progress |
| Picker board | "Live release e2f7ca72 has red lights 7: landings only are held (D-212)" |

Source on main `4260c8921`:

- `.github/workflows/deploy-pages.yml:127-149` — the "Record that the web was not deployed
  because the API did not converge" step creates an incident by exact title when none is open.
- `.github/workflows/deploy-pages.yml:180-215` — the "Notify sync status" step: `open.find(ours)`
  and a single `issues.update({ state: 'closed' })` on success.
- `.github/workflows/deploy-api.yml:467-505` — the same single-close notify step.
- `.github/workflows/release-verify.yml:100-108` — closes only `Release not verified: ` incidents.
- `scripts/releaseSmoke.test.ts:460-500` — pins the notify `ours` matcher and the did-not-converge
  body marker; it does not pin closing every duplicate or the duplicate-creation race.

No open row or pull request covers this: `REL-release-verify` (D-212) built the lights and the
notify step; `OPS-deploy-incident-retitle` (D-212) made a retitled incident still close; the
duplicate creation and the single-close behaviour are not registered.

## What to build (`owns`)

- **`.github/workflows/deploy-pages.yml`**: in the "Notify sync status" step, on success close
  **every** open incident that matches `ours` (loop over `open.filter(ours)`), not only the first;
  in the "Record that the web was not deployed because the API did not converge" step, do not
  create a second incident when the notify step will create one — comment on the existing
  matching incident (title or body marker) or leave creation to the notify step, so one failed run
  yields one incident.
- **`.github/workflows/deploy-api.yml`**: the same close-every-matching-incident loop in its
  "Notify sync status" step.
- **`scripts/releaseSmoke.test.ts`** (red first): pin that both workflows close every matching
  open incident on success (the script loops over `open.filter(ours)`), and that the
  did-not-converge step reuses an existing incident (title or marker) instead of creating a
  second one.
- **`docs/plans/DEPLOY-incident-close-all.md`** and **`docs/plans/assignments.json`**: this packet
  and the row.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any session** sees light 7 green once the live release is healthy: a successful deploy closes
  every duplicate `Deploy failed` incident for its workflow, and one failed run opens one incident.
- **Truth:** the incident count matches the real failures; no duplicate incident keeps a red light.
- **First page and other inputs unchanged:** the retitled-incident match (`ours`), the
  `Release not verified: ` close path, the release verify lights and every other deploy step stay
  as today.
- **Failure stays honest:** a failed deploy still opens or comments on its one incident; a
  notification error stays non-fatal.
- **No new cost or risk:** workflow script and tests only; no provider, dependency, table, key or
  paid service.

## Acceptance

- Red-first `scripts/releaseSmoke.test.ts`; affected workflow suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After the next successful Deploy Web, `gh issue list --label incident --state open` answers no
  `Deploy failed: Deploy Web (Cloudflare Pages)` incident (both #3846 and #3847 closed), and the
  picker's live release lights show light 7 green.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `4260c8921`): `gh issue list --label incident --state open` (#3846,
  #3847), `gh issue view 3846/3847`, `gh run list --workflow "Deploy Web (Cloudflare Pages)"`,
  picker board "Live release e2f7ca72 has red lights 7".
- `.github/workflows/deploy-pages.yml:127-149,180-215`; `.github/workflows/deploy-api.yml:467-505`;
  `.github/workflows/release-verify.yml:100-108`; `scripts/releaseSmoke.test.ts:460-500`;
  `scripts/nextTaskReleaseCore.mjs:22-40`.
- D-212, D-240, D-520, D-437, D-434, D-200, D-085.

## Status

- DEPLOY-incident-close-all: done — 2d63a19d7 — new-provider-18/deepseekv4.1-flash-1214 · e913 — 2026-12-20 — branch agent/queue/deploy-incident-close-all. `deploy-pages.yml` and `deploy-api.yml` "Notify sync status" now close every matching open incident on success (`open.filter(ours)` loop) and comment on the first match on failure; the `deploy-pages.yml` "Record that the web was not deployed because the API did not converge" step now only comments on an existing matching incident (title or body marker) and never creates a second one, leaving creation to the notify step. Red-first `scripts/releaseSmoke.test.ts`: 5 new/updated assertions failed before the fix; after, 62/62 pass. `pnpm check`, token audit, migration lint, deploy-trigger check and `pnpm build` green; full local vitest 26,507 passed / 70 skipped with 3 known macOS script-process failures (`branchHygiene`, `syncClone`, `syncTidy`). Live 20 Dec 2026: #3847 closed by the 03:51Z successful Deploy Web and #3846 closed by the 04:32Z successful Deploy Web (`6c6d5c739`); `gh issue list --label incident --state open` answers none.
