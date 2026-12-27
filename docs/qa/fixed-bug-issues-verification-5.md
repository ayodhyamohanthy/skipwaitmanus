# Fixed bug issues: live verification 5 (QA-verify-recent-fixed-bug-issues, D-1373)

Ten open `bug` issues from 22-25 Dec 2026 are fixed in code on `main` and already in the live canonical release
but were still open with no verification comment and no queue row tracking their closure. Each is checked below
against live skipwait.me and its live API; the shipped fixes are checked by running the exact shipped tests on
a tree at the live release SHA (`2af99eadf`, detached worktree) and through the CI run on the live commit / the
pull request that merged it. Every issue is closed only where the check passes. No issue is closed on code
reading alone.

| Field | Value |
|---|---|
| Checked | 2026-12-27 19:25–19:55 UTC |
| Live API | `2af99eadf2e73cf15e2b40ac40ebfcde84896fe1` (`GET https://skipwait.me/api/health`: `schemaReconciled: true`, `schemaReconcileState: "ready"`, `containerStartingRetries: 0`) |
| Live web | `2af99eadf2e73cf15e2b40ac40ebfcde84896fe1` (`<meta name="git-commit">` on `https://skipwait.me/`) |
| Method | `curl` for API and HTML; Playwright headless Chromium (repo `playwright` package, chromium-1234) at 320×568, 390×844 and 1280×900; a detached worktree at the live release SHA `2af99eadf` for the shipped Vitest files (Node 22.21.1, `--maxWorkers=1`); GitHub Actions API and `gh` |
| Release contents | Every fixing commit is an ancestor of the live SHA (`git merge-base --is-ancestor`): `11493c158`, `d507d0ca4`, `512acc834`, `b5bebda33`, `a0e783b61`, `ef03eeb61`, `80e9783cc`, `8854cf0e4`, `7539e7af0`, `cb99f08d4`, `94153ea46`, `8990746e8` |
| CI on live | Main CI run `52145277438` success on `2af99eadf` (typecheck, unit tests, production build, e2e journeys aggregate, unit + component + route tests). PR #6132 CI run `52143864942` success on head `774213fa8` (merged as `2af99eadf`), all four `e2e journeys` shards success, including `e2e/group-plan-orders.e2e.ts` 7/7 in shard 3/4 (job `161238844294`) |

## One row per issue

