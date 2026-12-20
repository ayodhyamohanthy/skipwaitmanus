# D-054-activation-funnel: aggregate server-side activation funnel in the D-018 admin panel (D-054)

| Field | Value |
|---|---|
| Task / tier | `D-054-activation-funnel` / Tier 2 |
| Lane / branch | `d054-activation-funnel` / `agent/queue/d054-activation-funnel` |
| Depends on | none |
| Tracked issue | #102 (open; labels `growth`, `P1`) |
| Checked | main `57d81b78b`, D-599 |

## Why

D-054 (Oct 18) is still `todo` in the register: "count the funnel on the server in the D-018 admin
panel, aggregate only: visit → sign-in → ask drafted → ask sent → seen by a verified referrer →
accepted → referred." D-204 (3) superseded the tool choice: Mixpanel fed server-side from the
activity log only; no new client tracking SDK until consent is designed (D-087). The D-018
server-side counts stand.

Code facts on `57d81b78b`:

- `GET /api/admin/flow-health` (`server/privateReferralRoutes.ts:2338`) returns `health` from
  `getReferralFlowHealth` (`server/db.ts:4515`): funnel `{requestsCreated, requestsClaimed,
  decisionsRecorded, waitingForCoverage}`, `coverageGaps`, `instrumentation` and `signInCodes`.
