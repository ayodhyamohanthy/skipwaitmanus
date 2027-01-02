# QUALITY-ten-gaps: the four 10/10 gaps no queued row was building (D-438)

> Read `docs/BRIEF.md` first. Four rows, each claimed through the picker. Every new behaviour starts behind its own switch or in manual-dispatch QA, and changes no price, money rule, login method or legal text.

## Why
On Dec 2 2026 a session compared the 214 open queue rows with the D-437 10/10 precheck: any user (including screen-reader and keyboard users, in every supported language), any device, any location (slow or offline network), the empty, error and offline states, and trust. Search, mobile, share, push, outcomes and erasure all have rows. These four had none:

| Gap | Evidence on main `0410338f` |
|---|---|
| No automated accessibility check | No axe or other accessibility scanner in `package.json`, CI, `e2e/` or the live-QA scripts. D-437 names screen-reader and keyboard users, so that part of the precheck is never measured. |
| No slow-network or offline proof | `.github/workflows/live-qa.yml` and `scripts/live-qa-*.mjs` never throttle the network or go offline, and no page-speed budget exists. The offline and slow-connection notices (D-048-F-app-wrapper) are built but untested on the live site. |
| A waiting seeker is never told what to expect | Every waiting status reads "Waiting for…". No client screen shows how long employees at a company usually take to answer, so the seeker's biggest worry ("will anyone look, and when?") has no answer. The v1 exit number (median time to a referrer's first answer under 72 h, D-426) also has no metric. |
| The product is English-only | The D-093 language system is built (`shared/i18n/catalog.ts`), but `shared/i18n/locales/` holds only a README. No row ships a language (D-093 §6.3 left per-language rows unregistered until a reviewer exists, Q2). |

Bug issues #1930 and #1931 found in the same review are already picker tasks (`BUG-1930`, `BUG-1931`, from their `bug` + `ai-tester` labels) and are not registered here.

## Row 1: `QA-a11y-gate` (Tier 2, Base)
**Who and what moment:** a screen-reader or keyboard-only seeker searching a company and sending a request, and a referrer deciding on one. They want to finish without a mouse; they fear a control they cannot reach or a button with no name.

**Build:**
1. Add `@axe-core/playwright` as a dev dependency (MPL-2.0 for both the pinned wrapper and axe-core; free; approved in D-438). Not shipped to users.
2. A new live-QA mode `a11y` (`scripts/live-qa-a11y.mjs`, helpers in `scripts/liveQaA11y.mjs`), manual dispatch plus the existing schedule. It runs the signed-out pages (`/`, `/explore`, a company page, `/jobs`, `/sign-in`, `/pricing`, `/help`) and, with the demo seeker and referrer (D-373 secrets, never an administrator), the signed-in core screens (My requests, the composer, the referrer inbox and request view), at 1280 and 390.
3. Each screen runs an axe scan with the WCAG 2.2 A and AA rules. The run fails on any `serious` or `critical` violation, naming the route, rule, selector and width. `moderate`/`minor` are listed in the summary only.
4. A keyboard pass on the two core journeys: with only Tab, Shift+Tab, Enter, Space and Escape, reach and operate search → company → request composer's commit (stopping before send), and sign-in → inbox → a request's decision controls (stopping before deciding). Each step asserts visible focus (a non-zero outline or ring) and that focus never lands behind an open dialog or sheet. The composer walk starts once the composer's own finite entrance animation (the 200 ms drawer or sheet slide) has ended on its own, bounded at 3 s and recorded as a step; tabbing during the slide measured a sheet still off-screen (BUG-1948).
5. Every primary commit has an accessible name equal to its visible text (D-153), checked on the same screens. A primary that an open modal sheet hides from assistive tech is compared by its own name, so a real mismatch still fails (BUG-1948).
6. No page mutation, no payment, no admin route; evidence is routes, rule ids, selectors and captures only. The one exception is QA-a11y-precision's demo request (below): the demo seeker's API makes it before the referrer checks and withdraws it after, while every page stays behind the read-only guard.

