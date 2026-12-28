# ANALYTICS-preview-visit-step: the public preview route accepts any funnel counter step, not only the two visit labels

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1482.md) · `agent/queue/analytics-preview-visit-step` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder reads the activation funnel's drawer counters on `/admin/flow-health` to see searches, drawer opens and saved drafts. The public job-link preview route uses the same closed counter vocabulary as the drawer step route, so an anonymous caller can post a valid job URL with `step: "ask_drawer_opened"` (or `search_executed` / `ask_drafted_from_search`) and add rows to those counters for the day, with any closed source label. The numbers claim first-party activity they did not measure (D-153).

## Evidence (28 Dec 2026; main `cc15f27a9`; code read; vitest probe)

- **The check uses the whole step list.** `recordPreviewVisit` (`server/jobLinkPreviewRoutes.ts:36-46`) returns early only when `!isJourneySource(source) || !isFunnelCounterStep(step)` (`:41`). `isFunnelCounterStep` (`server/funnelCounter.ts:14-16`) accepts every label in `FUNNEL_COUNTER_STEPS` (`shared/activationFunnel.ts:16-24`): the two visit labels plus `search_executed`, `ask_drawer_opened`, `ask_drafted_from_search` (added 27 Dec 2026 by commit `d92e59e64`, FUNNEL-drawer-open). The route calls `recordPreviewVisit(req, deps)` at `server/jobLinkPreviewRoutes.ts:218` on every valid preview.
- **The route is public and cheap to call.** `POST /api/job-link/preview` (`:126`) serves the signed-out landing and ask pages; its guards are an 8 KB body limit, a 12-per-minute per-IP window (`:128-133`) and a syntactically valid URL (`:138`). `source` is a caller-supplied closed label; `device` is derived from the User-Agent. Each counted request calls `incrementFunnelStep` (`server/funnelCounter.ts:35-60`), which upserts a `funnelDaily` row for that day/step/source/device.
- **The visit set is only two labels.** `VISIT_COUNTER_STEPS = ["landing_link_valid", "ask_link_valid"]` (`shared/activationFunnel.ts:26-30`); its comment: "the drawer steps are rows in the same table but they are not visits, so the visit total and its source/device breakdown keep reading only these two labels." The visit total and its source/device split are therefore unaffected; the drawer rows are not.
- **The sibling route already restricts itself.** `POST /api/funnel/step` accepts only `CLIENT_COUNTER_STEPS = ["ask_drawer_opened", "ask_drafted_from_search"]` (`server/funnelStepRoutes.ts:33,38`, route `:112`), and its comment says the two link-preview steps "keep their own path and are deliberately not accepted here: they carry a different meaning and their own guard" (`:27-31`). The preview route has no symmetric restriction.
- **Probe** (28 Dec 2026, main `cc15f27a9`, temporary vitest on an express app with `registerJobLinkPreviewRoutes` and a recording `recordFunnelVisit`, 1/1, deleted after the run): posting `{ url: "https://careers.acme.com/jobs/1", source: "search", step }` for each of `landing_link_valid`, `ask_link_valid`, `search_executed`, `ask_drawer_opened`, `ask_drafted_from_search` answered 200 each and `recordFunnelVisit` was called for all five: `RECORDED ["landing_link_valid","ask_link_valid","search_executed","ask_drawer_opened","ask_drafted_from_search"]`.
- **What the rows feed.** `readFunnelDailyRows` (`server/db.ts`) reads `funnelDaily` for the activation funnel; the three drawer steps are the counts open PR #6161 (`ADMIN-funnel-drawer-counters`, D-1365) exposes as `drawerCounts` (per-step `count`/`bySource`/`byDevice`), and `server/jobExplorerRoutes.ts:35,68-73` is the intended writer of `search_executed`. The preview route is a second, anonymous writer for those same labels.
- **History and existing tests.** The predicate was correct for D-937 (`a1764129e`) when only the two visit labels existed; `d92e59e64` widened the shared list and added the client route without narrowing the preview route. `server/jobLinkPreview.test.ts:57-66` checks only an invalid label (`visit`), missing `step`, invalid `source`, a bot and an oversized body; no test posts a drawer label. No open pull request owns `server/jobLinkPreviewRoutes.ts`.
- **Not covered.** Board rows (`docs/plans/rows/`, up to 1672 on main `cc15f27a9`) and every open pull request's files checked 28 Dec 2026 name no preview-route step narrowing: `ANALYTICS-funnel-visit` (D-937) built the counter; `ANALYTICS-search-executed-route` (PR #6223) adds the `/api/search` count; `ADMIN-funnel-drawer-counters` (PR #6161) reads the drawer steps; `ANALYTICS-journey-source-match` (D-1435) fixes the source classifier and the drawer client's self host.

