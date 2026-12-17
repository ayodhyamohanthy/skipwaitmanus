# FIX-red-main-install-bar-escape (red main 20ab0012)

This registers the picker's red-main lock branch `agent/queue/fix-main-20ab0012` ([PR #2984](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2984)) in the queue. It follows the `FIX-red-main-install-bar-outcomes`, `FIX-red-main-test-races` and `FIX-pull-refresh-unmount` precedents: the D-166 queue gate refuses any branch that no row names, so this docs-only row exists only to let the fix land.

## What failed

Main CI runs [50109520525](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50109520525) (c7f60ca90) and [50112132534](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50112132534) (20ab0012e) each failed one unit test: `client/src/components/install/installBar.test.tsx > MOBILE_INSTALL_BAR > Escape closes the bar like Close` (`expected <section …> to be null`). Both commits were docs-only merges (#2974, #2979), and the run between them (39031eba8) passed, so the failure depends on timing.

**Cause.** The phone install bar (D-488) appears in a React commit that is scheduled outside `act`, after the two-frame paint wait. Its Escape listener was attached by a passive `useEffect`, which React runs one task later. A key pressed in between was ignored. Under CI load, `findByRole` resolved inside that gap.

## Owning fix (PR #2984)

- `client/src/components/install/InstallBar.tsx` attaches the Escape listener with `useLayoutEffect`, in the same commit that shows the bar. The listener, the close path, the 30-day dismissal and the `install_bar_closed` event are unchanged.
- `client/src/components/install/installBar.test.tsx` adds a red-first test that presses Escape from a `MutationObserver` the moment the bar appears, before passive effects run. It failed on every run before the change and passes after; the install suites pass 34/34 on three runs in a row. The existing test is unchanged.

Acceptance: required CI is green on the PR's exact commit, and main's CI is green after the merge.

## Status

- FIX-red-main-install-bar-escape: in progress — Claude Code · db76 — 2026-12-17 — PR #2984 (`ae033084d`).

- FIX-red-main-install-bar-escape: done — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · bac6 — 2026-12-18 — the same fix landed on main through [PR #3050](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3050) (issue #3049, merge `5185fbe48`): `useLayoutEffect` attaches the Escape listener in the commit that shows the bar, with an equivalent red-first MutationObserver test. PR #2984 was closed as superseded (D-567); no owner action was required.
