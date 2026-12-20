# ALERTS-save-signin-return: "Alert me to new matching jobs" signed out loses the alert at sign-in (D-922)

| Field | Value |
|---|---|
| Task / tier | `ALERTS-save-signin-return` / Tier 2 |
| Lane / branch | `alerts-save-signin-return` / `agent/queue/alerts-save-signin-return` |
| Depends on | none |
| Tracked issue | none open (CEO review finding, filed with this packet) |
| Checked | main `460fedc09` (live reads 2026-12-20), D-922 |

## Why

On `/jobs` (and `/explore` search results), the "Alert me to new matching jobs" button
(`SaveSearchAlertButton`, `client/src/pages/explore/SaveSearchAlertButton.tsx`) shows a signed-out
caption "Sign in to save “engineer” in India. One email a day at most, only when a new job
matches." Clicking it signed out calls `openSignIn({ returnTo: window.location.pathname +
window.location.search })` (`:88`) and returns the person to the same search after sign-in — but
nothing saves the alert. The person lands back on `/jobs?q=engineer&location=India` with the
button still unsaved and must click it again.

Live 20 Dec 2026 (web `1210a3618`, API `764f1e9ff`), signed out at 1280:

- `/jobs?q=engineer&location=India` shows "Alert me to new matching jobs" with "Sign in to save
  “engineer” in India. One email a day at most, only when a new job matches."
- Clicking it navigates to
  `https://skipwait.me/sign-in?returnTo=%2Fjobs%3Fq%3Dengineer%26location%3DIndia`; after sign-in
  the return target is the same search, with no claim marker or resume step
  (`SaveSearchAlertButton.tsx:88` only calls `openSignIn`; `grep -rn
  "pendingAlert\|saveAlert\|claim.*alert" client/src` returns nothing).
- Compare `PLANS-claim-signin-return` (D-776, `client/src/components/plans/claimReturn.ts` +
  `PlansV2Connected.tsx`): a signed-out claim writes a claim marker into the sign-in return URL
  and the page resumes the action once after sign-in, stripping the marker before the request.
  The alert button has no such resume.

What a seeker hits: they tap "Alert me to new matching jobs", sign in as asked, come back to the
same search, and the alert is not saved — the button still says "Alert me to new matching jobs".
The caption promised sign-in would save it.

## What to build (`owns`)

- **`client/src/pages/explore/SaveSearchAlertButton.tsx`**: when signed out, carry a one-shot save
  marker in the sign-in `returnTo` (e.g. `saveAlert=1` or a dedicated query key) so the return URL
  is distinguishable from an ordinary visit; after sign-in, when the marker is present and the
  search is not already saved, save the alert once with the existing idempotency key and strip
  the marker from the URL before the request (so reload/back never repeats it), showing the
  existing "Alert saved." state; if the save fails, show the existing error and keep the marker
  stripped (no loop). Keep the button's signed-in behavior, the omitted-filter line, the "already
  saved" state and the `ALERTS_DIGEST_ENABLED` gate unchanged.
- **Tests (red first)**:
  - `client/src/pages/explore/universalSearch.test.tsx` (or a focused
    `SaveSearchAlertButton.test.tsx`): signed-out click opens sign-in with the save marker in
    `returnTo`; a signed-in return with the marker saves once and strips the marker; a return
    without the marker does not save; an already-saved search does not save again; a failed save
    shows the error and does not loop.
- **`design/goal-ui/captures/alerts-save-signin-return/**`**: 1280 and 390 captures of the
  signed-out button and the saved state after the return (D-437).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/0003-ALERTS-save-signin-return.json`** and
  **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, keyboard and screen-reader users included:** the button and its caption stay the
  same; the return saves once and announces "Alert saved." with the existing `role="status"` line.
- **Any device and entry path:** `/jobs` and `/explore` search results both render
  `SaveSearchAlertButton`; the return URL preserves the search query and location.
- **Truth:** the caption "Sign in to save …" becomes true; a failed save says so and does not loop.
- **Empty, error and offline states:** unchanged; the existing error line and offline disabled
  reason stay.
- **Trust:** the alert is saved only when the person asked for it; no duplicate on reload or back.

## Acceptance

- Red-first tests fail before the fix and pass after; affected suites (`universalSearch`,
  `JobsResultsPage`, `JobsResultsLayout`) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live readback at 1280 and 390: signed-out
  click opens sign-in with the save marker in `returnTo`; a signed-in sandbox return saves the
  alert once and shows "Alert saved."; reload does not save twice.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal-text or ranking-order change.

## Sources

- Main `460fedc09`, 20 Dec 2026: `client/src/pages/explore/SaveSearchAlertButton.tsx:73-135`
  (`:88` `openSignIn`), `client/src/pages/jobs/JobsResultsPage.tsx:225`,
  `client/src/components/plans/claimReturn.ts`, `client/src/pages/PlansV2Connected.tsx:29-48`;
  D-455, D-475, D-776, D-437, D-434, D-200, D-085.
- Live reads 20 Dec 2026 (API `764f1e9ff`, web `1210a3618`):
  `/jobs?q=engineer&location=India` signed out shows "Alert me to new matching jobs" and "Sign in
  to save “engineer” in India."; click →
  `https://skipwait.me/sign-in?returnTo=%2Fjobs%3Fq%3Dengineer%26location%3DIndia`; `GET
  https://skipwait.me/api/health` commitSha `764f1e9fff88865d01ea59675d4c1396208b3367`.

## Status

- ALERTS-save-signin-return: done — e8bfc06ec — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-21 — branch agent/queue/alerts-save-signin-return. Built: `SaveSearchAlertButton.tsx` adds `alertSaveReturnTo`/`readAlertSave`/`withoutAlertSave`/`stripAlertSaveFromLocation`; a signed-out tap opens sign-in with `saveAlert=1` in `returnTo`; the signed-in return captures the marker at mount (before `/jobs` rewrites its URL), waits for the saved-alerts list, strips the marker before the request, saves once with the existing idempotency key and shows the existing "Alert saved." state; an already-saved search or an offline return strips the marker without saving; a failed save shows the existing error and does not loop. Red-first tests in `saveSearchAlertButton.test.tsx` (5 failed before, 18/18 after); related suites 203/203; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` green; full local vitest 27,981 passed / 70 skipped with 4 unrelated flakes (3 macOS script tests + 1 parallel-load server test) passing alone.