**Not in scope:** fixing the violations found. Each serious or critical failure is filed as a `bug` + `automated` issue through the existing live-QA filing path, so the picker hands it out (PICKER-bug-issues).

**Label-in-name findings (BUG-1950, Dec 3):** axe's `label-content-name-mismatch` counts `aria-hidden` text that is on screen. The notification bell's name now says the badge's own `9+` (fixed at its one component, which every shell renders), and the directory's company row drops its name-only `aria-label` so its name is its visible text, company first. `scripts/qa/bug-1950-label-names.mjs` replays both on fixtures at 1280 and 390 (`design/goal-ui/captures/bug-1950/`). The /inbox run stayed failed while the demo referrer had no pending demo request; since QA-a11y-precision the run makes its own, and a request it cannot make is still a failed proof (above), never a fixture.

**Acceptance:** red-first unit tests for the scan summariser (fails on serious/critical, passes on minor, names route and width) and for the keyboard-step helper on fixtures. One real dispatch against skipwait.me with its run link and the summary in the PR. Required CI.

**Execution contract:** dispatch `live-qa.yml` with `mode=a11y`; the same read-only job also runs every six hours. A task-branch dispatch checks out that branch's runner but still reads only `https://skipwait.me`. The two demo passwords stay in Actions secrets. `live-qa/a11y/summary.json`, the Actions summary and its screenshot artifact carry the evidence; raw axe HTML, request bodies and credentials are never retained. Distinct `a11y-public`, `a11y-seeker` and `a11y-referrer` issue keys prevent a navigation-only pass from closing accessibility defects.

Keyboard navigation uses the named keys above; text needed to operate search is typed through the keyboard, never filled by script. Reaching Send or a decision is the stopping point, not permission to activate it. A missing demo request, unavailable page, failed scan, unknown release or absent credential is a failed proof, never a substituted fixture or passing empty scan. Fixtures prove the scanner, not the site's accessibility. Axe and keyboard checks do not establish screen-reader compatibility or complete WCAG conformance.

## Row 2: `QA-slow-network` (Tier 2, Base)
**Who and what moment:** a seeker in a city with a weak mobile connection, or on a train that drops signal mid-request. They want the page to show something useful fast and to keep what they typed; they fear a blank screen or a lost request.

**Build:** a new live-QA mode `network` (`scripts/live-qa-network.mjs`, helpers in `scripts/liveQaNetwork.mjs`), manual dispatch plus the existing schedule, phone width 390 only:
1. **Slow 4G** (Chrome DevTools Protocol `Network.emulateNetworkConditions`: 150 ms latency, 1.6 Mbps down, 750 kbps up, 4x CPU slowdown) on `/`, `/explore`, a company page, `/jobs`, `/sign-in` and the signed-in My requests. Record Largest Contentful Paint and the time until the page's one commit is visible and enabled. **Budget:** LCP ≤ 4.0 s and commit usable ≤ 5.0 s on each page. Over budget fails the run with the numbers.
2. **Offline mid-journey** with the demo seeker: open the composer, type a note, go offline (`context.setOffline(true)`), press the commit. Expect the offline notice in plain words, the typed note still there, and no request created. Back online, the retry sends exactly one request (checked by request id and ledger key, as `live-qa-journeys.mjs` does), which the run then withdraws.
3. **Offline cold start:** with the service worker installed, a reload while offline shows the `/offline` page or the cached shell, never a browser error page.
4. Evidence: the numbers per page, request ids, captures at 390.

**Not in scope:** making slow pages fast. Each over-budget page or failed offline step is filed as a `bug` + `automated` issue for the picker.

**Acceptance:** red-first tests for the budget evaluator and the offline step contract on fixtures; one real dispatch run link in the PR; required CI.

## Row 3: `SEEKER-wait-expectation` (Tier 1, v1, architect first)
**Who and what moment:** a seeker who has just sent a request, and the same seeker three days later with no answer. They want to know whether waiting is normal; they fear that nobody looked and they wasted a referral. The referrer must never feel watched or pressured (D-006, no pressure on referrers).

