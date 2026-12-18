# Packet CI-password-limiter-test-clock: the password limiter tests count on a pinned clock (#2249)

> Read `docs/BRIEF.md` and `docs/DECISIONS.md` first. Refs GitHub issue [#2249](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2249).

## 1. Why (`#2249`)

Required CI failed once on a pull request that did not touch sign-in: [run 47667174007](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47667174007), unit shard 1/3, job 146137837984. `server/_core/passwordSignIn.test.ts`, "failed passwords lock durably and limiter outages fail closed": the sixth sign-in after five wrong passwords was answered `401`, and the test requires `429`. The issue left the cause undiagnosed.

**Cause (measured Dec 9 2026).** The test counted on the wall clock, and the limiter counts on the clock grid.

- Every limit, failure count and lock in the password routes sits in a window whose start is `fixedWindowStart(now, windowMs)` (`server/_core/durableRateLimit.ts`). The pair lock counts wrong passwords in 15-minute windows (`OTP_LOCK_MS`, `server/_core/passwordLimits.ts`).
- The first app in that test is built without a clock, so the routes read `Date.now()`.
- The failed job's `Vitest` step started at `15:29:56Z` (GitHub job API, step 8). `15:30:00Z` is a 15-minute boundary. Wrong passwords on both sides of it are two counts, neither reaches five, no lock row is written, and the sixth attempt reaches the (mocked) identity provider and is answered `401`.
- **Reproduced on unchanged `main` `6f634b6e5`**: the same test with only its clock replaced by one that crosses `15:30:00Z` between the attempts fails with the same line and message, `AssertionError: expected 401 to be 429`; with a clock that stays inside one window it passes.

The same hazard sits in `server/passwordReset.test.ts` on the hourly caps ("limits durably per email and per network", "a reset link is emailed at most 3 times an hour per address"): a run that crosses the top of an hour between the requests gets `200` where the test requires `429`.

This is a test-harness defect. The limiter did what it is written to do, and production sign-in is not shown to be wrong by this failure.

## 2. Exact repair (`CI-password-limiter-test-clock`, Tier 2)

1. In `server/_core/passwordSignIn.test.ts` and `server/passwordReset.test.ts`, every app the file builds answers on one pinned instant unless the test passes its own clock (`buildApp`'s `now` default). Tests that already move a clock keep doing so.
2. Red first, one regression in each file: put the wall clock just before a window boundary with `vi.useFakeTimers({ toFake: ["Date"] })`, move it across the boundary between the requests, and require the lock (sign-in, 15-minute boundary) and the per-address cap (reset, top of the hour) to hold. Against the old harness they fail with `expected 401 to be 429` and `expected 200 to be 429`.
3. Do not change `server/_core/passwordSignIn.ts`, `server/_core/durableRateLimit.ts`, any limit, any lock length or any existing assertion. The durable `429`, the lock and the fail-closed `503` when the limiter store is missing stay exactly as they are.

## 3. Owned files

- `server/_core/passwordSignIn.test.ts`
- `server/passwordReset.test.ts`
- `docs/plans/CI-password-limiter-test-clock.md`
- `docs/plans/assignments.json`

## 4. Not in this row

- No change to how the limiter counts. Sign-in is a basic (D-019), so whether its windows should sit on the clock grid at all is the owner's question, and it would change the limiter's MySQL statements and need the real-MySQL suite. It has been sent to the owner directly, not written here.
- Other limiter tests were only scanned, not audited: `server/workEmailOtp.test.ts`, `server/referrerStepUp.test.ts`, `server/_core/seekerEmailCode.test.ts` and `server/_core/passkeyLogin.test.ts` already pass a clock or fake timers in places; whether each counting test in them is boundary-safe is **UNVERIFIED**.

## Status

- CI-password-limiter-test-clock: done — 8ad1cf82b — Claude Fable 5.2 · b6f0 — 2026-12-09. Evidence: branch agent/queue/ci-password-limiter-test-clock @ 8ad1cf82b, level with origin/main 036fa9201 when gated; origin/main 07355ab5d merged in after. Red first: 2 of 2 new regressions failing before the fix (13781f345): "expected 401 to be 429" in `server/_core/passwordSignIn.test.ts`, "expected 200 to be 429" in `server/passwordReset.test.ts`. Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1,094 files passed / 16,229 tests passed / 28 skipped / 0 failed · build 0. Required CI green on 8ad1cf82b (#2400). Live: nothing to check, test files only and no runtime path changes. Left out: the other limiter test files were scanned, not audited (section 4). `scripts/scope-check.mjs` could not run locally (ENOBUFS, #2240); its rule functions, given a bounded read, report no violation.
