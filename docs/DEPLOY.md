# Deploying skipwait.me

> Production uses Cloudflare Pages, the Worker/container API and Azure MySQL. The owning GitHub workflows are `.github/workflows/deploy-pages.yml` and `deploy-api.yml`. This procedure describes the checked-in gates at `e8e161a06` (November 20, 2026); it is not evidence of a deployment or permission to change production. D-370 requires green required CI at every tier, with protected merge commits and no independent-review dependency. Issue #748 acceptance is tracked separately.

## Production release gates

Main pushes start only the workflows whose path filters match. Both also accept `workflow_dispatch` on `main`; a dispatch selects that ref's current tip, not an arbitrary commit. A docs-only push may start neither deploy. A workflow starting or completing successfully does not establish that its rollout steps ran.

Before production effects, `scripts/require-green-release.mjs` checks the full target SHA is on `main` and reads that SHA's own `ci.yml` runs from main push/dispatch events. PR and merge-group CI do not substitute for main CI. At least one matching run must exist, and every matching run returned by GitHub must have succeeded in its latest attempt, with `typecheck`, `unit + component + route tests` and `production build` successful on that exact SHA. A separate green run does not clear another failed or cancelled run of the same SHA. The journeys must also have run: the `e2e journeys` shards have to exist, conclude success on that SHA, and carry a completed, successful `Journeys` step. A shard's own conclusion is not enough, because a docs-only diff sends it down "Docs-only change exits green" with every later step skipped and the job still reports success (23 Dec 2026: 586a30bb0 was called green that way while two e2e files could not even load, and three tips that night were green without a journey having executed). The same rule applies to a run borrowed from an identical tree. A consequence to know: a tip whose whole diff is `docs/**` or `*.md` never runs the journeys, so the gate refuses it until a commit that does reaches main.

The gate waits for pending CI for up to 45 minutes and missing CI for up to 10 minutes, polling every 30 seconds by default. Failed, cancelled or skipped CI refuses release; five consecutive GitHub errors also refuse it. The `--once` recheck before a production step never waits for CI, though it still retries GitHub read errors. Normal releases refuse a strict descendant already recorded by `api-runtime` or, for the Web, by the live site's `git-commit` meta tag; recent successful Pages runs are read only when the site cannot be read, because a Pages run deploys its resolved target (DEPLOY-web-own-target, D-1312: the web's own newest green main merge), not its own `head_sha` (23 Dec 2026: run 51221598425 had `head_sha` `b3788409` and published `3bc8ea1c0`, and judging by the head refused every web deploy for 34 minutes). These records are not live-health probes.

- **API:** release gate, source-retirement classification and reviewer-reset preflight, then `migrate-db`. The preflight validates any requested reset's complete protected-secret pair before production writes; the migration and deployment jobs repeat that validation for individual-job reruns. The migration job also rechecks CI before applying pending SQL. Normal runs reach this job before runtime/pipeline/skip classification, so a pipeline-only run can still access the database. The verified source-retirement-only path skips migration and rollout. Runtime deployment then typechecks/builds, rechecks the gate before publication, deploys the Worker/container and verifies administrator sign-in and the canonical release. `api-runtime` moves only after acceptance.
- **Web (D-1119; DEPLOY-web-own-target, D-1312):** `release-gate` and `deploy` independently run `scripts/rollbackTarget.mjs web-target`. The target is the head of the newest green `ci.yml` run on `main`, read from the GitHub API exactly as `deploy-api.yml`'s resolve-target and `deployWebCatchUp.mjs` resolve theirs; an unreadable response or no run stops the run (fail closed). It no longer reads `/api/health/ready` or `api-runtime` for the target. `release-gate` checks its target's CI. `deploy` builds its own target, then `scripts/rollbackTarget.mjs api-wait-needed` reads the live API commit: when the commits between the live API commit and the target touch an API runtime path (the runtime regex in `scripts/classify-api-changes.sh`), `wait-api` runs (up to 12 minutes for a ready API at that SHA or a descendant); a client-only merge skips the wait. An unreadable live API commit refuses the run, and the shared-schema skew gate (D-1258) still compares the target with the live API commit. It then rechecks CI on that exact SHA before publishing. Only the preview-tested output goes to production.
- **Concurrency:** normal API and Pages runs use `deploy-api` and `deploy-pages`, respectively, with `cancel-in-progress: false`. In-progress work is retained, but pending runs can be replaced; this is not a promise that every queued SHA deploys. Inspect the run that actually executed.