**Executable packet:** [`SEEKER-wait-expectation.md`](SEEKER-wait-expectation.md) registers three file-owned contract/backend/UI children and the retained release parent at this v1 position. The release row flipped `COMPANY_RESPONSE_TIME_ENABLED` to `true` on its branch (false is the rollback) after the composed real-MySQL e2e, 370 focused tests and 21 fictional 1280/390/320 captures passed; landing waits on two outside-owns switch-pin tests and live signed-in acceptance (`docs/qa/seeker-wait-expectation.md`). The following is the approved brief; the packet defines exact clocks, canonical deciding-person floors, sparse/error copy, admin cohorts and release proof.
1. **The number:** per company, the median time from a request's first visibility to a referrer (`coverageVisibleAt`) to its first referrer decision (accept or decline), over the last 90 days.
2. **The privacy floor:** shown only when at least 3 answered requests and at least 3 distinct deciding referrers stand behind it (the D-086 and D-104 floors). Nothing per referrer, no "seen", "opened" or "viewed" signal, no ranking of referrers.
3. **Where it shows:** the composer before send, and the waiting status in My requests. State the historical median and its first-visibility clock, never a promised “within” deadline. Below the floor use neutral insufficient-data wording; existing owner-authorized queue state retains the D-363 waiting explanation without adding directory availability fields. Never invent a figure (D-153).
4. **The admin metric:** the platform-wide median time to first answer and the share answered within 72 h, admin-only and `private, no-store`. This is the v1 exit number (D-426).
5. **The precheck:** the D-437 list for this surface, including screen-reader wording, every supported language and the offline state.
6. **Rows:** the contract, read model and UI split into file-owned build rows plus a release row whose switch starts off. Name the migration if one is needed.

## Row 4: `I18N-hindi` (Tier 2, v1)
**Who and what moment:** a seeker in India who reads Hindi more easily than English, and who must trust the cost and privacy lines before sending a request.

Hindi is first because it is first in the D-093 list and India is the INR market. The D-093 language funnel (`/api/admin/language-funnel`) may reorder later languages.

**Build (D-093 §6.3):**
1. `shared/i18n/locales/hi.json` covering every key in `design/goal-ui/content.json`. No visible language may fall back to English (D-093 §5.3 test 4).
2. Register it in `shared/i18n/catalog.ts` `LOCALE_TREES`.
3. Add `@fontsource/noto-sans-devanagari` (OFL, free), loaded by dynamic `import()` only while Hindi is active.
4. Captures at 390 and 1280 of the landing, the composer, My requests and the referrer inbox in Hindi, including 30–100% string expansion with nothing clipped.
5. Prices, amounts and counts stay data, never translated text.

**The founder's step (D-093 Q2, D-434 (3) batch):** a fluent human reviews the money, credit, legal and trust keys, and the review is recorded in the PR before `reviewed: true` is set in `shared/languages.ts`. The founder, if he reads Hindi, or a native-speaker volunteer he names; a paid translator needs his yes (D-031).
- Until then, the row builds and lands everything with `reviewed: false`, so Hindi stays hidden.
- The flip to `reviewed: true` is the row's last commit.
- Terms and Privacy stay in English: legal text is founder-reserved.

**Depends on:** `D-093.picker` and `D-093.mount`. A language cannot be chosen until the picker is mounted.

**Acceptance:** the catalogue tests pass with Hindi complete. The picker shows हिन्दी only after the review flip. Captures. Required CI.

**Execution scope, December 6:** the hidden catalogue uses the existing English
key paths, preserving machine values and interpolation data. The font loader has
a minimal connection in `client/src/lib/i18n.ts`. The token audit rejected the
separate `client/src/lib/languageFontHindi.css` with two R8 errors. The font worker
completed the scoped integration repair under D-370 full-edit rights: moved the
exact three Hindi-scoped sans overrides into the existing `client/src/index.css`
and removed the separate stylesheet and its dynamic import. Only the fontsource
assets remain lazy. The unchanged token audit now passes with zero findings;
there is no separate Hindi CSS file and no audit waiver.

