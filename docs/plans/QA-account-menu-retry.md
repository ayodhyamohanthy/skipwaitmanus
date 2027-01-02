# QA-account-menu-retry: signed-in Live QA's account-menu check fails a page when the Sign out item does not appear within 15 s after a successful click, with no retry

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4008.md) · `agent/queue/qa-account-menu-retry` · no dependencies. Implementation needs a separate assignment.

**Human:** a seeker or referrer signs in and the Live QA sweep opens the account menu on every signed-in route to prove Sign out is offered (D-412 (7)(a), D-430 (3)). On a transient miss — the click lands but the menu's Sign out item is not visible within 15 s — the page is marked failed, the run exits 1, and an automated bug issue is filed and later closes itself when another run passes. Three checks failed that way in run 53262248158 and four identical issues the day before.

## Evidence (2 Jan 2027; origin/main `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`; live web and API `291263d7ac70de72e727ffea19f67186ce4f543d`; Live QA run 53262248158 log, `summary.json`, artifact 18454326730; code and tests read)

- **The check.** `scripts/live-qa-signed-in.mjs:42` sets `ACCOUNT_MENU_TIMEOUT_MS = 15_000`. `checkAccountMenu` (`:72-100`) waits for the `Account menu` button, clicks it, then waits up to 15 s for `getByRole("menuitem", { name: "Sign out", exact: true })` (`:89`). A miss sets `failure = "Sign out menu item did not become visible within 15000 ms"` (`:90`), captures the menu screenshot and presses Escape (`:92-99`); it never clicks Sign out.
- **Only the button-not-visible case retries.** The caller (`:371-382`) stores `menuError` on the route. Its one reload-once retry (`:374`, BUG-4402, merged `d4cb7e2059`) fires only when `menuError === "button Account menu is not visible"` — the page rendered signed-out because auth.me hung — not when the click succeeded and the menuitem wait timed out.
- **Run 53262248158 (Live QA (signed in), head `77a9df265f`, live API and web `291263d7ac`; created 06:48:18 UTC, job `live-qa` 07:46:25-08:06:29 UTC, exit 1).** Three route checks failed with that exact message, each on a different route and width:
  - `seeker /onboarding @1280` at 07:51:25 UTC: `200 FAIL account menu: Sign out menu item did not become visible within 15000 ms`; the same route passed at @390 (07:56:12) and @320 (08:00:43).
  - `seeker /agents @320` at 08:00:23 UTC: same failure; the same route passed at @1280 (07:50:49) and @390 (07:55:52).
  - `referrer /referrer-setup @1280` at 08:02:42 UTC: same failure; the same route passed at @390 (08:04:04) and @320 (08:05:25).
  - `summary.json` records status 200, empty `consoleErrors`, empty `failedRequests` and empty `clientErrors` for all three; only `accountMenuError` is set. The failure capture `seeker/onboarding-1280-account-menu.png` shows the page with the account menu closed (the Demo seeker avatar button bottom-left, no menu panel, the first-visit cookie card visible).
  - The run filed issues #8227, #8228 and #8229 at 08:06:33-35 UTC, each carrying `live-qa-key` (`seeker:/onboarding`, `seeker:/agents`, `referrer:/referrer-setup`) so each closes itself on a later passing run (D-409).
