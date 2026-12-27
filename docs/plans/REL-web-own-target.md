# REL-web-own-target: a client-only fix reaches the live web without waiting for the next API deploy

Registered by CEO review (D-515 stand-in, D-481 final-version list focus; D-085, D-481, D-434, D-437, D-153, D-200) on 27 Dec 2026 from main `f65fbc957`, for owner issue [#5774](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5774). Tier 2 · no dependencies.

**Human:** Anyone who reads a client, copy, SEO or Pages-function fix after it merges sees the old site. The live web is pinned to the commit the live API serves, so a merge that touches no API waits for the next Deploy API before it can ship; measured 27 Dec 2026 the live site was 65 main commits behind and PR #5851 was merged into main but not live.

## What happens today (27 Dec 2026)

- **Owner issue #5774** (ayodhyamohanthy, 26 Dec 2026 11:34Z, open, `bug`): after REL-web-follows-api (owner, 21 Dec 2026) every Deploy Web run resolves its deploy target with `node scripts/rollbackTarget.mjs web-target` — the verified live API commit — and checks that out to build. A merge that touches only `client/**` therefore waits until a later deploy moves the live API to a commit containing it.
- **Measured 26 Dec 12:09Z:** served job page `git-commit` and `/api/health` both `3e40d6fe`; `origin/main` was `ea196c22`; the served build was 40 commits behind and did not contain #5768 (`dd22c94`).
- **Measured again 27 Dec 2026 (main `f65fbc957`):** live API and live web both `91dc60d58`, 65 commits behind main. PR #5851 (merge `eb807b900`, 04:22Z) changed only `client/src/pages/goal/home/GlobalLandingHero.tsx` and `shared/landingContent*.ts`; Deploy Web run 52056189007 (head `eb807b900`, 04:22:10Z–04:25:28Z, success) recorded `release/web-target` = `91dc60d58`, not `eb807b900`, and the live meta still reads `91dc60d58`. Other client-side merges in the range (#5857 `0e70786c5`, `b6b0293b5`) are likewise not live.
- **The code:** `.github/workflows/deploy-pages.yml:72-76` (release gate) and `:96-106` (deploy) resolve the target with `web-target`; `scripts/rollbackTarget.mjs:156-199` `webTarget` returns the live API commit matched to `refs/tags/api-runtime`; `:202-219` `wait-api` requires the live API to run the target or a descendant; `scripts/deployWebCatchUp.mjs:109-135` resolves the newest successful main CI head but only dispatches Deploy Web, whose target is the API commit again.
- **The safety already on main:** `scripts/require-green-release.mjs:734-777` (`--schema-skew`, D-1258 `PROCESS-api-schema-skew-guard`) refuses a web deploy whose shared schema would be stricter or different from the live API's (`.github/workflows/deploy-pages.yml:303-314`), and `release/web-target` records the deployed target for the release readers.
- **No row, PR or decision covered it** at registration: board 1,589 rows on main `f65fbc957`, open pull requests and decisions checked 27 Dec 2026. `PROCESS-deploy-lag-structural` is the owner decision brief for the 14-minute deploy lag; `DEPLOY-web-catch-up-no-retry` is catch-up re-arm and shares only `scripts/deployWebCatchUp.mjs`; `REL-web-target-verify` and `DEPLOY-gate-the-target` are done.

## What to build (`owns`)

- **`scripts/rollbackTarget.mjs`**: keep today's verified live API commit `apiSha` as the base and every fail-closed rule (unreadable tag, unreadable API, divergence, 60-second deadline). Add the web-only target rule: `web-target` returns the newest green main commit `T` instead of `apiSha` only when (a) `apiSha` is an ancestor of `T`, (b) `T` has its own green `ci.yml` push-to-main run, and (c) every path changed between `apiSha` and `T` is web-only — no `server/**`, `drizzle/**`, `wrangler.jsonc`, `functions/**`, and no API-shared schema module (the shared schema contract `schemaSkewFindings` reads, `scripts/require-green-release.mjs:734`, is byte-identical between `apiSha` and `T`). Otherwise return `apiSha` as today. Keep `REL-web-follows-api`'s behaviour for every API-affecting merge.
- **`.github/workflows/deploy-pages.yml`**: the release gate (`:72-76`) checks CI green on the resolved target; the deploy checkout (`:96-106`) still pins that target; `wait-api` (`:202-219`) accepts the live API running an ancestor of a web-only target `T` (not only `T` or a descendant) and still fails closed on an unreadable API, a divergence, or a target that is not web-only; the `--schema-skew` refusal (`:303-314`) stays immediately before the production write; `release/web-target` (`:363-383`) records the deployed target as today. Add a human-readable log line naming the chosen target and why.
- **`scripts/deployWebCatchUp.mjs`**: resolve the target through the same resolver rather than its own `resolveTarget` CI-head read, so a client-only merge dispatches a Pages run that converges to `T` instead of redeploying `apiSha`.
- **`scripts/require-green-release.mjs`** only if the new target rule needs a shared helper (for example the web-only path predicate or the schema-contract comparison); no weakening of the existing gate or `--schema-skew` refusal.
- **Red-first tests** in `scripts/rollbackTarget.test.ts`, `scripts/requireGreenRelease.test.ts`, `scripts/deployWebCatchUp.test.ts`: a green client-only commit newer than the live API is selected; a commit touching `server/`, `functions/`, `drizzle/` or a shared schema module falls back to `apiSha`; a non-green target or unreadable API/tag fails closed; `wait-api` passes for a web-only target only while the live API is its ancestor and refuses a divergent API or non-web-only target; catch-up dispatches a client-only change and resolves the same target; all existing REL-web-follows-api, D-1258 and catch-up cases stay green.
- **This packet**, **`docs/plans/tasks/1487-REL-web-own-target.json`** and **`docs/plans/assignments.json`**: row state only.

## Never

- No product, cache, service-worker, copy, price, money, login method, identity, privacy, legal-text, schema, migration, switch, environment-key or dependency change.
- No bypass or weakening of the release gate, the schema-skew refusal, the fail-closed API read, or `main` CI; never let a web build with an API-contract change run ahead of the live API.
- No direct push to `main`, no renumbering of any decision, no change to another row's carrier.

## Acceptance

- Red-first tests fail before the change and pass after: the client-only target is chosen and deployed, API-affecting merges keep `apiSha`, `wait-api` and `--schema-skew` still refuse unsafe builds, and catch-up resolves the same target.
- `pnpm check`, the focused `rollbackTarget`, `requireGreenRelease` and `deployWebCatchUp` suites, and required CI pass on the exact head.
- Live proof after release: a client-only merge reaches the live web on its own Pages run (page `git-commit` meta and `release/web-target` equal that merge, with no Deploy API run between), and an API-affecting merge still deploys the API first.

## Status

- REL-web-own-target: registered by CEO review (D-515 stand-in) on 27 Dec 2026 for owner issue #5774; `todo`.
