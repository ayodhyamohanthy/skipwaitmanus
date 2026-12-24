# D-057 continuity QA matrix: finish the remaining composed journeys, races, recovery and captures

Status: registered by CEO review D-746 (D-085, D-200) from the blocked `D-057-referrer-continuity.release` row, 2026-12-19.
Focus: finish the remaining composed QA matrix for D-057 personal-login continuity on a fresh branch, with both creation switches off.

## Finding (19 Dec 2026; main `99c35d9dc`)

`D-057-referrer-continuity.release` is P0 RED and reported blocked on the packet's evidence gates. Its dependency
`D-057-referrer-continuity.qa` landed the first composed real-MySQL slice in PR #1835 (`9bfd0cffb`:
`e2e/referrer-continuity.e2e.ts` + `e2e/fixtures/referrerContinuity.ts`, 3/3 local pass, PROOF.md) and the QA
report says the row stays todo: the remaining matrix (real provider/callback framing, two-connection races,
response-loss/crash, employment, revocation/suspension, old-work policy refusal, own-employer, founder
protection, Find, flags-off, D-433 journeys and signed-in 1280/390 captures) is unfinished. Because PR #1835
merged, the picker treats the QA row as done (landed evidence) while its `status` stays `todo`, so the remaining
QA matrix is not pickable and the release row's block holds the queue.

The release row's remaining gates also need the owner's real WorkOS password/inbox and Google method
attestations, same-account later sign-ins, exact-release verification and the 24-hour Sentry watch (D-434
reserved list: steps that need his own accounts stay his).

## Fix

- Finish the remaining composed QA matrix on a fresh branch `agent/queue/d057-continuity-qa-matrix` (the QA
  row's branch PR merged, so a fresh branch is needed for the picker to hand it out): the remaining items 3-12
  of the QA packet's journey matrix (two-connection races, response-loss/crash, revocation/suspension, employer
  change and gap, old-work policy refusal, own-employer, founder protection, Find, flags-off) and the D-433
  journeys, with signed-in 1280/390 captures and the real-MySQL composed server. Both creation switches stay
  off; simulated provider attestations stay explicit and are not release proof.
- Update the QA packet status and the release packet evidence checklist with the exact results. No production
  source, switch, schema, migration, provider, price, money, login, identity, privacy or legal-text change.

## Owns

`e2e/referrer-continuity.e2e.ts`, `e2e/fixtures/referrerContinuity.ts`,
`design/goal-ui/captures/d057-continuity/qa/**`, `docs/plans/D-057-referrer-continuity-qa.md`,
`docs/plans/D-057-referrer-continuity-qa-matrix.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **Truth:** every remaining QA matrix item has a real composed run or an explicit, named gap; no simulated
  provider result is called release proof (D-153, D-547).
- **Any seeker, desktop or phone:** signed-in 1280/390 captures for the Settings/record/Find surfaces.
- **Edge states:** races, response loss, crash, revocation, suspension, old-work policy refusal, own-employer,
  founder protection and flags-off are each exercised.
- **No new cost or risk:** no production source, switch, schema, migration, provider, price, money, login,
  identity, privacy or legal-text change; both creation switches stay off.
- **Privacy:** synthetic fictional fixtures only; no real founder session or personal data in captures.

## Acceptance

- Red-first or composed real-MySQL runs for the remaining matrix items 3-12 and the D-433 journeys pass on the
  composed server; signed-in 1280/390 captures inspected; `pnpm check`, focused tests, `pnpm build`; required
  CI green on the exact head; the QA and release packets record the exact results and any remaining gap.
- Both creation switches stay off; the release row stays at `owner` until the owner's provider attestations and
  the 24-hour watch are available.

## Sources

- `docs/plans/D-057-referrer-continuity-qa.md` (journey matrix items 1-12, D-433 journeys, verification and
  done); `docs/plans/D-057-referrer-continuity-release.md` (evidence gates, owner ask); PR #1835 (`9bfd0cffb`);
  D-057, D-245, D-398, D-400, D-406, D-408, D-414, D-415, D-433, D-434, D-547, D-618, D-085, D-200.

## Status

- D-057-referrer-continuity.qa-matrix: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch agent/queue/d057-continuity-qa-matrix.
- Evidence: `e2e/referrer-continuity.e2e.ts` + `e2e/fixtures/referrerContinuity.ts` now run 13 composed real-MySQL tests (13 passed, 4.5s) covering matrix items 3-10 and 12 and the D-433 hand-back: two-connection races (P vs Q, explicit linking vs ordinary first login), response loss/replay and a real MySQL trigger mid-transaction rollback, revocation/suspension/another-account/expiry/stale sign-in, employment move with the real `handBackOldWorkTx` disposition and old-company access refusal, gap with and without a personal login, `active_referrals_require_policy` refusal with unchanged data, own-employer guard across directory domains/subdomains/replays/unverified email, founder protection (direct, sibling, verified alias, self-service linking), and flags-off durability. Focused Vitest continuity suites 9 files / 199 tests pass; `pnpm check` clean; cleanup leaves zero fixture rows. Proof: `design/goal-ui/captures/d057-continuity/qa/PROOF.md`. Named gaps: real WorkOS password/inbox and Google attestations, same-account later sign-ins, exact-release verification and the 24-hour watch (owner release prerequisites in the release packet); Find/Settings/record browser captures at 1280/390/320 with the switch on (the UI is behind `REFERRER_CONTINUITY_ENABLED = false`; component tests cover the sheets/nudge/panel, no switch-on browser capture in this slice); and a millisecond `TIMESTAMP(0)` rounding finding for the owning implementation row (`profiles.workEmailVerifiedAt` rounds up when `now` has milliseconds, so `readContinuityEmploymentTx` refuses `identity_review_required`; the composed tests use a whole-second application clock as the unit tests do). Both creation switches stay off; the release row stays at `owner`.