**Web target status (REL-web-target-verify, D-212):** after the live `git-commit` matches the deployed target, `deploy-pages.yml` records `release/web-target` on the run's `head_sha` (state success, description = target SHA). The picker and release verification use the newest successful Pages run's recorded target as the expected web SHA, falling back to the run head if absent. Since DEPLOY-web-own-target (D-1312) the target is the web's own newest green merge, so light 5 is green when the served page's `git-commit` equals the recorded web target and the live API equals `api-runtime`, even when the web target is newer than the API commit. `release/verified` remains a separate status on the deployed target.

**API half of light 5 (D-1119):** `/api/health` names one instance. An exact `api-runtime` match is green. A proven ancestor is `unknown` for the first 60 minutes from the newest Deploy API run's `created_at` on `main`, then red if still behind. **D-1210:** Deploy API serves its target before acceptance moves the tag, so a live API that descends from the tag and is inside the newest Deploy API run's head gets the same window, but only while that run is still running. After the run finishes, or outside its head, it is red at once. Any other proven divergence is red immediately; missing evidence is `unknown`. This grace period does not change web identity, `release/verified` or landing holds.

### What a merge publishes

- **Merge with a squash of a branch rebased onto the current tip, always.** The deploy resolver accepts a commit only when a pull-request run tested that exact tree: its own push CI does not run the journeys (QUEUE-main-light, 27 Dec 2026), so a push run proves typecheck, unit tests and the build and nothing about a journey. A merge commit's tree is never the tree any pull-request run tested - it also carries every commit that landed while the pull request was open - so the walk steps over it and lands on an older commit instead. A squashed commit's tree *is* the tested tree, so it qualifies on the first step back, or on no step at all when it is the tip. Measured 30 Dec 2026: with a tip that was a merge commit the walk examined 25 candidates and landed a dozen commits back (run 52746053695); after lane 9 squash-merged one pull request the same walk examined 2 candidates and landed one step back, on that squash (run 52754417749). The consequence of ignoring this is not a style slip: the change sits in main, green and merged, and does not reach production until some later commit happens to qualify. Merge-commit merges are still enabled on the repository; using them is what reintroduces the gap.

- **Rebase immediately before merging, and merge inside the window you tested.** The squash rule above is necessary and not sufficient: the resolver accepts a squash only when a run tested the tree that squash produces, and that tree is `merge(tip at merge time, head)`. If main moves between the run that went green and the squash, the squash carries commits that run never saw, its tree is untested, and the walk steps over it exactly as it steps over a merge commit. Re-read the tip at merge time, rebase onto it, let CI run on that base, and squash the moment it is green. Measured 31 Dec 2026: main took a pull request every 3 to 13 minutes while a full CI cycle took about 13 (CodeQL Analyze is the slow check), so three rebases in a row lost the window - 317b55015 to 0937fa2a3, to 3d637f2d1, to 83ef66655 - and each squash landed above a tip its run had not seen. The costs are not symmetric: a squash onto a moved tip still merges and still contains the change, but production waits for the next merge whose own run started against a base that already contains it. Say that plainly rather than reporting the merge as shipped.

