# QA-referrer-journey-offline: a live signed-in offline/error step for the referrer journey

**Registration only · 26 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1291.md) · `agent/queue/qa-referrer-journey-offline` · no dependencies. Implementation needs a separate assignment.

**Human:** a verified employee who loses signal while reading a request or accepting it should see a plain offline notice, never a silent failure or a false "accepted", and on reconnect the action should complete without losing their place. Reconnecting without redoing work is uncertainty reduction (Hirsh, Mar & Peterson 2012, `docs/PSYCHOLOGY.md`).

## Evidence (26 Dec 2026; main `80e8ee540`)

- D-1251 (25 Dec) kept the row's remaining legs: real-device screen-reader traversal, the live signed-in error/offline step, and founder work-inbox and real-referral evidence. Supported-language coverage was met: the 25 Dec PROOF records 6 files / 47 tests and a 16-row live probe, and Buffy's 26 Dec re-sync records 12/12 live rows on API `b0fee6539`.
- Component-level error/offline states pass: `design/goal-ui/captures/journey-referrer-10/acceptance-2026-12-25-c9bf/PROOF.md` records 7 files / 194 tests for `/referrer-home`, `/inbox`, `/conversation/:id`, `/referrer-setup` and the impact card (offline notices, retryable errors, write failures, failed accept and message kept in draft).
- The live signed-in leg is missing because the referrer-journey runner has no offline step. `scripts/live-qa-referrer-journey.mjs` measures slow-4G (`:339-386`) and its helper `scripts/liveQaReferrerJourney.mjs` defines the allowed writes (`:36-46`); neither has an offline step (grep `setOffline`, 26 Dec 2026). The seeker-journey runner does have one: `scripts/live-qa-seeker-journey.mjs:224-244` (`offline-draft`), built on `offlineProblems` in `scripts/liveQaNetwork.mjs:25`.
- The mode exists and runs dispatch-only: `.github/workflows/live-qa.yml:208-259` (job `referrer-journey`, `pnpm exec tsx scripts/live-qa-referrer-journey.mjs` at `:248`), documented at `docs/plans/QA-automated-testers.md:185-187`.
- Not owned by the acceptance row: `JOURNEY-referrer-10` owns only `docs/plans/GROWTH-playbook.md` and `design/goal-ui/captures/journey-referrer-10/**`; `QA-referrer-journey-live` is done; no open row or open pull request owns `scripts/live-qa-referrer-journey.mjs` (board and open PRs checked 26 Dec 2026). The 25 Dec PROOF names the gap: adding an offline/error step to the referrer-journey runner is outside that row's owns, and a follow-up row owning the runner, its test and the workflow is needed; component evidence does not substitute for the live leg.

## What to build (`owns`)

- **`scripts/live-qa-referrer-journey.mjs`** — add one live signed-in offline/error step on the canonical referrer screens, through the visible UI only and reusing the runner's existing step/`stepOf`/capture contract (`scripts/liveQaReferrerJourney.mjs:25,92`):
  - on `/referrer-home` and `/inbox` while signed in: load online, cut the network (`context.setOffline(true)`), trigger a refetch/route change and assert the visible offline notice (the copy the component tests pin) and that no false empty/zero state is shown; reconnect and assert the notice clears;
  - on `/conversation/:id` for the run's own pending request while offline: assert the accept control cannot falsely succeed (plain offline notice or disabled/refused action, no write reaches the server, the request status is unchanged on the server); reconnect, retry and let the existing journey continue;
  - never report success from an offline action, and keep secrets, cookies and request ids out of output and artifacts.
- **`scripts/liveQaReferrerJourney.mjs`** — pure helpers for the offline proof contract (missing notice, offline write reported as success, request changed while offline, no recovery after reconnect), with no I/O.
- **`scripts/liveQaReferrerJourney.test.ts`** (red first) — a missing offline step fails; an offline write that reports success fails; a missing offline notice fails; reconnect without recovery fails; credentials stay redacted; existing step and cleanup tests stay green.
- **`.github/workflows/live-qa.yml`** and **`scripts/liveQaWorkflows.test.ts`** — only if the job needs a parameter or step change; `referrer-journey` stays dispatch-only (D-462).
- **`docs/plans/QA-automated-testers.md`** — record the offline step in the Referrer journey mode section.
- **`docs/qa/referrer-journey-offline.md`** — the run evidence: dispatch one live signed-in `referrer-journey` run on the canonical site after the change is live, record the run link, exact release API/web SHAs, summary and the offline step rows; if the live step fails, record that failure truthfully and register its own fix row (do not suppress or re-run for green).
- **This packet**, **`docs/plans/tasks/1483-QA-referrer-journey-offline.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: product code or copy changes (a real defect found by the step becomes its own fix row), the other Live QA modes, the component tests, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order; no new credential, provider call, payment or admin access.

## 10/10 precheck (D-437)

- **Any signed-in referrer on a phone or desktop:** offline shows a plain notice, no false success and no lost draft or state; reconnect clears the notice and the action completes.
- **Empty, error and offline states:** the live step asserts the same states the component tests already pin, without inventing new UI.
- **Truth (D-153):** the proof names what was run, on which SHAs, and reports any failure as a finding.
- Gauge: the check protects trust (no false success) and return (work survives a dead spot); it is QA, no new surface.

## Acceptance

- Red-first guard tests in `scripts/liveQaReferrerJourney.test.ts` fail before and pass after; `scripts/liveQaReferrerJourney.test.ts` and `scripts/liveQaWorkflows.test.ts` are green.
- One live signed-in `referrer-journey` run on the canonical site records the offline step passing (run link, release SHAs, summary) in `docs/qa/referrer-journey-offline.md`; cleanup leaves zero run-owned requests (`remaining: []`, `referred: []`).
- `pnpm check` and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- D-1251, D-462, D-467, D-200, D-378, D-434, D-437, D-153.
- `design/goal-ui/captures/journey-referrer-10/acceptance-2026-12-25-c9bf/PROOF.md`; `docs/plans/GROWTH-playbook.md` §Status.
- `scripts/live-qa-referrer-journey.mjs:339-386`; `scripts/liveQaReferrerJourney.mjs:25,36-46,92`; `scripts/live-qa-seeker-journey.mjs:224-244`; `scripts/liveQaNetwork.mjs:25`; `.github/workflows/live-qa.yml:208-259`; `docs/plans/QA-automated-testers.md:185-187`.

## Status

- QA-referrer-journey-offline: todo — registered by unblock ruling `D-1291` (26 Dec 2026) — DeepSeek-V4.1-Flash · 778c — no implementation yet.