- The panel (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:68-101`) shows those plus the
  D-018 baseline (`GoalFlowBaselinePanel.tsx`) and revenue. It does not show the D-054 activation
  funnel steps: sign-in, request sent, seen by a verified referrer, accepted, referred.
- Existing server-side facts that can feed the funnel without new tracking or schema: auth events
  in `operationalActivityLogs` (`server/authEvents.ts` `AUTH_ACTIONS`; `server/signInCodeFunnel.ts`
  already counts the code step), `referralRequests` (`createdAt`, `coverageVisibleAt`, `status`,
  `jobSeekerId`; sandbox excluded per D-393), and `referralTransitionEvents` (`approve`; `progress`
  to `intro_made`; `seeker_confirmed_referred`; the baseline already defines "referred" at
  `server/flowBaseline.ts:125-149`).
- "Visit" and "ask drafted" have no server-side event today (the landing is static on Pages; the
  composer draft is client-only). The funnel must label them not measured server-side rather than
  invent numbers (D-086, D-087, D-153). Web analytics (Umami/Cloudflare) is the owner-provisioned
  step for visits (D-054, D-204 (3)).
- No queue row or open PR covers D-054 or issue #102.

## What to build (`owns`)

- **`shared/activationFunnel.ts`** (new): strict Zod contract for the aggregate funnel (window days,
  steps with counts and conversion shares, measured/unmeasured flags, generatedAt; no identities,
  emails, request text or per-person rows). Pure builder `buildActivationFunnel` from aggregate
  inputs, testable without a database.
- **`server/db.ts`**: extend `getReferralFlowHealth` (or add `getActivationFunnel` called beside it)
  to read the existing rows/events for the window (default 30 days, matching the sign-in code
  funnel): distinct people signed in (successful auth events; `actorUserId` or `emailKey`/
  `maskedEmail`, anonymous events never merged), requests sent (`referralRequests` created, sandbox
  excluded), seen by a verified referrer (`coverageVisibleAt` not null), accepted (status
  `approved`/`intro_made`/`interview`/`offer` or an `approve` transition), referred (`intro_made`
  via `progress` or `seeker_confirmed_referred`, the same definition as the baseline). Counts only;
  no new table, no migration, no query that returns personal data.
- **`server/privateReferralRoutes.ts`**: pass the new block through `/api/admin/flow-health`
  (admin-gated, `private, no-store`); keep the existing response fields unchanged (additive).
- **`client/src/pages/goal/admin-ops/adminOpsApi.ts`** and **`client/src/components/admin/adminApi.ts`**:
  extend the Zod response schema with the additive funnel block (optional so an older API answer
  still parses, like `signInCodes`).
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`**: render the activation funnel panel
  in goal UI (steps with counts and conversion %, honest "not measured server-side" for visit and
  ask drafted, window label, loading/error/empty states; no invented numbers).
- **Tests**: `shared/activationFunnel.test.ts` (pure builder: empty, counts, sandbox exclusion,
  unmeasured steps, conversion shares), the flow-health route test (admin gate, additive shape, no
  personal fields), `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` (panel renders
  counts, honest unmeasured steps, error state).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy, legal, copy or API-shape change (additive field only). No new
client tracking SDK (D-204 (3), D-087); no third-party dependency; no owner action required.

## 10/10 precheck (D-437)

- **Any admin:** the funnel shows the server-measured steps with counts and shares, and says plainly
  which steps are not measured server-side; loading, error and empty states are explicit.
- **Truth:** every number comes from real rows/events; sandbox excluded; no invented visit or draft
  counts; the referred definition matches the baseline.
- **Privacy:** aggregate counts only; no person, email, request text or per-person row in the
  response or panel; admin-gated, `private, no-store`.
- **No new cost or risk:** existing tables and events only; bounded window; no migration, no
  third-party service.
- **Failure stays honest:** a failed read shows the error state, never zeros.

## Acceptance

- Red-first tests fail before the builder/route/panel change and pass after; existing flow-health,
  baseline and admin-ops suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; live admin readback (signed-in admin) shows the additive
  funnel block with counts only; captures at 1280/390 of the panel.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy
  or legal-text change.

## Sources

- `server/db.ts:4515`; `server/privateReferralRoutes.ts:2338`;
  `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:68-101`;
  `client/src/pages/goal/admin-ops/adminOpsApi.ts`; `client/src/components/admin/adminApi.ts`;
  `server/authEvents.ts`; `server/signInCodeFunnel.ts`; `server/flowBaseline.ts:125-149`;
  `drizzle/schema.ts` (`referralRequests`, `operationalActivityLogs`, `referralTransitionEvents`).
- Issue #102; D-054, D-204 (3), D-018, D-087, D-393, D-086, D-153, D-085.

## Status

- D-054-activation-funnel: built — DeepSeek V4.1 Flash 1214 · 6286 — 2026-12-19 — branch agent/queue/d054-activation-funnel; `shared/activationFunnel.ts` strict Zod contract + pure builder (visit/ask drafted marked not measured server-side; sign-in, request sent, seen by a verified referrer, accepted, referred counted from existing rows/events in a 30-day window, sandbox excluded per D-393, referred uses the baseline's intro_made definition), `getReferralFlowHealth` reads the existing rows/events and returns the additive `activationFunnel` block, `/api/admin/flow-health` passes it through admin-gated with `private, no-store`, goal panel + both client schemas updated (optional so older API answers parse); 8 shared/route tests and 40 focused tests pass, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` clean; full vitest 24,109 passed with the 3 known macOS script-harness failures and 3 parallel flakes passing alone; local synthetic 1280/390 captures of the panel show the steps, counts, conversion shares and not-measured rows with 0 horizontal overflow, 1 next-step block and 1 primary commit; required CI and live admin readback pending.

## Addition (19 Dec, owner brief): the visit step, measured server-side

The row above labels `visit` not measured server-side and leaves it to owner-provisioned web analytics. The owner's
19 Dec engineering brief asks for the registration funnel by source and device, and the live site has no analytics
at all: `GET https://skipwait.me/` serves no `%VITE_` placeholder and loads exactly one script, the app bundle, and
that bundle contains no Mixpanel, PostHog or Umami (Clarity is present, consent-gated). A third-party SDK is ruled
out by D-204 (3) and D-087. So the visit step gets the same treatment as every other step: counts from our own
server, aggregate only, no cookie, no SDK, no identifier.

This addition was folded in from the `FUNNEL-landing-intent` row, which is deleted; it is one funnel, not two.

### What to build (owns, additive to the row above)

- **`drizzle/deploy/0175_funnel_daily.sql`**: `funnelDaily(day date, step text, source text, device text, count
  integer, primary key (day, step, source, device))`. Counts only. No person, session, cookie, IP or raw user agent.
- **`shared/funnelSteps.ts`**: the closed step set (`landing_link_valid`, `ask_link_valid`), the closed source set
  (`direct`, `search`, `social`, `referral`, `internal`, `unknown`) and device set (`desktop`, `mobile`, `tablet`,
  `unknown`), with pure `classifySource(referrerHeader, host)` and `classifyDevice(userAgent)`.
- **`server/funnelCounter.ts`**: `incrementFunnelStep(step, source, device)` — one
  `INSERT ... ON CONFLICT (day, step, source, device) DO UPDATE SET count = funnelDaily.count + 1`, best effort,
  logging and swallowing its own failure so a counter can never fail a page request.
- **`server/jobCatalogRoutes.ts`** (`POST /api/job-link/preview`): on a valid link, fire the increment without
  awaiting it ahead of the response.
- **Admin read**: extend the additive `activationFunnel` block with the visit row by source and device (admin-gated,
  `private, no-store`, counts only), and let the panel show the visit step's counts instead of the not-measured label.
- **Tests**, red first: classifier cases (each host class, empty headers, bot UA dropped), counter failure does not
  fail the preview route, valid link increments once and an invalid one does not, admin gate, and a response-schema
  test asserting no identifier field.

### Classification rules (written down so two agents do not classify differently)

- Source: same host as the request → `internal`; empty → `direct`; google, bing, duckduckgo, yahoo, baidu, brave,
  ecosia, perplexity → `search`; linkedin, x/twitter, reddit, facebook, instagram, youtube, whatsapp, telegram,
  discord, news.ycombinator → `social`; any other external host → `referral`; unparseable → `unknown`.
- Device: iPad/Tablet or Android without Mobile → `tablet`; Mobile/iPhone/Android → `mobile`; else `desktop`;
  empty → `unknown`.
- Obvious crawler user agents (bot, crawl, spider, headless, preview, facebookexternalhit) are dropped before
  counting, not stored.

### First qualified action, defined here so it is not re-litigated

The first request sent that reaches a verified employee. In data terms: the earliest `referralRequests` row per
seeker whose `coverageVisibleAt` is set and whose request reached a referrer verified at that company, sandbox
excluded (D-393). That is the same moment as the row's "seen by a verified referrer" step; the funnel headline is
visit → first qualified action.

### Honest limits (state them in the panel, do not paper over them)

- In-app browsers and privacy-stripped browsers send no referrer, so a large share lands in `direct`/`unknown`;
  `direct` must never be labelled "typed the URL".
- The counter counts valid-link reads, not people: one person pasting three links counts three times.
- Nothing counts a visit that never touches the server — the landing is static on Pages — which is why the counter
  sits on the preview call rather than on page load. A true visit count still needs the owner's web analytics.

### Cost, rollback, unknowns

One migration and roughly 200 lines with tests; no dependency, no third-party service, no env key, no owner action,
no privacy-text change for aggregate counting (a cookie-notice line, if he wants one, is his wording to approve).
Rollback: drop `funnelDaily` and revert the increment call; the admin block falls back to today's not-measured label.
Unknowns: the real referrer-missing share, and bot volume below the obvious-UA filter.

- 19 Dec: visit-step addition recorded from the owner's brief; folded in from the deleted `FUNNEL-landing-intent` row.
- 21 Dec 2026: registered as `ANALYTICS-funnel-visit` (D-937; packet `docs/plans/ANALYTICS-funnel-visit.md`, task `docs/plans/tasks/1291-ANALYTICS-funnel-visit.json`). Corrections to the text above: the preview route is `server/jobLinkPreviewRoutes.ts:94`, not `server/jobCatalogRoutes.ts`; `0175` is taken, so use the next free migration (`0176_funnel_daily.sql` at review); reuse `shared/journeyDimensions.ts` (source/device sets, `classifySource`, `classifyDevice`, `isBotUserAgent`) and do not add `shared/funnelSteps.ts`; the source cannot be read from the preview request's `Referer` (it is the skipwait page or empty), so the client sends the closed `source` and `landing_link_valid`/`ask_link_valid` step labels, the server validates them and derives device from the user agent, and missing/invalid labels and bots do not count; the visit is a valid job-link preview, not a page view, and `ask_link_valid` must not mark `ask_drafted` measured; the D-715 Mixpanel client sink is separate and its token is still an owner step (live bundle token empty, repository variable absent, 21 Dec 2026).
- 21 Dec 2026: built by `ANALYTICS-funnel-visit` (branch `agent/queue/analytics-funnel-visit`): `drizzle/deploy/0176_funnel_daily.sql`, `server/funnelCounter.ts`, the closed-label validation and best-effort increment in `server/jobLinkPreviewRoutes.ts`, the two client preview callers, the admin-gated visit breakdown in `server/db.ts` and the panel's visit row, source/device breakdown and honest limits; evidence in `docs/plans/ANALYTICS-funnel-visit.md` Status.
