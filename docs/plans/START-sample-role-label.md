# START-sample-role-label: the /jobs "Paste a job link" handoff never marks the seeker's draft as a sample role (D-785)

| Field | Value |
|---|---|
| Task / tier | `START-sample-role-label` / Tier 2 |
| Lane / branch | `start-sample-role-label` / `agent/queue/start-sample-role-label` |
| Packet | `docs/plans/START-sample-role-label.md` |
| Checked | main `cc5a6471d`, D-785 |
| Depends on | none |

## Why

The `/jobs` page's **Paste a job link** button (the filter bar on desktop and phone, and the
empty state) sets `localStorage["skipwait-job-source"] = "sample"` before it navigates to
`/start` (`client/src/pages/jobs/JobsResultsPage.tsx:131-134`). `/start` reads that flag
(`client/src/pages/goal/start/GoalStart.tsx:65`) and, whenever a draft exists, renders
"Draft saved on this device · <age> · From Sample role" (`GoalStart.tsx:130`). The draft is
the seeker's own job link, not a sample role: the sample-role concept was removed by
`D-174-sample-job-removal` (D-193 (6), D-210). The same flag is set by the legacy `GoalJobs`
page (`client/src/pages/goal/discovery/GoalJobs.tsx:117`) and its `acme.com` "· Sample role"
label (`:207`) is still in the source.

Live evidence, 20 Dec 2026 (web `83ca3b8e6`, API `d9f819dee`):

- `assets/JobsResultsPage-CvMhUu0k.js` contains
  `localStorage.setItem("skipwait-job-source","sample"),n("/start")`.
- `assets/Onboarding-D8Qg4WU8.js` contains `ee?" · From Sample role":""`.
- `client/src/pages/jobs/jobsResultsClient.ts:60` and `GoalJobs.tsx:135` clear the flag on a
  job-detail handoff, so the false label appears after the paste button, not after a job
  detail's Request a referral.

This contradicts the writing rule (D-153: promise only what works today) and the zero
fake-data rule (D-086/D-087): a false statement about the seeker's own draft on the
first-minute `/jobs` → `/start` path.

## What to build

1. `client/src/pages/jobs/JobsResultsPage.tsx`: `paste()` only navigates to `/start`; it no
   longer writes `skipwait-job-source = "sample"`. Keep the `try/catch` notice for a storage
   failure only if it still has a write; otherwise drop the write and the catch.
2. `client/src/pages/goal/discovery/GoalJobs.tsx`: `pasteInstead()` no longer writes the
   sample flag; remove the `acme.com` "· Sample role" label at `:207` (the sample role is
   gone; no company is special-cased).
3. `client/src/pages/goal/start/GoalStart.tsx`: remove `fromSampleRole` (`:65`) and the
   "· From Sample role" suffix (`:130`); keep the draft age, "Clear and start new" and the
   rest of the draft line unchanged.
4. Tests, red first:
   - `client/src/pages/jobs/JobsResultsStates.test.tsx:67` asserts the paste action leaves no
     `skipwait-job-source` flag (and still navigates to `/start`).
   - `client/src/pages/jobs/jobsResultsClient.test.ts:67-73` keeps the job-detail handoff
     clearing any stale flag.
   - `client/src/pages/goal/discovery/discovery.goal.test.tsx:354-363` keeps the handoff
     clearing stale role context and adds that the paste action sets no sample flag.
   - A `GoalStart` test (or the existing start tests) proves the draft line never says
     "From Sample role" even when a stale `skipwait-job-source = "sample"` exists in storage.
5. No schema, migration, switch, env key, dependency, price, money, login, identity, privacy
   or legal-text change. The job-detail handoff (`prepareJobsResultsReferral`) and the draft
   continuity stay as today.

## Acceptance

- Clicking **Paste a job link** on `/jobs` (filter bar or empty state) navigates to `/start`
  and leaves no `skipwait-job-source` flag; `/start` with a saved draft shows
  "Draft saved on this device · <age>" and never "From Sample role".
- The legacy `GoalJobs` page sets no sample flag and shows no "Sample role" label.
- Focused tests pass, `pnpm check` passes, and the live readback after deploy shows the
  `/jobs` and `/start` chunks without the sample flag or the label.
- 1280/390 captures of `/start` with a saved draft in `design/goal-ui/captures/start-sample-role-label/`.

## Never

- Do not remove the draft age, "Clear and start new", or the job-detail handoff's flag
  clearing.
- Do not add a new source label or a new storage key.
- Do not touch the sample-job removal rows or any other page.

## Status

- START-sample-role-label: done — ff4c3623d — DeepSeek V4.1 Flash 1214 · 083e — 2026-12-20 — branch agent/queue/start-sample-role-label. The `/jobs` and legacy `GoalJobs` paste actions only navigate to `/start` and write no `skipwait-job-source` flag; `GoalStart` no longer reads the flag or renders "· From Sample role" (draft age, "Clear and start new" and the job-detail handoff flag clearing stay); `GoalJobs` no longer labels `acme.com` as "Sample role". Red-first tests in `JobsResultsStates.test.tsx`, `discovery.goal.test.tsx` and `goalStart.prefill.test.tsx` (4 failed before, 91/91 focused pass after); `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` and scope-check (11 owned paths) pass; 1280/390 `/start` draft captures in `design/goal-ui/captures/start-sample-role-label/`; live readback pending the merge and deploys.
- 20 Dec 2026: registered by CEO review D-785 (new-provider-19/deepseekv4.1-flash-1214 · 2680)
  under D-153, D-086, D-087, D-174, D-437, D-434, D-200, D-085; docs-only carrier, no build yet.