The scoped D-370 extension also covers the reconfirm capture builder at
`docs/evidence/D-174-reconfirm/capture.mjs`: native WOFF/WOFF2 data-URL loaders,
named `app.js`/CSS output selection, and linking/serving the generated CSS in
memory. Actual application imports and every reconfirm assertion are unchanged.
The local compile/serve self-check passes; the unchanged journey awaits new-head
CI with its prepared database. This fixture proof does not establish a Hindi
production journey. The
[evidence checklist](../../design/goal-ui/captures/i18n-hindi/README.md) separates
catalogue/font preparation from the missing mounted-page translation and fluent
review needed for actual Hindi journey captures. `reviewed: false` is retained.

## Unchanged
No price, plan, money, login-method, legal or Terms/Privacy change. No spending: every new dependency here is free. No production switch flips in these rows. Live QA uses the demo accounts only (D-373) and never an administrator.

### QA-a11y-precision (Tier 2, Dec 3 2026)
Two defects in the live accessibility check itself, found while fixing #1950 and #2014 (Claude Code · c99b, Dec 3):
1. **Targets under the phone's sticky bottom bar.** axe's target-size rule counts the fixed bottom navigation as covering a link that happens to sit at the bottom edge of the first screen (#2014: "Work at Wipro? Share a role" is 44 px tall and 171 px wide, yet measured at 3 px). A person scrolls; the check must too. For a target-size finding whose only obscuring element is the fixed bottom bar, scroll the target into view clear of the bar and measure again; keep the finding if it still fails, or if the page cannot scroll the target clear of the bar (missing bottom padding is a real defect). Never drop any other finding or rule.
2. **No pending demo request for the referrer checks.** `a11y-referrer` needs a pending demo request to open the request view and decision controls (#1950), and fails when none exists. Before the referrer checks, create one demo request through the same sandbox path, demo accounts and free-only checks as `scripts/live-qa-journeys.mjs`, and withdraw it after; record its id and ledger key and prove cleanup like the journeys run. Demo accounts only (D-373), never an administrator, never a real company or real money.
Tests: the bottom-bar re-measure keeps a real undersized target failing and passes the #2014 shape; a page with no bottom padding still fails; the request setup and cleanup are idempotent on retry and leave no request behind. Acceptance: required CI, then a live `mode=a11y` run whose remaining findings are real.

**Built (Dec 3, Claude Code · 617d).** (1) `remeasureBottomBarTargets` (`scripts/liveQaA11y.mjs`) takes only target-size nodes whose `target-size` check names obscuring elements, all inside `[data-goal-bottom-bar]`; it scrolls the window so the target sits in the space above the bar, re-runs axe's `target-size` rule and drops the node only when axe then passes it. It keeps the node, with a note in the summary, when it still fails, when the page cannot scroll it clear (missing bottom padding) or when the measurement or re-scan errs, and puts the scroll back. Crowding (`target-offset`), plain undersized targets and every other rule are never measured or dropped. (2) Before the referrer checks the demo seeker, reusing its verified session in memory (one sign-in per account per run), sweeps any pending request carrying this check's note (`A11Y_DEMO_NOTE`) left by a crashed run, then makes one request through `createA11yDemoRequest`: the journeys' free-only wallet check, sandbox company, demo resume and an idempotency key replayed once on a lost or 5xx reply. The request view opens only that request, under the stable label `/conversation/:demo-request` so its findings keep one issue. After the checks `withdrawA11yDemoRequests` withdraws every pending request with that note and no other, confirms a lost withdraw reply from the list before repeating it, lists again to prove none is left and proves the `<id>#1` spend and `<id>#refund#1` refund legs. `summary.demoRequest` records the id, ledger keys and rows, sweep, withdrawals and what is left; any setup or cleanup problem fails the run under `/demo-request`.

## Status

- I18N-hindi: in progress — GPT-6.1 Sol · de0d — 2026-12-06 — draft PR #2155: hidden 680/680 catalogue, main integrated at `75569c6f0`, capture asset repair pushed as `c89bad171`; 82 focused tests pass ([proof](../../design/goal-ui/captures/i18n-hindi/README.md)); exact-head CI is tracked on the PR; pages, Hindi captures and fluent review remain open; `reviewed: false`, Terms/Privacy English.
- I18N-hindi: verification re-sync (D-986), parked at `owner` — Claude Code · db76 — 2026-12-24 — draft PR #2155 merged as `130bab955`. **Passed on main `bf37aaa99`:** `shared/i18n/hi.test.ts` 7/7 (complete hidden catalogue); `hi` registered in `LOCALE_TREES`; `@fontsource/noto-sans-devanagari` 5.3.0 lazy-loaded; `shared/languages.ts` keeps `hi` at `reviewed: false`, so Hindi stays hidden; Terms/Privacy stay English. **Not done, so the row is not `done`:** (1) the four Hindi journey captures at 390/1280 cannot be taken yet — on main only `client/src/components/requests/CompanyResponseTime.tsx` reads `useT`, so the landing, composer, My requests and referrer inbox do not render the catalogue (the [evidence checklist](../../design/goal-ui/captures/i18n-hindi/README.md) already names this), and no row in `assignments.json` owns that page integration; (2) the fluent human review of money, credit, legal and trust keys, recorded in a PR before the `reviewed: true` flip, is the founder's step (D-093 Q2, D-434 batch: he reviews or names a native-speaker volunteer; a paid translator needs his yes). Status set to `owner` for (2); (1) is a page-integration gap for a new row, outside this row's `owns`.
- I18N-hindi: review, build-ahead of hold (D-399) — DeepSeek V4.1 Flash 1214 · aa13 — 2026-12-24 — branch `agent/queue/i18n-hindi`. Nothing left to build inside `owns` on main `b8718be28`: `shared/i18n/hi.test.ts` 7/7 (687/687 English leaves), `shared/i18n/catalog.test.ts` 12/12, `client/src/lib/languageFont.test.ts` and `client/src/lib/i18n.test.ts` 14/14; `hi` stays `reviewed: false`, the font lazy-loads, Terms/Privacy English. Still open: the four Hindi journey captures need `useT` mounted on the landing, composer, My requests and referrer inbox — outside this row's `owns`, and no row owns that integration; the fluent Hindi review of the money, credit, legal and trust keys before `reviewed: true` needs the founder or a native-speaking volunteer he names. Owner question: who records that fluent review? No code change; row stays `owner`, no hold cleared.
- Dec 3 2026: QA-a11y-precision registered by Claude Code · a746 (bottom-bar re-measure and a self-made demo request for the referrer checks).
- Dec 2 2026: registered by Claude Code · 3b5b (D-438).
- QA-a11y-precision: done — Claude Code · 617d — bottom-bar targets are re-measured once scrolled clear (dropped only when axe then passes them; kept when still failing, when the page cannot scroll them clear or on any error), and the referrer checks make, open and withdraw their own demo request with id, ledger keys and cleanup recorded. Local real-browser proof: the #2014 shape (171 px by 3 px) clears, a no-padding page and crowded undersized targets stay failing. The live `mode=a11y` run is unverified until the next scheduled Live QA.
- QA-slow-network: in progress — Cline GPT-6 · c44b — 2026-12-02 — `agent/queue/qa-slow-network`; slow-4G budgets, guarded demo offline retry and cleanup, scheduled/manual workflow and deterministic evidence tests implemented; exact-head CI and real dispatch remain unverified.
- QA-a11y-gate: make-green — Cline GPT-6 · ca2e — 2026-12-02 — [PR #1952](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1952), main `2098f2dab` integrated; restore the journey-mode assertion rejected by test-integrity; prior canonical [run 46859167750](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46859167750) verified both demo identities, 30 captures and seven filed defects; exact-head CI and referrer decision-view coverage remain unverified.
