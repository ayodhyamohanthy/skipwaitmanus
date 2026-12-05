# Hindi preparation and release evidence

Task: `I18N-hindi`. Preparation is authorized by D-438 and
`docs/plans/QUALITY-ten-gaps.md`, row 4. Hindi remains `reviewed: false`.

## User and acceptance precheck

A Hindi-reading seeker needs to understand the referral action, its cost and
who can see their information before sending. A referring employee needs to
understand the decision and retain control. Reducing uncertainty is the relevant
principle in `docs/PSYCHOLOGY.md`; translations must preserve the actual promise,
without pressure, invented outcomes or a new charge.

The acceptance target covers first and repeat visits, company/search/direct-link
entry, supported countries, keyboard and screen-reader operation, desktop and
phone widths, and loading, empty, error, slow-network and offline states.
Placeholders, identifiers, URLs, amounts and counts retain their original values.
English keeps its existing typography. Hindi font failures must leave usable
text and permit a later retry. Language selection remains gated by fluent review.

## Evidence boundaries

Catalogue completeness is measured against `design/goal-ui/content.json` using
the existing collector and validator, with `_meta` excluded. This source contains
historical design fixtures and explanatory strings as well as interface copy.
Key coverage alone does not establish that a production page uses the catalogue,
that its current copy is translated, or that a fixture's historical money and
expiry explanation describes today's product.

Initial inspection found `useT` defined in `client/src/lib/i18n.ts` and exercised
by its tests, with no production-page consumer. Page integration must therefore
be proved separately before this task's four Hindi journey captures can count.
Do not substitute a DOM text replacement or a translated static fixture for a
mounted application's language behavior.

## Required fluent review before visibility

The review records its reviewer and exact commit in the pull request. In
particular, compare translated cost, refund, privacy, acceptance and trust wording
against current runtime contracts. The source deck's historical seven-day expiry,
credit vocabulary and availability fixtures require explicit reconciliation in
their owning copy/integration work before being exposed as current promises.
This task neither edits Terms/Privacy nor approves its own translations.

The review includes `shell.creditsPill`, `screenA.askDrawer.privacyNote`,
`screenA.askDrawer.cost`, `screenB.neverCharged`, `screenB.detail.locked`,
`screenB.detail.acceptNote`, `screenB.detail.acceptConfirm`,
`screenB.detail.pass`, `screenC.statuses`, `screenC.asks`, `shareImpact`,
`shareWin`, `companySignal` and `claimCompany`. All other translated prose still
requires normal language review.

## Required capture matrix

| Actual application state | 390 px | 1280 px |
| --- | --- | --- |
| Landing and language entry | Unverified | Unverified |
| Referral composer, cost and privacy | Unverified | Unverified |
| My requests and next step | Unverified | Unverified |
| Referrer inbox and decision controls | Unverified | Unverified |
| 30–100% string expansion, focus and clipping checks | Unverified | Unverified |

No capture, fluent-human approval, canonical Hindi journey, production activation
or release completion is asserted by this preparation document. Exact commands,
test outcomes and any actual image receipts are recorded only after execution.

## Lazy-font checkpoint

The bounded font worker reports a missing-loader red run, followed by
`pnpm vitest run client/src/lib/languageFont.test.ts client/src/lib/i18n.test.ts --maxWorkers=1`:
two files and 12 tests passed. The primary inspected the loader, scoped CSS,
language-effect connection and tests. The package is pinned to
`@fontsource/noto-sans-devanagari@5.3.0`; the worker checked its registry
integrity and bundled OFL-1.1 license. The lockfile adds only this package.

The tests cover English/other-script non-loading, coalesced Hindi requests,
closed-code failure reporting, a cleared failed-attempt memo, hidden-Hindi
refusal and CSS restoration after returning to English. The retry test resets
Vitest's module map; it proves the loader memo can retry, not browser recovery
from every cached module/network failure. Actual browser recovery remains
unverified. The original stylesheet changed only Hindi-scoped sans variables;
mono variables were untouched. Its placement repair is recorded below.

The font worker's typecheck timed out at 600 seconds with SIGTERM (exit 143);
its subsequent build did not start. These historical attempts did not pass.
The later catalogue-worker `pnpm check` success below supersedes the unverified
typecheck status for that tested tree. Combined tests and build subsequently
passed for the pre-repair tree, as recorded below. The December 6 checkpoint
records the completed post-repair checks and remaining build/CI limits.

## Hidden-catalogue checkpoint — December 5, 2026

The catalogue worker confirmed changes limited to `shared/i18n/locales/hi.json`,
`shared/i18n/catalog.ts` and `shared/i18n/hi.test.ts`, tested at HEAD
`c0db20477d53f361d6c984f091df3e0d4b6630b6` plus its catalogue working diff.
After the missing-Hindi-JSON red run,
`pnpm vitest run shared/i18n/hi.test.ts shared/i18n/catalog.test.ts shared/languages.test.ts --maxWorkers=1`
passed all 23 tests across three files. The worker also confirmed `pnpm check`
exit 0 and a passing scoped `git diff --check` for that tree.

