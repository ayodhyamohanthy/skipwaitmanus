# QA-device-ask-confirmation-read: the device journey's send-confirmation reading looks for a heading the phone drawer never renders

**Registration only · 28 Dec 2026 · `todo` · Tier 2.** [D-2115](../decisions/D-2115.md) · `agent/queue/qa-device-ask-confirmation-read` · no dependencies. Implementation needs a separate assignment.

**Human:** After a seeker sends a referral request on a phone, the Explore drawer shows "Referral request sent to <company>." in a status region. The real-device QA journey is supposed to measure that confirmation, but it asks for it as a heading and therefore reports `absent` on every phone run even though the line is visibly on screen. A proof lane that cannot tell a visible confirmation from a missing one is not measuring the thing it claims to measure.

## Evidence (28 Dec 2026, origin/main `f455be020`; code/tests read, nightly artifacts read)

- **The reading.** `e2e/devices/journeys.ts:684-688`:

  ```ts
  // The send's own proof is the 201 with a request id, read above. The confirmation is a heading on the desktop flow
  // and not on the phone's (run 51286994802 spent a referral, created the request, and landed back on /explore), so
  // the heading is reported rather than required - asserting it would fail a send that worked.
  const confirmation = page.getByRole("heading", { name: "Referral request sent to Wipro.", exact: true });
  measured.taken.push({ name: "ask.confirmation_heading", value: (await confirmation.isVisible({ timeout: 5_000 }).catch(() => false)) ? "visible" : "absent" });
  ```

- **What the phone flow renders.** The journey sends from the company page drawer (`CompanyAskDrawer` → `AskDrawer`). On success `AskDrawer` keeps the drawer open and renders the sent view:
  - `AskDrawer.tsx:254` passes `title={sent ? (sent.waitingForCoverage ? "Referral request saved" : "Referral request sent") : "Request a referral"}` to `GoalDrawer`, whose `Dialog.Title` (`GoalDrawer.tsx:75`) is the shorter "Referral request sent".
  - `AskDrawer.tsx:256-257` renders `<div className="grid gap-2" role="status"><p className="text-g-heading text-g-ink">{sent.waitingForCoverage ? \`Referral request saved for ${sent.company}.\` : \`Referral request sent to ${sent.company}.\`}</p>` — a `<p>`, not a heading.
  - Only the desktop `/ask` page renders the same sentence as a heading: `client/src/pages/Ask.tsx:135` (`<h1>`), pinned in `client/src/pages/ask.test.tsx:346`.
- **Existing drawer tests use text.** `client/src/pages/explore.test.tsx:1002` (`within(screen.getByTestId("goal-drawer")).getByText("Referral request sent to Wipro.")`), `client/src/components/requests/bothRolesSheet.test.tsx:419,447`, `e2e/mobile-v2-release.e2e.ts:268`, `e2e/mobile-app-shell-release.e2e.ts:240` (`drawer.getByText(...)`).
- **The nightly artifact proves the sent view was on screen.** Run [52186703604](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52186703604) (27 Dec 23:15Z, build `skipwait-devices-52186703604`, page build `cacfe9dda`):
  - `measurements-ios-large.json`: `ask.confirmation_heading = absent`, `ask.coverage_status = covered`, `ask.focus_stops = 10`, `ask.focus_visible_ring = 10`, `ask.focus_order = Referral request sentReferral request se > …` (10 stops; `focusWalk(page, 10)` at `e2e/devices/journeys.ts:693`, immediately after the send). The focused text begins with the drawer's `Dialog.Title` "Referral request sent" followed by the status paragraph "Referral request sent to Wipro." — the confirmation was rendered; the heading locator missed it.
  - `measurements-ios-small.json`: the same `ask.confirmation_heading = absent`.
