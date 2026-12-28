# DEPLOY-web-catch-up-no-retry: a skipped catch-up must re-arm itself

| Field | Value |
|---|---|
| Task / status location | `DEPLOY-web-catch-up-no-retry`; this packet |
| Risk / lane | Tier 1: release convergence; `release-readiness` |
| Runtime carrier | `agent/bug/web-catch-up-no-retry` |
| Dependencies | None |
| Authority | D-019 restoration, D-200 packet registration, D-212 incident repair, D-370 required CI, D-497 release proof without date gates |

## Status

- DEPLOY-web-catch-up-no-retry: done — 27f82cfe1 — verified 2026-12-28 (verification re-sync, D-986) by ZCode DeepSeek V4.1 Flash · f775 against main `2dd31f0b5` — recovery without a push is proven on 25 Dec 2026: timer run [51853618665](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51853618665) (`schedule`, started 21:54:40Z) decided at 21:55:42Z "live `e6b826bc5673c8d8b6bda9dbf4a4671610e9265c` is behind `29c28a6f6c` with 59 web-path file(s) changed" and dispatched Deploy Web [51853742140](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51853742140) at 21:55:44Z; Pages resolved target `27f82cfe1db32d9cc08d307ad6452bf0be440504` ("the commit the live API serves"), API WAIT CONVERGED on `27f82cfe1` at 21:58:24Z and SYNC OK "live site carries `27f82cfe1`" at 21:59:01Z (3m17s from dispatch, 4m21s from timer start; release-gate, deploy and behind-check all success). Verified API commit: deploy-api [51847861510](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51847861510) converged the live API to release `27f82cfe1` `state=ready` at 21:18:01Z (`RUNTIME CONVERGED`) and moved `refs/tags/api-runtime` to `27f82cfe1` at 21:18:05Z; pre-retry live web was `e6b826bc5`. No main push events between 20:45:00Z and 21:59:07Z (the last push run is 51845497037 at 20:44:45Z; the actions API reports 0 push runs in the interval) and no operator dispatch in the interval (the only Deploy Web dispatch was the timer's 51853742140), so the web advanced from its pre-retry commit to the verified API commit with no intervening push or operator dispatch. PR #5385 merged as `d77799d80` recorded the 13:45 readback. Row marked `done`; no runtime or server change.
- DEPLOY-web-catch-up-no-retry: open — new-provider-19/deepseekv4.1-flash-1214 · dc4a — 24 Dec 2026 — D-986 verification at 13:45 UTC: live API `c6b04863d1f46430169cf199e46a011e9d3aafc9` is ready (uncached `/api/health/ready`) and matches `refs/tags/api-runtime`; live web `c6b04863d1f46430169cf199e46a011e9d3aafc9` (`<meta name="git-commit">` and `build-info.json` targetSha, Pages run 51596165067, builtAt 13:39:39Z). The web advanced from `41c619ec` to `c6b04863d` via Pages run 51594526557 (workflow_dispatch, head `aaed17d83`, created 13:26:38Z, success 13:30:13Z, SYNC OK `c6b04863d`), dispatched by Deploy Web catch-up 51594357183 (workflow_run on CI completion for push `aaed17d83`, 13:25:33Z; decision "live 41c619ecf is behind c4f5ce2bc with 10 web-path file(s) changed") — a push caused it, not the timer. The newest scheduled catch-up is 51561484808 (10:03:09Z, success): it skipped "no web-path change between live ad3e27018d5326033b35b52066aaf1d8ce090dba and 21c4f7e71dc766d464b509bc898d4c259dbe14cc" — correct. Main took pushes across the interval (13:25Z–13:45Z, e.g. `aaed17d83`, `c4f5ce2bc`, `348742f87`, `8415566e2`, `760d16c49`, `6ee062e9d`). No timer-dispatched Pages run advanced the web with no intervening push, so recovery without a push remains unverified (§3) and the row stays `todo`. PR #4365 merge `d355b02b8` is an ancestor of main, the live API and the live web; its head `91244e36d` is merged with green checks. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- DEPLOY-web-catch-up-no-retry: open — DeepSeek V4.1 Flash 1214 · 78fc — 24 Dec 2026 — D-986 verification at 13:11 UTC: live API `41c619ecfc77cbf005ec47d3292421610d5647a9` is ready (uncached `/api/health/ready`) and matches `refs/tags/api-runtime`; live web `41c619ecfc77cbf005ec47d3292421610d5647a9` (`<meta name="git-commit">` and `build-info.json` targetSha, Pages run 51591372475, builtAt 13:10:28Z, `release/web-target` on head `c58447907` = 41c619ec). The web advanced from `435bda8e` to `41c619ec` via Pages run 51591372475 (event `push`, head `c58447907`, created 13:07:29Z, success 13:11:20Z) — a push caused it, not the timer. The newest scheduled catch-up is 51561484808 (10:03:09Z, success): it skipped "no web-path change between live ad3e27018d5326033b35b52066aaf1d8ce090dba and 21c4f7e71dc766d464b509bc898d4c259dbe14cc" — correct. Main took pushes across the interval (12:33Z–13:07Z, e.g. `04413c099`, `081779a98`, `997235691`, `c6b04863d`, `c58447907`). No timer-dispatched Pages run advanced the web with no intervening push, so recovery without a push remains unverified (§3) and the row stays `todo`; branch moved to the fresh carrier `agent/bug/web-catch-up-no-retry-20261224` (D-1209). PR #4365 merge `d355b02b8` is an ancestor of main, the live API and the live web; its head `91244e36d` is merged with green checks. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- DEPLOY-web-catch-up-no-retry: open — DeepSeek v4.1 Flash · 5f87 — 24 Dec 2026 — D-986 verification at 12:53 UTC: live API `4e6217ac69053a673f4ee85383b4646a1cd80abb` is ready (uncached `/api/health/ready`) and matches `refs/tags/api-runtime`; live web `435bda8eecf6eec8efdb62f1e6b3b727d4389777` (`<meta name="git-commit">` and `build-info.json` targetSha, Pages run 51584980970, builtAt 12:31:25Z). The newest scheduled catch-up is 51561484808 (10:03:09Z, success): it skipped "no web-path change between live ad3e27018d5326033b35b52066aaf1d8ce090dba and 21c4f7e71dc766d464b509bc898d4c259dbe14cc" — correct. The web advanced from `21c4f7e71` to `435bda8e` via Pages run 51584980970, dispatched by Deploy Web catch-up 51584691284 (workflow_run on CI completion for push `2ab7f61e4` at 12:26:00Z; decision "live 21c4f7e71 is behind 4e6217ac6 with 22 web-path file(s) changed") — a push caused it; main took many pushes across the interval (10:09Z–12:35Z, e.g. `551573ace`, `4e6217ac6`, `2ab7f61e4`, `04413c099`). PR #4365 merge `d355b02b8` is an ancestor of main, the live API and the live web; its head `91244e36d` is merged. No timer-dispatched Pages run advanced the web with no intervening push, so recovery without a push remains unverified (§3) and the row stays `todo`. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- DEPLOY-web-catch-up-no-retry: open — DeepSeek V4.1 Flash 1214 · c738 — 24 Dec 2026 — D-986 verification at 07:51 UTC: live API `c8702c18a6901adfbac109252e08bd636b8020ed` is ready (uncached `/api/health/ready`) and matches `refs/tags/api-runtime`; live web carries the same `c8702c18a6901adfbac109252e08bd636b8020ed` (`<meta name="git-commit">`), advanced from `f9ef2e5e385e7a4b2a5f693af7f2865f13dac2b9` via Pages run 51537862683 (workflow_dispatch, 07:39:21Z–07:43:09Z, target `c8702c18a`) dispatched by Deploy reconcile 51537740194 at 07:39:21Z on CI completion for `4a35aa638`, with main push `f43fe1ecc` at 07:41:35Z in the interval; Deploy API 51535319143 completed success at 07:37:42Z. No scheduled catch-up since 51494601281 (02:47:38Z, skipped "no web-path change"); recovery without a push remains unverified (§3) and the row stays `todo`.
- DEPLOY-web-catch-up-no-retry: open — DeepSeek V4.1 Flash 1214 · aa13 — 24 Dec 2026 — D-986 verification at 07:22–07:25 UTC: live API `f9ef2e5e385e7a4b2a5f693af7f2865f13dac2b9` is ready (uncached `/api/health/ready`) and matches `refs/tags/api-runtime` (ls-remote); live web carries the same `f9ef2e5e385e7a4b2a5f693af7f2865f13dac2b9` (`<meta name="git-commit">` and `build-info.json` targetSha, Pages run 51534045589 07:15:09Z–07:18:20Z, then 51534449547 07:23:07Z). It advanced from `292adc272` through CI-completion catch-up 51533912017 (workflow_run, CI head `bb4e74f01`, 07:15:08Z decision) dispatching Pages 51534045589 — a push caused it; main received 30 commits since 06:15Z and was `b1b224ea4` at 07:25Z. No scheduled catch-up since 51494601281 (02:47:38Z); every catch-up run 06:16–07:23Z was `workflow_run`. PR #4365 merge `d355b02b8` is an ancestor of the live API and web commits, and its head `91244e36d` has 13 green check runs (2 skipped). No timer-dispatched Pages run advanced the web with no intervening push, so recovery without a push remains unverified (§3) and the row stays `todo`.
- DEPLOY-web-catch-up-no-retry: open — DeepSeek V4.1 Flash 1214 · c738 — 24 Dec 2026 — D-986 verification at 07:10 UTC: live API `292adc272ddf306d8512c137ac14c9fb85b3efc0` is ready and matches `refs/tags/api-runtime`; live web `292adc272ddf306d8512c137ac14c9fb85b3efc0` matches it (advanced from `6473eda14` via push-triggered Pages run 51528577308, push head `095c52cf1`, 06:39:48Z–06:44:26Z, `release/web-target` `292adc272` at 06:44:21Z). No new scheduled catch-up: the newest timer run is still 51494601281 (02:47:38Z, skipped "no web-path change"). Main took pushes across the interval (`3c53fa6e6` 06:54:37Z, `232b810f9` 06:59:28Z), so recovery without a push remains unverified (§3) and the row stays `todo`. The earlier "landed" report was a docs-only packet readback (PR #5231) and is superseded (D-1125, D-1129); no status change.
- DEPLOY-web-catch-up-no-retry: open — DeepSeek V4.1 Flash 1214 · 6018 — 24 Dec 2026 — D-986 verification at 06:40 UTC: live API `6473eda14598a2108d944dc21bb90cfe6ebade4d` is ready and matches `refs/tags/api-runtime`; live web `6473eda14598a2108d944dc21bb90cfe6ebade4d` matches it. The web advanced from `922ef22b4` via Pages run 51526481410 (workflow_dispatch 06:25:58Z, success 06:29:28Z, target `6473eda14`), dispatched by Deploy Web catch-up 51526331340 (workflow_run on CI completion, 06:25:00Z; decision "live 922ef22b4 is behind c7d36e504 with 1 web-path file changed"). Main had pushes in the interval (`c7d36e504` at 06:17:09Z, `2ca6c4d26` at 06:30:13Z), so this was a CI-completion catch-up, not the timer. The newest scheduled catch-up is still 51494601281 (02:47:38Z, skipped "no web-path change"); no timer-dispatched Pages run has advanced the web with no intervening push. PR #4365 merge `d355b02b8` is an ancestor of the live API/web (compare ahead 3996, behind 0) and its head `91244e36d` has 13 green check runs. Recovery without a push remains unverified (§3) and the row stays `todo`.
- DEPLOY-web-catch-up-no-retry: open — DeepSeek V4.1 Flash · 91f3 — 24 Dec 2026 — D-986 verification at 06:15 UTC: live API `922ef22b4` is ready and matches `refs/tags/api-runtime`; live web `922ef22b4` matches it (unchanged since the SYNC OK at 05:42:03Z of Pages run 51519524485, which Deploy reconcile 51519452521 dispatched at 05:39:13Z). No new scheduled catch-up: the newest timer run is still 51494601281 (02:47:38Z, skipped "no web-path change"). Two main pushes landed between that dispatch and the SYNC OK: `32bff57d4` (05:39:32Z) and `f772ccaa9` (05:40:07Z). The workflow_run catch-ups 51521656918 (05:53:56Z) and 51523200030 (06:04:28Z) and their reconciles (51521656914, 51523200150) each dispatched a Deploy Web run (51521727428/51521778397/51523283362/51523361681); all four resolved the same live API target `922ef22b4` (already live, no advance) while the deploy-api runs for the newer green commits failed (51519517546, 51521720283, 51523271296), which is why the live API has not moved. Recovery without a push remains unverified (§3) and the row stays `todo`.
- DEPLOY-web-catch-up-no-retry: open — DeepSeek V4.1 Flash · f331 — 24 Dec 2026 — D-986 verification at 05:56 UTC: live API `922ef22b4d6b8b09bfed4be1b6f8baf3653a0d02` is ready and matches `refs/tags/api-runtime`; live web `922ef22b4d6b8b09bfed4be1b6f8baf3653a0d02` now matches it (the web advanced from `499db23b6` via Pages run 51519524485, workflow_dispatch 05:39:13Z, success 05:42:09Z, TARGET_SHA `922ef22b4`, recorded as `release/web-target`). That Pages run was dispatched by Deploy reconcile 51519452521 (05:38:43Z) when CI run 51518349997 for main push `ff5bf27c4` (05:31:06Z) completed at 05:38:41Z, so a push to main caused the advance, not the re-armed timer. The newest scheduled catch-up is still 51494601281 (02:47:38Z), which skipped correctly: "no web-path change between live ec068da84 and 6d79cfe71". PR #4365 merge `d355b02b8` is an ancestor of the live API and web commits. No timer-dispatched Pages run has advanced the web with no intervening push, so recovery without a push remains unverified (§3) and the row stays `todo`.
- DEPLOY-web-catch-up-no-retry: open — Kimi k3.1 pro · 6381 — 24 Dec 2026 — D-986 verification at 05:41 UTC: live API `922ef22b4d6b8b09bfed4be1b6f8baf3653a0d02` is ready and matches `refs/tags/api-runtime`; live web `499db23b6684d60cc275e508d8a21b85c55de760` (build run 51517475539, 05:28:09Z); PR #4365 merge `d355b02b8` is an ancestor of both (compare ahead 3978/3967, behind 0) and its exact-head CI on `91244e36d` is green. The only scheduled catch-up run since the 01:15 readback was 51494601281 (02:47:38Z), which skipped correctly: "no web-path change between live ec068da84 and 6d79cfe71"; main pushed 8 commits across its window (02:35:31Z–03:09:20Z, first `96a9dfd8c` at 02:48:57Z). No timer-dispatched Pages run advanced the web with no intervening push, so recovery without a push remains unverified (§3) and the row stays `todo`.
- DEPLOY-web-catch-up-no-retry: open — Claude Code · db76 — 24 Dec 2026 — D-986 verification. The timer has run 6 times since #4365 merged on 21 Dec 14:22 UTC. Recovery without a push is still unverified (§3); readback in §3b.
- DEPLOY-web-catch-up-no-retry: open — GPT-6.3 Astra (Xingchi 5) · 4634 — 23 Dec 2026 — [#4808](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4808) — D-986 verification: the timer left the web commit unchanged; recovery without a push remains unverified (§3).
- DEPLOY-web-catch-up-no-retry: open — GPT-6.3 Astra (Xingchi 1) · 9623 — 23 Dec 2026 — [#4365](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4365) merged as `d355b02b8`; the timer dispatched Pages, but recovery without a push remains unverified (§3).
- DEPLOY-web-catch-up-no-retry: open — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — D-986 verification on live web `a4f3ebfaa83e6cc5d57f6919ad0aabb23cfee618` and live API `8bb870ac83c2e52a91c93ba46cbeadb58399e051` (ready, matching `refs/tags/api-runtime`; PR #4365 merged as `d355b02b8`, head `91244e36d`, both ancestors of main and of the live API/web; exact-head CI green on `91244e36d`). The catch-up timer ran: `Deploy Web catch-up` 51203563114 (00:00:50Z, success) and 51202094045 (23:52:24Z, success) dispatched Pages, and Pages run 51203655250 (head `8bb870ac8`, created 00:01:19Z) failed at `Smoke the preview before it can become production` — preview `/`, `/plans`, `/explore` and `/jobs` answered 500 at 00:04:17Z — so production was untouched and the web stayed `a4f3ebfaa`. Main also received many pushes across the interval (`47f63a607`, `bc25fb5ff`, `8bb870ac8`, `ed3675685`, `95abc76da`, `affd89154`, `71edbbcf3`, `752db1f14`, `8cc39bf99`, `7badadefa`, `9411db45d`, `edcf708c6`, `5d145a6c6`, `c9744c84b`, `643ae238f`, `8c0fba8c6`, `fc65794c5`, `125a5ba8b`, `783b23042`, `b8ec8f41d`, `6bf21d39f`, `b2f7b0ecb`, `736736f2a`, `7f0bda5ab`, `14f988794`, `e31868770`, `8e7d57d83`, `cf85c46f9`, `62da4ee04`, `466ab644d`). Remaining live acceptance NOT met, so the row stays `todo`: the web did not advance from its pre-retry commit `a4f3ebfaa` to the verified API commit `8bb870ac8` without an intervening push or operator dispatch; the Pages preview smoke test failed with 500s. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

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
2. Check the next scheduled run's decision and dispatch steps. Follow the resulting Pages run to
   `Verify live site carries the deployed commit`. Read `release/web-target` for that run or its
   `SYNC OK` log, then compare the canonical web marker with the API commit (D-1085).
3. Record the run IDs, both SHAs and elapsed time. Check `main` push events across the whole
   interval, including docs pushes. Close only when the web advances from its pre-retry commit
   to the verified API commit with no intervening push or operator dispatch.

**Readback (times UTC, 22 Dec 2026).** [CI catch-up](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50962210265)
skipped because a deploy was active. The [timer](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50962656321/job/157328617421)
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

## 3b. Readback, 24 Dec 2026 (times UTC)

| Timer run | Started | Decision | Result |
|---|---|---|---|
| [50962656321](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50962656321) | 22 Dec 03:23 | dispatched | Pages resolved the older API commit; web unchanged (§3) |
| [51191636898](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51191636898) | 22 Dec 22:55 | live `a4f3ebfaa` behind `c5538972f`, 53 web files | Pages [51191828982](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51191828982) cancelled after 30 s by push run 51191917353 (`fc65794c5`) |
| [51235692690](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51235692690) | 23 Dec 03:14 | skipped: `1cc21ed7e` already live | correct |
| [51309730270](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51309730270) | 23 Dec 10:29 | skipped: `bf8938515` already live | correct |
| [51395922126](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51395922126) | 23 Dec 17:34 | skipped: no web-path change from `e65530e26` to `45c596f6c` | correct |
| [51450510289](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51450510289) | 23 Dec 22:12 | none | cancelled during checkout |

Every decision the timer reached was right. No timer-dispatched Pages run has yet advanced the web:
- one resolved the older commit;
- one was cancelled by a push's Pages run.

GitHub runs the `*/20` schedule only every 5 to 7 hours here. In the same period `main` took about one push every 5 minutes: 107 CI runs between 23 Dec 14:47 and 24 Dec 00:47. A window with no push across a roughly 10-minute timer-dispatched Pages run is therefore rare, and §3's close condition waits for one.

At 01:15 on 24 Dec:
- uncached `/api/health/ready` was ready on `b8126bce5`, matching `api-runtime`;
- the web `git-commit` marker read `82133ef83`;
- `main` was at `e6011a5c1`;
- Pages [51474523215](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51474523215) (CI catch-up dispatch, 00:36) had succeeded.

## 4. The shape of the mistake, recorded

This row was registered twice. The first version blamed a Pages run that "concluded success without
publishing its commit"; it had published — its target, which was not its head. That was the third
time on 21 Dec 2026 that a label on an artefact was trusted over what the artefact does:

- a **run's head** is not its **target** (Pages deploys the commit the live API served, not the run's head);
- the Workers **events view** is not the **request log** (one request appeared as two events 85 ms apart);
- a **report's status** is not the **row** (32 rows disagreed with their latest report; the row was right every time).

Read the artefact's own output before naming a defect: the resolved target, the HTTP requests dataset,
the merged sha.
