# ANALYTICS-funnel-visit: the D-054 registration funnel has no measured visit step

| Field | Value |
|---|---|
| Task / tier | `ANALYTICS-funnel-visit` / Tier 2 |
| Lane / branch | `analytics-funnel-visit` / `agent/queue/analytics-funnel-visit` |
| Packet | `docs/plans/ANALYTICS-funnel-visit.md` |
| Checked | main `bee08b7d4` (reviewed `bfe9cafa9`), D-937 |
| Depends on | none |

## Why

The D-054 activation funnel is built: `shared/activationFunnel.ts` is the strict aggregate contract and
pure builder, `getReferralFlowHealth` in `server/db.ts` returns the additive `activationFunnel` block,
`/api/admin/flow-health` passes it through the existing admin gate with `private, no-store`, and the goal
admin panel renders the steps. Its own row still marks `visit` and `ask_drafted` not measured, and the
panel says so (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:90`). The base row is built and
its live admin readback remains pending.

The owner's 19 Dec 2026 addition in `docs/plans/D-054-activation-funnel.md` ("Addition ... the visit step,
measured server-side") asks for the registration funnel by source and device, with a server-side
`funnelDaily` counter on valid job-link previews. It is unbuilt on reviewed main `bfe9cafa9` and still unbuilt on current main `bee08b7d4`:

- `drizzle/deploy/0176_funnel_daily.sql`, `shared/funnelSteps.ts` and `server/funnelCounter.ts` do not
  exist, and no production code references `funnelDaily`, `funnelCounter` or `landing_link_valid`.
- The base row is the only row for this funnel; there is no row for the addition. `ANALYTICS-mixpanel-release`
  is the client sink, not the visit counter. The 982 remote refs checked 21 Dec 2026 hold no
  funnel build: the only commit mentioning `funnelDaily` or `funnelCounter` is the docs-only
  19 Dec spec addition `cbdd4a346`; no ref has an `ANALYTICS-funnel-visit` row or commit, and
  none holds D-937. The D-936 review (DRIVE-referrer-gate and REFER-setup-gate), merged on main `bee08b7d4`, adds those rows, not this funnel. Current main `bee08b7d4` (the D-923, D-934, D-935 and D-936 reviews; the D-933 task and AGENT-ACT-developer-apps merged) still lacks the funnel.
- The D-715 Mixpanel path is built and in the live bundle `/assets/index-Dsap5EvE.js` (it contains
  `landing_view`, `signup_start`, `signup_complete` and `first_qualified_action`), but it is dark: the
  bundle's token functions `e2` and `s2` return `"".trim()`, and repository variable
  `VITE_MIXPANEL_TOKEN` is absent (repository variables listing, 21 Dec 2026).
  `docs/plans/ANALYTICS-mixpanel-release.md` still records the owner token and the live arrival proof as
  unverified. No client journey event can reach the owner's project.

With neither a server visit count nor a configured client sink, the top of the registration funnel is
collected nowhere. The server-side visit is the consent-independent complement to D-715; it works with
the token unset and does not replace the consent-gated client journey once the owner configures it.

The money check in this review found no new agent-buildable money leak. The board's money rows
(`BILLING-checkout-host`, `AGENT-PAY-release`, `REASONS-coach-release`, `GROUP-release` and
`D-057-referrer-continuity.release`) remain owner-held or wait on live proof, and D-065's live ₹99 UPI
buy-and-refund remains unverified; agents never make real payments. No second money row is registered.
The D-018 production baseline reading is separately pending on owner access; this row supplies the visit
step but does not claim that baseline has been read.

The addition needs three drafting corrections before an agent builds it:

1. **Stale route and migration, and a duplicate classifier.** The real preview handler is
   `server/jobLinkPreviewRoutes.ts:94` (`POST /api/job-link/preview`), not `server/jobCatalogRoutes.ts`.
   Migration `0175_ask_reconfirm_email_outbox.sql` is taken, so use the next free number (0176 at review).
   `shared/journeyDimensions.ts` already exports the closed source/device sets, `classifySource`,
   `classifyDevice` and `isBotUserAgent` and is tested in `shared/journeyDimensions.test.ts`; reuse it
   instead of adding `shared/funnelSteps.ts`.
2. **The source cannot come from the preview request's `Referer`.** That header is the skipwait page (or
   empty), not the acquisition referrer: `classifySource` on it would label browser previews `internal`
   or `direct`, never `search`, `social` or `referral`. The client already computes the acquisition
   source from `document.referrer` and `window.location.host`; it must send the closed `source` label.
   The server must validate labels, not infer them from the API `Referer`.
3. **The visit is a valid-preview proxy, not a page view.** A static Pages landing that never previews a
   job link is not counted. The panel must say "valid job-link preview", not "visited the site". The
   client sends a closed step label too: `landing_link_valid` from the start/landing caller and
   `ask_link_valid` from the ask caller. `ask_link_valid` must not mark `ask_drafted` measured; that step
   has no server event and stays not measured. Missing or invalid labels are not counted rather than
   guessed.

The two current preview callers are `client/src/pages/goal/start/GoalStart.tsx` (start/landing) and
`client/src/pages/explore/jobLinkPrefill.ts` (ask composer). Existing client tests that assert the exact
preview request body must be updated.

## What to build (`owns`)

- **Migration** `drizzle/deploy/0176_funnel_daily.sql` at registration (verify the next free number at
  claim): `funnelDaily(day date, step text, source text, device text, count integer, primary key (day,
  step, source, device))`. Counts only: no person, session, cookie, IP or raw user agent. Use the closed
  step set (`landing_link_valid`, `ask_link_valid`) and the existing `JOURNEY_SOURCES`/`JOURNEY_DEVICES`
  sets. Put the counter step set in `shared/activationFunnel.ts` (or another shared module) so client and
  server use one list; do not create `shared/funnelSteps.ts`. No experiment/channel columns in this row;
  those labels remain the D-715 client sink's job. Store the UTC day and read the same `windowDays` as the
  base funnel.
- **Client labels:** in `client/src/pages/explore/jobLinkPrefill.ts` and
  `client/src/pages/goal/start/GoalStart.tsx`, add the closed `source` (from
  `classifySource(document.referrer, window.location.host)`) and `step` labels to the existing preview
  request body. `GoalStart` sends `landing_link_valid`; `jobLinkPrefill` sends `ask_link_valid`. Send no
  raw referrer, no raw user agent and no identifier. Guard for a test/SSR environment with no `document`.
  The preview response schema and the public preview shape stay unchanged. Update existing preview-body
  assertions and add tests that the labels follow the referrer class (search/social/direct/internal) and
  that no raw referrer is sent.
- **Counter and hook:** add `server/funnelCounter.ts` with
  `incrementFunnelStep(step, source, device)` — one
  `INSERT ... ON CONFLICT (day, step, source, device) DO UPDATE SET count = funnelDaily.count + 1`, best
  effort, logging and swallowing its own failure. In `server/jobLinkPreviewRoutes.ts:94`, after the URL
  is valid and the route will answer with a preview, validate the request's closed `source` and `step`
  labels, derive the device from the `User-Agent` with `classifyDevice`, drop an obvious
  `isBotUserAgent` request, and fire the increment without awaiting it ahead of the response. Count one
  valid preview request, not one unique link. Do not count a 400, 413, 429 or other refusal; do not
  infer source or step from `req.headers.referer`. Missing or invalid labels and bot requests do not
  increment. The preview response is unchanged.
- **Admin read and panel:** extend `shared/activationFunnel.ts` with additive optional visit counts by
  source and device; mark `visit` measured, with the total count and a label that says valid job-link
  previews; keep `ask_drafted` not measured and do not map `ask_link_valid` to it. Extend the builder
  input and `getReferralFlowHealth` in `server/db.ts` to read the `funnelDaily` rows for the same 30-day
  window; keep `/api/admin/flow-health` admin-gated with `private, no-store`; counts only, no identifier.
  Older API answers and old clients must still parse the optional block. In
  `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, show the visit step's total and the
  source/device breakdown, the window and the honest limits; update both client schemas
  (`adminOpsApi.ts`, `client/src/components/admin/adminApi.ts`). When the counts are absent (older API or
  no read), keep the not-measured label rather than inventing zero.
- **Tests, red first:** counter failure does not fail the preview; a valid preview with labels increments
  once; an invalid link, a missing/invalid label, a bot UA and a 413/429 do not increment; the admin gate
  and the response schema assert no identifier; the builder/panel show the visit total and breakdown and
  keep `ask_drafted` not measured; an older payload still parses; existing activation-funnel tests stay
  green. Reuse `shared/journeyDimensions.test.ts` for the classifier instead of duplicating its cases.
- **Docs:** this packet's Status and evidence, the pointer in
  `docs/plans/D-054-activation-funnel.md`'s addition, the task file and `docs/plans/assignments.json`.
  Do not reopen the base `D-054-activation-funnel` row.

No new client SDK, environment key, dependency, provider, price, money, login, identity, privacy, legal or
ranking-order change; no change to the consent-gated D-715 Mixpanel path or the owner's token. The
migration is additive and the preview response is unchanged. Rollback: drop `funnelDaily`, the counter
call and the visit breakdown; the panel falls back to the not-measured label. If a notice line is wanted
for the closed-label aggregate, that wording remains the owner's (D-054 addition).

## Honest limits (state them in the panel)

- The counter counts valid job-link preview calls that reach the server, not people: one person pasting
  three links counts three times; a cached preview answer may not reach the server; a landing page view
  that never previews a link is not counted. It starts with the new client.
- Source is a browser-computed closed label; in-app and privacy-stripped browsers send no referrer and
  land in `direct` or `unknown`; `direct` must never be labelled "typed the URL". A missing or invalid
  label is not counted, and a malicious client can spoof the labels. These are a useful product signal,
  not audited analytics.
- Device comes from the request's `User-Agent`; an absent or unrecognised agent is `unknown`; obvious
  crawlers are dropped by UA.
- The D-715 Mixpanel token is still an owner step; once set, the client `landing_view` funnel can be
  compared with this lower-bound server count. This row works with the token unset.
- The D-018 production baseline reading and D-065 live payment proof remain separately pending; this row
  does not claim either.

## 10/10 precheck (D-437)

- **Any admin on desktop or phone:** the flow-health panel shows the visit step with its total and
  source/device breakdown, the 30-day window and the limits; counts only, no person or address.
- **Truth:** no source is inferred from the API `Referer`; no page-view claim; `ask_drafted` stays not
  measured; missing labels and bots are not counted; zero and absent states are distinct.
- **Keyboard and screen reader:** the existing goal table and primitives; the breakdown has a text
  caption and labelled rows; one h1; no horizontal overflow at 390.
- **Failure stays honest:** a counter failure never fails the preview; a missing table/read falls back to
  not measured rather than zero; an older API still shows the old label.
- **No new cost or risk:** one additive table and one best-effort write per valid preview; no cookie, SDK,
  environment key or identifier; no owner token.

## Acceptance

- Red-first tests; affected server and client suites pass; `pnpm check`, design-token audit, migration
  lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- Local synthetic flow-health captures at 1280 and 390 show the visit row, the source/device breakdown,
  the limits and no horizontal overflow; no identifier field is present.
- The implementation PR records the D-442 gauge, D-454 human principle and D-443 agent-readiness score
  for the admin panel.
- No new client SDK, environment key, dependency, provider, price, money, login, identity, privacy, legal
  or ranking-order change; no change to Mixpanel or its consent path.
- After deploy, an admin readback at `/admin/flow-health` shows the visit row and limits. The live admin
  readback remains pending because agents have no production admin credential; the D-054 base live
  readback and the D-018 production baseline stay separately pending.

## Sources

- D-054 addition 19 Dec 2026: `docs/plans/D-054-activation-funnel.md` (`## Addition ...`); D-054 base
  row Status.
- Code read 21 Dec 2026 (reviewed main `bfe9cafa9`; current main `bee08b7d4`): `drizzle/deploy` (0175 taken; 0176 free);
  `shared/activationFunnel.ts:1-4,8-17,101,195-213`; `server/jobLinkPreviewRoutes.ts:94`;
  `shared/journeyDimensions.ts:1-80`; `client/src/lib/journeyEvents.ts:1-70`;
  `client/src/pages/explore/jobLinkPrefill.ts:127`;
  `client/src/pages/goal/start/GoalStart.tsx:77`; `server/db.ts:4689`;
  `server/privateReferralRoutes.ts:2350`;
  `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:86-105`.
- Live 21 Dec 2026: `GET https://skipwait.me/` loads `/assets/index-Dsap5EvE.js` (1,146,074 bytes); the
  bundle contains `landing_view` and the empty-token functions `e2`/`s2`; `gh variable list` has no
  `VITE_MIXPANEL_TOKEN`; live API `/api/health/live` commit
  `d218554fa089599a925f633d4703ebc7386cd1ac`; `docs/plans/ANALYTICS-mixpanel-release.md` Status.
- Board/register 21 Dec 2026: no row or open pull request for the addition; `D-054-activation-funnel`
  base row; `ANALYTICS-mixpanel-release`; 982 remote refs scanned, no funnel build (the only
  commit mentioning `funnelDaily`/`funnelCounter` is the docs-only 19 Dec spec addition
  `cbdd4a346`), no `ANALYTICS-funnel-visit` row or commit and no D-937; the D-936 review on main adds DRIVE-referrer-gate and REFER-setup-gate, not this funnel.
- D-054, D-018, D-715, D-204 (3), D-087, D-393 (a), D-086, D-153, D-509, D-437, D-528, D-200, D-085.
- Money check 21 Dec 2026: board owner-held rows `BILLING-checkout-host`, `AGENT-PAY-release`,
  `REASONS-coach-release`, `GROUP-release`, `D-057-referrer-continuity.release`; D-065 live ₹99 UPI
  buy-and-refund unverified; no new agent-buildable money leak found; agents never make real payments.

## Status

- ANALYTICS-funnel-visit: done — a1764129e — new-provider-19/deepseekv4.1-flash-1214 · 47d5 — 2026-12-21 — branch agent/queue/analytics-funnel-visit — migration `0176_funnel_daily.sql` (`funnelDaily(day, step, source, device, count)`, closed-label CHECKs, counts only, no identifier); `shared/activationFunnel.ts` `FUNNEL_COUNTER_STEPS` + additive `visitCounts` (visit measured as "Valid job-link previews" with total and source/device breakdown; `ask_drafted` stays not measured; absent/null keeps visit not measured); `server/funnelCounter.ts` best-effort upsert (UTC day in JS, validates closed labels, logs and swallows failure); `server/jobLinkPreviewRoutes.ts` validates the request's closed `source`/`step` labels, drops bot UAs, derives device from the User-Agent and fires the increment without awaiting (Referer never read; response unchanged); `server/db.ts` reads `funnelDaily` for the same 30-day window (missing table/read → null, never zero); `client/src/pages/explore/jobLinkPrefill.ts` and `client/src/pages/goal/start/GoalStart.tsx` send the closed `source` from `classifySource(document.referrer, window.location.host)` and `ask_link_valid`/`landing_link_valid` (no raw referrer); `GoalAdminFlowHealth.tsx` shows the visit row, total, source/device breakdown, window and honest limits; both client schemas accept the optional block. Red-first tests: `shared/activationFunnel.test.ts` (20), `server/funnelCounter.test.ts` (5), `server/jobLinkPreview.test.ts` (33), `jobLinkPrefill.test.tsx` (26), `startGoal.test.tsx` (11), `flowHealth.goal.test.tsx` (42), `ask.startHandoff.test.tsx` (12), `goalStart.prefill.test.tsx`. `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; full vitest 28,210 passed with the 3 known macOS script-harness failures and 3 parallel-load flakes (`search`, `seekerAgentRequests`, `locationFiltering`) that pass in isolation; required CI on the exact head and the live admin readback remain pending (agents have no production admin credential).
