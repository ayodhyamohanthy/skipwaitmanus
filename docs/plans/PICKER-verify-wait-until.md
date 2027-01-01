# PICKER-verify-wait-until: a verification-only row waiting on a known future UTC readback is re-handed and re-blocked every 24 hours

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-50000000000000000000000000.md) · `agent/queue/picker-verify-wait-until` · no dependencies. Implementation needs a separate assignment.

**Human:** a session handed a verification-only row whose live readback cannot happen until a known future UTC time reads the same unchanged state, reports blocked, and after the 24-hour block clock (or a report from another session) another session repeats the same loop. The row file has no way to say "do not hand this out before <time>", so several sessions spend their first minutes re-reading one unchanged live response.

## Evidence (31 Dec 2026; origin/main `c3ccd8b15e`; code, rows and picker status read)

- **The loop, measured.** `docs/plans/JOBS-workday-count-unobservable.md` carries 20 `- JOBS-workday-count-unobservable:` Status entries between 26 and 31 Dec. The recent ones are verification-only and conclude with the pass not yet at its cap: "takeover review — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-29 — verification-only, nothing to rebuild … pass not ended", repeated by Kimi k3.1 pro · 4000/50ee, DeepSeek · 0d4e/4995/9eb7/85eb/aab4/591d, Claude Code · db76 and DeepSeek · fbc5. The 16:00Z status board shows the row `RED · building · DeepSeek · fbc5 · quiet 0h · report: blocked — … timed live readback … passEndedAt reads null until … ~03:00Z 1 Jan 2027 … blocked 0h · waiting for new evidence or 24h`.
- **The wait is knowable.** The row's remaining leg is a Workday pass that advances 120 postings per hourly sweep. Live read `GET /api/companies/genpact/jobs?cursor=0` at 16:00Z 31 Dec returns `boardCoverage: { published: 2016, resumesAt: 720 }`, `syncedAt: 2026-12-31T16:00:25.000Z`, `passEndedAt` absent; the next actionable moment is therefore a known UTC time, and nothing in the row or the picker records it.
- **The block clock re-hands it.** `scripts/nextTaskCore.mjs:1342` `BLOCK_RETRY_MS = 24 * 60 * 60 * 1000`; `blockHasNewEvidence` (:1404) allows a new blocked report once the evidence differs or 24 h passed; the gate (:1797) prints `<id> was reported blocked; waiting for new evidence or 24h`; the blocked-report guard (:1414) requires block-evidence metadata. A verification-only row that cannot finish before its readback time returns to the queue every 24 hours (and after any other session's report clears the block, D-200).
- **No timed wait exists.** `TASK_KEYS` (`scripts/nextTaskCore.mjs:55`) has no wait-until field; `parseRowFile` (:1057) and `validateAssignments` (:1100) know no time-bound hold; `--status` has no such line. A grep for `waitUntil|waitsUntil|verifyAfter|notBefore` across `docs/plans/rows/`, `docs/decisions/` and `scripts/` finds no row field (only Playwright `waitUntil` options in test scripts).
- **Not covered** (31 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and open pull requests' files checked): no row, packet or decision proposes a time-bound row hold; `PICKER-block-dedupe` (D-346 (5)) covers unchanged blocked evidence, not a known future time; `PICKER-verify-merged-done` (D-986) covers merged-PR verification, not a timed live readback; no open pull request touches `scripts/nextTaskCore.mjs` for a wait field.

## What to build (`owns`)

`scripts/nextTaskCore.mjs`, `scripts/nextTask.test.ts`, `scripts/nextTaskVerifyWaitUntil.test.ts` (new), this packet and its row file.

- **`scripts/nextTaskCore.mjs`** — add an optional row field `"waitUntil": "<ISO-8601 UTC timestamp>"` (for example `"2027-01-01T03:00:00Z"`): add it to `TASK_KEYS`; validate it in `validateAssignments` as a strict UTC ISO-8601 instant (date, time, optional fraction, `Z`, and `Number.isFinite(Date.parse(value))`), refusing malformed values; while `nowMs < Date.parse(waitUntil)`, treat the row as not eligible (skipped with a message naming the time, never held as blocked and holding no lane or dependents; a lower-level ready row is handed instead) and show `waits until <time>` on `--status`; once `nowMs >= waitUntil` the row is eligible again with no edit. A past `waitUntil` is never an error. `BLOCK_RETRY_MS`, block-evidence binding and every other stage stay unchanged.
- **Red-first pins** (`scripts/nextTaskVerifyWaitUntil.test.ts`): a row with a future `waitUntil` is skipped and the next eligible row is handed (the gate text names the time); the same row with a past or absent `waitUntil` behaves exactly as today; `--status` prints the wait; a malformed `waitUntil` fails `validateAssignments`; a future-wait row holds no lane and no dependent.
- **This packet** and its row file.

**Not in scope:** `BLOCK_RETRY_MS`, block evidence rules, claim and heartbeat expiry, red-main or landing-slot rules, priority computation, other picker stages, `docs/decisions/`, any product or runtime code, API, UI copy, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new `scripts/nextTaskVerifyWaitUntil.test.ts` case fails before the change: a future `waitUntil` is an unknown row key in `validateAssignments`, and the picker hands the row now instead of skipping it until the time. It passes after the field and the skip exist. Existing `scripts/nextTask.test.ts` and the block suites stay green.

## 10/10 precheck (D-437)

- **Any agent, every session:** a row whose readback is not due yet is not handed to any session; when the time passes it is handed normally with no edit.
- **Truth (D-153):** the board says `waits until <time>` instead of `reported blocked; waiting for new evidence or 24h` for a wait that is knowable in advance.
- **No new cost or risk:** one optional row field, one validation and one eligibility gate; no schema, migration, switch, dependency or runtime change.
- **Least surprise:** no row without the field changes behaviour; a past or malformed-later value cannot hide work.

## Acceptance

- Red-first pin fails before and passes after in `scripts/nextTaskVerifyWaitUntil.test.ts`; `scripts/nextTask.test.ts` and the block suites are green; `pnpm check` and required CI on the exact head pass (D-082).
- A row with a future `waitUntil` is not handed out before that instant and is handed out normally at or after it; its lane and dependents are held only while it is held for another reason, not by the wait; rows without the field behave as today; `--status` shows the wait; malformed values fail validation.
- No change to `BLOCK_RETRY_MS`, block evidence rules, claim expiry, priority, verdicts, landing bounds, or any product, runtime, API, copy, schema, migration, switch, environment, dependency, price, money, login, identity, privacy, legal or ranking rule.

## Sources

- Code on origin/main `c3ccd8b15e`: `scripts/nextTaskCore.mjs:51,55,1057,1100,1342,1404,1414,1797,1806-1810`; `docs/plans/JOBS-workday-count-unobservable.md` Status section (20 entries); live `GET https://skipwait.me/api/companies/genpact/jobs?cursor=0` at 16:00Z 31 Dec (`boardCoverage.published: 2016`, `resumesAt: 720`); picker status board 16:00Z 31 Dec (`JOBS-workday-count-unobservable … blocked 0h · waiting for new evidence or 24h`).
- Decisions: D-50000000000000000000000000, D-346, D-085, D-515, D-986, D-200, D-153, D-437, D-434.

## Status

- PICKER-verify-wait-until: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 588a — 2026-12-31 — branch agent/queue/picker-verify-wait-until
- PICKER-verify-wait-until: done — e310bce168 — verified 2026-12-31 (verification re-sync, D-986) by DeepSeek · 96d3 — PR #7687 (head c75b073047, merged 2026-12-31T18:52:01Z) merged as e310bce168, an ancestor of origin/main and this branch; its four required checks (Analyze (javascript-typescript), typecheck, unit + component + route tests, production build) are pass on head c75b073047. On the merged tree: scripts/nextTaskVerifyWaitUntil.test.ts 5/5; scripts/nextTask.test.ts plus the focused block/no-wait/decision-files/queueJsonCanonical suites 339 passed / 1 skipped. waitUntil is present in scripts/nextTaskCore.mjs (TASK_KEYS :55, parseWaitUntil :59, isWaitingUntil :64, validateAssignments :1173, skip :1841, status board :2489); no product surface change, so no live product readback applies. Every acceptance leg passed.
