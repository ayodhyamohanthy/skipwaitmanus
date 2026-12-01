# SEARCH-worldwide-qa: composed worldwide-search acceptance

## Contract and objective

- Tier 1; CTO execution; epic/row `D-174`; loop **L1/L6**.
- Lane `search-worldwide-qa`; branch `agent/queue/search-worldwide-qa`.
- Dependencies, exactly: `SEARCH-website-brand-match`,
  `SEARCH-worldwide-company-jobs`, `SEARCH-worldwide-open-request`.
- Checked through D-424. Existing D-200/D-223 permit this bounded technical
  verification registration; D-393/D-423/D-424 govern the tested behavior.
- Reduce global-seeker dead ends: prove a worldwide-company pick reaches jobs
  and a saved referral request without spending before first visibility.
  Do not build another search, request creator, source integration or release.

Seekers expect a company website to find the right company, jobs to belong to
that company, and an uncovered request to save without an unexpected charge.
Referrers expect only legitimate company-matched requests, not test demand or
namesake jobs. Test that existing contract rather than changing it. Measure
search-to-pick-to-jobs-to-saved-request success, actionable degraded/empty states,
duplicate records and pre-visibility debits; do not invent production baselines
or add analytics/runtime behavior in this test-only row.

**Recommendation: 8/10. Strongest counterargument:** deterministic provider
fixtures cannot certify live provider availability, live DNS/SSRF defenses or a
canonical release. Existing suites already cover admission and delivery; merely
duplicating them adds maintenance without proving composition. Reuse those
suites and helpers, add only the missing browser → real app HTTP → MySQL path,
and label every evidence boundary. This scores above 7 because it tests the
unproven handoff and money invariant without production activation or spending.

## Evidence and remaining gap

Registration baseline: main `928c93fda24dfd135dbc0e39f6c885ac856d66fa`.
The primary CEO review's GitHub readback confirms these merged carriers:

| Carrier | Merge commit |
| --- | --- |
| [Website #1803](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1803) | `e22ee274dc669b91edde80499414db56a07f37fe` |
| [Jobs #1802](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1802) | `9c86afbcf4fb57f2defc53a3f1d1bc1db20a435f` |
| [Waiting requests #1823](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1823) | `78774b8a17568ef5a63bc1fe8616acb1b040a3a6` |

#1823 head was `85d3de593df5c660ddff4945c9ca419b28382be3`.
[CI 46545160285](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46545160285)
passed 68 MySQL journeys, including `e2e/discovered-request.e2e.ts` direct-function
same-domain races, concurrent quota, free waiting/replay and once-only delivery.
The parent preserves the exact repair/head evidence; it is not new browser proof.
Existing request captures at 1280/390 mock app APIs; jobs captures use fixtures
too. The primary found no dedicated composed acceptance carrier among the 507
existing rows or current open PRs. `OPS-live-qa-journeys` predates D-423, and its
D-393 demo routing cannot prove normal uncovered-company waiting. Earlier CEO
review #1840 kept canonical acceptance separate; this row does not repeat its
review ledger or claim missing tests already ran.

`DISCOVERED_JOBS_ENABLED` in `shared/discoveredJobs.ts` and
`DISCOVERED_REQUEST_ENABLED` in `shared/companies.ts` both remain false.

## Owned paths (future implementation only)

- `e2e/worldwide-search.browser.ts` (intentionally not `*.e2e.ts`).
- `e2e/worldwide-search.playwright.config.ts`.
- `e2e/support/worldwide-provider-fixtures.ts`.
- `scripts/e2e-worldwide-build.mjs`.
- `scripts/e2e-server.mjs` — dedicated mode only, reusing existing serverEnv,
  seed and database lifecycle; preserve the ordinary e2e mode.
- `.github/workflows/ci.yml` — existing MySQL e2e job only; no new service/job.
- `design/goal-ui/captures/search-worldwide-qa/**`.
- `docs/qa/search-worldwide-qa.md`.
- `docs/plans/SEARCH-worldwide-qa.md`.
- `docs/plans/SEARCH-worldwide-gaps.md` — outcome Status only.

No application/runtime source, source switch, migration, `.env` contract,
dependency/package, legal text, secret, production setting or release change.
Finding a feature defect is not permission to widen this scope: preserve a
failing reproduction and route the repair through the legitimate task process.

## Deterministic harness, not application mocks

1. Reuse `e2e/playwright.config.ts` conventions and `e2e/fixtures.ts` exports
   `test`, `expect`, `newContext`, `devSignIn`, `attachResume`, `sendAsk` and
   `expectCreated`. Do not clone their session/upload/send implementation.
   The existing `scripts/e2e-server.mjs prepare` builds a localhost MySQL base,
   applies migrations twice and checks drift; start seeds real sessions and
   runs the real application with `NODE_ENV=test`. Extend only a dedicated
   mode using the existing serverEnv/seed/db setup, not another bootstrap.
2. Build throwaway backend and frontend artifacts with both discovery switches
   enabled only in those artifacts. Assert the exact source constant and one
   replacement per expected declaration; fail closed on drift, zero or multiple
   matches. Never rewrite source files, committed switches or production output.
   Record the tested Git SHA and transformation assertions in the QA receipt.
3. Serve real frontend Vite with `/api` proxied to the isolated real backend and
   actual MySQL. Use distinct loopback ports, reject occupied ports/server reuse,
   and make readiness identify this run. No Playwright `/api` routes, mocked app
   responses, synthetic success UI or in-memory substitute for the database.
4. Fixture only external Wikidata and allowed public job-board HTTP transport.
   Reuse the existing `fetchImpl`/`BoardIo` seams in the throwaway test build.
   Guarded fetch imports `undici.fetch` and pins DNS, so replacing
   `globalThis.fetch` alone is insufficient. Assert the intended seam is used,
   make fixtures deterministic and reject unexpected network requests. This
   exercises the app with provider fixtures, not live DNS/SSRF/provider proof.
5. Use a disposable local/CI MySQL schema, fictional identities/domains/resume
   and existing test-mode auth; never production DB, demo credentials, real
   recipients, provider mail/payment calls or paid effects. No new packages or
   environment keys. Cleanup only this run's records, artifacts and owned
   processes, on success and failure; never kill or reuse another session's
   server. Keep credentials, session material and customer data out of public
   evidence, traces, captures and logs.
6. Add the dedicated command to the existing MySQL e2e CI job, retaining ordinary
   `pnpm e2e` and its match pattern. The `.browser.ts` suffix keeps the dedicated
   spec out of the ordinary `*.e2e.ts` run. A separate config must actually run
   it, not merely discover tests.

## Required cases and proof labels

- **Browser + HTTP + MySQL:** company website/country-domain fallback → correct
  discovered pick → jobs. Prove ownership, keyword/date/location/work-mode/level/
  function filters and counts, 50-row first page and Load more without missing
  or duplicate jobs. Include a namesake-board rejection, degraded retry rather
  than false empty, and honest no-board/empty state with the request path intact.
- **Browser + HTTP + MySQL:** pick → optional-link `/ask` → actual test-mode
  sign-in/session and owned-resume upload → Send → waiting confirmation, with
  pick/reasons retained across auth. Use a non-demo fictional seeker and unique
  uncovered official domain: D-393 demo requests are always routed as covered
  and cannot be relabeled as normal waiting proof. Exercise no-link and linked
  variants; no-link storage must not invent a posting URL.
- **Database + actual HTTP replay:** assert exactly one company/primary domain
  and request, no directory mutation before Send, durable add-once behavior and
  idempotent request replay, and zero debit while waiting. Reuse the existing
  real-MySQL race/quota suites rather than duplicate their transaction tests.
- **Enrollment/delivery control:** enroll a fictional work email at the admitted
  domain through the existing test helper and exercise first-visibility delivery.
  Assert one keyed debit and no additional debit on retry. Label DB/direct-helper
  portions as such, not browser verification or real email/OTP-provider proof.
- **Actual HTTP negative controls:** forged official-domain admission and
  coverage appearing before Send are refused without spend or partial request
  creation; coverage change requires the existing company-page price review.
  Retain and run existing reconfirmation controls: this row changes neither the
  30-day consent rule nor delivery timers, money, privacy or sign-in behavior.
- If demo routing is exercised, record it as a separate isolation case proving
  only the existing D-393 sandbox boundary; never bypass that rule in production
  or use that case as normal waiting/first-visibility proof.
- Capture actual composed browser states at **1280×900 and 390×664**, with no
  horizontal overflow or page errors. Inspect the PNGs, associate each with the
  tested SHA and scenario, and record sanitized HTTP/database assertions and
  cleanup results in `docs/qa/search-worldwide-qa.md`.

## Verification and completion

Implement, then run against the same composed candidate:

```sh
pnpm build
node scripts/e2e-server.mjs prepare
pnpm exec playwright test -c e2e/worldwide-search.playwright.config.ts
pnpm e2e
pnpm check
pnpm vitest run server/search.website.test.ts server/search.test.ts server/discoveredCompanyJobs.test.ts client/src/pages/explore/discoveredCompanyJobs.test.tsx server/discoveredCompanyAdd.test.ts server/discoveredRequestRoutes.test.ts server/db.discoveredRequest.test.ts --maxWorkers=1
```

The dedicated config/build mode owns its bounded lifecycle and fixture
transforms; the normal production build and ordinary journeys remain unchanged.
Also run existing owning reconfirmation suites and applicable docs/registry,
design-token and workflow checks; record actual commands, counts and failures.

Completion requires executed dedicated browser/real-HTTP/MySQL assertions,
ordinary-regression results, inspected dual-viewport captures, sanitized tested
SHA/evidence and owned cleanup proof. `--list`, fixtures, component snapshots or
green CI without the claimed browser execution/captures do not satisfy this row.
Do not mark an unexecuted case passed or let a skipped dedicated run go green.

This row can complete **deterministic composed acceptance only**. Live provider
availability, D-393 sandbox QA, canonical exact web/API release acceptance and
owner-approved switch flips remain separate, pending obligations. No production
activation is authorized. D-370 removes independent-review/model dependencies,
not required CI, exact-release safeguards or the payments bar.

## Status

- GPT-6.1 Sol · cd7f, 2026-12-01: [technical registration](../DECISIONS.md#december-1-worldwide-search-technical-verification-registration) adds the FIFO QA successor to the merged carriers; harness implementation, composed execution and release acceptance remain unverified.