- **A freeze is not a repository setting, and the setting that looks like one makes it worse.** Tried on 31 Dec 2026, when the resolver had refused 25 consecutive commits and the site was frozen: set `allow_auto_merge: false` and disarm the twenty open pull requests that carried an armed auto-merge. Both halves of that failed, and the second failure is the one to remember. `scripts/autoLand.mjs` arms native auto-merge, and its `catch` ends in `io.mergeNow(number, sha)` - a direct REST merge - whenever the pull request is non-draft, `mergeable_state === "clean"` and the head has not changed. So turning auto-merge off does not pause autoLand, it converts every clean green pull request from *arm and wait* into *merge now*: #7446 merged 56 seconds after the setting changed, and #7443 merged ten minutes after it had been disarmed, because a disarm lasts only until that lane's next autoLand cycle re-arms it. There is no central switch to flip - autoLand is a script each lane runs with its own credentials, not a workflow - so a freeze has to cover the armed set *and* every lane that runs the script, which in practice means it has to be agreed with the lanes rather than set in the repository. The structural answer is the deploy-time journey gate (`deploy-journeys.yml`), which tests the image the deploy will ship and removes the need for main to stand still at all.

- **Merging is publishing.** A merged change on a deploy path is carried to production by the automatic deploy paths when main's CI is green — the `deploy-pages.yml` push paths, and `deploy-api-catch-up.yml`, `deploy-web-catch-up.yml` and `deploy-reconcile.yml` on CI completion — with no chosen-release marker, and the deploy resolves its target at execution time: the API to the newest journey-tested green main commit, the web to the commit the live API runs. A commit other than the one merged can therefore be what ships.
- **Do not merge anything that must not be live** — a migration, a price change, a policy page, any owner-held or unfinished user-visible change. A path-scoped release marker for an intermediate commit that must not be public is built first, not after.
- **The served output is the only proof a change is live.** Main being green, a merged pull request or a deploy run's status is not proof. The proof is a read of the canonical origin's served output — the page's `<meta name="git-commit">` and `/api/health` `commitSha`, cache-busted after the deploy settles — and it can sit behind main by the queue delay.
- **The lag is a separate question.** The queue delay itself (a deploy takes about 14 minutes, main CI about 20) is the capacity question `PROCESS-deploy-lag-structural`, not part of this rule.

### Retry a normal release

Inspect the intended SHA, CI run IDs, failed step and current live identities first. Correct the source or environment through its authorized route; do not weaken a check or retry around a payment-path failure. These are procedure examples, not actions executed by this documentation task:

```bash
# Repair each failed or cancelled matching CI run; a new run does not erase it.
gh run rerun "$CI_RUN_ID"

# If the current main tip has no eligible CI run:
gh workflow run ci.yml --ref main

# After the intended current tip's main CI passes, dispatch the affected surface:
gh workflow run deploy-api.yml --ref main
gh workflow run deploy-pages.yml --ref main
```

Re-running an existing workflow retains its original SHA; a new `--ref main` dispatch selects the current tip. Pages has no dispatch inputs. API exposes only the optional boolean `reset_reviewer_passwords` (default false), not credential values, a target SHA or a bypass. For an authorized reset, the provisioning owner must first supply both `REVIEWER_SEEKER_PASSWORD_HASH` and `REVIEWER_REFERRER_PASSWORD_HASH` through protected repository secrets. Then dispatch Deploy API on main with `reset_reviewer_passwords=true`, or `reviewer-qa-passwords.yml` with `confirm=reset`, which dispatches the same gated release. Ordinary deploys omit reviewer material and retain current bindings. Never put passwords or hashes in workflow inputs, command arguments, logs or artifacts. Implementation is merged, but a dispatch is only a request: follow the actual release through its gates and exact readiness, then record both demo sign-ins on that release. Live reset acceptance remains unverified until that evidence exists. Existing approved demo sessions may continue only their bounded no-money QA.

