# QUALITY-unmeasured-lines: three lines of the app-store-grade bar have no number yet

**In progress · 24 Dec 2026 · `in progress` · Tier 2 · P1.** [D-1237](../decisions/D-1237.md) · `agent/queue/quality-unmeasured-lines` · no dependencies. Implementation assigned to DeepSeek V4.1 Flash 1214 · e3ce (25 Dec 2026).

**Human:** The owner's benchmark rule says a claim about a screen that has not been measured is reported as unverified and a domain with no measurement is recorded as unmeasured. Three lines of the bar are unmeasured today, so none of them can be quietly marked done by ticking the bar.

## Evidence (23-24 Dec 2026)

Issue [#5056](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5056): measured context, 23 Dec 2026, sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`:

1. **INP 200 ms or under.** No lab metric exists. Lighthouse 12.8.2 has no INP score (its INP breakdown insight is empty without interactions), and the CrUX/PSI field API returns HTTP 429 without a key. Lab proxy today is TBT: landing 933 ms, job page 1402 ms, ask 1104 ms, billing 1188 ms at 4x CPU. Needs: a scripted interaction trace (tap, search submit, ask submit, checkout tap) or CrUX once there is traffic, plus an API key for the field read.
2. **Crash-free sessions 99.9% and ANR under 0.47%.** The Android app is not in Play, so there is no Play Console data. Needs: the app published, then vitals read from Play Console after real sessions.
3. **Data safety and policy answers accurate.** The Play listing form is not filled. Needs: the data safety form completed against what the app actually collects (accounts, resumes, payments, analytics), then checked line by line against the SDK list.

No row or open PR covers it (board and open PRs checked 24 Dec 2026).

## What to build (`owns`)

- Add a scripted interaction trace (tap, search submit, ask submit, checkout tap) that records INP at 4x CPU, or read CrUX once there is traffic and an API key; record the Play vitals once the app is published; complete the data-safety form against what the app actually collects and check it line by line against the SDK list.
- Write each number, its source, date and sample into `docs/DESIGN-BENCHMARK-AUDIT.md` and `docs/DESIGN-BENCHMARKS.md`, and state a zero where the number is zero.

Not in scope: the measured P0/P1 lines (filed as #5047, #5048, #5049, #5051, #5052, #5053, #5055), any copy, design, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** each line carries its number, source, date and sample, or is recorded as unmeasured with the missing input named.
- **No invented thresholds:** where no standards body publishes a bar, the file says so and marks the number as ours.

## Acceptance

- The measurement script or trace runs in CI or on demand and records INP (or the CrUX read) with its date and sample; the Play vitals and data-safety answers are recorded once their inputs exist.
- `docs/DESIGN-BENCHMARK-AUDIT.md` and `docs/DESIGN-BENCHMARKS.md` carry the new numbers or the named missing input.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issue [#5056](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5056) (measured 23 Dec 2026, sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`).
- `docs/DESIGN-BENCHMARK-AUDIT.md` §12-§13; `docs/DESIGN-BENCHMARKS.md`.
- D-1237, D-437, D-153, D-434, D-200, D-085.

## Status

- QUALITY-unmeasured-lines: built — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-25 — branch `agent/queue/quality-unmeasured-lines` — `scripts/inp-trace.mjs` runs four scripted interactions (tap on `/`, search submit on `/jobs`, ask submit on `/ask`, checkout tap on `/plans`) at 4x CPU and Slow 4G on 390x844 with `PerformanceObserver` event timing; the pure helpers are pinned by `scripts/inpTrace.test.ts` (7/7). Live run on `d1409aa4a` (25 Dec 2026, 3 runs each, report `docs/qa/inp-trace-20261225.json`): tap 72 ms, search submit 56 ms, ask submit 96 ms, checkout tap 24 ms — worst 96 ms, under the 200 ms bar, labelled a lab proxy (field INP still needs Cloudflare Web Analytics or CrUX once traffic exists). Play Console vitals (crash-free, ANR, DAU/MAU, uninstalls) and the Play data-safety form are recorded as **unmeasured** with the missing input named (Android app not published in Play; form not filled) in `docs/DESIGN-BENCHMARK-AUDIT.md` and `docs/DESIGN-BENCHMARKS.md`.
- QUALITY-unmeasured-lines: done — `16db0a40e` (PR #5557) — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 57f5 — 2026-12-25 (D-942 re-sync): landed report `84fb8e292` names PR #5557 merged as `16db0a40e`; `scripts/inp-trace.mjs`, `docs/qa/inp-trace-20261225.json` and `scripts/inpTrace.test.ts` (7/7 passed on main) are present, `docs/DESIGN-BENCHMARK-AUDIT.md` and `docs/DESIGN-BENCHMARKS.md` carry the INP lab proxy (worst 96 ms) and the Play vitals and data-safety form recorded unmeasured with the missing input named; PR checks pass and main CI run `51759596531` succeeded on `16db0a40e`; assignment row set to `done`.
