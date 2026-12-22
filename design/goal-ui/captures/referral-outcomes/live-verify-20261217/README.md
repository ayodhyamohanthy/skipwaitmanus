# Referral outcomes release live verification — December 17, 2026, 58db

Task `OUTCOME-tracking`; session `ZCode · 58db`. Release
[PR #2987](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2987) merged at
`1e4dc8ee490292e7e11e7936bc9bb92cf78f4d7b` (flip commit `712136ae0`; release proof/docs
`4cb918d30`, `462abd2b6`, `59ca205bc`). Packet:
[`docs/plans/OUTCOME-tracking.md`](../../../../../docs/plans/OUTCOME-tracking.md); local proof:
[`../PROOF.md`](../PROOF.md) and [`../../../docs/qa/referral-outcomes.md`](../../../../../docs/qa/referral-outcomes.md).

## Read receipt (D-225)

- `origin/main` fetched before verification; the release branch integrated main at
  `0c129d166` and the follow-up worktree started from the current main including D-553–D-558.
  Read: `AGENTS.md`, `docs/BRIEF.md`, `docs/BUILD_CONTINUITY.md`,
  `docs/plans/OUTCOME-tracking.md`, `docs/qa/referral-outcomes.md`, and decisions D-426, D-497,
  D-520, D-528, D-542, D-551, D-553, D-555–D-558.
- Prior outcome: PR #2987 merged the `REFERRAL_OUTCOMES_ENABLED = true` flip after exact required
  CI green (`59ca205bc`: typecheck/10/10 evidence, 3 unit shards, production build, e2e journeys,
  queue gate, CodeQL) with `mergeState CLEAN`. Production migration `0145_referral_outcomes.sql`
  was already applied in the Deploy API `migrate-db` job `149868671131` (Dec 11).
- Owned paths used here: `design/goal-ui/captures/referral-outcomes/**`,
  `docs/plans/OUTCOME-tracking.md`, `docs/plans/assignments.json`, `docs/qa/referral-outcomes.md`,
  `docs/plans/ROADMAP-versions.md`, `docs/PRD.md`, `docs/BUGFREE_GATE.md`, `AGENTS.md`.

## Live flip verification (canonical `https://skipwait.me`, read-only)

Observed in [`live-readback.json`](live-readback.json) at **2026-12-17T19:08:49.278Z**:

- `GET /api/health/ready` → HTTP 200, `{"ok":true,"state":"ready","service":"skipwait-api","commitSha":"a35d33a3b6b3ba457d515e4ef4f88c66bb10c715"}`.
- `GET /` → HTTP 200, `<meta name="git-commit" content="a35d33a3b6b3ba457d515e4ef4f88c66bb10c715">`.
- Both live commits contain the release merge `1e4dc8ee4` (`git merge-base --is-ancestor`).
- `GET /api/companies/stripe/outcomes` → HTTP 200, `Cache-Control: no-store`,
  `{"counts":[],"asOf":"2026-12-17"}`: the public route is live, shape-valid and below the
  3-seeker/3-referrer floor, so it returns no buckets rather than zeros. Before the flip it
  answered 404 `{"error":"not_available"}`.
- `GET /api/company-referrals/1/outcomes` signed out → HTTP 401, `Cache-Control: private, no-store`,
  `{"error":"sign_in_required"}`.
- `https://skipwait.me/llms.txt` carries the documented public outcome read line
  (`- Referral outcomes (D-426, released Dec 17 2026) ...`) and `robots.txt` allows
  `/api/companies`.
- Rollback: set `REFERRAL_OUTCOMES_ENABLED = false` in `shared/referralOutcomes.ts` and deploy —
  every outcome route answers 404 and both UI components render and fetch nothing; receipts and
  existing flows are retained.

## Canonical on-state QA on this live release

Manual dispatch [run 50134516216](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50134516216)
(`live-qa.yml`, `mode=referral-outcomes`, ref `main`) completed **success** on live release
`a35d33a3b6b3ba457d515e4ef4f88c66bb10c715` (API and web). The sanitized summary is copied at
[`canonical-qa-summary.json`](canonical-qa-summary.json):

- `featureState: "on"`, `stableRelease: true`;
- demo seeker and referrer sign-in both HTTP 200 with identity verified;
- `canonicalPublic: 200`, `publicShapeOk: true`, `cachePublic: true` (`no-store`);
- `signedOutPrivate: 401`, `cachePrivate: true` (`private, no-store`);
- `failures: []`.

The mode is a read-only boundary proof: it never activates the switch, never submits an outcome,
and never proves a report journey. The report/count flows are proven by the composed MySQL 8
e2e (3/3, `e2e/referral-outcomes.e2e.ts`), the focused suites (169 tests plus the 632-test
conversation/company regression cluster) and the 21 enabled local captures at 1280/390/320 in
[`../PROOF.md`](../PROOF.md).

## Release outcome and follow-up

Per D-497 the flip is verified live, so `OUTCOME-tracking` is **done**. The 24-hour production
Sentry watch follows as monitoring and keeps nothing open. Enabled-state production browser
journeys beyond the boundary mode remain a follow-up observation (the demo credentials exist only
in Actions); rollback stays the one-line switch off. At capture time, an unrelated release-verify
`/settings` smoke timeout incident (#3011) was open and is handled by the release-verify catch-up
path (REL-release-verify-settle), not by this feature.
