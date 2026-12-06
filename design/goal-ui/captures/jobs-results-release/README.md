# Jobs results release: local proof

This directory replays 50 real public Stripe catalog rows recorded from the source
URL and date in `catalog.json`. They are verification data only; the production
bundle does not import them. This is one recorded company page, not a claim that
production title search contains only these jobs or has passed full-catalog SQL
acceptance.

Run from the repository root after `pnpm build`:

```sh
pnpm exec tsx design/goal-ui/captures/jobs-results-release/capture.mjs
```

The harness starts the actual Express results route with the recorded read-only
store, serves the production bundle on an unused loopback port and checks:

- A `software engineer` title search returns HTTP 200 and 50 contract-valid jobs.
- Results, details, empty and recoverable-error states at 1280, 390 and 320 pixels;
  the two phone widths also capture the filters sheet.
- The existing Sign in action remains visible, and the request action receives
  keyboard focus. Escape closes the phone detail sheet.
- No page exception or horizontal overflow on the results page.
- Axe WCAG A/AA checks reject serious and critical findings in every captured
  state; the generated `local-proof.json` records other findings separately.

`local-proof.json` contains measured results from the last completed run. The
three deliberate route failures exercise the error state and emit the expected
sanitized `[JobsResults] load failed` line. They are not provider calls.

Source verification: three tests first failed for the disabled source switch and
missing Sign in/My referrals actions. The released default, rollback API/old
page, query/response contracts, store, navigation, pagination, loading, empty,
error, offline and keyboard recovery pass 202 focused tests across eight files.
Typecheck, production build, design-token audit, migration lint and deployment
trigger coverage are checked separately in the PR.

Still required: protected exact-head CI (including MySQL/browser journeys),
canonical release identity, the live results endpoint and 1280/390 search
captures, and the post-deployment 24-hour Sentry window. Local replay and a
pre-release Sentry query do not establish those results.
