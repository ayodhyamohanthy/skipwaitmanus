# MONEY-public-mcp-free-card

**Registration · 30 Dec 2026 · GPT-6 · 336e · todo.** Decision: D-300001. Branch agent/queue/money-public-mcp-free-card. No dependencies.

## Person and goal

A seeker asks an assistant what SkipWait costs. The public MCP cost answer must disclose the verified-card condition before the seeker expects the monthly free allowance. Honest cost information supports trust in the path to a referral (D-153/D-443).

## Evidence and measurement

On main cd41af3608, server/publicMcp.ts:121 hardcodes an unconditional free-monthly-allowance sentence; shared/moneyCopy.ts:28 already exports the correct FREE_ALLOWANCE_LINE. The tool endpoint test at server/publicMcp.test.ts:306 has no card-condition pin.

Three paired curl reads on 30 Dec 2026, 05:44:16–05:44:22 UTC, API/web 7698585a738c9dc3b02e81197a46251ff4360dfc: public MCP tools/call how_it_works card condition 0/3; same-hour GET /pricing correct condition 3/3. Target 3/3 in the MCP cost field using the same instrument after release. Baseline cost: “Seekers get a free monthly allowance of referral requests; current prices are only on https://skipwait.me/pricing. Employees are never paid.” No live private money/funnel counts or conversion effect is claimed.

The full 1,903-row effective register (rows plus tasks, deduplicated by id) has nine rows naming server/publicMcp source/test paths, all done. All 119 open PR file lists were complete; zero touches either source/test path. D-150000 covers shared copy/guides and excludes publicMcp.ts and publicMcp.test.ts; D-160000 covers llms files and their test, excluding both publicMcp paths.

## Scope and implementation

Owned paths: server/publicMcp.ts, server/publicMcp.test.ts, this packet and the new task/row files.

1. Add a failing endpoint regression before changing the sentence. Exercise JSON-RPC tools/call / how_it_works with the real money-copy generator and both values of FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD through a fresh module import. Assert the count, any-level rule, conditional card phrase, no-carry-forward, pricing URL and employee-not-paid line. Never mock FREE_ALLOWANCE_LINE itself.
2. Import FREE_ALLOWANCE_LINE from the existing shared module and use that sentence followed by “Current prices are only on https://skipwait.me/pricing. Employees are never paid.” No export or response shape changes.
3. Keep all other fields, schemas, instructions and authority wording intact. The human pricing page and payment implementation remain unchanged.

## 10/10 precheck (D-437)

- Any assistant receives the same truthful allowance facts as a person reading pricing; no account, device, locale or network changes the English JSON contract.
- Card required: the condition appears in the cost field; card not required: no card claim remains. Both cases retain 3/month, any level and no carry-forward from the shared source.
- Existing invalid-input, source-failure, privacy, rate-limit, no-guarantee and read-only behavior remains covered by the public MCP suite.
- No UI changes; BrowserStack has no screen to exercise for this correction. Do not claim a device pass.

## Acceptance and release

- Demonstrate red on the old sentence, green on the shared sentence; run server/publicMcp.test.ts, shared/moneyCopy.test.ts, pnpm check, required repo gates/build and exact-head required CI with current main integrated.
- After deployment, repeat three paired curl reads of public how_it_works and /pricing, recording UTC time and API/web SHAs. Both must state the correct card condition in 3/3 replies. Re-read readiness and confirm deployed ancestry.
- Report the actual PR, commit, tests and readback through the picker. A merged implementation gets no status-only PR (D-520).

No money, price, benefit, charge, provider, login, identity, privacy, legal, schema, migration, environment, dependency or UI change is authorized by this row.

## Status

- MONEY-public-mcp-free-card: done — 7b275bc628 — ZCode DeepSeek · 16f2 — 2026-12-30 — the runtime sentence already landed on main through the duplicate row MONEY-free-card-claims-public (D-400000, `ad574bd5c4`): `HOW_IT_WORKS.cost` renders `FREE_ALLOWANCE_LINE` followed by the pricing URL and the employees-never-paid line; this takeover added the card-off endpoint regression through a fresh module import (both card-mirror values, never mocking `FREE_ALLOWANCE_LINE`) and strengthened the card-on sentence pin in `server/publicMcp.test.ts`; red on the old hardcoded sentence (2 failed), green on the shared line (`server/publicMcp.test.ts` + `shared/moneyCopy.test.ts` 56/56); `pnpm check`, design-token audit, deploy-trigger check and `pnpm build` pass on the branch merged with origin/main; full vitest passed 36,502 tests with 9 failures in unrelated environment-sensitive files (6 rate-limit/server tests pass sequentially; 3 script tests fail on macOS `/var` vs `/private/var` temp paths; none touches `publicMcp`/`moneyCopy`); live readback 2026-12-30 16:10:45-16:10:50Z 3/3 public `how_it_works` and 3/3 `/pricing` state the verified-card condition, deployed API/web `e309722b1b` with `ad574bd5c4` an ancestor; exact-head CI recorded in the PR.