| Issue | Live check | Result | Live release SHA | Date | Fixing PR | Outcome |
|---|---|---|---|---|---|---|
| #5478 | Shipped `server/jobCatalogRoutes.test.ts` (107), `server/jobSources/sync.test.ts` (70), `server/jobSources/catalogSyncStore.test.ts` (110) on the live tree; live `GET /api/admin/job-sources` and `?status=failing` signed out | 287/287 shipped tests pass (the listing describe pins `?status=` honoured, unknown status 400, `total` + `truncated`, `lastFailure` beside status; sync/store tests pin the failure reason on all paths). Live admin route answers **401** `{"error":"Sign in required"}` for both paths (admin gate intact; no admin session available for a signed-in readback), live `schemaReconciled: true` | web/API `2af99eadf` | 2026-12-27 | #5479 `11493c158` | verified fixed, closed |
| #5476 | Live `/ask` at 390 signed out still renders the composer and the deployed chunk `useAskComposer-BWkuhiRE.js` carries the `__askComposerMounts` probe; the typed-link-loss writer is still unfixed per D-1374 (28 Dec) | **Left open.** Not verified fixed: D-1374 records the composer mount probe landed without a fix and registers row `ASK-composer-remount-link-loss` (todo) to find and remove the writer; no live reproduction was possible without the signed-in first-paint session settle (QA credentials are repository secrets) | web/API `2af99eadf` | 2026-12-27 | probe #5477 `d507d0ca4`; earlier fix #5522 `512acc834` | left open (fix row `ASK-composer-remount-link-loss` under D-1374) |
| #5415 | Live `https://skipwait.me/ask` at 320×568 and 390×844 signed out: tap the Send control with the form empty; record the ask POST, `data-testid="ask-send-error"` text, guidance and focused field; check the deployed chunks | No referral POST (only `/api/csp-report` and the Cloudflare RUM beacon); the tap shows `Add the official job link first.` and moves focus to the Job link field (`data-ask-send-field="link"`) at both widths; live `Ask-eDmF7eBk.js` and `useAskComposer-BWkuhiRE.js` carry `data-ask-send-field`, `ask-send-guidance` and `scrollIntoView`; shipped `sendProblemField.test.tsx` 7/7 and `askCta.test.tsx` 4/4 on the live tree | web/API `2af99eadf` | 2026-12-27 | #5417 `b5bebda33` | verified fixed, closed |
| #5290 | Live QA referrer-prefs run `51550753210` (24 Dec 2026 08:59Z, head `83554c5ba`, contains the fix `a0e783b61`, job `159322006602`): job **success**, log `/referrer-home at 1280: PASS`, `/referrer-home at 390: PASS`, `/referrer-setup at 1280: PASS`, `/referrer-setup at 390: PASS`, `referrer prefs QA: PASS`, recovery PASS; shipped `scripts/liveQaReferrerPrefs.test.ts` 65/65 on the live tree (incl. "settles only after the quiet state has held for about a second", "restarts the window when a second wave of panel API calls starts inside it") | quiet-window settle verified live and by its shipped regression; the live tree's `scripts/liveQaReferrerPrefs.mjs` has `QUIET_MS = 1000` and `settleProgress` | web/API `2af99eadf` | 2026-12-27 | #5302 `a0e783b61` | verified fixed, closed |
| #5265 | Same live run `51550753210` (head `83554c5ba` contains `ef03eeb61`; the earlier success `51548562263` at 08:45Z also contains it, job `159314659217`); shipped `scripts/liveQaReferrerPrefsDiagnostics.test.ts` 8/8 on the live tree | captures pass with the diagnostics in place; live tree's `scripts/live-qa-referrer-prefs.mjs` records `facts.pending = pendingApiRequests(...)` and blocked page-request paths (`blocked.paths`, capped at 10), and `busySectionsIn` names busy sections / checking step / pending same-origin API calls | web/API `2af99eadf` | 2026-12-27 | #5270 `ef03eeb61` | verified fixed, closed |
| #5249 | Shipped `scripts/deviceLcpCutoff.test.ts` 12/12 on the live tree (incl. "keeps the paint before the journey's first tap, not the composer opened after it", "counts a key press, a mouse press or a touch as the first input, and only the first", "is installed as the page script and its cut-off is reported beside the reading"); live tree `e2e/devices/measure.ts` records `__firstInputAt` on `pointerdown`/`mousedown`/`touchstart`/`keydown` and skips LCP entries at/after it | measurement fix verified by its shipped regression on the live release tree; no real-device pass claimed (the defect is the instrument's LCP cut-off, not a page behaviour) | web/API `2af99eadf` | 2026-12-27 | #5255 `80e9783cc` | verified fixed, closed |
| #5226 | Shipped `scripts/deviceJourneyCleanup.test.ts` 16/16 on the live tree (incl. "plans a step back for an accepted request and a withdraw for a pending one", "also clears another device run's request once it is older than that", "sweeps older leftovers with the run's own, and counts them apart", "starts the note with the run's marker and sweeps after every tapped send"); live tree `e2e/devices/journeys.ts` calls `sweepDeviceRun` through `scripts/deviceJourneyCleanup.mjs` | device cleanup fix verified by its shipped regression on the live release tree; no real-device pass claimed (the defect is the device journey's cleanup path) | web/API `2af99eadf` | 2026-12-27 | #5234 `8854cf0e4`, #5239 `7539e7af0` | verified fixed, closed |
| #4968 | Live `https://skipwait.me/settings?section=notifications` at 390 signed out: page shows "Sign in to see how skipwait.me reaches you."; deployed chunk `GoalSettings-BRY1JLQv.js` contains the new "WhatsApp alerts are off" retained-destination panel copy; live `GET /api/alert-channels` → **401** `{"error":"Sign in to manage your alerts."}`, `GET /api/alert-channels/whatsapp/webhook` → **404** `{"error":"Alert channels are not available."}`; shipped `client/src/pages/goal/settings/alertChannels.test.tsx` 15/15 on the live tree (incl. the three "with WhatsApp off, a retained … destination" cases, Disconnect/Replace, and the empty control) | gating code and switch-off live state verified; the signed-in retained-destination panel was not exercised on live (no signed-in QA credentials) and is pinned by the shipped tests on the live release tree | web/API `2af99eadf` | 2026-12-27 | #4997 `cb99f08d4` | verified fixed, closed |
| #4939 | Live Playwright on `https://skipwait.me/plans` at 390×844 and 1280×900: the first `/api/chargebee/banded/offer` answer is forced to **503** with route interception while the retry goes to the real live API; count offer requests and the gap, read the alert text and plan cards | exactly **2** offer requests per width, **1506 ms** (390) and **1505 ms** (1280) apart; no `role="alert"`, no "couldn't check availability" text, no "Checking availability…"; cards settled with the offer ("499 founding places left"); shipped `client/src/components/plans/bandedSales.test.tsx` 50/50 on the live tree (incl. "retries the GET 1.5 seconds after a 503 without showing a temporary failure" and "stops after two 503s…") | web/API `2af99eadf` | 2026-12-27 | #4984 `94153ea46` | verified fixed, closed |
| #4737 | Live readback: `GET https://skipwait.me/groups` and `/groups/claim` → **404** HTML, `GET https://skipwait.me/api/group-plans/orders` → **404** `{"error":"Not found"}` (Group Plan switches off); shipped `server/groupPlanOrders.test.ts` 5/5 on the live tree; PR #6132 CI run `52143864942` (head `774213fa8`, merged as live `2af99eadf`) e2e shard 3/4 job `161238844294` passed `e2e/group-plan-orders.e2e.ts` 7/7 against real MySQL, including `cancelling an owned draft persists only once without allocating seats or starting payment` (line 128) | fix verified through the real-MySQL cancellation/replay e2e on the CI of the merged live commit, on the live tree's unit tests, and by the feature being switched off live | web/API `2af99eadf` | 2026-12-27 | #4778 `8990746e8` | verified fixed, closed |

