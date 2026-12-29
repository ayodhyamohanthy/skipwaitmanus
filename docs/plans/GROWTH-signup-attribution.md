# GROWTH-signup-attribution: store the journey campaign/channel on the account and split signups in admin

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P1.** [D-1245](../decisions/D-1245.md) · `agent/queue/growth-signup-attribution` · no dependencies. Implementation needs a separate assignment.

**Human:** A founder reading the Monday numbers can see how many accounts exist, but not which surface produced any of them — search, LinkedIn, X, Product Hunt or a directory — so no channel can be credited or cut on evidence. The labels the landing link already carries must reach the account and show up as a split, with the unattributed signups counted as `none` rather than hidden.

## Evidence (24 Dec 2026)

Issue [#4845](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4845) (23 Dec 2026): the 23 Dec measurement baseline read 53 accounts since 30 Aug and **no way to attribute a single one** to the surface that produced it.

The client half already ships (D-715):

- `shared/journeyDimensions.ts:21,68,84` — `NO_LABEL = "none"`, `normalizeLabel` (lowercase, ASCII, max 40 chars, anything else → `none`), `readCampaign` (`utm_campaign`/`exp` → experiment; `utm_source`/`ref`/`utm_medium` → channel).
- `client/src/lib/journeyEvents.ts:24,46,100` — `journeyDimensions()` reads the labels from `sessionStorage` (`skipwait:journey-campaign`) or the landing URL; `trackSignupComplete(method)` sends `signup_complete` with `{ ...journeyDimensions(), method }` to Mixpanel only (consent-gated, `trackMixpanel`).

What is missing:

- **The labels never reach the account.** They live in Mixpanel (consent-gated) and `sessionStorage`, not on the user record; anyone who declines analytics, and every admin read, sees nothing.
- **Nothing splits signups by source.** There is no report, in admin or elsewhere, of signups per experiment or channel.
- **No link has been tagged yet**, so even the Mixpanel events carry `experiment: none, channel: none`.

Code read main `d1a2bdb0f`:

- `drizzle/schema.ts:490-505` — `accountPreferences` carries `signupLanguage varchar(16)` (the D-093 write-once signup capture) and no attribution column.
- `server/accountPreferences.ts:96-108` — `POST /api/account/signup-language` is the existing signed-in, 204, never-an-oracle capture route.
- `server/accountLanguage.ts:40-41,84-98` — `recordSignupLanguage` writes once only inside the first 24 h (`SIGNUP_WINDOW_MS`) with a `COALESCE` upsert.
- `client/src/lib/useLanguageSync.ts:16,64` — posts once per account per device with a localStorage marker; `client/src/App.tsx:427` mounts `useLanguageSync()` in the app shell.
- `server/db.ts:1484` — `listUsersAdmin` returns the admin user list; `server/privateReferralRoutes.ts:2417` — `GET /api/admin/flow-health` is the admin-only aggregate read; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx` is the admin ops page.

No row or open PR covers it (board and 92 open PRs checked 24 Dec 2026): `ANALYTICS-mixpanel-consent`, `ANALYTICS-mixpanel-release`, `ANALYTICS-signup-complete-methods`, `D-054-activation-funnel` and `ADMIN-flow-health-funnel` cover the client sink, its release and the server funnel; none stores a signup's experiment/channel on the account or splits signups by channel.

## What to build (`owns`)

- **Migration** `drizzle/deploy/0190_signup_attribution.sql` (0188 was taken on main by `0188_job_source_last_failure.sql`, so the next free number is used): two guarded, nullable `varchar(40)` columns `signupExperiment` and `signupChannel` on `accountPreferences` (the existing write-once signup capture table, beside `signupLanguage`), additive and idempotent (information_schema + PREPARE, the 0065/0186 idiom), rollback drops the two columns; `drizzle/schema.ts` `accountPreferences` gains the two fields.
- **Shared contract** `shared/signupAttribution.ts`: `SIGNUP_ATTRIBUTION_LABEL_MAX = 40`, `SIGNUP_ATTRIBUTION_WINDOW_MS = 24 * 60 * 60 * 1000`, `signupAttributionInputSchema` (strict object `{ experiment?: string, channel?: string }`, each ≤ 200 chars before normalisation), `signupAttributionSplitSchema` (`{ from, to, total, experiments: [{ label, signups }], channels: [{ label, signups }] }`, the `none` row always present), reusing `normalizeLabel` and `NO_LABEL` from `shared/journeyDimensions.ts` (one definition of a label).
- **Server** `server/signupAttribution.ts`: `recordSignupAttribution(userId, input, now, gateway)` — normalise with `normalizeLabel`, absent → `none`, write once only inside the first 24 h of `users.createdAt` (same window and `COALESCE` upsert as `recordSignupLanguage`), never overwrite an existing value; `getSignupAttributionSplit({ from, to }, gateway)` — aggregate counts per experiment and per channel over `users.createdAt` in `[from, to)`, the `none` row included and never hidden, `total` equal to the signups in the period so the rows reconcile; injectable gateway for tests.
- **Routes**: `POST /api/account/signup-attribution` in `server/accountPreferences.ts` — signed-in only (401), body parsed with `signupAttributionInputSchema`, 204 always (never an oracle; malformed or oversized body → 204, the signup-language pattern); `GET /api/admin/signup-attribution?from=&to=` in `server/privateReferralRoutes.ts` — admin only (403 `"Administrator access is required"`), `from`/`to` as `YYYY-MM-DD` (default the last 30 days, `to` exclusive), `Cache-Control: private, no-store`, records one `admin.signup_attribution_viewed` activity event with no label text in the detail.
- **Client** `client/src/lib/useSignupAttributionSync.ts` mounted in `client/src/App.tsx` beside `useLanguageSync()`: when signed in, once per account per device (localStorage marker `sw:signup-attribution-sent:<userId>`), POST `{ experiment, channel }` from `journeyDimensions()` to `/api/account/signup-attribution`; fail-soft; no consent gate (server-side, closed labels only, independent of Mixpanel consent — the issue's acceptance).
- **Admin UI** `client/src/pages/goal/admin-ops/GoalSignupAttributionPanel.tsx` mounted in `GoalAdminFlowHealth.tsx`: signups per experiment and per channel for a date range, the `none` row never hidden, totals reconciling, loading/empty/error states, no person, email or raw query string; `adminOpsApi.ts` `loadSignupAttribution(getToken, range)` parsed with `signupAttributionSplitSchema`.
- **Added owns (found while building):** `shared/journeyDimensions.ts` — `normalizeLabel`'s `^-+|-+$` dash trim backtracks quadratically on a long dash run, which CodeQL flagged as a new high `js/polynomial-redos` once the capture route passed user input to it; replaced with a linear trim loop, same output, pinned in `shared/signupAttribution.test.ts`. `e2e/reasons-coach.e2e.ts` and `e2e/admin-ops-width.e2e.ts` — mock the new `POST /api/account/signup-attribution` beside the existing signup-language mock so the shell's new request is not unmocked.
- **Tests (red first)**: `server/signupAttribution.test.ts` (write-once, 24 h window, normalisation, absent → `none`, split totals reconcile, `none` row present, no raw query string stored), `server/accountPreferences.test.ts` (401 signed out, 204 malformed, admin 403/200), `client/src/lib/useSignupAttributionSync.test.ts` (posts once per account per device, sends the remembered labels, sends `none` when none, fail-soft), `client/src/pages/goal/admin-ops/GoalSignupAttributionPanel.test.tsx` (renders the split, `none` row, empty/error states), `shared/signupAttribution.test.ts`.
- **This packet**, **`docs/plans/tasks/1460-GROWTH-signup-attribution.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: the client Mixpanel sink, its consent gate, the four journey events and `ANALYTICS-signup-complete-methods` (done); the server-side activation funnel (`D-054-activation-funnel`, `ADMIN-flow-health-funnel`) and the flow-health baseline; any raw query string, referrer URL, user agent or free text stored on the account; any change to pricing, money, login, identity, privacy text, legal text, ranking order or public copy; backfill (attribution starts when it ships).

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** the hook is silent and fail-soft; a signup from a tagged link carries its experiment/channel to the account whether or not analytics consent was given; a signup with no labels records `none`.
- **Truth (D-153):** the split reports real counts from real rows only; the `none` row is never hidden and the rows sum to the total; no number is estimated or filled in.
- **Privacy and reliability:** only closed labels (lowercase ASCII, ≤ 40 chars) are stored — never the raw query string, referrer URL, user agent or any free text; the capture route never reveals whether an account has a value; the admin read is admin-only and no-store.
- **Failures stay honest:** a failed capture leaves the account unchanged and the next mount retries; a failed admin read shows the panel's error state, never an empty split that looks like zero.

## Acceptance

- Red-first `server/signupAttribution.test.ts`, `server/accountPreferences.test.ts`, `client/src/lib/useSignupAttributionSync.test.ts`, `client/src/pages/goal/admin-ops/GoalSignupAttributionPanel.test.tsx` and `shared/signupAttribution.test.ts` fail before the change and pass after; affected suites pass.
- A signup that lands from `?utm_campaign=X&utm_source=Y` shows `X`/`Y` on the account record and in the admin split; a signup with no labels shows `none` on both, and the `none` row appears in the total; a label with spaces, uppercase, emoji or over 40 chars is normalised or dropped, never stored raw; declining analytics does not lose the attribution; the sum of channels equals the signups in the period.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No new dependency, switch, environment key, price, money, login, identity, privacy-text, legal-text or ranking-order change.

## Sources

- Issue [#4845](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4845) (23 Dec 2026).
- `shared/journeyDimensions.ts:21,68,84`; `client/src/lib/journeyEvents.ts:24,46,100`; `drizzle/schema.ts:490-505`; `server/accountPreferences.ts:96-108`; `server/accountLanguage.ts:40-41,84-98`; `client/src/lib/useLanguageSync.ts:16,64`; `client/src/App.tsx:427`; `server/db.ts:1484`; `server/privateReferralRoutes.ts:2417`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`.
- D-1245, D-715, D-054, D-437, D-153, D-434, D-200, D-085.

## Status

- GROWTH-signup-attribution: done — 753f6dbb2 — DeepSeek V4.1 Flash · 44ff — 2026-12-25 — migration 0190, shared contract, write-once server store, capture/admin routes, client hook and admin panel built; red-first tests plus affected suites 51/51 pass, `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and decision-id-check pass locally, CI green on the exact head; live readback pending deploy.
