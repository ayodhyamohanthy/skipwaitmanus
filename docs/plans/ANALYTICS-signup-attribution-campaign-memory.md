# ANALYTICS-signup-attribution-campaign-memory: the landing campaign labels are never remembered without analytics consent, so campaign signups are attributed to none

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-signup-attribution-campaign-memory` / Tier 2 |
| Lane / branch | `analytics-signup-attribution-campaign-memory` / `agent/queue/analytics-signup-attribution-campaign-memory` |
| Depends on | none |
| Tracked issue | none open (D-1535; measured on main `928e9aa7f`, 28 Dec 2026) |
| Checked | main `928e9aa7f`, D-1245, D-715, D-1495, D-1483, D-1482, D-153 |

**Human:** A visitor arrives from a campaign link like `https://skipwait.me/?utm_campaign=launch&utm_source=linkedin`, leaves analytics consent at **Essential only** (or never answers), and signs in. The founder reads `/admin/flow-health` → **Signup attribution** to see which experiment and channel produced each new account, but the account is recorded under **none** — even though D-1245 built this capture, without a consent gate, precisely so that a declined-consent signup still carries its channel.

## Why

- `rememberCampaign` (`client/src/lib/journeyEvents.ts:24-40`) reads `readCampaign(window.location.search)`, merges with the remembered `skipwait:journey-campaign` `sessionStorage` entry (URL campaign wins; a bare URL keeps the remembered labels) and writes the closed `{ experiment, channel }` labels back. Its only caller is `journeyDimensions()` (`:46-54`), which is called by the tracking helpers (`trackLandingView` `:86-88`, `trackSignupStart` `:91-92`, `trackSignupComplete` `:100-101`, `trackFirstQualifiedAction` `:110-111`) and by `useSignupAttributionSync` after sign-in (`client/src/lib/useSignupAttributionSync.ts:24`).
- **Nothing calls it on the landing page without analytics consent.** `client/src/App.tsx:191` runs `trackLandingView(path)` only `if (isMixpanelActive())`. `isMixpanelActive()` (`client/src/lib/mixpanel.ts:41-43`) is `initialized && !optedOut`, and `initMixpanel()` runs only for consent `"all"` (`client/src/lib/cookieConsent.ts:44-48`); `"essential"` calls `optOutMixpanel()` and never tracks. `main.tsx` boot applies the stored choice, so with no choice or Essential only, `journeyDimensions()` never runs on the landing URL.
- **The root landing URL does not survive sign-in.** `openSignIn` (`client/src/_core/auth.tsx:99-105`; compat `signIn` at `:183`) passes `options?.returnTo ?? window.location.href` to `signInPagePath` (`shared/authReturnTo.ts:47-50`). `safeSignInReturnTo` (`:33-40`) drops a path rejected by `isNoSignInLandingPath` (`:26-31`), which treats `/` as `""` and also excludes `/pricing`; so for `/?utm_campaign=launch&utm_source=linkedin` the sign-in URL is bare `/sign-in` and the query is gone. Any client-side navigation before sign-in (search, job card, pricing) leaves the UTM query behind too.
- **The hook then posts `none/none`.** `useSignupAttributionSync` (`client/src/lib/useSignupAttributionSync.ts:19-35`) runs once after sign-in on the destination route (typically `/explore?q=…`), calls `journeyDimensions()`, and posts `{experiment, channel}` to `/api/account/signup-attribution`. With the UTM query gone and sessionStorage never written, `rememberCampaign` returns `NO_LABEL`/`NO_LABEL`; the server's `none` row is always present, so the misattribution is silent in the panel (`client/src/pages/goal/admin-ops/GoalSignupAttributionPanel.tsx`).
- **D-1245's own contract says this must not happen.** `client/src/lib/useSignupAttributionSync.ts:1-5`: "report the closed experiment/channel labels the landing URL named once per account per device, so the account carries the channel that produced it even when analytics consent was declined." The D-1245 packet says "no consent gate (server-side, closed labels only, independent of Mixpanel consent — the issue's acceptance)".
- **Tests never cover the landing-without-consent path.** `client/src/lib/useSignupAttributionSync.test.ts:50-52` seeds `sessionStorage` with `referral-guide`/`linkedin` directly; `journeyEvents.route.test.ts` tests only `normalizeRoute`; `client/src/lib/mixpanel.test.ts:171-181` sets the landing URL and calls `trackSignupComplete("code")` directly after `initMixpanel`.