## Detail

### #5478 — Job sources: a failed read leaves no reason, the admin list hides rows, and `?status=` is ignored

- **Live-release evidence:** the live tree at `2af99eadf` passes the shipped files: `server/jobCatalogRoutes.test.ts`
  107/107, `server/jobSources/sync.test.ts` 70/70, `server/jobSources/catalogSyncStore.test.ts` 110/110. The listing
  describe pins the three defects: `?status=verified` and `?status=dead` reach `listJobSources` with that status,
  `?status=archived` answers **400**, `limit=1` returns `total: 3` and `truncated: true`, and a failing row returns
  `lastFailure: "refused: http_error (status 403)"`. The sync/store tests pin the failure reason written on all three
  failure paths without changing status on a refusal.
- **Live API:** `GET https://skipwait.me/api/admin/job-sources` and `?status=failing` both answer **401**
  `{"error":"Sign in required"}`; the route is admin-only and `schemaReconciled: true` after the live release's
  `0188_job_source_last_failure` migration. No admin session exists in this session, so the signed-in admin readback
  was not run; the shipped live-tree tests are the check.
- **Fix:** PR #5479 (`11493c158`). **Outcome:** verified fixed.

### #5476 — ASK: a typed job link can be gone by the time Send is tapped

- **Live-release evidence:** the live `/ask` at 390 signed out still renders the composer, and the deployed chunk
  `useAskComposer-BWkuhiRE.js` carries the `__askComposerMounts` probe (one occurrence). The earlier probe/fix
  commits (`d507d0ca4`, `512acc834`) are ancestors of the live SHA.
- **Why it is left open:** D-1374 (28 Dec 2026) records that the probe landed without a fix and registers Tier 2 row
  `ASK-composer-remount-link-loss` (todo) to find and remove the writer that clears the typed job link, reasons and
  contact during the first-paint session/setup settle. No live reproduction was possible without that signed-in
  settle (QA passwords are repository secrets and are not available to this session).