**Reviewer seeker hash, 21 Dec 2026 - read this before "fixing" a gap that is not one.** (1) The live `REVIEWER_SEEKER_PASSWORD_HASH` is set in the Cloudflare Worker's environment (skipwaitmanus, account 71102e7a2d820fb4ca21119099163dfc), rotated there because the stored credential was being rejected at `/reviewer-sign-in`. (2) Only an explicit `reset_reviewer_passwords=true` dispatch rewrites it: `scripts/build-deploy-secrets.mjs` emits the reviewer hashes solely under `REVIEWER_RESET === "true"`, and that input defaults to false and is empty on every automatic `workflow_run` release, so an ordinary release keeps the current binding - verified on the real system, not only in the script (hash rotated 04:49:45Z, Deploy API run 50733364507 completed 05:32:03Z, reviewer sign-in still succeeded at 05:56:53Z). (3) The plaintext repository secret `REVIEWER_SEEKER_PASSWORD` must match that hash: the signed-in QA runner signs in with the plaintext, so while the two disagree the runner cannot sign in as the seeker. As of 21 Dec 2026 they disagree - the hash was rotated and the secret was not, and updating it needs repository Secrets write. Never work around this by hardcoding a password in a workflow, a script or a test.

**Web catch-up (DEPLOY-web-catch-up, D-388):** after every CI run on `main` completes, `deploy-web-catch-up.yml` runs `scripts/deployWebCatchUp.mjs`. When that CI was a green push to `main`, its head is still `main`'s tip, the live web's `git-commit` is an ancestor of it, no Deploy Web run for it is already queued or running, and a commit since the live one touches Deploy Web's own push paths, it dispatches `deploy-pages.yml` on `main`. That is the manual recovery above, run for you; every Deploy Web gate still applies in the dispatched run. A refused web deploy therefore ships once `main` is green again. It skips with a warning when the live commit cannot be read or is not an ancestor. It relies on ancestry alone, and every `rollback.yml` target is a commit on `main`, so it cannot see a web rollback to an older `main` commit: the next green main CI with a web-path change since that target redeploys over it (D-541 (4); the API twin below reads the rollback history instead). Manual dispatch remains the fallback.

**API catch-up (DEPLOY-api-catch-up, D-541):** after every CI run on `main` completes, `deploy-api-catch-up.yml` runs `scripts/deployApiCatchUp.mjs`. It dispatches `deploy-api.yml` on `main`, with no inputs, only when every check holds, in this order: that CI was a green push to `main` and its head is still `main`'s tip; the live API commit (`/api/health` `commitSha`) is readable, differs from the head and is its ancestor; a commit since the live one touches Deploy API's own push paths; no `rollback.yml` run is queued or running, and none whose `recover-api` job ran was created after the live commit's newest successful Deploy API run; no Deploy API run is queued or running; and the newest finished Deploy API run did not fail after its release gate passed. Every Deploy API gate still applies in the dispatched run (green CI on that exact commit, the superseded refusal, the `deploy-api` queue, migration-first, the `--once` rechecks, canonical exact-SHA verification). So a Deploy API run refused because its CI was red or cancelled, or replaced in the `deploy-api` queue, ships once a later `main` CI is green, even when the newer commits touch no API path (since #2804, CI on `main` is no longer cancelled by a later push; a red CI still refuses). A rollback in force or under way, a real deploy failure, and an unreadable or non-ancestor live commit each skip with a warning in the run's annotations and summary; a GitHub read error turns the catch-up run red and dispatches nothing. Manual dispatch remains the fallback, and it is how a person ends an API rollback. A dispatched run always classifies as `runtime`, so after a pipeline-only change the catch-up makes a full runtime release of unchanged code, as a manual dispatch would. Do not treat an earlier candidate as verified because the previous release stayed healthy.