**Measured, 28 Dec 2026, main `928e9aa7f`, tsx and temporary jsdom vitest probes on the real modules:**

- `signInPagePath("https://skipwait.me/?utm_campaign=launch&utm_source=linkedin", "https://skipwait.me")` → `/sign-in` (safe returnTo undefined); `/jobs?...` → `/sign-in?returnTo=%2Fjobs%3Futm_campaign%3Dlaunch%26utm_source%3Dlinkedin`; `/pricing?...` → `/sign-in`.
- `readCampaign("?utm_campaign=launch&utm_source=linkedin")` → `{ experiment: "launch", channel: "linkedin" }`; `readCampaign("?q=stripe")` → `{ experiment: "none", channel: "none" }`.
- Temporary jsdom probe on `journeyEvents.ts` (2/2, deleted after the run): landing at `/?utm_campaign=launch&utm_source=linkedin` then `replaceState` to `/explore?q=stripe` with no `journeyDimensions()` call on the landing URL → `{"source":"direct","device":"desktop","experiment":"none","channel":"none"}`, sessionStorage `{"experiment":"none","channel":"none"}`. Calling `journeyDimensions()` once while the landing URL still has the campaign, then the same navigation → `{"source":"direct","device":"desktop","experiment":"launch","channel":"linkedin"}` from sessionStorage.