- **Not covered** (28 Dec 2026, origin/main `f455be020`; `docs/plans/rows/`, `docs/decisions/` and open PR files checked): `ASK-drawer-waiting-heading` (row 1434, done) is copy for the waiting heading; `QA-device-hit-checks`, `QA-device-accept-stability-ios`, `QA-device-cloud` and `SUSPENDED-signin-ios-form` name other device steps; no row, packet, decision or open pull request names `ask.confirmation_heading` or `e2e/devices/journeys.ts:684-688`.

## What to build (`owns`)

- **`e2e/devices/journeys.ts`** — replace the heading-only locator at :687 with one that matches what both flows render (`Referral request sent to Wipro.`, exact, through `getByText`; scope to the open dialog when present or read the page's `role="status"` region so the desktop `/ask` `<h1>` and the drawer's `<p>` both count). Rename the measured key so it no longer claims to be a heading (`ask.confirmation`, or keep the name only if it is accurate — pick one and pin it), and state in words what `absent` would mean. Assert the visible confirmation within the 5 s timeout (the honest bar for a send that worked) or, if the builder keeps it reported, record the visible confirmation and say so; correct the stale 51286994802 comment at :684-686 that claims the phone flow lands back on `/explore`.
- **`scripts/deviceAskConfirmationRead.test.ts` (new)** — red first: read `e2e/devices/journeys.ts` and assert the send-confirmation measurement does not use a heading-role query for the drawer text and uses the text/status locator (fails against the current file); pin that `client/src/pages/explore/AskDrawer.tsx` renders the sent line inside `role="status"` (so a later markup change cannot silently break the measured locator); keep the existing device journey source tests green (`scripts/deviceReviewerSignInForm.test.ts`, `deviceNoShowExpectation.test.ts`, `deviceAcceptStability.test.ts`, `deviceJourneyCleanup.test.ts`, `deviceControlClearance.test.ts`).
- **Docs:** this packet and `docs/plans/rows/2700-QA-device-ask-confirmation-read.json` (row state only).

## Never

- Do not change the product: not the sent view's markup, wording or role, not the `/ask` page, not the send request, the 201 proof, the invite-link step or the cleanup step.
- Do not weaken the send or its cleanup to make the measurement pass; the measurement must match a locator the rendered page fulfils.
- Do not touch routes, API, server, schema, migration, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the artifact reports what a person sees — the confirmation line present on the sent view — instead of `absent` beside it.
- **Instrument:** a red-first source pin fails on today's file and passes on the fix; the locator matches the drawer's `role="status"` paragraph and the desktop `<h1>`.
- **States:** the measurement works on both phone (drawer) and desktop (`/ask`) flows, and a genuinely missing confirmation reports `absent` rather than silently passing.
- **Scope:** docs + `e2e/devices/journeys.ts` + one scripts test; no runtime or product change.

## Status

- QA-device-ask-confirmation-read: registered 28 Dec 2026 by D-2115 (CEO review, docs-only).
- QA-device-ask-confirmation-read: in progress — ZCode DeepSeek · e86c — 2026-12-28 — branch agent/queue/qa-device-ask-confirmation-read.
- QA-device-ask-confirmation-read: done — ZCode DeepSeek · e86c — 2026-12-28 — branch agent/queue/qa-device-ask-confirmation-read: PR #6485. e2e/devices/journeys.ts now reads the visible confirmation as `page.getByRole("status").getByText("Referral request sent to Wipro.", { exact: true })` (matches the Explore drawer's <p> and the desktop /ask <h1> inside their role=status regions), measures `ask.confirmation`, requires it within 5 s after the 201 (records visible/absent and throws when the sent view never appeared), and drops the stale 51286994802 comment. Red-first scripts/deviceAskConfirmationRead.test.ts failed 3/5 on the old file then passed 5/5; all 7 device test files 64/64; pnpm check, design-token-audit, migration lint, deploy-triggers and pnpm build pass; required CI and landing follow. The next real-device run is where `ask.confirmation = visible` is read on hardware (not run in this lane).