**Release verify catch-up (REL-release-verify-settle, D-551; D-951):** `release-verify.yml` verifies the live release after every deploy completion, but its planner supersedes an automatic verification while any deploy run is active (never smoke a moving site, D-240), so a busy `main` could leave the live release unverified with every "Release not verified" incident still open. After every Deploy API, Deploy Web or CI run on `main` completes, `release-verify-catch-up.yml` runs `scripts/releaseVerifyCatchUp.mjs`. It skips while a Release verify run is already queued or running (one verification at a time), and it skips while any Deploy API or Deploy Web run is queued or running unless the live `git-commit` matches the newest successful Deploy Web target on `main` (run head if unavailable) and `/api/health` `commitSha` matches `api-runtime` (D-951): then the live release is settled and a verification may run without smoking a moving site. Otherwise, when the live web SHA or the `api-runtime` commit has no green `release/verified` status, it dispatches `release-verify.yml` on `main` with that SHA as `sha`. A dispatched run is also superseded (`action=superseded`, no status, no incident) if a deploy run starts before its plan step, and a skipped or superseded run never sets a status or closes an incident; the next deploy or CI completion decides again. After the smoke, `scripts/release-smoke.mjs` re-reads the live web `git-commit` meta and `/api/health` `commitSha`; if either differs from the expected SHA (a deploy switched the live release mid-run), the run exits inconclusive (exit 3): no `release/verified` status, no incident and no incident comment, and the next completion decides again. Before the smoke, the run refuses to measure a moving document when the served web SHA changes over 20 seconds or cannot be read (REL-verify-race); a refused run is inconclusive too: no `release/verified` status and no incident. No `pending` status is written before the smoke, because GitHub commit statuses are append-only and an inconclusive or refused run must leave none (D-951). A real smoke failure with unchanged SHAs keeps the existing `Release not verified` incident path. A passing dispatched verification sets `release/verified` on the exact live SHA and closes every open "Release not verified" incident (D-409). The catch-up workflow never smokes, marks or closes anything itself. Rollback: set `VERIFY_SETTLED_LIVE = false` in `scripts/releaseSmokeCore.mjs` to restore the previous all-supersede guard (a verification never runs while a deploy is queued or running); the post-smoke re-read stays and only turns a mid-run switch into an inconclusive exit instead of a false failure. The pre-smoke refusal and the no-status-before-smoke rule are one commit to revert (REL-verify-race / D-951).

### Deliberate older-target recovery

Use `rollback.yml` from `main` only when recovery is authorized. Its `target` is `api` (default), `web` or `all`. Supply a full lowercase 40-character SHA on main as both `commit` and `confirm`, plus a nonblank reason of at most 500 characters after trimming:

```bash
gh workflow run rollback.yml --ref main \
  -f target=all -f commit="$SHA" -f confirm="$SHA" \
  -f reason='Why this known-green release is needed'
```

The trusted workflow code and target artifact are separate checkouts. Both recovery legs require the target's own green main CI and recheck before publishing. API recovery additionally requires `drizzle/deploy`, `drizzle/schema.ts` and `server/schemaReconcile.ts` to match the trusted workflow SHA. This compares source contracts, not the live database; recovery runs no deploy migrations or schema downgrade. A schema mismatch refuses recovery and needs a compatible target or an authorized forward fix.

No actor input exists. The gates record the GitHub actor, target SHA, workflow SHA, reason and run/attempt; the API gate also records the triggering actor on retries. This audit trail does not grant authorization. Recovery shares `deploy-api` even for `target=web`; its web job also shares `deploy-pages`. For `all`, Web must verify before API starts. The two publishes are not atomic, and a failed post-publish check does not undo either publish.

### Verify the surface that changed

Record the workflow run/attempt and actual rolled-out SHA separately from the PR head, merge SHA and current main. Path filters can leave web and API at different compatible commits.

```bash
EXPECTED_SHA="$API_SHA" bash scripts/verify-cloudflare-container-release.sh
```

API acceptance requires canonical `https://skipwait.me/api/health/ready` to return HTTP 200 JSON with `service=skipwait-api`, `state=ready` and the exact baked SHA. The direct public Worker readiness URL must return 404. The script prints `RUNTIME CONVERGED`; `api-runtime` is the accepted API marker. This script does not query the active Cloudflare version, image digest or every container instance. Where active-revision or capacity evidence is required by the incident/packet, obtain that control-plane evidence separately through the authorized route; do not claim it from a health response.

