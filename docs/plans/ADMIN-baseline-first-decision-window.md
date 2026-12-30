# ADMIN-baseline-first-decision-window: measure the first answer once

[Decision D-50000001](../decisions/D-50000001.md) · Tier 2 · ROADMAP · [queue row](rows/50000001-ADMIN-baseline-first-decision-window.json) · §3b status below · branch `agent/queue/admin-baseline-first-decision-window` · no dependencies.

## Why this reading matters

When two employees answer the same request, the second answer counts as activity. It cannot change when the first employee made a decision. The D-064 [Monday tracker](../SUPPLY_SPRINT.md#5-tracker-aggregate-fields-only) uses the D-018 panel to judge response time. Its clock starts at creation, even when coverage arrived later. See the [review instructions](../SUPPLY_SPRINT.md#8-reviews) and D-46000.

## Reproduction and target

31 Dec 2026, `fe4372e581`. Three runs of `buildFlowBaseline` with six synthetic request histories, fixed at 00:00 UTC on Dec 31. The fixture supplied all requests and returned transitions at or after the requested cutoff, as `server/flowBaselineSource.ts` does. The default cutoff was Dec 3 at 00:00. All three runs agreed. Values are **sample size / median hours / p90 hours**. A dash means null.

| Case | Created before now | History relative to now | Observed | Required |
| --- | ---: | --- | --- | --- |
| A | 40 days | pass −39 days, colleague approves −1 day | 1 / 936 / 936 | 0 / — / — |
| B | 40 days | first approval −1 day | 1 / 936 / 936 | 1 / 936 / 936 |
| C | 1 day | pass −22 hours, approval −21 hours | 1 / 2 / 2 | 1 / 2 / 2 |
| D | 29 days | pass exactly at cutoff | 1 / 24 / 24 | 1 / 24 / 24 |
| E | 1 day | admin request, approval −1 hour | 0 / — / — | 0 / — / — |
| F | 42 days | claim −41 days, approval −2 days | 1 / 960 / 960 | 1 / 960 / 960 |
| A + C | as above | same histories together | 2 / 469 / 936 | 1 / 2 / 2 |

C alone is the measured control for A + C. The target is zero repeat samples and zero lost genuine first answers. These are correctness checks against the event history, not production counts or a comparison with another service.

## Implementation and acceptance

1. Add failing tests for A, B and A + C in `server/flowBaseline.test.ts`. Cover C–F, a non-default window, out-of-order events, and all actions in `REFERRAL_DECISION_ACTIONS` (approve, review, pass, decline). The fixture must enforce the source cutoff. Exercise the actual Drizzle predicate in `server/flowBaselineSource.test.ts`, including an unrelated ID, an empty list and a batch boundary.
2. In `server/flowBaseline.ts` keep the windowed transition stream. Among real requests with an in-window decision, check only IDs created before `windowStartMs` for an earlier decision. In `server/flowBaselineSource.ts` return just distinct candidate IDs with a shared decision action **strictly before** the cutoff. Use bounded parameter batches, no query for an empty set, no per-request reads or loading the entire history. Propagate read errors. Use transition events, not the current status or the pass table. See `server/companyResponseSignal.ts` for whole-history precedence; its visibility clock is different.
3. Exclude these IDs from latency only. Preserve D-800 real-request exclusions, the nonnegative duration guard, weekly outcomes, the seven-day referral share, activity (including the recent approval), expiries and all other fields. Update typed sources in `server/flowHealth.test.ts` and `server/flowBaselineEmail.test.ts` too. No new data in the API, schema changes or writes.
4. D-437 precheck: an admin on any device can distinguish **no first decisions** from **no activity** in one reading. In `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx` and `server/flowBaselineEmail.ts` make the empty detail “No first decisions in the window yet.” (sentence case to suit the email). Pin this for repeat-only data in `flowHealth.goal.test.tsx` and the email test; keep populated numbers and phrasing. Preserve accessible text, layout, keyboard use, language handling and loading, error and offline states. Keep aggregates admin-only.
5. Run those suites plus `server/flowBaselineNoTransition.test.ts` and the admin wrapper tests, typecheck and build. Repeat the same three fixture runs and record all before/after values. Check the admin reading on desktop and phone per AGENTS.md, recording the BrowserStack build/session or the precise unverified gap. Use the normal protected PR and verify the deployed revision. Roll back by reverting the change; no switch or backfill.

## Review

D-085 review on 31 Dec 2026, main `b64bc57363e30d333d938944c83bc2a4727232c9`. Read AGENTS.md, docs/{BRIEF,BUILD_CONTINUITY,PRD,DECISIONS}.md, docs/decisions/ (including D-018, D-021, D-054, D-064, D-065, D-46000 and recent entries through D-36000000 and D-50000000), plan §3b/§6 and the row register. Previous assignment #7294 merged at `11fc72d4bf` with green required checks. No earlier implementation of this row. Of 113 open PRs checked, #3588 touches the baseline for the missing-transition count and #5631 registers subscriber work; neither fixes latency. D-36000000 covers the separate demand ranking. Reconcile shared files at landing.

The public web and API both reported `31cfc0fdb0` at review; the aggregate and source match the probe revision. The D-054 request funnel counts referred outcomes, while D-065 checks wallet reconciliation. Neither measures first response. Current live conversion, subscriber count, discrepancies, response times and supply were not measured in this review. The Oct 18 tracker baseline of zero available referrers is historical. Keep D-509 ordering and existing owner holds.

## Status

- ADMIN-baseline-first-decision-window: in progress — GPT-6 · 336e — 2026-12-31 — branch agent/queue/admin-baseline-first-decision-window
