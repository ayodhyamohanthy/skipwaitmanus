# FINAL-dark-releases-client: release rows for built client features switched off (D-481, D-766)

Status: registered by the D-766 CEO review (focus: the D-481 final-version list) on main `336b9b0a8`, Dec 19 2026. Two built
client features have a done build row and a Vite build-time switch that is off, but no row and no open pull request to prove
and release them. Both earlier recounts (D-619, D-724) scanned only `*_ENABLED = false` code constants and the Worker's
`wrangler.jsonc`/`.env.example` strings, so flags set only in the Pages build env were missed. Each row below proves its
journey in the D-393 sandbox, then flips only its own `VITE_*` value in `.github/workflows/deploy-pages.yml`; removing the
line or setting it to `"false"` is the rollback. Neither row touches a price, money rule, login rule, identity, privacy,
legal text, schema, migration, dependency or API shape.

## 1. `SHARE-win-card-release` (Tier 1)

- **Build:** D-105 seeker win card (#375; row `D-105-win-card` done, landed with the flag off). `client/src/lib/shareFlags.ts:7`
  reads `SHARE_WIN_CARD = env.VITE_SHARE_WIN_CARD === "true"`; `client/src/components/thread/ShareWinCard.tsx:7` returns null
  while off; it is mounted on the seeker's accepted-ask conversation (`client/src/pages/ReferralConversation.tsx:132`); the
  copy is verbatim from `design/goal-ui/content.json` "shareWin" (pinned in `shared/shareWinCard.test.ts`).
- **Switch:** `VITE_SHARE_WIN_CARD=` is empty in `.env.example:385` and absent from the `.github/workflows/deploy-pages.yml`
  build env (`:88-104`, which sets every other live `VITE_*` switch, `VITE_SHARE_IMPACT_CARD: "true"` included). No queue
  row or open pull request names it.
- **Prove before the flip (D-393 sandbox as the seeker, 1280/390, fictional data):**
  - The card shows only on an accepted ask (not on a waiting, declined or closed request), and only while the flag is on.
  - The badge reads `Accepted` until the referrer has actually referred and `Referred` after; the card never says a referral
    is complete before it is.
  - Both copy buttons copy the exact card text (`winCardText`, `winCardLinkedIn` with `https://skipwait.me`); a blocked
    clipboard keeps the text selectable by hand.
  - The card never names the referrer and nothing posts itself (no request leaves the client).
  - 1280/390 captures in `docs/qa/share-win-card-release.md` and required CI on the exact head.
- **Flip:** set `VITE_SHARE_WIN_CARD: "true"` in `.github/workflows/deploy-pages.yml`'s build env (`.env.example` stays
  empty); verify live on an accepted sandbox ask and record the 24 h Sentry watch. Rollback: remove the line or set "false".

## 2. `AUTH-one-tap-pay-release` (Tier 1)

- **Build:** D-095 item 1, the one-tap pay sign-in return (row `D-095-one-tap` done, landed with the flag off).
  `client/src/lib/oneTap.ts:6` reads `ONE_TAP_PAY_SIGNIN = env.VITE_ONE_TAP_PAY_SIGNIN === "true"`;
  `client/src/pages/goal/sign-in/seekerReturnTo.ts:15-21` honours `/premium` as a sign-in return only with the flag on and
  sends the seeker to `/explore` otherwise; `client/src/pages/goal/premium/GoalPremium.tsx:71-72` sends a signed-out buyer on
  a pending payment to the in-app `/sign-in` with `returnTo: /premium${search}`.
- **Switch:** `VITE_ONE_TAP_PAY_SIGNIN=` is empty in `.env.example:372` and absent from the `.github/workflows/deploy-pages.yml`
  build env. No queue row or open pull request names it.
- **Prove before the flip (D-393 sandbox, 1280/390):**
  - A signed-out seeker sent to `/sign-in` from a pending `/premium` payment returns to the same `/premium?…` with the pack
    (role, plan and search) kept, after sign-in by code and by Google; signing in never starts a second purchase.
  - The payment-pending page still says "Sign in to confirm your payment", and once signed in shows the recovery state it
    showed before (credited, requires review, error, missing).
  - Every other sign-in return is unchanged: `/ask`, `/explore/:slug?open=1` and passkey management keep their own return, and
    a non-`/premium` page is untouched either way.
  - 1280/390 captures in `docs/qa/one-tap-pay-signin-release.md` and required CI on the exact head.
