# Accessibility QA make-green evidence, December 2, 2026

Session `Cline GPT-6 · ca2e`; official takeover `1b761c52a` on
`agent/queue/qa-a11y-gate`, [PR #1952](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1952).
Current main `2098f2dabe674c19bb3d63b0dcb5006a5e088921` was integrated in
`f9974e383`. Instructions, BRIEF, PRD, AGENTS, continuity, collaboration,
QUALITY-ten-gaps and decisions through D-438 were read. Six live-lock refusals
were each followed by a 25-second wait; the seventh attempt claimed normally.

The seeker/referrer moment is completing company search, request composition
and an employee decision using only the keyboard, on desktop and phone. The
10/10 bar requires visible focus, honest accessible names, no background focus
behind a modal, explicit empty/error/missing-coverage results, privacy-preserving
evidence and unchanged no-send/no-decision boundaries. Automated checks do not
establish screen-reader conformance, all languages or slow/offline performance.

## Reproduced CI failure and bounded repair

[CI run 46886630320](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46886630320)
failed because test-integrity found one deleted assertion in
`scripts/liveQaJourneys.test.ts`. The scope-check fail-open regression also
observed that guard's nonzero result. No production scope or guard defect was
established.

Restoring the original test reproduced its stale expectation of the workflow's
mode list (one failing test). Retaining the test and allowing the added `a11y`
mode preserves the navigate default, journeys availability and manual-only
journey checks. The focused QA set passes 306 tests across seven files; the
scope-check regression separately passes. Token audit, migration lint,
deploy-trigger coverage and production build pass. Full-suite/typecheck and
exact-head CI results are tracked on the PR; this initial receipt claims none
of those unfinished results.

## Canonical dispatch evidence

[Live QA run 46859167750](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46859167750)
ran the original runner on canonical `https://skipwait.me`, with API and web
both `b60f64b55e19a1d616b8da6957a017fa45733a5f`. Its downloaded summary and
screenshots were inspected. Both demo identities verified; 30 captures cover
14 public, six seeker and ten referrer states at 1280 and 390. The scan correctly
failed and issue filing/upload succeeded. Findings are separate product work:

- [#1945](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1945): public Explore accessible-name/target-size failures.
- [#1946](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1946): seeker Requests names/phone target size.
- [#1947](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1947): seeker Ask notification name.
- [#1948](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1948): seeker Explore names and phone composer focus.
- [#1949](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1949): referrer Home notification name.
- [#1950](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1950): referrer Inbox names and missing existing demo request.
- [#1951](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1951): referrer Queue notification name.

Desktop seeker search/company/composer keyboard steps passed. Phone traversal
stopped on invisible focus. Both work-email intent selections passed. No
existing pending demo request was available at either width, so decision-view
coverage is unverified; the runner did not seed production state. The desktop
composer capture is visibly mid-transition, so it cannot certify settled layout.
These are explicit limitations, not an all-green accessibility claim. The repair
changes neither the deployed UI nor scan/keyboard behavior.