## What to build (`owns`)

- **`server/jobLinkPreviewRoutes.ts`** — in `recordPreviewVisit`, replace `isFunnelCounterStep(step)` with a check against the two visit labels only: import `VISIT_COUNTER_STEPS` from `../shared/activationFunnel`, build a `VISIT_STEP_SET: ReadonlySet<string>` and a type guard `(value: unknown): value is (typeof VISIT_COUNTER_STEPS)[number]`, and drop the unused `isFunnelCounterStep` import. Keep every other guard (bot User-Agent, closed `source`, server-derived device, `recordFunnelVisit` default, swallowed failure, the call before the response) and the route's response status/body unchanged.
- **`server/jobLinkPreview.test.ts`** (red first) — in the "job-link preview funnel visit counter (D-937)" block: for each of `search_executed`, `ask_drawer_opened`, `ask_drafted_from_search`, `POST /api/job-link/preview` with a valid URL, `source: "search"` and that step answers 200 and `record` is not called (fails before: called once with the drawer step); `landing_link_valid` and `ask_link_valid` still count with the closed source label and derived device; the existing invalid-step, invalid-source, bot, oversized-body and rate-limit cases stay green.
- **`docs/plans/ANALYTICS-preview-visit-step.md`** and its row file **`docs/plans/rows/1685-ANALYTICS-preview-visit-step.json`** — row state only.

Not in scope: any schema, migration, route list, API shape, package, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change; the closed step list, stored `funnelDaily` shape and visit totals stay as they are; no historical rows are rewritten.

## 10/10 precheck (D-437)

- **Any operator, any device:** the guard is on the server, so the preview route behaves the same on phone and desktop and for any caller.
- **Empty, error, offline:** a missing or invalid step still just skips the counter; the preview answer is unchanged; the counter failure stays swallowed.
- **Truth (D-153):** the preview route writes only the two labels that mean "a valid job-link preview was counted as a visit"; the three drawer labels are written only by their own routes.
- **Privacy:** unchanged; the same closed labels are stored, no identity or raw input.

## Acceptance

- Red-first tests fail before the change and pass after; `server/jobLinkPreview.test.ts`, `server/funnelStepRoutes.test.ts` and `server/funnelCounter.test.ts` stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build`, the focused `pnpm vitest run` set and required CI on the exact head pass (D-082).
- No schema, migration, route list, API shape, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `cc15f27a9`: `server/jobLinkPreviewRoutes.ts:11,36-46,126-138,218`; `shared/activationFunnel.ts:16-30`; `server/funnelCounter.ts:14-16,35-60`; `server/funnelStepRoutes.ts:27-38,112`; `server/jobLinkPreview.test.ts:57-66`; commits `a1764129e` (D-937) and `d92e59e64`.
- Probe output, 28 Dec 2026 (main `cc15f27a9`): `RECORDED ["landing_link_valid","ask_link_valid","search_executed","ask_drawer_opened","ask_drafted_from_search"]`.
- D-1482, D-054, D-937, D-1365, D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- ANALYTICS-preview-visit-step: in progress — ZCode DeepSeek V4.1 Flash · 4ee2 — 2026-12-28 — branch agent/queue/analytics-preview-visit-step; red-first tests and the VISIT_COUNTER_STEPS guard pending.
- Registered 28 Dec 2026 by CEO review under D-085 and D-515 (money and funnel numbers): row `todo`, `syncedTo: D-1482`, no dependencies. No code change; packet is the build handoff.