Coverage is exactly 680/680 string leaves, with zero missing keys, extra keys
or placeholder mismatches; every tested Hindi lookup returned `fellBack: false`.
The English file and language registry are unchanged, preserving
`reviewed: false`. Terms and Privacy remain English. This completes the hidden
catalogue foundation alongside the font work, subject to the historical-fixture
caveat above; it does not establish a complete Hindi production journey.

## Combined validation and audit finding — December 5, 2026

The hidden-catalogue checkpoint and preceding documentation are committed and
pushed at `1408eafcef205e6b98471462391cf19a98cccf95`; draft PR #2155 exists.
The confirmed combined run used `--maxWorkers=1` and passed all 51 tests across
exactly seven Vitest files: `hi.test.ts`, `catalog.test.ts`,
`shared/languages.test.ts`, `languageFont.test.ts`, `i18n.test.ts`,
`useLanguageSync.test.ts` and `components/goal/goalLanguage.test.tsx`.
Catalogue coverage was 680/680 (100%), with 0.0% fallback; `pnpm build` exited 0.
These results cover the pre-repair tree only.

`node scripts/design-token-audit.mjs` failed with exit 1 and two R8 errors in
`client/src/lib/languageFontHindi.css`: an unexpected CSS file under `client/src`
and `--g-*` declarations outside `index.css`. This finding triggered the scoped
font repair documented in the December 6 checkpoint; the audit itself remains
unchanged and is not waived.

This December 5 evidence predates the repair. Subsequent results and the remaining
gates are recorded in the December 6 checkpoint below.

## Resume receipt — December 5, 2026

The primary confirmed fetching `origin/main` at
`5542d59be2bfec0c328efc15b0fab9ca6904202c` and reading current decisions D-469
through D-476; none affects `I18N-hindi`. It also read `docs/BRIEF.md`,
`docs/PRD.md`, `docs/BUILD_CONTINUITY.md`, `COLLABORATION.md` and the
[`I18N-hindi` task packet](../../../../docs/plans/QUALITY-ten-gaps.md#row-4-i18n-hindi-tier-2-v1).
At that resume checkpoint, the pushed font head was `c0db20477`; the catalogue
checkpoint above included its subsequent working diff, now committed as noted
in the combined-validation checkpoint. This receipt grants no visibility or
release change.

## Font repair and validation checkpoint — December 6, 2026

The preceding three-document update was committed and pushed as
`bd624dfd14f807d7446898d5ca8943c7b9515a96`. The font worker completed the repair
in `client/src/index.css`, `client/src/lib/languageFont.ts` and its test: the exact
three Hindi-scoped sans overrides now live in `index.css`; the separate Hindi
stylesheet and its dynamic import were removed. Only fontsource assets remain
lazy. This checkpoint records the source repair and its validation alongside
the implementation.

The primary confirmed the worker's `i18n-hindi-font-audit-ne0446mb/summary.log`:

- The two pre-fix R8 errors were reproduced; the unchanged post-fix token audit
  exited 0 across 506 files with zero findings. No audit waiver was applied.
- Six focused Vitest files passed all 45 tests (exit 0): `languageFont.test.ts`,
  `i18n.test.ts`, `useLanguageSync.test.ts`, `shared/i18n/catalog.test.ts`,
  `hi.test.ts` and `shared/languages.test.ts`.
- Retried `pnpm check` exited 0 with no diagnostics; 12 preservation assertions
  also passed.

The single post-fix `pnpm build` wrapper exited 143 at the tool's 120-second
deadline; Vite completed in 109 seconds. The remaining stages then ran separately
and sequentially, each exiting 0: prerendering 21 routes, the esbuild server
bundle, and the gazetteer/functions copies. This is split-stage build proof; no
uninterrupted post-fix `pnpm build` exit 0 is claimed. The earlier 51-test run and
pre-repair build exit 0 remain historical evidence for their tested tree.

The primary fetched `origin/main` at
`27d24e590c46305b9aabe6ffeb60f1741681efb5`, whose main CI was green in run
`47551236414`, and read D-477 in full (UI patterns/rail/search; no effect on
`I18N-hindi`). Main has not been merged. Initial PR #2155 CI at `1408eafce`
failed the token audit and 34 page-boundary cases on the separate stylesheet.
Its reconfirm e2e capture builder also lacks loaders for the newly reachable
font assets. `docs/evidence/D-174-reconfirm/capture.mjs` needs bounded asset/CSS
output support before rerunning that unchanged journey. Draft PR #2155 remains
draft; exact-head required CI is pending.

Main integration, exact-head required CI, mounted-page integration, the capture
matrix and fluent human review remain gates; the parent task is not done. Hindi
stays `reviewed: false`; Terms and Privacy stay English. No screenshots, fluent
approval, production Hindi journey or activation are claimed.
