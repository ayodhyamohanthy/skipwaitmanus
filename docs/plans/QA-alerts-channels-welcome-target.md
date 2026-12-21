# QA-alerts-channels-welcome-target: the ALERTS-channels-release e2e fails at 390 with an axe target-size violation on the "Dismiss welcome" button when the welcome banner is partially scrolled out of view

| Field | Value |
|---|---|
| Task / tier | `QA-alerts-channels-welcome-target` / Tier 2 |
| Lane / branch | `qa-alerts-channels-welcome-target` / `agent/queue/qa-alerts-channels-welcome-target` |
| Depends on | none (shares `e2e/alert-channels-release.e2e.ts` with the done `ALERTS-channels-release` row) |
| Tracked issue | none (measured on 20 Dec 2026; D-212, D-437) |
| Checked | main `5cbe16f7a` (PR #3947 head `15b6111bb`, CI run `50602411160`, 20 Dec 2026), D-880 |

## Why

The `ALERTS-channels-release` e2e journey failed on an unrelated pull request's required CI at 390
with an axe `target-size` violation on the signed-in welcome banner's "Dismiss welcome" button, while
the same journey passed at 1280 and 320 in the same run. The re-run of the failed job completed
success and the PR is CLEAN, so the failure is a scroll-position flake in the test, not a product
defect: the button is 32px (`size-8`) with a 44px `g-hit::after` hit area, above the 24px WCAG 2.2 AA
minimum, but the banner sits at the top of the shell and is partially clipped at the viewport edge
after the page scrolls to the notifications section at 390.

Evidence, 20 Dec 2026 (main `5cbe16f7a`, PR #3947 head `15b6111bb`, CI run `50602411160`):

| Read | Answer |
|---|---|
| e2e journeys shard 2/4 | failed only `ALERTS-channels-release: connect Slack and Teams through the real routes and settings at 390` |
| Failure | `Error: teams axe WCAG 2.2 AA at 390` → `target-size (serious): .-mr-1 <button type="button" aria-label="Dismiss welcome" class="g-hit -mr-1 inline-flex size-8 shrink-0 items-center justify-c>` |
| Same journey at 1280 and 320 | passed in the same run |
| `gh run rerun 50602411160 --failed` | completed success, 0 failed jobs; PR #3947 CLEAN/mergeable |

Source on main `5cbe16f7a`:

- `client/src/components/goal/SignedInWelcome.tsx:61-69` — the 32px `size-8` dismiss button with `g-hit`
  and `-mr-1`.
- `client/src/index.css:473-474` — `g-hit::after` gives the button a `max(100%, var(--g-touch))` (44px)
  hit area.
- `client/src/components/AppShell.tsx:12,93` — the welcome banner renders at the top of the shell.
- `e2e/alert-channels-release.e2e.ts:99-160` — the journey scrolls to the notifications section and
  calls `captureState` (axe) at the `teams` state without dismissing the welcome banner.

No open row or pull request covers it: `ALERTS-channels-release` (done) is the release;
`SHELL-who-signed-in` (todo) is the welcome line itself; `P0-seeker-optin-sticky-header` (done) was a
different sticky-header target-size fix; `QA-onboarding-a11y` (todo) is the onboarding checklist.

## What to build (`owns`)

- **`e2e/alert-channels-release.e2e.ts`**: dismiss the signed-in welcome banner (the "Dismiss welcome"
  button) or scroll to the top before each `captureState` axe scan, so the banner is never partially
  clipped at the viewport edge at 390; keep the axe scan clean at 1280, 390 and 320 and every existing
  assertion unchanged.
- **Tests**: the e2e journey itself is the proof — it fails at 390 before the fix when the banner is
  partially scrolled out of view and passes after; keep every existing fixture unchanged.
- **This packet**: Status line, evidence.

No product, copy, schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any contributor** running the e2e suite gets a deterministic `ALERTS-channels-release` journey at
  1280, 390 and 320, not a scroll-position flake that holds unrelated pull requests' required CI.
- **Truth:** the axe scan still runs on the real page and the real welcome banner; the fix only makes
  the banner's state deterministic before the scan, never hides a real violation.
- **No regression:** the journey's connect, masked-hint, validation-error, disconnect and WhatsApp-off
  assertions stay as today.
- **Failure stays honest:** a real axe violation still fails the journey.
- **No new cost or risk:** one deterministic step in the existing e2e test; no new provider,
  dependency, table, key or paid service.

## Acceptance

- The `ALERTS-channels-release` e2e journey passes at 1280, 390 and 320 on the exact head; affected e2e
  and alert-channel suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check
  and `pnpm build` pass; required CI green on the exact head (D-082).
- No product, copy, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Sources

- CI run `50602411160` (PR #3947 head `15b6111bb`): e2e journeys shard 2/4 failed only
  `ALERTS-channels-release` at 390 with `target-size (serious)` on the "Dismiss welcome" button; the
  same journey passed at 1280 and 320; the re-run completed success and PR #3947 is CLEAN.
- `client/src/components/goal/SignedInWelcome.tsx:61-69`; `client/src/index.css:473-474`;
  `client/src/components/AppShell.tsx:12,93`; `e2e/alert-channels-release.e2e.ts:99-160`.
- D-212, D-437, D-434, D-200, D-085.

## Status

- QA-alerts-channels-welcome-target: done — 69cc6f8f5 — new-provider-19/deepseekv4.1-flash-1214 · 4b8b — 2026-12-21 — branch agent/queue/qa-alerts-channels-welcome-target; takeover new-provider-18/deepseekv4.1-flash-1214 · c24c merged latest main to clear the shared-file-drift queue gate; fixed the unawaited `expect(...).toBeVisible()` on the Channel group after Disconnect (it raced the 15 s poll and failed the 390 journey in CI run 50734755277) to `await expect(...)`.
