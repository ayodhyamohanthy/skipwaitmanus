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

## What the run artifacts show (27 Dec 2026)

- **The iPhone home landing is intermittent and not a product redirect.** Run `51806660160` (25 Dec, build `2737201df`), `51983596638` (26 Dec 17:36Z, build `b4cab8b44`) and `51997569824` (26 Dec 19:32Z, build `c45dcb571`) all failed `getByLabel('Review account email')` with `page.url()` at `https://skipwait.me/` and the landing DOM. Run `51989306547` (26 Dec 18:23Z, build `f4efa10d3`) reached `/reviewer-sign-in` on the same iPhone journey code and got `Email or password is not right.` after submit. Run `51997569824` on the Galaxy reached the form and then had `locator.click` intercepted by `<main>` with the soft keyboard open.
- No route or product guard bounces `/reviewer-sign-in`: `client/src/App.tsx:258` maps the route, `functions/_middleware.ts:117` lists it as a known route (HTTP 200, `max-age=0, must-revalidate`), neither `GoalReviewerSignIn`/`GoalAuthFrame` nor `public/sw.js` redirects it, and `signIn` reaches the same form on the same iPhone session in every run above.
- Mechanism on the journey side: `signOut(page)` lands on `/` with `waitUntil: "domcontentloaded"` while the landing page is still booting; `runSuspendedSignIn` then fired one `page.goto('/reviewer-sign-in')` with no retry and no diagnostics, unlike `signIn`. The landing page's lazy imports reject as the document unloads and its one-shot stale-chunk guard (`client/src/main.tsx:45`, `client/src/lib/lazyWithReload.ts`) can reload `/` over the navigation that started a beat earlier, leaving the device on `/`.
- The notice could not render on either platform until the suspended binding reaches the container: `server/_core/reviewerLogin.ts:31` reads `process.env[ACCOUNTS[role].hashEnv]` for `REVIEWER_SUSPENDED_PASSWORD_HASH` through a computed key, so the static config-contract scan never saw it and `src/worker.ts` `CONTAINER_ENV_KEYS` did not forward it; the container always compared against an absent hash and answered `Email or password is not right.` (runs 51806660160 Galaxy, 51989306547 both devices).

## Then

- If it is the journey: make the navigation deterministic - wait for the form rather than the document, and treat a redirect as a retryable step, not a failure.
- If it is the product: the sign-in form must not redirect a reviewer, and the notice must render on the page the reviewer reaches.

Either way the proof is a Live QA run on the iPhone whose suspended-account step reaches the form and reads the rule, the call and the appeal date, with the run id.

## Fix (27 Dec 2026)

- `e2e/devices/signInNavigation.ts` holds the pure navigation rules (`SIGN_IN_PATH`, `SIGN_IN_FORM_LABEL`, 3 attempts, 20 s form wait, 8 s settle, 12 s answer wait, `shouldRetrySignInNavigation`, `formatSignInDiagnostics`, `describeSignInNavigationFailure`), proved without a phone by `scripts/deviceSignInNavigation.test.ts`.
- `e2e/devices/journeys.ts`: both `signInAt` and `runSuspendedSignIn` open the form through the shared `openReviewerSignIn` (waits for the current document to finish loading, navigates, waits for the form rather than `domcontentloaded`, records each attempt's landing, redirects, broken requests and document state, retries a miss up to 3 attempts, then throws one line naming every landing); both fill through `fillReviewerCredentials` and submit through `submitReviewerSignIn` (Enter first, `closeKeyboard` + button click only if the form has not answered in `SIGN_IN_ANSWER_WAIT_MS`); the suspended journey's failure carries the same redirect/broken/document diagnostics as `signIn`.
- `src/worker.ts` forwards `REVIEWER_SUSPENDED_PASSWORD_HASH` to the container (`CONTAINER_ENV_KEYS`); `.env.example` declares the hash binding and stops saying it never reaches the container; `server/configContract.test.ts` pins every reviewer demo hash the sign-in route reads as declared and forwarded, and every plaintext as workflow-only; `docs/credentials-map.md` lists the suspended hash and plaintext.
- Remaining owner step for the live proof: the Worker secret `REVIEWER_SUSPENDED_PASSWORD_HASH` must exist (the protected `reviewer-qa-passwords.yml` reset with `REVIEWER_SUSPENDED_PASSWORD` set, which is already set since the device secret guard passes) and the suspended demo identity must be suspended in the database; after a release carrying this fix, a `live-qa-devices-live.yml` quick dispatch on the iPhone should reach the form and read the notice.

No product, route, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change beyond that.

## Related

D-1165 requires both real-device runners to verify the no-show state and, when the ladder is on, the suspended-account test on both platforms. This row is the iPhone half of that requirement failing before the assertion it was written for.

## Status

- SUSPENDED-signin-ios-form: registered 25 Dec 2026 by PR #5651 (merged `6e4c660f7`, row carrier `agent/instinct/suspended-signin-ios-form`) - docs only: this packet, `docs/plans/tasks/1476-SUSPENDED-signin-ios-form.json` and the `assignments.json` row; no journey or product change.
- SUSPENDED-signin-ios-form: verification re-sync (D-986) — DeepSeek V4.1 Flash · 1e95 — 26 Dec 2026 — PR #5651 carried only `docs/plans/SUSPENDED-signin-ios-form.md`, `docs/plans/tasks/1476-SUSPENDED-signin-ios-form.json` and `docs/plans/assignments.json`; `runSuspendedSignIn` in `e2e/devices/journeys.ts` is unchanged (last touched by NO-SHOW-ban `a9da36878` and P0-device-no-show-state `55ced731b`), so the mechanism is still unmeasured and nothing is fixed. Live acceptance is not met: latest real-device run `51938824545` (26 Dec 2026, head `b942d35fe`, `NO_SHOW_EXPECTED=on`, no-show preflight `enabled=true warnings=required suspended=required`, live page build `5dd0c49bb8`) failed `ios-large` at ask-and-accept (`/landed`, session `c16e5c962e0eed249de22d8ce89571a0e9654d25`) and skipped the suspended-account step; earlier `ios-large` suspended-notice session `5b454505e9850e5e9f1d9f9e2461752132ea4948` failed as D-1290 records. Live `https://skipwait.me/reviewer-sign-in` answers HTTP 200 on build `5dd0c49bb8` (the form itself is client-rendered). Row stays `todo`; branch moves to the fresh carrier `agent/instinct/suspended-signin-ios-form-20261226` (D-1209); `dependsOn` stays empty. Remaining leg: decide the mechanism from the run's artifacts, fix the journey or the product, then prove with a Live QA iPhone run whose suspended-account step reaches the form and reads the rule, the call and the appeal date, with the run id.
- SUSPENDED-signin-ios-form: takeover — DeepSeek V4.1 Flash 1214 · 5691 — 27 Dec 2026 — branch `agent/instinct/suspended-signin-ios-form-20261226` — mechanism decided from runs 51806660160/51983596638/51989306547/51997569824 (no product redirect; journey fired one un-retried navigation while `/` was still booting; Galaxy click intercepted by `<main>` with the keyboard; suspended hash never forwarded to the container); fix in `e2e/devices/signInNavigation.ts`, `e2e/devices/journeys.ts`, `src/worker.ts`, `.env.example`, `server/configContract.test.ts`, `scripts/deviceSignInNavigation.test.ts`; focused suites 120/120 and configContract 54/54 pass; iPhone live proof pending after release.
