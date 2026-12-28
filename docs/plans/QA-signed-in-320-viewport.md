# QA-signed-in-320-viewport: the signed-in Live QA runner checks 1280 and 390 but never 320

| Field | Value |
|---|---|
| Task / tier | `QA-signed-in-320-viewport` / Tier 2 |
| Lane / branch | `qa-signed-in-320-viewport` / `agent/queue/qa-signed-in-320-viewport` |
| Packet | `docs/plans/QA-signed-in-320-viewport.md` |
| Checked | main `9f37246d1`, D-1167 (CEO review, 23 Dec 2026) |
| Depends on | none |

## Why

The repo's phone standard names four widths to check — `docs/MOBILE-PWA-STANDARD.md:130`:
"Widths to check: 320, 360, 390 and 430 CSS px in portrait ... 320 is the width that finds the
class of defect where an 8 px gap meets a 7 px focus ring" — and `docs/design/DEVICE_PRINCIPLES.md:47`
forbids "a layout that depends on 390 and breaks at 320". The signed-in Live QA mode, the lane that
checks every signed-in route for the demo seeker, referrer and employer, checks only two of them:

- `scripts/live-qa-signed-in.mjs:34`: `VIEWPORTS = [1280x900, 390x844]`, pinned by
  `scripts/liveQaSignedIn.test.ts:198`.
- The sideways check runs only at 390 (`:185` and `:207` are `viewport.width === 390`) and the
  finding string is fixed: `"scrolls sideways at 390"` (`:110`).
- The other modes do open 320 — `scripts/liveQaMeanwhile.mjs:8` (320/390/1280, public visitor and
  seeker screens) and `scripts/liveQaReferrerJourney.mjs:13-17` (`JOURNEY_WIDTHS`, the journey's own
  steps) — but they visit only their own screens.

Measured on 23 Dec 2026: `DM-KIT-release` (PR #5027) stayed open for its missing 320 live capture
and could only be closed by dispatching `referrer-journey` (run 51399751248), whose 320 full-page
captures cover `/referrer-home` pause/link steps and the conversation steps and none of `/queue`,
`/inbox`, `/ask`, `/plans`, `/referrer-setup`, `/referrer/impact`, `/employer`, `/settings`,
`/profile`, `/invite` or the rest of the seeker routes the signed-in runner visits.

## What to build (`owns`)

- **`scripts/live-qa-signed-in.mjs`**: add `320x640` to `VIEWPORTS` (rendered with the same
  full-page screenshot and naming as today, `captureName(route, 320)`); make the sideways check run
  for every width and its finding name the width (`scrolls sideways at <width>`), keeping today's
  390 text for a 390 finding; keep every route, `ROUTES`, `NO_ACCOUNT_MENU`, the account-menu and
  Saved-alerts checks, redaction and every other finding unchanged.
- **`scripts/liveQaSignedIn.test.ts`** (red first): update the pinned `VIEWPORTS` assertion and the
  route/capture counts to three widths (`* 3` instead of `* 2`); add a case that a sideways answer
  at 320 and at 390 produces the width-named finding; keep the harness cases green.
- **This packet**: Status line, with the added capture count and the measured run time of one
  signed-in run before and after.
- **`docs/plans/tasks/<n>-QA-signed-in-320-viewport.json`** and **`docs/plans/assignments.json`**:
  the row (`node scripts/taskRows.mjs --write` canonical form).

## 10/10 precheck (D-437)

- **Any agent reading a signed-in Live QA summary**: every route reports a 320 row beside 1280 and
  390, with its own capture and its own sideways answer.
- **Truth:** the runner opens real 320x640 viewports; nothing is simulated from a 390 capture.
- **No regression:** 1280 and 390 rows, routes, redaction, account-menu and Saved-alerts checks and
  every existing finding stay as today.
- **Failure stays honest:** a 320 sideways scroll is a finding that names 320; a capture failure
  stays a finding as today.
- **Cost:** the workflow runs on GitHub-hosted minutes only, adds no paid service, secret or
  dependency; the added minutes are measured and recorded.

## Acceptance

- Red-first `scripts/liveQaSignedIn.test.ts` passes; `pnpm check` and the workflow's focused
  suites pass; required CI green on the exact head (D-082).
- One dispatched signed-in Live QA run on `https://skipwait.me` uploads the 320, 390 and 1280
  captures for the demo accounts and its summary lists the three widths per route; the added run
  time is recorded beside the before figure.
- No product, copy, route, schema, migration, switch, environment key, dependency, price, money,
  login, identity, privacy, legal or ranking-order change.

## Sources

- Main `9f37246d1`: `scripts/live-qa-signed-in.mjs:34`, `:110`, `:185`, `:207`;
  `scripts/liveQaSignedIn.test.ts:192-212`, `:396`; `scripts/liveQaMeanwhile.mjs:8`;
  `scripts/liveQaReferrerJourney.mjs:13-17`; `docs/MOBILE-PWA-STANDARD.md:130`;
  `docs/design/DEVICE_PRINCIPLES.md:47`.
- Live: referrer-journey run 51399751248 (23 Dec 2026, live release `45c596f6c`), the 320 captures
  of `/referrer-home` kept in `design/goal-ui/captures/referrer-dm-kit/`.
- D-1167, D-1165, D-437, D-497, D-153, D-434, D-200, D-085.

## Status

- QA-signed-in-320-viewport: in progress — DeepSeek V4.1 Flash 1214 · cc45 — 2026-12-24 — added 320x640 to VIEWPORTS, made the sideways check and finding width-aware (`scrolls sideways at <width>`), updated the signed-in and a11y tests (106 passed); the 320 pass adds 66 captures on the default both-roles run (35 route + 30 account-menu + 1 alerts-saved; 72 with employer: 38 + 33 + 1), 198 total vs 132 before (216 vs 144 with employer); before run time 6m10s for the "Sign in and capture" step at 2 widths (run 51411784414, 23 Dec 2026, single pass); live 320 run pending after merge.
