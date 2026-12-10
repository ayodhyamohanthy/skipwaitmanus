# OPS-ci-runner-pin: run Playwright jobs on Ubuntu 24.04

Registered December 10, 2026, by Claude Code · db76 under D-200 (any session may register a row). Tier 2: CI configuration only, no runtime, money, identity or privacy change. Required CI keeps the same jobs and checks.

## The failure

GitHub is moving `ubuntu-latest` to Ubuntu 26.04, a few runners at a time. On a 26.04 runner,
`pnpm exec playwright install --with-deps chromium` (Playwright 1.62.1) asks apt for font
packages that 26.04 does not ship (`fonts-freefont-ttf`, `fonts-unifont`, `xfonts-cyrillic`,
`xfonts-scalable`, `fonts-ipafont-gothic`, `fonts-wqy-zenhei`, `fonts-tlwg-loma-otf`), apt exits
100 and the job fails before a single test runs.

Evidence: CI run 48483314419, job `e2e journeys` (148935991664) on PR #2441 failed at that step,
on runner image `ubuntu-26.04` version 20261207.23.1. The jobs before and after it in the same
hour ran on 24.04 and passed. One failure in 20 runs today; the rate rises as the rollout does,
and the same step runs in every Playwright job: CI `e2e journeys` and `release captures`, all
six Live QA jobs, Release verify and the banded test-card QA.

## The change

1. Every job that runs `playwright install --with-deps` gets `runs-on: ubuntu-24.04` instead of
   `ubuntu-latest`: `.github/workflows/ci.yml` (`e2e`, `capture`), `.github/workflows/live-qa.yml`
   (all six jobs), `.github/workflows/release-verify.yml` and
   `.github/workflows/banded-test-card-qa.yml`. Each change carries a one-line comment naming
   this packet.
2. `scripts/ciMarkerSkip.test.ts` keeps pinning one runner line per CI job, counting
   `ubuntu-latest` or `ubuntu-24.04`, and asserts the two Playwright jobs use 24.04.
3. Jobs without Playwright stay on `ubuntu-latest`.

No job, step, check name, trigger, condition or test is added, removed or skipped. Ubuntu 24.04
runners are supported by GitHub until 2029; moving back to `ubuntu-latest` waits for a
Playwright release whose dependency list supports 26.04, and is its own change.

## Acceptance

- `pnpm vitest run scripts/ciMarkerSkip.test.ts scripts/reviewGate.test.ts` green.
- The pull request's own CI is green, with `e2e journeys` reporting an `ubuntu-24.04` image in
  its "Set up job" log.
- `grep -n "with-deps" .github/workflows/*.yml` lists no job that still runs on `ubuntu-latest`.

## Status

- OPS-ci-runner-pin: done — `47601dca2` — Claude Code · db76 — 2026-12-10 — ten Playwright jobs on ubuntu-24.04, every other job unchanged; `scripts/ciMarkerSkip.test.ts` pins it (red first) and 379 workflow-contract tests pass; this pull request's own e2e journeys run is the image proof.
