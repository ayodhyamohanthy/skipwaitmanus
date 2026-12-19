# Seeker answer-time context QA record (SEEKER-wait-expectation, D-438)

Status: release on the release branch, ready to land — `Claude Code · ec9f` — 2026-12-19 —
branch `agent/queue/seeker-wait-expectation-release-20261218`, merged current `origin/main`
`4e2d640b6` (after the build-ahead of `DeepSeek V4.1 Flash 1214 · 9cec`;
`D-632` replaces the earlier `D-616` number because main took `D-622`, `D-624`, `D-626`, `D-627`, `D-628` and `D-629` and `D-630` and `D-631` for other release rows (`D-623`, `D-625`, `D-162`);
`COMPANY_RESPONSE_TIME_ENABLED = true` in `shared/companyResponseTime.ts` (setting it
`false` is the one-line rollback: both routes answer 404 before identity or storage work and the
client makes no optional read and renders nothing). The takeover updated the two stale switch
pins outside this row's `owns` to expect the release (Claude Code full edit rights, D-359) in
`f214d7315`, and isolated four older composer suites from the optional read by mocking the
shared switch off like the existing SEO rollback mocks (`67726a79d`: ask.reasonsCoach,
ask.costQuote, jobAsk, askDrawer.refundCollapse). The flip is **not landed** yet (live
verification follows landing).
Packet: [SEEKER-wait-expectation](../plans/SEEKER-wait-expectation.md) §9.

## Human and 10/10 precheck

Human: a seeker preparing a request or returning after three days with no answer wants to know
whether waiting is normal; they fear nobody looked or that they bought an answer. They need
truthful historical context, clear limits and the same next step they already have. A referrer
expects their individual reading, speed and decision to stay private and voluntary. Principle:
uncertainty reduction without pressure (D-438, D-006); the text states what was measured and that
an answer may be an acceptance or a decline, never a deadline or a guaranteed referral.

10/10 precheck: shown only at >=3 answered requests AND >=3 distinct canonical deciding people in
90 days; no per-referrer or seen/viewed signal; no count, identity or availability field in the
seeker payload; sparse/offline/error states keep the request details and never invent a number;
the admin cohorts are counts-only and `private, no-store`; the legacy 28-day baseline and company
signal are unchanged; no send, wallet, document, notification or lifecycle path is called.

## Delivered proof (fictional local fixtures; not production data, not live acceptance)

- **Composed real-MySQL e2e** — `e2e/company-response-time.e2e.ts` on local MySQL 8
  (`mysql://root:e2e@127.0.0.1:3306/skipwait`, throwaway copy of the prepared schema): 34
  deterministic fictional requests cover the shown/sparse companies, independent request and
  canonical-person floors, directory domain aliases, whole-history first answers, both 90-day
  cohorts, exact 90-day/72-hour/now boundaries, invalid/missing clocks, unresolved actors,
  excluded sandbox/operator/admin actors and requests, owner/admin route isolation, off-gate 404
  before identity/storage, and zero lifecycle/money/notification delta. Command:
  `E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait pnpm exec playwright test -c <throwaway config>`
  — **1 passed (31.5s)** with the switch on.
- **Focused suites with the switch on** — `shared/companyResponseTime.test.ts`,
  `server/companyResponseTime.test.ts`, `server/companyResponseTimeSource.test.ts`,
  `server/companyResponseTimeRoutes.test.ts`, `client/src/lib/companyResponseTimeApi.test.ts`,
  `client/src/pages/ask.test.tsx`, `client/src/pages/myRequests.goal.test.tsx`,
  `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`,
  `client/src/pages/goal/admin-ops/GoalResponseTimePanel.test.tsx` — **9 files, 370 tests passed**.
- **Captures** — `design/goal-ui/captures/seeker-wait/` refreshed from the branch build with the
  switch on: 7 states (ask-shown, ask-sparse, ask-unavailable, ask-long-name, ask-signed-out,
  requests, admin-flow-health) at 1280/390/320, 21 PNGs plus `results.json`. All 21 report
  `sidewaysOverflowPx: 0`, `clippedAnswerTimeBlocks: 0`, no serious/critical axe findings and no
  page errors; the signed-out state makes no answer-time read. Fixtures are fictional companies
  (Kestrel Pay, Fernhill Bank, Larkspur Retail, Monsoon Analytics, a long fictional name) and
  fictional requests; the admin panel uses the fictional admin fixture, never production data.
- **Rollback** — setting `COMPANY_RESPONSE_TIME_ENABLED = false` restores the off behavior: both
  routes 404 before identity or storage work, the client makes no optional read and renders
  nothing, and the original send/waiting/admin behavior continues. No data write exists to undo.

## Remaining (unverified; the flip is not landed)

- **Stale pins updated (was the owns blocker):** flipping the switch had failed
  `server/companyResponseTimeIndexes.test.ts:43` (owned by `SEEKER-wait-index-migration`) and
  `client/src/components/requests/companyResponseTime.test.tsx:63` (owned by `SEEKER-wait-ui`),
  both asserting `COMPANY_RESPONSE_TIME_ENABLED` is `false`. The takeover updated both in
  `f214d7315` (index test pins `true`; the client test moved to a `release switch` block
  expecting `true`) under Claude Code's full edit rights (D-359), so scope-check lists them as a
  notice. 13 affected suites / 423 tests pass with the switch on.
- **Required CI** on the exact head: to be confirmed on the release PR.
- **Live signed-in journeys** on canonical (search/company/direct `/ask`, draft restore, Send and
  My requests at 1280/390/320, keyboard/screen-reader names, every selectable language,
  slow/offline/retry; referrer decides in the existing work-code session; admin panel proof uses
  the QA sandbox admin only, never production) — no credentials in this session.
- **Canonical exact-release verification** (web/API SHAs, readiness/active revision, original
  off-compatible clients, safe no-store/denial behavior) and the scoped **24-hour Sentry/error/
  latency watch** after the flip.
- **Real production data may be sparse:** the honest `insufficient` fallback can ship, but no
  faster-answer claim or D-426 median exit gate is proven from absent data.
