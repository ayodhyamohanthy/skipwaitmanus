# SUSPENDED-signin-ios-form

**On the iPhone the suspended-account journey finds the home page instead of the reviewer sign-in form, so the notice a suspended reviewer is owed is unproved on that device.**

## What was seen

Live QA run `51806660160` (25 Dec 2026, 15:24Z, page meta `git-commit=2737201df`) ran the quick tier on an iPhone 16 Pro Max and a Galaxy S23 Ultra.

On the iPhone the suspended step failed at `getByLabel('Review account email')` - `Element not found or stale`, 45,000 ms - and the device was showing `https://skipwait.me/`, the home page, with the ordinary signed-out header. The ask-and-accept journey in the same file passed on that device, so the session itself worked.

On the Galaxy the form was reached and submitted, and the app refused the credential. That refusal is an authentication question (the reviewer reset that shipped in `2737201df`), not this row.

## What is not known

Which side sent the device to the home page:

- the journey's own navigation - `signOut(page)` followed by `page.goto('/reviewer-sign-in')` - did not complete on that session; or
- the product redirected a reviewer away from the sign-in form.

The mechanism is unmeasured. The first task is to decide it from the run's own artifacts (`e2e/devices/.results/.../error-context.md` and the BrowserStack session recording) rather than from the assertion, because a journey that navigates badly and a product that redirects are different defects with different fixes.

## Then

- If it is the journey: make the navigation deterministic - wait for the form rather than the document, and treat a redirect as a retryable step, not a failure.
- If it is the product: the sign-in form must not redirect a reviewer, and the notice must render on the page the reviewer reaches.

Either way the proof is a Live QA run on the iPhone whose suspended-account step reaches the form and reads the rule, the call and the appeal date, with the run id.

No product, route, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change beyond that.

## Related

D-1165 requires both real-device runners to verify the no-show state and, when the ladder is on, the suspended-account test on both platforms. This row is the iPhone half of that requirement failing before the assertion it was written for.

## Status

- SUSPENDED-signin-ios-form: registered 25 Dec 2026 by PR #5651 (merged `6e4c660f7`, row carrier `agent/instinct/suspended-signin-ios-form`) - docs only: this packet, `docs/plans/tasks/1476-SUSPENDED-signin-ios-form.json` and the `assignments.json` row; no journey or product change.
- SUSPENDED-signin-ios-form: verification re-sync (D-986) — DeepSeek V4.1 Flash · 1e95 — 26 Dec 2026 — PR #5651 carried only `docs/plans/SUSPENDED-signin-ios-form.md`, `docs/plans/tasks/1476-SUSPENDED-signin-ios-form.json` and `docs/plans/assignments.json`; `runSuspendedSignIn` in `e2e/devices/journeys.ts` is unchanged (last touched by NO-SHOW-ban `a9da36878` and P0-device-no-show-state `55ced731b`), so the mechanism is still unmeasured and nothing is fixed. Live acceptance is not met: latest real-device run `51938824545` (26 Dec 2026, head `b942d35fe`, `NO_SHOW_EXPECTED=on`, no-show preflight `enabled=true warnings=required suspended=required`, live page build `5dd0c49bb8`) failed `ios-large` at ask-and-accept (`/landed`, session `c16e5c962e0eed249de22d8ce89571a0e9654d25`) and skipped the suspended-account step; earlier `ios-large` suspended-notice session `5b454505e9850e5e9f1d9f9e2461752132ea4948` failed as D-1290 records. Live `https://skipwait.me/reviewer-sign-in` answers HTTP 200 on build `5dd0c49bb8` (the form itself is client-rendered). Row stays `todo`; branch moves to the fresh carrier `agent/instinct/suspended-signin-ios-form-20261226` (D-1209); `dependsOn` stays empty. Remaining leg: decide the mechanism from the run's artifacts, fix the journey or the product, then prove with a Live QA iPhone run whose suspended-account step reaches the form and reads the rule, the call and the appeal date, with the run id.
- SUSPENDED-signin-ios-form: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 3062 — 2026-12-27 — takeover on branch `agent/instinct/suspended-signin-ios-form-20261226` (main `91dc60d58`). Mechanism from the run's own artifacts: the product did not redirect a reviewer — live `/reviewer-sign-in` answers 200 with its own title and canonical, the same iPhone's ask-and-accept journey signed in through the same form in the same run (`51806660160`), and run `52049318795` shows the same device on `https://skipwait.me/` after `page.goto('/reviewer-sign-in')`; the suspended journey's navigation after `signOut` did not arrive. Fix in `e2e/devices/journeys.ts`: `openReviewerSignInForm` waits for the form itself, retries a landing elsewhere or a redirect (3 attempts) and names the redirect chain; both reviewer sign-in paths use it, and the suspended submit presses Enter before the click (the Android soft-keyboard hit test intercepted it in run `52049318795`) with the blur-and-click fallback. Red-first `scripts/deviceReviewerSignInForm.test.ts` 6/6 (4 failed before the helper existed); device suites 41/41 on the branch merged with main. Unverified: the Live QA iPhone run whose suspended-account step reaches the form and reads the rule, the call and the appeal date.
- SUSPENDED-signin-ios-form: owner — needs the live suspended-reviewer fixture (D-2020) — CEO review (D-085, D-515 stand-in, blocked rows) by DeepSeek V4.1 Flash 1214 Free · a382 — the iPhone step now reaches and submits the reviewer sign-in form; automatic nightly run [52186703604](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52186703604) (27 Dec 23:15Z, build `skipwait-devices-52186703604`, `ios-large` iPhone 16 Pro Max Safari, suspended session `227176c0db67b1a884990e60ab1251d2ad3a72ea`, page build `cacfe9dda51e539fd28ecc4bbd855e7ce9acfef6`) and manual run [52203045307](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52203045307) (28 Dec 01:33Z, page build `ec9e09781`, iPhone session `9166df77ab0035b1b89a41f3b2596d96ab4f2819`) fail the notice assertion (`journeys.ts:992`) with the device at `https://skipwait.me/` signed in under the account menu "Demo suspended · Job seeker" ("Welcome, Demo. You're signed in as job seeker."). `provision()` returns 403 without a session only when `users.suspended` is true; the signed-in `/` landing (the `suspended` role's landing) proves the flag is false live, so `suspensionSignInNotice()` never renders. The fixture `scripts/seed-suspended-reviewer.ts` (`1070bc216`, on main) seeds the four labelled rows (call, report, moderation decision, `users.suspended=true`) and nothing runs it; production `DATABASE_URL` is a Worker/Actions secret (`docs/credentials-map.md`). Row `status` moved `todo` → `owner`, `syncedTo` `D-1165` → `D-2020`, `needsAccess: owner-prod-db-fixture`: owner runs the script dry-run then `--apply` against production; then a real-device `ios-large` run showing the notice marks the row done. No product, route, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