- **Outcome:** left open; tracked by row `ASK-composer-remount-link-loss` (D-1374), not closed here.

### #5415 — Send looks ready while the form is not

- **Live check:** fresh Playwright contexts on `https://skipwait.me/ask` at 320×568 and 390×844 signed out; the send
  control (`Sign in and send`) was tapped with the form empty. At both widths: no ask POST (only `/api/csp-report`
  and the Cloudflare RUM beacon), `data-testid="ask-send-error"` reads `Add the official job link first.`, and focus
  lands inside `[data-ask-send-field="link"]` (the Job link input). The deployed chunks `Ask-eDmF7eBk.js` and
  `useAskComposer-BWkuhiRE.js` contain `data-ask-send-field`, `ask-send-guidance` and `scrollIntoView`.
- **Shipped tests on the live tree:** `client/src/pages/explore/sendProblemField.test.tsx` 7/7,
  `client/src/pages/askCta.test.tsx` 4/4.
- **Note:** the signed-in `/ask` composer was not exercised (no signed-in QA credentials); the signed-out composer
  runs the same send guard and moved focus to the missing field live.
- **Fix:** PR #5417 (`b5bebda33`). **Outcome:** verified fixed.

### #5290 — Referrer-prefs Live QA: home judged during the second wave of panel loads

- **Live evidence:** GitHub Actions run `51550753210` (24 Dec 2026 08:59:32Z, head `83554c5ba`, job `159322006602`,
  `referrer-prefs`) concluded **success**; head `83554c5ba` is an ancestor of the live SHA `2af99eadf` and contains
  the fix `a0e783b61`. The log reads `/referrer-home at 1280: PASS`, `/referrer-home at 390: PASS`,
  `/referrer-setup at 1280: PASS`, `/referrer-setup at 390: PASS`, `referrer prefs QA: PASS`, recovery PASS.
- **Live tree:** `scripts/liveQaReferrerPrefs.mjs` has `QUIET_MS = 1000` and `settleProgress`; the shipped
  `scripts/liveQaReferrerPrefs.test.ts` passes 65/65, including "settles only after the quiet state has held for
  about a second" and "restarts the window when a second wave of panel API calls starts inside it".
- **Fix:** PR #5302 (`a0e783b61`). **Outcome:** verified fixed.

### #5265 — Live QA referrer-prefs: captures fail as "still loading" with no record of what was pending

- **Live evidence:** the same run `51550753210` (head `83554c5ba` contains `ef03eeb61`) passed the four captures;
  the earlier success `51548562263` (24 Dec 08:45Z, job `159314659217`) also contains `ef03eeb61`.
- **Live tree:** `scripts/live-qa-referrer-prefs.mjs` records `facts.pending = pendingApiRequests(...)` at judgement
  and blocked page-request paths (`blocked.paths`, capped at ten); `scripts/liveQaReferrerPrefs.mjs` exports
  `busySectionsIn` and `pendingApiRequests`. Shipped `scripts/liveQaReferrerPrefsDiagnostics.test.ts` passes 8/8.
- **Fix:** PR #5270 (`ef03eeb61`). **Outcome:** verified fixed.

### #5249 — Device Live QA: iOS /explore LCP counts the journey's own taps

- **Live tree:** `e2e/devices/measure.ts` installs `__firstInputAt = null`, listens in the capture phase for
  `pointerdown`, `mousedown`, `touchstart` and `keydown`, records the first event's timeStamp (or `performance.now()`
  when zero), and skips LCP entries at or after it; it reports `firstInputAt` beside the reading.
- **Shipped test:** `scripts/deviceLcpCutoff.test.ts` 12/12 passes on the live release tree, including "keeps the
  paint before the journey's first tap, not the composer opened after it" and "counts a key press, a mouse press or
  a touch as the first input, and only the first".
- **Note:** the defect is the device measurement instrument, not a page behaviour; no real-device run is claimed.
- **Fix:** PR #5255 (`80e9783cc`). **Outcome:** verified fixed.

### #5226 — Live QA real devices: the Android leg leaves its demo referral request pending

