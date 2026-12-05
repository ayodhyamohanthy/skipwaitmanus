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
unverified. The stylesheet changes only Hindi-scoped sans variables; mono
variables remain untouched.

The worker's typecheck timed out at 600 seconds with SIGTERM (exit 143); its
subsequent build did not start. Neither check is recorded as passed. Combined
primary validation and exact-head required CI remain outstanding.
