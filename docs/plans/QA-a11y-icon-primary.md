# QA-a11y-icon-primary

**Row:** ROADMAP · **Tier:** 2 · **Lane:** qa-a11y-icon-primary · **Synced to:** D-543 · **Refs:** #2541 (never a closing keyword; only the QA filer closes it on a matching live pass, D-409)

## Why

Live QA `a11y-public` has reported `/` at 390 with `[data-g-primary] >> nth=0: primary accessible
name differs from visible action text` since 12 Dec 2026 (#2541, open; latest report 17 Dec run
49988414559, release web `16d865fc`). It is a false positive created by `LANDING-link-first`
(D-508, commit `40c3052c9`): on phones the landing bar's primary submit button is a 44x44 arrow
icon. Its `sw-primary-text` span is clipped to 1px as sr-only text, and its `aria-label` carries
the same words, "Request a referral".

`scripts/liveQaA11y.mjs` `primaryNameProblems` reads the button's text with `hidden()`, which
treats the clipped span as hidden, so `text` comes back empty and `if (!text || ...)` flags the
control. Reproduced live on 17 Dec with the script's own `primaryNameProblems`: at 390 it returns
the problem for the only `[data-g-primary]` (the landing-bar button), while
`getByRole('button', { name: 'Request a referral', exact: true })` matches 1, and at 1280 the same
check passes. The phone layout is the approved D-508 front door; screen readers hear
"Request a referral, button", so the accessible name matches the action. The QA rule should check
the accessible name against visible words when visible words exist, and require a non-empty
accessible name for an icon-only primary; a nameless control or a real aria-label mismatch must
still be reported.

## What

- In `scripts/liveQaA11y.mjs`, change the primary-name rule so an icon-only primary (no visible
  text) is accepted when its accessible name is non-empty, while keeping the visible-text
  comparison when visible words exist and still flagging a nameless control and a real mismatch
  between visible text and `aria-label`. Use a general rule, not a special case for the landing
  button, a test id, a label string or a route.
- Add red-first tests in `scripts/liveQaA11y.test.ts`: icon-only primary with an `aria-label`
  passes; icon-only primary with no accessible name fails; visible text with a mismatching
  `aria-label` still fails; all existing cases stay unchanged.
- Keep the rest of the live a11y scan (axe rules, keyboard walk, target size, screenshots and
  accessible trees) unchanged. No change to the landing, any product code, sign-in or identity
  rule; no dependency, environment key or switch.

## Owns

`scripts/liveQaA11y.mjs`, `scripts/liveQaA11y.test.ts`, `docs/plans/QA-a11y-icon-primary.md`

## Acceptance

- Red-first tests pass; the focused a11y test file and `pnpm check` are green; required CI green
  on the pull request head, merged with latest main.
- After deploy, a signed-in live QA a11y-public run at 390 and 1280 on a release containing the
  merge passes `/` with no primary-name problem; the QA filer closes #2541 on that pass (D-409).
  Only that closure counts as live proof. No product code changed.

## Status

- done — 963a22c61 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 782e — 2026-12-17 — icon-only primary accepted with a non-empty accessible name; nameless control and visible-text/aria-label mismatch still reported; 46 focused tests and `pnpm check` pass; PR/CI and QA closure follow.
- 17 Dec 2026: registered by CEO review D-543 under D-200 as a docs-only carrier. Script fix,
  tests and live QA closure remain unverified.
