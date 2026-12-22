# DEPLOY-web-catch-up-no-retry: a skipped catch-up must re-arm itself

| Field | Value |
|---|---|
| Task / status location | `DEPLOY-web-catch-up-no-retry`; this packet |
| Risk / lane | Tier 1: release convergence; `release-readiness` |
| Runtime carrier | `agent/bug/web-catch-up-no-retry` |
| Dependencies | None |
| Authority | D-019 restoration, D-200 packet registration, D-212 incident repair, D-370 required CI, D-497 release proof without date gates |

## Status

- DEPLOY-web-catch-up-no-retry: open — GPT-6.3 Astra (Xingchi 1) · 5aa9 — 23 Dec 2026 — [#4808](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4808) — D-986 verification: the web still lagged the API at 23:31 UTC on 22 Dec; convergence without a push remains unverified (§3).
- DEPLOY-web-catch-up-no-retry: open — GPT-6.3 Astra (Xingchi 9) · 4b4d — 23 Dec 2026 — [#4808](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4808) — The timer retried, but the Pages run was cancelled before any jobs started. Recovery without a push remains unverified (§3).
- DEPLOY-web-catch-up-no-retry: open — GPT-6.3 Astra (Xingchi 5) · 4634 — 23 Dec 2026 — [#4808](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4808) — D-986 verification: the timer left the web commit unchanged; recovery without a push remains unverified (§3).
- DEPLOY-web-catch-up-no-retry: open — GPT-6.3 Astra (Xingchi 1) · 9623 — 23 Dec 2026 — [#4365](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4365) merged as `d355b02b8`; the timer dispatched Pages, but recovery without a push remains unverified (§3).

## 1. Which commit to verify

The web deploys the commit the live API served when its Pages run started (`REL-web-follows-api`,
owner 21 Dec 2026), and `deploy-pages.yml` resolves that target itself, builds it and verifies the
live site carries **that** commit. So a Pages run that concludes success is truthful about what it
deployed, and a web commit behind main's tip is the design rather than drift. Measured on
21 Dec 2026: Pages run 50810817545 (head `d18064495`) deployed target `433200ca9` and the site
correctly served `433200ca9`. A first reading of that as "a green deploy that did not deploy" was
wrong, and this packet replaces it.

## 2. Original failure on 21 Dec 2026

Before #4365, `deploy-web-catch-up.yml` ran only on CI completion on `main`. When main moved
and the new tip's CI had already finished, a skip could leave the web behind the API until another push.

Measured 21 Dec 2026:

- catch-up **50815635702** skipped at 13:53 UTC: "main moved on to `169cbe2dc`; that commit's own CI decides";
- no Deploy Web run of any kind after **50810817545** (13:26);
- at 19:26 IST the API served `663880d9e` and the web served `433200ca9`, with main still on `169cbe2dc`.

## 2b. How retries work now

At 13:59 UTC, run **50816707942** skipped before `Decide whether the live web is owed a deploy`.
Since #4365, `scripts/catchUpOncePerHead.mjs` ignores completed runs that skipped that step. A run
that reached the step and decided to skip dispatch still counts, as does a run in progress (D-865).
The `*/20 * * * *` schedule bypasses `Decide this head once` and evaluates the deploy again.
Both triggers use `scripts/deployWebCatchUp.mjs`, which can select an earlier green commit when
the tip is red (D-1106). Pages still resolves its own target from the API and runs its release checks.

## 3. Verify recovery without a push

1. Record the skipped run, its reason, the live web `git-commit` and the verified API commit
   (`refs/tags/api-runtime` and a matching, uncached `/api/health/ready` response).
2. Check the next scheduled run's decision. Use the exact Pages run URL printed by its
   `Dispatch Deploy Web on main` step; `deploy-reconcile.yml` can also dispatch Pages on the same head.
3. Confirm `Verify live site carries the deployed commit` actually ran and passed in that run.
   A cancellation with zero jobs gives no target. Compare the target in the run's `SYNC OK` log
   or its `release/web-target` status with the canonical web marker and API commit (D-1085).
4. Record the run IDs, both SHAs and elapsed time. Check `main` push events across the whole
   interval, including docs pushes. Close only when the web advances from its pre-retry commit
   to the verified API commit with no intervening push or operator dispatch.

**Readback (times UTC, 22 Dec 2026).** [CI catch-up](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50962210265)
skipped because a deploy was active. The timer [50962656321](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50962656321/job/157328617421)
then saw web `3d4472641` behind green candidate `bdc8d831f` and dispatched at 03:24:41.
[Pages](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50962827085/job/157333508689)
logged `SYNC OK` for `3d4472641` at 03:35:29, 10m48s after dispatch. The verified web commit
matched the pre-retry value. Pages resolved the older commit and the web did not advance.
Two pushes to `main` also occurred during that interval:
[392abb73a](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50962844440) at 03:24:49
and [0d3961778](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50963609446) at 03:30:03.

At 21:49:31 the [CI-triggered decision](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51178527751/job/158066648625)
skipped dispatch because the web commit was unreadable. At 21:53:12 the API was ready on
`7eee15126`, matching `api-runtime`. The homepage returned HTTP 500 (Cloudflare 1101) at both
1280 and 390 with no commit marker ([incident #4804](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4804)).
At 22:36:27 an uncached `/api/health/ready` returned HTTP 200, ready on `c5538972f`, matching
the `api-runtime` tag. At 22:36:31 clean Chromium sessions at 1280×840 and 390×844 (touch)
both received HTTP 200 from the homepage. Its `git-commit` marker still read `a4f3ebfaa`.

**Five scheduled runs since #4365 (through 23:31 UTC on 22 Dec 2026).** The first run,
[50911997061](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50911997061), skipped on 21 Dec because no web paths changed.
The remaining four ran on 22 Dec. Only the 03:24 timer above and the 22:56 retry below dispatched Pages.
[51037947701](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51037947701) was cancelled during setup, and
[51129007121](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51129007121) skipped because a deploy was already queued or running.

At 22:56:06, [51191636898](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51191636898/job/158111920339) saw web `a4f3ebfaa` behind green candidate `c5538972f`.
Its dispatch log linked to Pages [51191828982](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51191828982), created at 22:56:07.
The `main` push of `fc65794c5` triggered [CI 51191917376](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51191917376) at 22:56:36.
Pages was cancelled at 22:56:37 after 30s with zero jobs and no verified target.

At 23:20:46–51, `/` and `/plans` returned HTTP 200 with `git-commit` still `a4f3ebfaa`.
At 23:31:54–57, `/` and `/jobs` returned HTTP 200 with the same marker. At both checks,
`/api/health/ready` returned HTTP 200, ready on `c5538972f`, matching `refs/tags/api-runtime`.
The final uncached check still showed no web advance nearly 36 minutes after dispatch.

## 4. The shape of the mistake, recorded

This row was registered twice. The first version blamed a Pages run that "concluded success without
publishing its commit"; it had published — its target, which was not its head. That was the third
time on 21 Dec 2026 that a label on an artefact was trusted over what the artefact does:

- a **run's head** is not its **target** (Pages deploys the commit the live API served, not the run's head);
- the Workers **events view** is not the **request log** (one request appeared as two events 85 ms apart);
- a **report's status** is not the **row** (32 rows disagreed with their latest report; the row was right every time).

Read the artefact's own output before naming a defect: the resolved target, the HTTP requests dataset,
the merged sha.
