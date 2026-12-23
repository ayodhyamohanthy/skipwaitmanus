# ADMIN-activation-conversion-cohort: how many signed-in accounts sent a request?

**ADMIN-activation-conversion-cohort: done — 9d5cad03d — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24** · [D-1154](../decisions/D-1154.md) · Tier 2 · L6 · no dependencies · `agent/queue/admin-activation-conversion-cohort` · takeover from DeepSeek V4.1 Flash 1214 Free · 2304 (D-520) · integrated `main` at [`2cd4eca17`](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/2cd4eca179c633a128ed2e23478dbb6cd6a03bab) · related [#102](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/102) · [PR #5111](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5111). Focused 10 files / 206 tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 32,031 passed / 70 skipped / 4 known local-only or load-dependent flakes; Chromium fixture captures 16 synthetic samples at 1280/390/360/320 with 0 overflow/pan/clipped/errors; MySQL 8 `GET /api/admin/flow-health` 403 signed out/member, 200 `private, no-store` admin, aggregates only. Signed-in admin verification on the exact production release and BrowserStack device proof remain unverified (no admin session/device; the device workflow skips admin).

**Human:** A seeker who signs in and stalls needs the team to spot that friction. An admin deciding where to help can miss it when one frequent sender masks several stalled accounts. Show the denominator and limits together to reduce uncertainty ([Hirsh et al., 2012](../PSYCHOLOGY.md)). Keep individual activity private.

## Reproduce the baseline

On `ab7f81e24`, Node 22.21.1 with `tsx` ran `activationFunnelSchema.parse(buildActivationFunnel(input))` and an independent distinct-account comparison. Six synthetic cases × three runs = 18 parses, identical within each case. No production data. Letters below denote distinct positive IDs within each case.

| Signed in | Requests by sender | Previous `request_sent` rate | Matched senders / accounts | Observed account rate |
|---|---|---:|---:|---:|
| A | A, A | 200% | 1/1 | 100% |
| A, B | A, A | 100% | 1/2 | 50% |
| A, B | C, D | 100% | 0/2 | 0% |
| A, B | A, B | 100% | 2/2 | 100% |
| A | none | 0% | 0/1 | 0% |
| Masked only, no actor | A | 100% | 0/0 | `null` |

Set `nowMs` to 2026-12-23 00:00 UTC, window 30 days. Use one `landing_link_valid` preview (search, mobile) on Dec 19, successful seeker `auth.password_sign_in` events on Dec 20 and eligible requests on Dec 21, all at midnight UTC. Use separate non-operator domains, unsuspended users and no sandbox matches. Mark each request visible at +1 h; the first alone gets claim, approved review and `intro_made` progress at +2/+3/+4 h. The second stays pending. Two sign-ins divided by that one preview also give 200%.

## Contract for the current build

1. In `shared/activationFunnel.ts`, keep D-937 valid preview calls and source/device totals, distinct sign-ins including unlinked events, unmeasured draft, eligible request volume and all downstream request conversions. Set only the `sign_in` and `request_sent` step `conversionPct` values to `null` (D-807 amendment).
2. Preserve D-712 sandbox exclusions. For each positive integer `actorUserId`, keep the earliest D-644 qualifying seeker sign-in in the inclusive window. Count every such account once, including those with no requests. Count a sender once if **any** in-window D-807 eligible request has the same `jobSeekerId` and `createdAt >= earliestSignIn`. Ignore input order and earlier sends. Never infer a match from email, hash, mask or alias.
3. Add optional, strict `requestConversion: { signedInAccounts, sendingAccounts, conversionPct }`. Require nonnegative integer counts, senders ≤ accounts, accounts ≤ raw sign-ins and senders ≤ eligible requests. Enforce `Math.round(100 * sendingAccounts / signedInAccounts)` in 0–100, `null` only for zero denominator. A known zero yields 0%. Parse both generations in `adminOpsApi.ts` and `adminApi.ts`.
4. **10/10 (D-437):** On `/admin/flow-health`, an admin can read “X of Y observed signed-in accounts sent a request” and the rate separately from request counts. Explain the 30-day window and newest 5,000 successful auth-event cap before filtering (`server/db.ts:4762–4768,4797`). Coverage may be partial. Suppress both mixed rates even on legacy replies. Distinguish unavailable, empty and 0%; keep loading, error, offline and retry states clear on slow connections, by keyboard and screen reader, across supported languages and screen sizes.

## Proof and rollback

- Red first in `shared/activationFunnel.test.ts` and `flowHealth.goal.test.tsx`: pin the table, repeated and shuffled events, earlier-only and earlier-plus-later sends, ties, window edges, invalid IDs, exclusions, strict bounds, unknown fields and legacy replies. Move D-644's 5/10 = 50% to the matched cohort. Replace the 80% assertion with 5 sign-ins, 4 requests, 0/2 matched and unchanged 75/67/50% downstream; replace 14% with 7 previews, full breakdown, 1 sign-in and 0/1 matched. Assert both step rates absent in the UI and `null` from the builder.
- Run both suites, `server/funnelSandboxExclusion.test.ts`, `pnpm check`, `pnpm build` and exact-head CI. Verify `GET /api/admin/flow-health`: admin-only, 403 otherwise, `private, no-store` on success, aggregates only. No IDs, emails or request text in output, logs or captures. No new query, tracking, identity write, secret, dependency, migration, money or legal change.
- Verify the exact release through the protected signed-in admin path. Record sanitized 1280/390 proof in `design/goal-ui/captures/admin-activation-conversion/`. Use BrowserStack by default; record the admin session ID or explain the gap and mark device proof unverified. The existing seeker/referrer journey skips admin.
- **Rollback:** omit the optional aggregate and hide its line. Keep both mixed rates suppressed and every count intact.

## Local proof · 24 Dec 2026 · synthetic data only

- Node v22.21.1 parsed all six baseline cases before (`cfbf5a471`) and after ([`185c7ddd7`](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/185c7ddd7b37dbc8ce4bbf989956edd419b33c8a)). Each case was identical in all three runs (18/18), matched the independent distinct-account calculation 6/6, gave `null` for both mixed step rates and kept downstream rates unchanged.
- On the branch merged with `main` `f7a964452`, `pnpm check` passed, `pnpm build` succeeded and 11 focused files passed 191/191 tests: `shared/activationFunnel.test.ts`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `server/funnelSandboxExclusion.test.ts`, plus the flow-health, admin-UI, admin-route and supply-kit suites.
- The isolated MySQL 8.0.46 run on the implementation commit verified `GET /api/admin/flow-health`: 403 signed out and as a member, 200 with `private, no-store` as admin, aggregates only; strict parsing confirmed an empty cohort, then two requests from one of two signed-in accounts (50%). The current merged head's focused server and contract suites re-pass those checks.
- [Chromium fixture captures](../../design/goal-ui/captures/admin-activation-conversion/) measure 16 synthetic samples across matched, zero, empty and legacy scenarios at 1280/390/360/320 px. [after.json](../../design/goal-ui/captures/admin-activation-conversion/after.json) records 0 document/panel/table overflow, 0 circular pans, 0 clipped text and 0 errors; matched shows “1 of 2 observed signed-in accounts sent a request (50%)”, zero shows “0 of 2 … (0%)”, legacy suppresses both mixed rates, and empty shows no fabricated number. 9 sanitized PNGs are stored at 1280/390/320 px, and the matched re-check issues one new GET.
- Signed-in admin verification on the exact production release and real-device BrowserStack proof are **unverified**: they need an admin session and device not available to this lane, and the [device workflow](../../.github/workflows/live-qa-devices-live.yml) skips admin. Reproduce with `pnpm build && pnpm exec tsx design/goal-ui/captures/admin-activation-conversion/capture.mjs after`.
