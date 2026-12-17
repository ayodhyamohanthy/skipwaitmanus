# REL-release-verify-starve: release verification verifies during busy landings instead of superseding itself (CEO review, Dec 17 2026)

**Row:** ROADMAP · **Tier:** 2 · **Lane:** rel-release-verify-starve · **Synced to:** D-551

> Read `docs/BRIEF.md`, `docs/DECISIONS.md` (D-085, D-200, D-212, D-240) and `AGENTS.md` first. Any session may add or amend a row through a docs pull request that says why (D-200).

## 1. Finding (CEO review, Claude Code · ec9f, December 17 2026)

Read receipt: main `c7f60ca90`; `docs/DECISIONS.md` through D-548, `.github/workflows/release-verify.yml`, `scripts/release-smoke.mjs`, `scripts/releaseSmokeCore.mjs` and the GitHub API runs/logs for release-verify, Deploy API and Deploy Web read.

The live release light 5 ("Verified live") is never green during busy landings, and the queue holds every runtime landing for it (D-212):

- Live web is `e819e5570` and live API is `8054e337a`; the commit status of the live web SHA and of origin/main `c7f60ca9` is `pending` with **no status entries at all** (no `release/verified` success). Five "Release not verified" incidents are open: #2835 (`fd1ce0fb`), #2892 (`73162b3b`), #2896 (`c3254be3`), #2925 (`befa86fc`) and #2967 (`e819e5570`, opened 16:32:53Z).
- Every workflow_run release-verify run since 16:37 answered `action=superseded`, never `verify`: 50103151771 (16:36:54Z, `e819e5570`) reason `Deploy Web (Cloudflare Pages) run 50102551476 is pending`; 50105892902 (16:49:54Z, `8c74b4e24`) reason `... run 50102551476 is pending`; 50106027412 (16:50:31Z, `8c74b4e24`) reason `... run 50102551476 is in_progress`.
- `scripts/releaseSmokeCore.mjs:270-283 supersededBy(trigger, runs)` treats any active (`queued` or `in_progress`) run of `DEPLOY_WORKFLOWS` on main as superseding: a later run of the same workflow supersedes by time, and a run of the **other** deploy workflow always supersedes (`else return run`, line 279). While main merges every few minutes and deploys queue for 5-20 minutes (Deploy API 50098538585 started 16:15:56Z, Deploy Web 50098538608 started 16:15:56Z, Deploy Web 50102551476 started 16:34), a verify triggered by one surface always sees the other surface's run active, so the smoke never runs, `release/verified` is never set, and no open incident ever closes. The red live release then withholds runtime landings (D-212), not because a release broke but because the monitor superseded itself.
- A manual dispatch (50103505484, 16:38:34Z on `e819e5570`) did run the smoke (`action=verify`) and failed 1 of 18: `FAIL page /settings loads clean — navigation: page.goto: Timeout 45000ms exceeded`, `RELEASE NOT VERIFIED: 1 of 18 checks failed`. The same smoke run by hand at 16:5x passed 17/18 with only `/sitemap.xml` timing out (it answered 200 in 22 s on retry). One navigation timeout on a loaded site files an incident and keeps the release red.

## 2. What to change

- `@scripts/releaseSmokeCore.mjs`: `supersededBy` supersedes only for an active later run of the **same** deploy workflow (the same surface): a Deploy API run does not supersede a Deploy Web trigger and the reverse. The web expected SHA already comes from the newest successful Deploy Web run and the API expected SHA from `refs/tags/api-runtime`, so the two surfaces are independent.
- `@scripts/release-smoke.mjs`: in the browser pass, retry a navigation timeout once (only `TimeoutError` on `page.goto`; never a page error, console error or other check), and when a same-surface deploy completes while the smoke runs, re-plan once against the newest completed deploy instead of filing an incident for the older SHA.
- Tests, red first in `@scripts/releaseSmoke.test.ts`: an active Deploy API run does not supersede a Deploy Web trigger (and the reverse); a later active Deploy Web run supersedes a Deploy Web trigger; a queued re-run of the trigger's own commit does not supersede; a single `page.goto` timeout retries once and a second timeout fails.
- `@docs/DECISIONS.md`: record this ruling (D-551) and note the amendment to D-212's release-verify expectation on a busy main.

Scripts and docs only; no product, money, identity, privacy, sign-in, provider, migration, dependency or switch change. The status context, incident text and close rule stay the same.

## 3. Acceptance

- New tests red before, green after; `scripts/releaseSmoke.test.ts` and `scripts/nextTaskRelease.test.ts` pass; `pnpm check` and required CI are green.
- On live after landing and the next deploy: a `release/verified` success status on the live web SHA, light 5 green, and the next verified release closes every open "Release not verified" incident; `/settings` and `/sitemap.xml` fail only on a real defect.

## 4. Rating

8/10. Strongest counterargument: verifying while the other surface deploys can observe a mixed pair (new web, old API). The existing wait for the API SHA (`--wait-minutes 45`) and the one re-plan make that transient visible instead of filing an incident.

## Status

- Dec 17 2026: registered by CEO review, Claude Code · ec9f (D-551). Docs only.