- **Flip:** set `VITE_ONE_TAP_PAY_SIGNIN: "true"` in `.github/workflows/deploy-pages.yml`'s build env (`.env.example` stays
  empty); verify the live return on a pending `/premium` payment and record the 24 h Sentry watch. Rollback: remove the line
  or set "false".

## 3. Checked and deliberately not registered

- `VITE_COMPANY_RESPONSE_SIGNAL` — `COMPANY_RESPONSE_SIGNAL_ENABLED` (D-104) is deliberately not registered (D-619); its
  client flag follows.
- `VITE_ASK_LEVEL_COST` — `ASK_LEVEL_COST` stays off with the D-132-audit work (the approved cost guard and land plan);
  the client flag follows.
- `VITE_GROUP_PLAN` — `GROUP-release` (owner, D-760).
- `VITE_PLAN_FAMILY_V2` — on unless set to "false" (no switch off).
- `VITE_BONUS_PAGES`, `VITE_BYOR_LINK`, `VITE_SHARE_IMPACT_CARD`, `VITE_COMPANY_CLAIM`, `VITE_COMPANY_TYPEAHEAD` — already
  `"true"` in the Pages build env (released).

## Status

- SHARE-win-card-release: done — 6d3805f8d — new-provider-19/deepseekv4.1-flash-1214 · f89d — 2026-12-19 — branch agent/queue/share-win-card-release. Flipped `VITE_SHARE_WIN_CARD: "true"` in the Pages build env (`.env.example` stays empty; rollback removes the line or sets `"false"`). Local D-393 sandbox proof at 1280/390 with the flag on (30 checks) and off (11 checks): accepted-only, `Accepted` until `Referred`, exact copy text, blocked clipboard stays selectable, never names the referrer, posts nothing; focused tests 12/12; proof in `docs/qa/share-win-card-release.md`. Canonical live check and the 24 h Sentry watch (monitoring, D-497) follow the deploy.
- AUTH-one-tap-pay-release: done — b73197e3f — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-20 — branch agent/queue/auth-one-tap-pay-release — `VITE_ONE_TAP_PAY_SIGNIN: "true"` in the `.github/workflows/deploy-pages.yml` build env (`.env.example` stays empty; rollback "false" or removed); red-first config pin + 8 focused files/159 tests pass; sandbox proof on isolated MySQL at 1280/390 (code and Google return to the same `/premium?…` with the pack kept, recovery states credited/requires_review/error/missing, other returns unchanged, off-mode falls back to `/explore`, axe clean, 0 overflow) and captures in [docs/qa/one-tap-pay-signin-release.md](../qa/one-tap-pay-signin-release.md); required CI, landing, live check and 24 h Sentry watch follow.

## Sources

- Main `336b9b0a8` (19 Dec 2026): `client/src/lib/shareFlags.ts:7`, `client/src/components/thread/ShareWinCard.tsx:7`,
  `client/src/pages/ReferralConversation.tsx:132`, `shared/shareWinCard.ts:1-40`, `client/src/lib/oneTap.ts:6`,
  `client/src/pages/goal/sign-in/seekerReturnTo.ts:15-21`, `client/src/pages/goal/premium/GoalPremium.tsx:71-72`,
  `.env.example:372,385`, `.github/workflows/deploy-pages.yml:88-104`, `docs/plans/D-095-one-tap.md`.
- D-105, D-095, D-097, D-393, D-481, D-619, D-724, D-641, D-434, D-085.
- AUTH-one-tap-pay-release: owns widened — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — added `server/configContract.test.ts` and `design/goal-ui/captures/one-tap-pay-signin-release/**` to owns: the release pin for the Pages build env belongs in the config contract test, and the packet acceptance requires 1280/390 captures in that folder; no runtime change.