After promotion, `scripts/deploy-cloudflare-gated.sh` also reads the real company page `https://skipwait.me/explore/<slug>`. It reads the page up to `PAGE_PROBE_ATTEMPTS` times (default 5), with waits of 10, 20, 40 and 60 s. It rolls back only if no read returns a fresh (non-stale) 200. A single read used to roll back on one 503 while the promoted container was still taking over. That rollback moves only the Worker version, so it cannot take, and it left a false "Deploy failed" incident holding landings (#8055).

For a normal Web release, check the canonical homepage's exact `git-commit` meta tag against the intended Pages SHA. Web recovery additionally verifies Cloudflare Pages' canonical production-deployment commit and the live meta tag both equal the target. `Release verify` runs separately and does not automatically trigger on rollback. A green smoke run against an earlier healthy release does not verify a failed candidate. Run the applicable no-money basics and changed-flow checks from `docs/BUGFREE_GATE.md`, with 1280/390 captures for changed UI. Never send an OTP to an inbox you cannot read or create a payment as a health check.

## Historical alternative-environment notes

The Render/Aiven/Hyperdrive setup notes below are not the production release or recovery procedure. They do not authorize a new service, paid plan, settings change or bypass of the gates above. Verify configuration and free-only eligibility before any separately approved environment work.

## Path A — Render (fastest, free plan to start)

1. Push this repo to GitHub (done — main is current).
2. Render dashboard → New → Web Service → connect `ayodhyamohanthy/skipwaitmanus`.
   Render reads `render.yaml` (Blueprint). Fill the `sync: false` secrets:
   - WORKOS_CLIENT_ID / WORKOS_API_KEY / WORKOS_COOKIE_PASSWORD (Staging env values)
   - VITE_WORKOS_CLIENT_ID (same client id, Vite-exposed)
   - DATABASE_URL (Aiven free MySQL URI)
   - ZEPTOMAIL_API_KEY, R2_* (when enabling docs storage)
3. First deploy builds the Docker image (multi-stage: pnpm build → node dist).
4. WorkOS dashboard → AuthKit → Redirect URIs: add
   `https://<your-render-app>.onrender.com/api/auth/workos/callback`.
   Set WORKOS_REDIRECT_URI env var to the same value.
5. Health check: GET /api/opportunities returns 200.

## Path B — Cloudflare (credits-funded, full stack)

- Pages: connect repo; build `pnpm build`; output `dist/public`.
  Pages serves the SPA + PWA assets globally.
- Containers: deploy `Dockerfile` via `wrangler containers` (Workers paid plan
  required) as the API origin; route `/api/*` to it via a Worker or Pages
  `_redirects`.
- R2: bucket + S3 token → set R2_* env vars; document storage activates
  automatically (server/storageCloudflare.ts detects and switches).
- Hyperdrive: create a MySQL Hyperdrive binding against the Aiven URI for
  pooled connections from Containers.

## Workers Builds is not the production release gate

The October 27 record described production builds being disabled and the owner's
keep-off instruction. That dated record does not verify the current Cloudflare
setting. D-369 (November 20) records a later branch-preview/version interaction
that prevented post-deploy secret edits, and retains the request to disconnect
the repository integration. Do not claim the duplicate-writer/version risk is
eliminated from an old status note or a green preview check.

D-182 still applies: Workers Builds is neither required CI nor proof that a
production release ran. The gated GitHub workflows and canonical identities
above are the release evidence. Do not re-enable production builds or change
Cloudflare integration settings through this docs task; settings remain the
owner's. No current dashboard inspection or configuration change is claimed.

## Database migrations

Production: never apply schema changes by hand. After its exact-SHA CI recheck,
`migrate-db` runs `scripts/apply-deploy-migrations.sh`: lint, connect to the
configured MySQL target, then apply pending `drizzle/deploy/*.sql` in filename
order. `schemaDeployMigrations` records each filename, checksum and commit.
A changed checksum or failed SQL blocks code deployment. Earlier statements or
files may already have applied; the gate does not undo them. Inspect the actual
target, ledger and partial state before an authorized forward fix. Keep applied
files immutable and new migrations idempotent; never bypass the ledger.

### Company SEO snapshot storage (0133)

`0133_company_seo_snapshots.sql` adds only the domain-keyed public cache described
in `docs/plans/SEO-company-pages.md`. It creates no company, source, job or
historical snapshot, and does not enable SEO collection or delivery. The nullable
company foreign key uses `SET NULL`, retaining the cache and refresh counter on
company deletion; runtime must still recheck current identity/visibility.

The SQL refuses an incompatible existing column, engine, key or foreign key.
Missing later secondary indexes/FK resume through independent guards; no existing
definition is modified. A refusal remains a failed migration, with no checksum
receipt. Inspect the actual target and repair forward through a new reviewed
migration, never force the ledger or rewrite this file after application.

Acceptance requires the exact SQL checksum in the normal runner's receipt,
successful apply/replay and drift journeys on real MySQL, and the production
migration/readiness run. Keep the table and its data on rollback; the SEO backend
must not land schema-dependent code before that production proof. A source
reservation or green PR alone does not establish application or activation.

### Company SEO edge delivery and sitemap consumers (SEO-company-edge, D-430)

`wrangler.jsonc` routes only `skipwait.me/explore/*` and `skipwait.me/companies/*`
to the API Worker; the Worker guard admits them only on `https://skipwait.me`.
`COMPANY_SEO_ENABLED` is `true` (SEO-company-pages, D-430/D-497); setting it
`false` is the rollback: `src/companySeoEdge.ts` then passes directory traffic to
Pages unchanged and `/api/*`, `/sitemap.xml` and skipwait.tech routes behave as
before. While on, the Worker reads the strict public document from the container
binding (`/api/company-seo/directory/:slug`, `/api/company-seo/worldwide/:domain`),
rewrites the current Pages shell metadata and `#root` through native HTMLRewriter
while keeping CSP/security headers and asset URLs, bounds shared-cache lifetime to
60 s and the document's validity, and serves explicit 308/404/503/HEAD/ETag
semantics with credentials stripped. Both sitemaps use the typed publication
predicate: the container reads `companySeoSnapshots` directly with current
directory visibility and reports omissions; the Pages fallback reads
`GET /api/company-seo/publications` (optionally `?cursor=<nextCursor>`) under an
8 s deadline and strict validation with visible degraded live notes. Local smoke:
`pnpm exec tsx server/companySeoEdge.smoke.ts`; composed server/browser proof:
`e2e/company-seo.e2e.ts`; Cloudflare route-to-origin delivery remains a deployed
verification.


A new non-production environment only, once after its first deploy:

```
DATABASE_URL=<uri> pnpm db:push
```

## Post-deploy verification checklist

- Record the actual API/Pages target SHA, run and attempt; confirm the relevant rollout steps executed.
- For API, run the exact-release script above and check canonical readiness, `api-runtime` and the closed direct origin. Record any additional active-revision evidence required by the packet separately.
- For Web, verify the canonical homepage's exact `git-commit` meta tag; an HTTP 200/title alone is insufficient.
- GET /api/auth/workos/sign-in → 302 to `/sign-in` (no provider: seekers never see the hosted WorkOS page, D-030/D-049); GET /api/auth/workos/sign-in?provider=google → 302 to api.workos.com authorize.
- Run only the authorized no-money basics and changed-flow checks from `docs/BUGFREE_GATE.md`. Existing session/access limits still apply; no OTP, sign-in, notification or account mutation is authorized merely by this checklist.
- A failed/skipped/cancelled deployment and a healthy earlier release are separate outcomes. Record the candidate as unverified until its own acceptance passes.