- **Live tree:** `e2e/devices/journeys.ts` imports `deviceRunMarker, sweepDeviceRun` from
  `scripts/deviceJourneyCleanup.mjs` and sweeps after every tapped send (line 839); the sweep module carries
  `deviceRunCleanup` and `DEVICE_LEFTOVER_AGE_MS = 2 * 60 * 60_000`.
- **Shipped test:** `scripts/deviceJourneyCleanup.test.ts` 16/16 passes on the live release tree, including "plans
  a step back for an accepted request and a withdraw for a pending one", "also clears another device run's request
  once it is older than that", "sweeps older leftovers with the run's own, and counts them apart" and "starts the
  note with the run's marker and sweeps after every tapped send".
- **Note:** the defect is the device journey's cleanup path; no real-device run is claimed.
- **Fix:** PR #5234 (`8854cf0e4`) and PR #5239 (`7539e7af0`). **Outcome:** verified fixed.

### #4968 — Settings still offers WhatsApp verification and promises delivery after the switch is off

- **Live check:** a headless Chromium context on `https://skipwait.me/settings?section=notifications` at 390×844
  signed out shows "Sign in to see how skipwait.me reaches you."; the live chunk `GoalSettings-BRY1JLQv.js`
  contains `WhatsApp alerts are off` and the retained-destination sentence. Live API: `GET
  https://skipwait.me/api/alert-channels` → **401** `{"error":"Sign in to manage your alerts."}`; `GET
  https://skipwait.me/api/alert-channels/whatsapp/webhook` → **404** `{"error":"Alert channels are not available."}`.
- **Shipped tests on the live tree:** `client/src/pages/goal/settings/alertChannels.test.tsx` 15/15, including
  "with WhatsApp off, a retained pending WhatsApp destination shows no phone hint, code input or Verify action,
  and keeps Disconnect and Replace", the active-destination case, Replace offering Slack and Teams, and Disconnect
  calling DELETE and clearing the panel.
- **Note:** the signed-in retained-destination panel was not exercised on live (no signed-in QA credentials); the
  deployed gating copy and the shipped tests on the live release tree are the check.
- **Fix:** PR #4997 (`cb99f08d4`). **Outcome:** verified fixed.

### #4939 — P0: a cold API container makes /plans show a failure a retry would have hidden

- **Live check:** fresh Playwright contexts at 390×844 and 1280×900 on `https://skipwait.me/plans`; page route
  interception answers the **first** `/api/chargebee/banded/offer` request with 503 and passes every later one to
  the real live API. Observed: two offer requests per width, 1506 ms (390) and 1505 ms (1280) apart; no alert, no
  "We couldn't check availability just now.", no "Checking availability…"; the cards settle with the live offer
  ("499 founding places left" on Early to Mid).
- **Shipped test:** `client/src/components/plans/bandedSales.test.tsx` 50/50 on the live release tree, including
  "retries the GET 1.5 seconds after a 503 without showing a temporary failure" and "stops after two 503s, keeps
  Claim and lets the buyer retry manually".
- **Fix:** PR #4984 (`94153ea46`). **Outcome:** verified fixed.

### #4737 — Group Plan draft cancellation returns 409 and leaves the owned draft unchanged

- **Live check:** `GET https://skipwait.me/groups` and `/groups/claim` answer **404** HTML; `GET
  https://skipwait.me/api/group-plans/orders` answers **404** `{"error":"Not found"}` — the Group Plan surfaces
  stay behind their off switches.
- **Shipped tests on the live tree:** `server/groupPlanOrders.test.ts` 5/5.
- **Real-MySQL e2e on the merged live commit's PR CI:** PR #6132 CI run `52143864942` (head `774213fa8`, merged as
  `2af99eadf`) job `161238844294` (e2e shard 3/4) passed `e2e/group-plan-orders.e2e.ts` 7/7, including
  `e2e/group-plan-orders.e2e.ts:128:1 › cancelling an owned draft persists only once without allocating seats or
  starting payment` and the sibling isolation/replay cases.
- **Fix:** PR #4778 (`8990746e8`). **Outcome:** verified fixed.

## Unchanged

No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy or
legal-text change. Docs, issue closures and this verification record only.
