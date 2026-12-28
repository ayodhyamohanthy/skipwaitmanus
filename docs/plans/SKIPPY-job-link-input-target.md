# SKIPPY-job-link-input-target: the /skippy Job link input is 40 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9450.md) · `agent/queue/skippy-job-link-input-target` · no dependencies. Implementation needs a separate assignment.

**Human:** On a phone, the `/skippy` assistant's only input, the Job link field, is 40 px tall — the desktop control height — while the `/ask` job-link field on the same goal system and the page's own 44 px buttons meet the owner's measured 44x44 phone-target rule.

## Evidence (28 Dec 2026; origin/main `44ef364a5`; local Vite dev probe of origin/main at 390x844 signed in with mocked `/api/*`; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target is at least 44x44 CSS px, including chips, icon buttons, the currency toggle and anything inside a list row; the check measures each target's box on the route.
- **The control.** `client/src/pages/goal/skippy/GoalSkippy.tsx:591`: `className="h-(--g-control-h) flex-1 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink placeholder:text-g-ink-3"` with placeholder/aria-label "Job link". There is no `max-gdesk:h-12`.
- **Measured 251.3x40.** Local Vite dev probe of origin/main `44ef364a5` at 390x844 signed in (Playwright routes mocking `/api/trpc/auth.me`, `/api/dev-auth/session` and the other `/api/*` calls): the `Job link` input measures **251.3x40**; the page has no other interactive target under 44 px and `scrollWidth` 390 = `innerWidth` 390.
- **What the shared control does.** `GoalTextInput` carries `h-(--g-control-h) … max-gdesk:h-12` (`client/src/components/goal/GoalField.tsx:56`), so the `/ask` composer's job-link field is 48 px on a phone, and the token pair is `--g-control-h: 40px; --g-control-h-phone: 48px; --g-touch: 44px` (`client/src/index.css:426`). This raw input was written with `h-(--g-control-h)` alone, so it keeps the desktop 40 px on a phone.
- **Not covered** (28 Dec 2026, origin/main `44ef364a5`; `docs/plans/rows/`, `docs/decisions/` and the changed files of the open pull requests checked): D-1900 (`COPY-ask-words-request-path`) changed `/skippy` copy only; D-2202 (`COPY-skippy-ask-words`, open PR #6497) is copy only; D-0648 (`D-048-p3-skippy`) is the goal redesign; D-1621 (`AGENT-ACT-skippy`) is the agent route; no row, packet, decision or open PR names `GoalSkippy.tsx:591` or the Job link input height.

## What to build (`owns`)

`client/src/pages/goal/skippy/GoalSkippy.tsx`, `client/src/pages/goal/skippy/GoalSkippy.purchase.test.tsx`, this packet and its row file.

- Add `max-gdesk:h-12` to the Job link input at `GoalSkippy.tsx:591`, matching `GoalTextInput` (`GoalField.tsx:56`), keeping its label/placeholder, input type, value, onChange and the 40 px desktop box.
- Red-first pin in `client/src/pages/goal/skippy/GoalSkippy.purchase.test.tsx` (or a focused sibling test): the Job link input carries `max-gdesk:h-12`; existing skippy purchase pins stay green.
- **Not in scope:** no change to copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no new interactive wrapper.

## 10/10 precheck (D-437)

- **Truth (D-153):** labels, copy, roles and the turn action are unchanged; only the input's phone height grows.
- **Any entry path and device:** signed in on `/skippy` at 390, 320 and 1280; the input and its buttons keep their behaviour.
- **Accessibility and phone rules:** the input keeps its label and name; no new wrapper; no horizontal overflow at 320, 360 or 390 (measured 0 on the unaffected layout).
- **Empty, error, offline:** the skippy empty and error states are unchanged; no state added.

## Acceptance

- Red-first pin in `client/src/pages/goal/skippy/GoalSkippy.purchase.test.tsx` (or a focused sibling) fails before and passes after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `GoalSkippy.purchase.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844, 320x568 and 1280x900 on `/skippy` signed in: Job link input ≥ 44 px (48 px) on phones, 40 px at 1280; overflow 0.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `44ef364a5`: `client/src/pages/goal/skippy/GoalSkippy.tsx:591`; `client/src/components/goal/GoalField.tsx:56`; `client/src/index.css:426`; `docs/design/DEVICE_PRINCIPLES.md:31-33`.
- Local Vite dev probe of origin/main `44ef364a5` at 390x844 signed in with mocked `/api/*`: Job link input 251.3x40; `scrollWidth` = `innerWidth` = 390.
- Related rows and decisions: D-9450, D-1900, D-2202, D-0648, D-1621, D-1350, D-1368, D-1193, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SKIPPY-job-link-input-target: done — c5eb19264 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 120f — 2026-12-28 — branch agent/queue/skippy-job-link-input-target. Built: `GoalSkippy.tsx` Job link input adds `max-gdesk:h-12` (48 px phone box like `GoalTextInput`), keeping the 40 px desktop box, label, placeholder, type, value and onChange. Evidence: red-first pin in `GoalSkippy.purchase.test.tsx` failed before (`expected '…' to contain 'max-gdesk:h-12'`) and passes after, 4/4 tests; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; local Vite dev probe (mocked signed-in `/api/*`) at 390x844 Job link 251×48, overflow 0, no target under 44 px; 320x568 201×48, overflow 0; 1280x900 525×40 (desktop unchanged). Live readback after release unverified.
