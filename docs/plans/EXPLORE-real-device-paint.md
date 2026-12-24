# EXPLORE-real-device-paint: bring the real-phone /explore paint under the device budget

**Registration only · 23 Dec 2026 · `todo` · Tier 2 · L1.** [D-1168](../decisions/D-1168.md) · `agent/queue/explore-real-device-paint` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opening `/explore` on a phone waits 17.6–18.5 s for the first useful paint, then sees the page fill in after the data. [Effort is the enemy (Fogg Behavior Model)](../PSYCHOLOGY.md) means lowering the effort to see results beats asking the seeker to wait; the search page is the first step of the request journey (D-438).

## Reproduce the finding

Issue [#4994](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4994) (open, `bug`, `performance`), real device, production `https://skipwait.me`, same iPhone profile (`ios-large`: iPhone 16 Pro Max, Safari, BrowserStack), three runs:

| Run | Page build | `/explore` LCP | `/explore` requests | Over 1 s | Slowest request |
|---|---|---:|---:|---:|---|
| [51299348666](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51299348666) | `597bd3963` | 17,635 ms | 201 | 16 | `/api/company-referrals/access` 4,795 ms |
| [51302020077](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51302020077) | `42effa06e` | 18,496 ms | — | — | — |
| [51307930060](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51307930060) | `bf8938515` | 18,418 ms | 199 | 15 | `/api/company-referrals/access` 3,244 ms |

The largest paint is the paragraph `p "Referrers see your job link and reasons."`, not an image. On the same phone and run, `/plans` made 64–73 requests with none over 1 s (LCP 0 is the instrument recording no entry, read as unmeasured, never as fast). `/explore`'s 199–201 requests were 162 `/assets` (our own chunks), 21 our API, 13 third-party and 1 image (`commons.wikimedia.org`); the hotlinked logo is one request and is not the cause. Safari on this profile reports neither `navigator.connection` nor the LCP element's load time, so how much of the 18 s is the connection is unmeasured. A separate desktop-profile instrument read the same page at 4.33 s with FCP equal to LCP — the same data-then-paint shape. Audit row: `docs/DEVICE-GUIDELINES.md`, "Largest contentful paint".

## What

- Measure the two named causes before changing code: why `GET /api/company-referrals/access` is on the `/explore` critical path and takes 3.2–4.8 s, and where the 162 `/assets` requests come from. Record the waterfall and the attribution in `docs/qa/explore-real-device-paint.md`.
- Then make the smallest change that brings the real-phone `/explore` paint inside the device budget without changing any visible content, layout, copy, URL or keyboard/screen-reader behavior:
  - if the measured gate is the access read, keep the page's first paint independent of it (for example, load the referrer verdict after the first paint) without changing what a seeker sees once it answers;
  - if the measured weight is the asset graph, reduce only the `/explore` first-paint graph in `scripts/routePreload.ts` and `client/src/pages/Explore.tsx`, keeping every other route's graph and its schema checks unchanged;
  - if it needs a new dependency or a paid service, stop and report.
- No new dependency, environment key, service, price, schema or switch. No copy or visual change.
- Cover the changed modules with the existing focused route-preload, prerender-output and Explore tests; add a regression where the graph or first paint changes (red first).

## Owns

`client/src/pages/Explore.tsx`, `client/src/pages/explore/**`, `client/src/hooks/useReferrerAccess.ts`, `client/src/components/goal/GoalAppShell.tsx`, `scripts/routePreload.ts`, `scripts/routePreload.test.ts`, `scripts/prerender-public-pages.tsx`, `scripts/prerenderOutput.test.ts`, `docs/plans/EXPLORE-real-device-paint.md`, `docs/qa/explore-real-device-paint.md`, `design/goal-ui/captures/explore-real-device-paint/**`

## Acceptance

- A paired measurement on the same device profile that separates connection from app weight, with the `/api/company-referrals/access` timing and the `/assets` request count attributed; method and numbers in `docs/qa/explore-real-device-paint.md`.
- Local slow-4G A/B at 390 on a production build, several paired runs of `/explore`: LCP under 4000 ms and the primary action usable under 5000 ms, with no regression on the listing, filters, pagination, the ask drawer or the wall markers at 1280 and 390; keyboard and screen-reader behavior unchanged.
- Required CI green on the pull request head, merged with the latest main.
- After deploy, a real-device BrowserStack run on the same profile shows the `/explore` paint inside the device budget, with the session id and build name recorded; the QA filer closes #4994 on that pass (D-409). Only that closure counts as live proof.

## Status

- EXPLORE-real-device-paint: verified, row stays open — Claude Code · db76 — 2026-12-24 — lock `agent/architect/explore-real-device-paint` (D-986). [#5140](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5140) merged as `238edd37c` (23 Dec, 23:04 UTC).
  - **#4994.** An automated close shut it one second after the merge. That was not a QA pass (D-409), so it is reopened.
  - **Live, after the merge (builds `499db23b6`, `922ef22b4`).** The BrowserStack Samsung Galaxy S23 and S23 Ultra (Chrome) read `/explore` LCP at **552–644 ms**, on the landing text "Ask a verified employee…". That is inside the device budget (runs 51517354454, 51519200888, 51520465633, 51522334479).
  - **`ios-large`, the profile the acceptance names, reads 17,515–24,661 ms** (runs 51517354454, 51519200888, 51520465633, 51521402864, 51522334479). In every one of those readings the LCP element is the ask composer's paragraph "Referrers see your job link and reasons.", and the same is true of the three readings that filed #4994. That paragraph exists only after the journey's scripted search, row tap and "Request a referral" tap. `e2e/devices/measure.ts` keeps every LCP entry with no first-input cut-off, and WebKit keeps reporting after those taps. The number is therefore the journey's elapsed time, not the first paint.
  - **Still open.** A first-paint reading on `ios-large` from an instrument that stops at the first input ([#5249](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5249)); then the QA filer closes #4994 on a reading inside the budget.
  - `/api/company-referrals/access` is still the slowest request on both phones (2.8–7.0 s), but it no longer holds back the Android paint.
- EXPLORE-real-device-paint: in progress — DeepSeek V4.1 Flash · 91f3 — 2026-12-23 — branch `agent/queue/explore-real-device-paint` (claim `115066d0c`). Local slow-4G A/B (`docs/qa/explore-real-device-paint.md`): `/explore` LCP 2.88–2.92 s before and after; the ask drawer opened 1.53–1.98 s after the click (45 requests, 43 assets, 75 KB) and now opens 0.45–0.93 s after (4–7 requests) because `Explore.tsx` warms the drawer chunk after the first paint; `GoalAppShell` defers the referrer verdict read (`useReferrerAccess({ defer: true })`) until after the first paint. The access read is not the paint's gate (the shell renders children regardless); the device LCP element is the drawer's privacy paragraph. Tests: `useReferrerAccess.test.tsx` and `exploreDrawerWarm.test.tsx` (red first), focused suites 57 tests pass. Real-device BrowserStack run and the QA filer closure of #4994 remain unverified.
- EXPLORE-real-device-paint: verified, row stays open — Buffy · 3127 — 2026-12-24 — D-986 verification re-sync on main `b1b224ea4` (lock `agent/architect/explore-real-device-paint`). PR #5140 merge `238edd37c` is on main, and #5249's instrument fix (PR #5255, merge `80e9783cc`, LCP cut at first input) is on main too. I dispatched real-device run [51535322239](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51535322239), tier quick, build name `skipwait-devices-51535322239`, BrowserStack build https://automate.browserstack.com/dashboard/v2/builds/9a563ab95e61aafda6e456a1c4a51304600e07a7, page build `f9ef2e5e3`: `ios-large` (iPhone 16 Pro Max, Safari) `/explore` LCP **283 ms**, cut at first input 17,162 ms, 199 requests (162 assets, 21 own API, 13 third party, 1 image), slowest request `/api/company-referrals/access` 3,213 ms, `lcp_element` not reported; Samsung Galaxy S23 Ultra (Chrome) `/explore` LCP **616 ms** on `p "Ask a verified employee…"`, cut at first input 5,103 ms, 204 requests (164 assets, 22 own API), slowest `/api/company-referrals/access` 3,608 ms. Both paints are inside the device budget, so the 17.6–18.5 s reading was the pre-#5249 instrument counting after input. The row stays `todo`: #4994 is still open and the QA filer has not closed it (its closure is the live proof, D-409), and this run's journeys failed for two other reasons: `ios-large` invite-link HTTP 409 `ask_not_waiting` (`e2e/devices/journeys.ts:422`), and Android `send-ask` `Send referral request` click intercepted by `goal-reason-input`/fieldset (Android session `c51c57bf7a9a2206987aba1c872c83c14f9bccb4`, matching the AGENTS.md Android click note); the session-summary step (`browserstack-devices.mjs sessions`) answered provider HTTP 404, so no session lines reached the job summary. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
