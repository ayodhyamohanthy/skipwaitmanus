# AUTH-one-tap-pay-release QA record

Status: sandbox proof complete on branch `agent/queue/auth-one-tap-pay-release` (2026-12-19) — `VITE_ONE_TAP_PAY_SIGNIN: "true"` is in the `.github/workflows/deploy-pages.yml` build env; `server/configContract.test.ts` pins it; `.env.example` stays empty; rollback is setting `"false"` or removing the line. Required CI, landing, the exact-release live check and the 24 h Sentry watch follow the merge. Packet: [FINAL-dark-releases-client.md](../plans/FINAL-dark-releases-client.md) §2.

## Human and 10/10 precheck

Human: a signed-out job seeker who started a payment and came back to `/premium?payment=pending…` wants to confirm it. They fear signing in will lose the pack they chose or start a second purchase, and they expect to land back on the same confirmation page with the same role, plan and search. Principle: endowed progress and goal gradient (Nunes & Drèze 2006; Kivetz, Urminsky & Zheng 2006, [PSYCHOLOGY](../PSYCHOLOGY.md)) — keep the progress the person already made instead of dropping them on `/explore`.

10/10 precheck: the return works for every seeker at 1280 and 390, by email code and by Google; the exact `/premium?…` search (role, plan, quantity, currency, source) is kept; the pending page still says "Sign in to confirm your payment." and signing in never starts a second purchase (no `/api/chargebee/checkout` or hosted checkout request); once signed in the page shows the same recovery state as before (credited, requires review, error, missing); every other sign-in return (`/ask`, `/explore/:slug?open=1`, passkey management, `/settings`) is unchanged; with the flag off, `/premium` falls back to `/explore` and every other return is still unchanged. Captures are axe-clean (WCAG 2.2 AA) with zero horizontal overflow at both widths.

## What changed

| File | Change |
|---|---|
| `.github/workflows/deploy-pages.yml` | `VITE_ONE_TAP_PAY_SIGNIN: "true"` in the Build web app env, with the rollback comment |
| `server/configContract.test.ts` | Red-first pin: `.env.example` keeps `VITE_ONE_TAP_PAY_SIGNIN=` empty, the Pages build env carries `"true"`, the flag is not a Worker passthrough |
| `docs/qa/one-tap-pay-signin-release.md` | This proof record |
| `design/goal-ui/captures/one-tap-pay-signin-release/` | Capture script, `proof.json`, `off/proof-off.json` and 1280/390 captures |
| `docs/plans/FINAL-dark-releases-client.md`, `docs/plans/FINAL-open-all.md`, `docs/plans/assignments.json` | Release status and proof links |

No server route, client logic, price, money rule, login rule, identity, privacy, legal text, schema, migration, dependency or API-shape change. `client/src/lib/oneTap.ts` and `client/src/pages/goal/sign-in/seekerReturnTo.ts` already implement the flag.

## Red-first

`pnpm exec vitest run server/configContract.test.ts -t "one-tap pay sign-in release" --maxWorkers=1` failed before the Pages edit: the Build web app env lacked `VITE_ONE_TAP_PAY_SIGNIN: "true"`. After adding the line, the full config contract suite passed.

## Sandbox proof (D-393-style isolated local sandbox)

Run on the built branch bundle against a fresh, isolated local MySQL 8 database `skipwait_onetap_f67f` (localhost only; migrations prepared twice by `scripts/e2e-server.mjs prepare` with drift check), server on port 3145 with the dev-auth plane on. No real account, employer, payment or provider was called: only the email-code send/verify routes and the WorkOS social redirect boundary were simulated, and the session is a genuine local dev-auth session. The on-mode build was `VITE_APP_ID=skipwait VITE_ONE_TAP_PAY_SIGNIN=true pnpm build`; the rollback build was `VITE_APP_ID=skipwait pnpm build` (flag unset).

### On mode (flag on)