- **Recurrence.** Four earlier issues with the identical message, all CLOSED/COMPLETED after a later passing run: #7881 (`referrer /referrer-home`, 1 Jan 07:34 UTC), #7882 (`referrer /referrer-setup`, 07:34), #8038 (`seeker /work`, 20:15), #8110 (`referrer /inbox`, 23:03) — seven instances in about 25 hours across seven different route-and-width checks.
- **Tests.** `scripts/liveQaSignedIn.test.ts:658` pins the BUG-4402 reload-once path (`accountMenuButtonAfterRetry`); `:670-687` pins the missing Sign out failure message (`:675`) and that the menu is closed with Escape and Sign out is never clicked. The fake-Page harness (`:31-120`) models a route script with `signOutVisible` and `accountMenuButtonAfterRetry`; there is no first-open-miss/second-open-succeeds flag.
- **Not covered** (2 Jan 2027; `docs/plans/rows/`, `docs/decisions/` and every open pull request's titles and files read): no row, packet, decision or open PR names this retry. `QA-account-menu-wait` (0341, done) added the wait for the button; `QA-live-interactions` (0347, done) added the account-menu check and the Sign out assertion; open PRs #8068 (BUG-8038) and #7901 (BUG-7881) are earlier bot-session fixes for inert account controls while auth is unresolved; `BUG-8211` is an unrelated 320 px target-size finding on `/sign-in`.

## What to build (`owns`)

`scripts/live-qa-signed-in.mjs`, `scripts/liveQaSignedIn.test.ts`, this packet and its row file.

- **`scripts/live-qa-signed-in.mjs`** — in `checkAccountMenu` (`:72-100`), when the Sign out menuitem wait times out after a successful trigger click:
  - press Escape once (best effort; swallow any error) so a menu that did open is closed;
  - ensure the `Account menu` button is visible again (a short wait), click it a second time (once), and wait for the `Sign out` menuitem up to `ACCOUNT_MENU_TIMEOUT_MS` again;
  - only if the second wait also misses record the existing exact message `Sign out menu item did not become visible within 15000 ms`; keep the failure string, the menu screenshot capture after the attempts (it shows the open menu when it opened) and the final Escape, and never click Sign out.
  - Leave the route loop's reload-once retry for `button Account menu is not visible` (`:371-382`) unchanged.
- **Red-first tests** — `scripts/liveQaSignedIn.test.ts`: extend the fake-Page harness with a scripted first-open miss (a route script flag such as `signOutVisibleAfterRetry`, so the first `WAIT Sign out` misses and the second resolves visible); pin:
  - (a) first click opens no Sign out item and the reopen click does → the route passes, `CLICK Account menu` count is 2, `WAIT Sign out ... 15000` count is 2, no `accountMenuError`, capture still written;
  - (b) both clicks miss → the route still fails with `account menu: Sign out menu item did not become visible within 15000 ms`, the capture is written once and Escape is pressed; Sign out is never clicked;
  - (c) the existing "records a missing Sign out item" test (`:670`) and the BUG-4402 reload-once test (`:658`) stay green; the new assertions fail on origin/main (one click, then the failure).
- **Verification** — focused vitest on `scripts/liveQaSignedIn.test.ts` and the `qa-file-bugs` tests, `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head (D-082); after merge, a signed-in Live QA run (dispatch or scheduled) completes with no `Sign out menu item did not become visible` failure across the seeker and referrer routes, and the open issues #8227, #8228 and #8229 close on a later passing run (D-409).

**Not in scope:** the account menu component or the Radix menu (`client/src/components/AccountMenu.tsx`), the app shell, auth/session, the route lists, the real-device lanes (`e2e/devices/`, `live-qa-devices*`), the issue filing and auto-close rules (D-409), copy, prices, plans, checkout, money, login rule, identity, privacy, legal text, routes, APIs, schemas, migrations, switches, environment keys, dependencies or ranking order.

## Red-first test (fails before the change)

On origin/main `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`, `checkAccountMenu` (`scripts/live-qa-signed-in.mjs:72-100`) clicks the trigger once and, when `Sign out` is not visible in 15 s, returns the failure without a second click; the route loop's only retry (`:374`) requires `button Account menu is not visible`. So the new first-open-miss test (expecting two `CLICK Account menu` calls and a passing route) fails before the change and passes after.

## 10/10 precheck (D-437)

- **Truth (D-153):** a route still fails and files its issue when two real attempts cannot see Sign out; a single transient miss stops being reported as a page failure.
- **Any user, desktop and phone:** no product UI change; the account menu itself is untouched; the QA sweep keeps checking every signed-in route at 1280, 390 and 320.
- **Privacy:** nothing new is read or written; the same screenshots and summary fields; demo accounts only, no personal data.
- **Empty, error, offline:** if the reopen click fails or throws, record the same message; Escape is best effort and never throws out of the check; a signed-out page still follows the BUG-4402 reload-once path.
- **Owner boundary:** no owner decision is required.

## Acceptance

- Red-first assertions in `scripts/liveQaSignedIn.test.ts` fail on origin/main `5b2cb6eabff9c4207d8f6b41eb8bf94524052576` and pass after; the existing account-menu tests and BUG-4402 reload test stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the named files, `pnpm build` and required CI on the exact head pass (D-082).
- After release: a signed-in Live QA run (dispatch or scheduled) completes with no `Sign out menu item did not become visible` failure across the seeker and referrer routes; the open issues #8227, #8228 and #8229 close on a later passing run (D-409).
- No change to the account menu, app shell, auth, routes, issue filing rules, copy, prices, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## Sources

- Decision: [D-4008](../decisions/D-4008.md) (CEO review, D-085, D-515 stand-in — the seeker journey (search, request, pay) on desktop and phone), 2 Jan 2027.
- Preflight read: `AGENTS.md`, `docs/BRIEF.md`, `docs/BUILD_CONTINUITY.md`, the newest decisions shown by the picker, open pull request titles and files; origin/main `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`.
- Code on origin/main `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`: `scripts/live-qa-signed-in.mjs:42,72-100,371-382`; `scripts/liveQaSignedIn.test.ts:31-120,658,670-687`.
- Live QA (signed in) run 53262248158 (head `77a9df265f`, live `291263d7ac`): log lines at 07:51:25, 08:00:23 and 08:02:42 UTC; `summary.json`; artifact 18454326730 captures `seeker/onboarding-1280-account-menu.png`, `seeker/agents-320-account-menu.png`, `referrer/referrer-setup-1280-account-menu.png`; issues #8227, #8228, #8229; earlier #7881, #7882, #8038, #8110.
- D-430, D-409, D-412, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- QA-account-menu-retry: todo — registered by CEO review (D-085, D-515 stand-in — the seeker journey (search, request, pay) on desktop and phone), 2 Jan 2027, origin/main `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`; session `new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 6196`.
- QA-account-menu-retry: in progress — DeepSeek · de6b — 2027-01-02 — branch agent/queue/qa-account-menu-retry.
- QA-account-menu-retry: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · d61a — 2027-01-02 — verification re-sync (D-986) live leg verified: [PR #8280](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/8280) (head `agent/queue/qa-account-menu-retry`) merged 2027-01-02T11:00:21Z as `2cd45e47db5bce0e17fdcc94a96e6d9a82025340`; all PR checks succeeded. On main: focused `scripts/liveQaSignedIn.test.ts` (70) + `scripts/qaFileBugs.test.ts` (18) 88/88 pass; red-first on pre-change `ea9ee55f28` with the new tests: 2 failed | 68 passed (the first-open-miss and both-miss two-click cases). Live leg: [Live QA (signed in) run 53288029726](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53288029726) (workflow_dispatch, navigate, both roles) checked out main `2cd45e47db5bce0e17fdcc94a96e6d9a82025340` and completed success 2027-01-02T11:37:48Z; every seeker and referrer route at 1280, 390 and 320 (including seeker `/onboarding` @1280, `/agents` @320 and referrer `/referrer-setup` @1280) read `200 ok`, with 0 occurrences of "Sign out menu item did not become visible" in the job log; artifact `live-qa-5b2cb6eabff9c4207d8f6b41eb8bf94524052576` (id 18462889314); issues #8227, #8228 and #8229 closed 08:25Z on a passing run (D-409). The QA script runs from the main checkout in Actions; live web and API stay on `5b2cb6eabf`, no product deploy is needed. Row status done.
