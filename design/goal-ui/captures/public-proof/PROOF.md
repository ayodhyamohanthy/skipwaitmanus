# PROOF-public — public proof section captures (2026-12-18)

Task `PROOF-public` (D-088, D-426 floors), branch `agent/queue/proof-public`, session
`new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 9a61`.

## What was captured

The production build (`pnpm build`, `dist/public`) served statically; `/how-it-works` was loaded
with Playwright (Chromium) and `GET /api/public-proof` answered by an intercepted **fictional**
fixture report (no production data, no real accounts):

- **shown** — 4 answered requests by 4 different deciding referrers (3 accepted → 75%), median first
  answer 3 hours, 3 completed referrals, and one consented company bucket: Acme — Interview 3 · Hired 5.
- **insufficient** — empty facts: every block shows its honest floor sentence with its source and
  date, and no number.

The cookie banner was dismissed ("Got it") before each element screenshot; the full public-proof
section is captured at 1280×900, 390×844 and 320×568.

| File | State | Width | Horizontal overflow | Page errors | Source + date shown |
| --- | --- | --- | --- | --- | --- |
| `shown-1280.png` | shown | 1280 | none | 0 | yes |
| `shown-390.png` | shown | 390 | none | 0 | yes |
| `shown-320.png` | shown | 320 | none | 0 | yes |
| `insufficient-1280.png` | insufficient | 1280 | none | 0 | yes |
| `insufficient-390.png` | insufficient | 390 | none | 0 | yes |
| `insufficient-320.png` | insufficient | 320 | none | 0 | yes |

Each figure prints its live source and UTC date (`SkipWait referral records · as of 2026-12-18`;
consented outcomes: `Self-reported by people using SkipWait, not employer-verified · as of
2026-12-18`). No number appears below its k-anonymity floor.

## Automated proof

- `shared/publicProof.test.ts` (14): floors, 90-day window, earliest decision, rounding,
  consented bucket order/cap, malformed facts rejection, strict schema.
- `server/publicProofRoutes.test.ts` (8): 200 with `public, max-age=300` and no identity fields;
  404 `not_available` with `no-store` while off; 503 `temporarily_unavailable` with `no-store`,
  never fabricated zeros; `decisionsToFacts` earliest/tie-break and sandbox/operator/admin/suspended/
  unresolved-actor exclusions.
- `client/src/pages/goal/home/publicProof.test.tsx` (7): shown figures with source/date, honest
  insufficient lines with no zero, 404 renders nothing, error + working retry, offline without
  fetching, loading state, and the section mounted on `/how-it-works`.
- Regression: landing/prerender/how-it-works suites 39 tests green; the landing still fetches
  nothing (`home.snapshotParity.test.tsx`).
- Full gate on the branch merged with `origin/main`: `pnpm check` 0, token audit OK, migration lint
  OK, deploy triggers OK, build 0; full Vitest 22,378 passed / 59 skipped with 5 failures, of which
  `scripts/briefContract.test.ts` was fixed by keeping `docs/BRIEF.md` at its main size (passes
  alone with `passkeyLogin` 120/120) and the remaining are the known macOS process flakes
  (`branchHygiene`, `syncClone`, `syncTidy`).

Local MySQL was not available on this machine, so the SQL loader was verified through its pure
functions and the outcome projection it reuses (`companyOutcomeCounts.test.ts`), not against a live
database. Required CI, landing, canonical deploy and the live `/api/public-proof` readback remain
unverified here.
