# SEARCH-careers-site-release — local repair proof

2026-12-04 · GPT-6.1 Sol · c794. **Not release-ready; switch remains off.**

## Baseline and preservation

Takeover baseline main: `284246b60`; integrated merge: `e267564bd`.
Prior Codex · 5e18 unpublished work was inspected read-only and preserved,
not overwritten or treated as published implementation or release evidence.
The primary session independently inspected the source/test diffs and new
regression file. Existing predecessor real-provider receipts were not ported:
they are not complete, reproducible full-matrix proof.

## Deterministic replay commands

Run from the repository root; local log filenames below are not committed logs.

```sh
pnpm install --frozen-lockfile --offline --ignore-scripts
pnpm vitest run server/careersSite.release.test.ts server/careersSiteDetect.test.ts server/careersSite.test.ts
pnpm check
git diff -- server/careersSite.ts server/careersSiteDetect.ts server/careersSiteDetect.test.ts
git diff --check
```

Initial standard installs timed out. The frozen offline install with scripts
skipped succeeded (`c794-careers-install.log`); no dependencies or lockfile changed.

## Recorded red → green evidence

- Five initial release cases reproduced wrong product/marketing/tracking
  destinations and redirect/byte-cap uncertainty cached as none. Together with
  detector cases: **9 failed / 72 passed** (`c794-careers-red.log`).
- Extended regressions before repairs: **36 failed / 81 passed**, three suites
  (`c794-careers-extended-red.log`).
- After repairs: **117/117 passed**, all three suites (`c794-careers-green.log`).
- `pnpm check` passed on retry (`c794-careers-typecheck-retry.log`); the earlier
  attempt is retained separately as `c794-careers-typecheck.log`.

Fixtures exclude careers-page products, Recruitee marketing/tracking hosts and
unrelated static assets while retaining genuine tenant/CDN/embed and multilingual
careers evidence. Redirects, oversized reads and 403/429 remain degraded and
uncached; backoff/recovery and genuine all-404 negative caching are covered.
Typed exports/API, migrations, money, UI, dependencies and source permissions
remain unchanged. This is deterministic fixture proof, not provider acceptance.

## Remaining acceptance

Full gate/build and exact-head required CI remain pending. The real-provider
sandbox matrix still needs host/path/robots receipts, request counts and evidence
for the first-view timeout/retry decision. Canonical API/readiness, signed-in
desktop/phone journeys, 1280/390 captures and the 24-hour Sentry watch are pending.
No screenshot, live proof, source permission or activation is inferred here.
Extend this file only with actual subsequent run evidence; no new D-ID or legal change.