**Not covered** (checked 28 Dec 2026, main `928e9aa7f`; `docs/plans/rows/` through 1700 and every open pull request's files, including #6304 and #6305): no row, packet, decision or open pull request names the campaign store's consent-only trigger. `GROWTH-signup-attribution` (D-1245, done `753f6dbb2`) built the capture, hook and panel; `D-715` built `readCampaign`/`rememberCampaign`; `MEASURE-distribution-channels-markets` (D-1252) reads totals; the funnel packets (`D-937`, `D-1482`, `D-1483`, `D-1495`, `D-1393`) cover server counters, not signup attribution.

## What to build (`owns`)

`client/src/lib/journeyEvents.ts`, `client/src/lib/journeyEvents.campaign.test.ts`, `client/src/App.tsx`, `client/src/App.campaignMemory.test.tsx`, this packet and its row file.

- **`client/src/lib/journeyEvents.ts`** — export `rememberJourneyCampaign(search?: string)` (the existing private `rememberCampaign`, with `search` defaulting to `window.location.search` when `window` exists and `""` otherwise), returning `{ experiment, channel }` and writing the closed labels to `sessionStorage` with the same URL-wins-over-remembered rule; `journeyDimensions()` keeps calling it and its return shape is unchanged.
- **`client/src/App.tsx`** — in `Router` (`:187-192`), read `useSearch()` beside `useLocation()` and call `rememberJourneyCampaign(search)` in the route effect on `[path, search]` unconditionally, beside the existing `if (isMixpanelActive()) trackLandingView(path)` (which stays consent-gated; nothing is sent to Mixpanel before consent). This runs on first mount at the landing URL with its campaign query even when consent is absent or Essential only, before the visitor navigates to `/sign-in`.
- **Red-first tests**:
  - `client/src/lib/journeyEvents.campaign.test.ts` (jsdom): `rememberJourneyCampaign("?utm_campaign=launch&utm_source=linkedin")` stores `{"experiment":"launch","channel":"linkedin"}` and `journeyDimensions()` returns those labels after `history.replaceState` to `/explore?q=stripe`; a bare search keeps the remembered labels; a later URL naming another experiment replaces them; an empty store with a bare search yields `none`/`none`; `rememberJourneyCampaign` is safe with no window (returns none/none without throwing).
  - `client/src/App.campaignMemory.test.tsx` (jsdom; auth mocked signed out like `client/src/App.toastKeyboard.test.tsx`, Mixpanel not initialised, consent storage cleared): render `<App />` at `/?utm_campaign=launch&utm_source=linkedin`, wait for `sessionStorage.getItem("skipwait:journey-campaign")` to parse to `{ experiment: "launch", channel: "linkedin" }` (fails before: the key is never written without consent); replace URL with `/explore?q=stripe` and dispatch `popstate`, then assert the stored labels are still launch/linkedin.
  - Existing `useSignupAttributionSync.test.ts`, `journeyEvents.route.test.ts`, `mixpanel.test.ts` and `App.toastKeyboard.test.tsx` stay green.

## 10/10 precheck (D-437)

- **Any seeker, any device:** a visitor landing from a campaign link to `/` or any page, who declines or ignores analytics consent, signs in, and the account receives the closed experiment/channel labels the landing URL named; a visitor whose URL named none still records `none`.
- **Truth (D-153):** the admin Signup attribution split stops reporting campaign signups under `none`; only normalized closed labels (`normalizeLabel`, max 40 chars) are stored, never a raw query string, referrer URL, email or id.
- **Consent stays honest:** no Mixpanel event, network request or replay cookie is created before consent; the change writes two closed local labels that already exist in `journeyEvents.ts` and that D-1245 explicitly declared not consent-gated; the Mixpanel call keeps its `isMixpanelActive()` gate.
- **Failure stays honest:** storage blocked (private mode) falls back to the URL labels as today; no new error path or network call.
- **No new cost or risk:** no schema, migration, route, API shape, switch, dependency or query change.

## Acceptance

- Red-first tests fail before (the App at a campaign URL writes no sessionStorage key without consent) and pass after; `pnpm vitest run client/src/lib/journeyEvents.campaign.test.ts client/src/App.campaignMemory.test.tsx client/src/lib/useSignupAttributionSync.test.ts client/src/lib/journeyEvents.route.test.ts client/src/lib/mixpanel.test.ts client/src/App.toastKeyboard.test.tsx`, `pnpm check`, `pnpm build`, design-token audit, deploy-trigger check and required CI green on the exact head (D-082).
- No change to `shared/journeyDimensions.ts`, `signInPagePath`/`safeSignInReturnTo`, cookie banner copy or choice storage, Mixpanel tracking, the server signup attribution store, its routes or the admin panel; no schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `928e9aa7f`: `client/src/lib/journeyEvents.ts:1-54,86-113` (`CAMPAIGN_KEY`, `rememberCampaign`, `journeyDimensions`, tracking helpers); `client/src/App.tsx:187-192` (`Router`, consent-gated `trackLandingView`); `client/src/lib/mixpanel.ts:36-43` (`initialized`, `isMixpanelActive`); `client/src/lib/cookieConsent.ts:39-50` (`applyAnalyticsConsent`, `trackLandingView` only on `"all"`); `client/src/_core/auth.tsx:99-105,183` (`openSignIn`, `signIn`); `shared/authReturnTo.ts:26-40,47-50` (`isNoSignInLandingPath`, `safeSignInReturnTo`, `signInPagePath`); `client/src/lib/useSignupAttributionSync.ts:1-35`; `client/src/pages/goal/admin-ops/GoalSignupAttributionPanel.tsx`; tests `client/src/lib/useSignupAttributionSync.test.ts:50-52`, `client/src/lib/journeyEvents.route.test.ts`, `client/src/lib/mixpanel.test.ts:171-181`.
- Packets and decisions: `docs/plans/GROWTH-signup-attribution.md` (D-1245); D-1245, D-715, D-018, D-054, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ANALYTICS-signup-attribution-campaign-memory: registered by CEO review (D-085, D-515 stand-in, money and funnel numbers focus) as D-1535 on `docs/ceo-review-signup-attribution-campaign-memory-20261228`; `todo`, no implementation yet.