- **Pending page:** signed-out `/premium?role=job_seeker&payment=pending&plan=mid&quantity=7&currency=INR&source=balance` shows "Sign in to confirm your payment." and the "Sign in to confirm payment" button. Clicking it opens `/sign-in?returnTo=%2Fpremium%3Frole%3Djob_seeker%26payment%3Dpending%26plan%3Dmid%26quantity%3D7%26currency%3DINR%26source%3Dbalance`.
- **Code sign-in at 1280 and 390:** after entering the email and code, the browser lands on the exact same `/premium?role=job_seeker&payment=pending&plan=mid&quantity=7&currency=INR&source=balance`; the page shows "5 referral requests are ready." with "Use my referral requests" → `/request`; the stored checkout is cleared; one `/api/chargebee/credit-recovery` call; no `/api/chargebee/checkout` and no hosted checkout request.
- **Google sign-in at 1280 and 390:** the WorkOS redirect carries `returnTo` with the same `/premium?…` search; after the simulated callback the browser lands on the same `/premium?…` and shows the same credited state; no second purchase.
- **Recovery states after sign-in:** `requires_review` → "This payment needs a review." with "Get help with this payment" → `/support` (1280 and 390); `error` (503) → "We could not confirm this payment." with the same help link (390); `missing` (no stored checkout) → "This browser has no matching checkout to confirm." with the same help link and zero recovery calls (390).
- **Every other return unchanged at 1280 and 390:** `/ask?company=acme&jobUrl=https%3A%2F%2Fjobs.ashbyhq.com%2Facme%2F1` (code), `/explore/acme?open=1` (Google), `/sign-in?passkeys=manage` (code, lands on "Manage your saved passkeys.") and `/settings?section=privacy` (code) all land on their own exact path and search.

### Off mode (rollback)

- Signed-out `/premium?…&payment=pending…` → sign in → lands on `/explore` (the flag-off fallback), not `/premium`.
- `/ask?company=acme&jobUrl=…` and `/settings?section=privacy` still land on their own exact path and search at 1280 and 390.

### Captures (local; fictional data)

[`design/goal-ui/captures/one-tap-pay-signin-release/`](../../design/goal-ui/captures/one-tap-pay-signin-release/):

- `premium-pending-signed-out-{1280,390}.png` — signed-out pending page before sign-in.
- `signin-return-to-premium-{1280,390}.png` — the sign-in page opened from the pending payment.
- `premium-return-credited-code-{1280,390}.png`, `premium-return-credited-google-{1280,390}.png` — returned to the same `/premium?…` with the credited state.
- `premium-return-requires_review-code-{1280,390}.png`, `premium-return-error-code-390.png`, `premium-return-missing-code-390.png` — the other recovery states.
- `return-ask-code-390.png` — `/ask` return kept.
- `off/off-premium-falls-back-to-explore-390.png` — rollback state.

`proof.json` and `off/proof-off.json` record the journeys, `overflow: 0` and `axeViolations: []` at both widths.

## Focused tests

`pnpm exec vitest run server/configContract.test.ts client/src/pages/goal/sign-in/seekerReturnTo.test.ts client/src/pages/signIn.test.tsx client/src/pages/premiumGoal.test.tsx client/src/pages/GoalSignIn.test.tsx client/src/pages/goal/sign-in/postSignInCompletion.test.ts client/src/pages/goal/sign-in/firstSignInStep.test.tsx --maxWorkers=1` — **8 files, 159 tests passed**.

## Rollback and watch

- **Rollback:** set `VITE_ONE_TAP_PAY_SIGNIN: "false"` or remove the line from `.github/workflows/deploy-pages.yml` and redeploy Pages. `.env.example` stays empty; no server or Worker change is needed.
- **Live check after deploy:** on the exact deployed web SHA, signed-out `/premium?payment=pending…` still shows "Sign in to confirm your payment." and its sign-in button opens `/sign-in?returnTo=%2Fpremium…`; the built bundle carries `VITE_ONE_TAP_PAY_SIGNIN:"true"` and the sign-in page's Google redirect keeps the `/premium?…` return target.
- **24 h Sentry watch:** after the flip deploys, watch Sentry for sign-in and premium-return errors for 24 hours (monitoring only; no date gate, D-497).
