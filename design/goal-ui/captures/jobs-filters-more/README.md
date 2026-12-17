# JOBS-filters-more: local filter captures (JOBS-filters-more, D-501)

This directory is local verification evidence for the added `/jobs` filters:
Employment type, Industry, Posted salary and Has a verified referrer, with
disjunctive counts kept in the URL and the stated salary/employment type shown
on the list and detail. It replays the production bundle against synthetic
fixture rows only (two fictional companies); nothing here ships at runtime or
names a real employer's posting.

Run from the repository root after `pnpm build`:

```sh
pnpm exec tsx design/goal-ui/captures/jobs-filters-more/capture.mjs
```

The harness starts the actual Express `/api/jobs/results` route with a recorded
read-only fixture store, serves `dist/public` on a loopback port and checks:

- Filtered API response: `employmentType=full_time`, `postedSalary=posted`,
  `referrer=verified` and `industry=Technology` answer the two matching jobs
  with disjunctive facet counts.
- 1280 desktop: all eleven filters in the 4-column grid, posted salary shown
  labelled "Posted salary: …" only for rows whose posting states one, the
  stated employment type on the list and detail, and the filters restored from
  a shared `/jobs?employmentType=full_time&postedSalary=posted&referrer=verified&industry=Technology` URL.
- 390 and 320 phones: the same filters inside the "Filter jobs" sheet; choosing
  Employment type, Industry, Posted salary and Has a verified referrer updates
  the URL immediately and Reset filters clears it.
- No page exception and no horizontal overflow in any captured state.
- Axe WCAG A/AA checks reject serious and critical findings in every captured
  state; `local-proof.json` records the measured results.

`local-proof.json` holds the measured results of the last completed run. The
deliberate route failure exercises the error state and emits the expected
sanitized `[JobsResults] load failed` line; it is not a provider call.

Source verification lives in the PR: `shared/jobsResults.test.ts`,
`server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`,
`server/publicMcp.test.ts`, `client/src/pages/jobs/` tests and the real-MySQL
`e2e/jobs-results.e2e.ts` journey (passed locally on MySQL 8.0.46 with the new
filters and facets). Production deploy, canonical release identity and live
1280/390 captures remain separate and unverified here.
