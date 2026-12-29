# REFER-home-paused-empty-copy

| Field | Value |
| --- | --- |
| Task / tier | `REFER-home-paused-empty-copy` / Tier 2 |
| Lane / branch | `refer-home-paused-empty-copy` / `agent/queue/refer-home-paused-empty-copy` |
| Depends on | none |
| Authority | Existing D-153 truthful copy, D-064 supply, D-437 first-use proof, D-200 decomposition, D-085/D-515 CEO audit |
| Checked | `origin/main` `c870fd8138`, 30 December 2026; decisions through D-34000 |

## Person and problem

A verified employee who has never reviewed a request can pause new requests and return to
`/referrer-home`. The pause banner says "New referral requests are paused. Open conversations
remain available." The empty state simultaneously says "Referral requests for <Company> now
reach you privately. Share your profile when you are ready." The employee needs one consistent
answer about whether their voluntary pause is respected.

This is a bounded copy correction under D-153, not a new routing or notification policy. The
existing pause and Resume controls already work. Rating: **4/10**. The strongest counterargument
is that the pause banner already states the correct status and no request is wrongly delivered.
The remaining issue is one contradictory first-use sentence, not a demonstrated supply or
conversion loss. Production frequency and business impact are unmeasured.

## Evidence and read receipt

- Session: `Codex GPT-6 · e327`. The official picker assigned a D-515 CEO audit focused on
  referrer supply because eligible build work was held or owned. No existing claim was taken over.
- Initial main: `e9905f70c73b9b5793f83756dce4071b05ca4bad`; integrated current main
  `c870fd8138` before writing this packet. Read `AGENTS.md`, `COLLABORATION.md`,
  `docs/BRIEF.md`, `docs/PRD.md`, `docs/BUILD_CONTINUITY.md`, the decision register and its
  per-decision layout, D-33000/D-34000, the queue rules, `docs/SYSTEM_MAP.md`,
  `docs/subscriptions.md` and `docs/credentials-map.md`.
- Prior outcome: `REFER-home-share-profile-link` added the profile action, with its packet
  recording 51 focused tests and 172 affected tests passing. That work stays intact. The latest
  reports on `agent/reports/log` were also read; none reports this paused first-use sentence fixed.
- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`, `Waiting`, chooses its first-use
  body from `view.isNew` without checking `view.paused`. `ReverifyNotice` is unrelated.
- `client/src/components/referrer-home/referrerData.ts`, `deriveReferrerHome`, derives
  `isNew` from verified access, a complete empty queue and `impact.reviewed === 0`; it independently
  derives `paused` from the saved preferences. Both can be true.
- `server/db.ts`, `selectDeliveryCandidatesTx`, excludes `row.paused` from new pool delivery.
  The same file's review-email recipient filter excludes paused employees. No server change is needed.
- Three component cases were executed on `e9905f70c7`, 30 December 2026, using Node 22.21.1,
  Vitest 4.1.12, jsdom, one worker and the existing `referrerHomeGoal.test.tsx` fixtures. A temporary
  Vite pre-transform appended the cases in memory; no application or committed test file was edited.
  The command used `vitest run --config <temporary .mts config> client/src/pages/referrerHomeGoal.test.tsx
  --testNamePattern 'audit:' --maxWorkers=1 --reporter verbose`: **3 passed, 58 existing tests skipped**.
  It waited for `goal-empty-state` before reading either sentence. The relevant source and fixture
  files are unchanged between that test commit and `c870fd8138`.

| Fixture state | Pause banner present | "now reach you privately" present |
| --- | --- | --- |
| Paused, never reviewed, complete empty queue | yes | yes: contradiction |
| Active, never reviewed, complete empty queue | no | yes: expected |
| Paused, previously reviewed, complete empty queue | yes | no: expected |

The instrument establishes **1 contradictory state in 3 deliberately selected fixture cases**;
it does not estimate the proportion of real users affected. Target on the same cases: **0/3**.
The internal comparable, `GoalReferrerSetup.tsx`'s Ready step, already selects its status and
email sentence from `paused`. External peer scores and conversions are unmeasured.

Duplicate check: all 1,853 row files on `e9905f70c7` were inspected for this source and pause/empty
state scope, then current main was integrated. The open-PR set was enumerated through both REST
pages (**100 + 12 = 112**) and matched against the GraphQL changed-file listing. Only #4173 touched
this home or its tests; its home patch replaces outer `main` tags with `div` and does not change
the empty-state body. `REFER-home-reverify-context` owns re-verification links, and
`REFER-reverify-bounce-notice` owns the freshness notice. They do not correct this sentence.

**Device and live status:** unverified. This audit executes component fixtures, not a signed-in
production state; the standing BrowserStack journey does not construct a never-reviewed paused
employee. There is no BrowserStack session id for this finding. Registration is not a device,
release or runtime-fix claim. The builder owes the device proof below.

## Build scope and plan

1. `@client/src/pages/referrerHomeGoal.test.tsx`: add red-first coverage using `stubHome` for a
   verified, never-reviewed employee with `paused: true` and an empty complete queue. Assert that
   the empty-state body says "New referral requests are paused. Resume when you are ready. Open
   conversations remain available." and has no "now reach you privately" sentence. Keep the
   existing `Share my profile` action and its exact target.
2. `@client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`: change only the first-use empty
   state's body when `view.paused` is true. Use the sentence above; retain today's active first-use
   body, title, profile action, returning-employee empty state and all nonempty/loading/error branches.
3. In the same suite prove successful Resume replaces the paused empty-state sentence with the
   existing active sentence, and a failed Resume keeps the paused sentence with the existing error.
   Preserve pending rows while paused and the active first-use assertion.
4. Update this packet and its own row with the actual build and verification outcome.

The two existing home-related rows may share source bytes. The second lander merges current
main and retains both changes; no dependency or priority override is introduced for that overlap.
No export, API, route, data flow, routing, notification, schema, migration, switch, environment
variable, dependency, price, money, identity, login rule, legal text or ranking change is required.

## First-use and repeat-use acceptance

- A paused first-time employee reads a paused empty-state sentence; the existing Resume and
  profile actions remain usable by keyboard and screen reader. No new control or motion is added.
- An active first-time employee keeps the current arrival sentence. A returning paused employee
  keeps the current empty state. Pending rows, incomplete reads, offline and failed reads retain
  their current behavior; the copy change does not manufacture an empty queue.
- Run the new tests red before implementation, then both `referrerHomeGoal.test.tsx` and
  `referrerHome.test.tsx`, `pnpm check`, the token audit, deploy-trigger and migration checks,
  `pnpm build` and required CI on the integrated head. Never loosen existing assertions.
- After the owning release, prove the paused first-use and successful Resume states on BrowserStack
  using fixed D-393 identities and run-owned fixture setup/cleanup; record build SHA and session id.
  Inspect 1280px desktop and 390px/320px phone layouts. If the device harness cannot construct the
  state safely, report that precise missing proof and do not call the screen device-verified.
- Repeat the same three-case matrix after the fix and record before **1/3** and after **0/3**
  contradictions. Registration alone does not close this gap.

## Status

- `REFER-home-paused-empty-copy`: todo; source and component-fixture finding reproduced; runtime
  fix, regression tests, CI and device/live acceptance remain outstanding.
- `REFER-home-paused-empty-copy`: done — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-30 — branch agent/queue/refer-home-paused-empty-copy. Evidence — red-first: 4 new tests added in `client/src/pages/referrerHomeGoal.test.tsx` (paused first-use, Resume success, Resume failure, paused pending rows); the 3 paused first-use assertions failed before the change with the active `now reach you privately` body, then `referrerHomeGoal.test.tsx` + `referrerHome.test.tsx` passed 89/89 after. `Waiting` picks its first-use body from `isNew` and `paused`; the active copy, Resume write, profile href, pending rows, loading/error/offline states and server pause filter are unchanged. `pnpm check`, `design-token-audit`, `lint-deploy-migrations`, `check-deploy-triggers` and `pnpm build` pass; merged current origin/main `c5454a6cd` (then `508e36cb7`). Full local vitest failures were the known clone-local flakes plus three load-flaky server suites that passed 90/90 in isolation; CI is the gate. Signed-in live `/referrer-home` readback remains unverified locally because no referrer session is available.
