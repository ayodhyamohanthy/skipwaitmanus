# ADMIN-baseline-hired-outcome: the D-018 weekly outcome counts a Hired ask as Expired, not Accepted

| Field | Value |
|---|---|
| Task / tier | `ADMIN-baseline-hired-outcome` / Tier 2 |
| Lane / branch | `admin-baseline-hired-outcome` / `agent/queue/admin-baseline-hired-outcome` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `eee280ce3`, D-736 |

## Why

The admin flow-health baseline's "Baseline by UTC week" table has an **Accepted** column and an
**Expired** column (`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:36,39`: "Outcome is
the ask's state now, grouped by the week it was created"). `outcomeOf` in `server/flowBaseline.ts:40-45`
classifies by the request's current status only:

```ts
if (["approved", "intro_made", "interview", "offer"].includes(status)) return "accepted";
if (status === "closed") return "expired";
```

But "closed" is also how a **Hired** referral ends. `updateReferralProgress` writes
`action: "progress", toStatus: "closed"` for the Hired milestone (`server/db.ts:5423-5427`
"FIRSTVISIT-hired-ending": "An accepted request reaches 'closed' through progress only at the
Hired milestone"; `:5441`), and the referrer record treats the same status as hired
(`shared/referrerRecord.ts:80`: `if (status === "closed") return "hired"`). The public impact count
already says a closed ask counts as accepted only when an acceptance transition exists
(`server/db.ts:4511`), and progress to `closed` is only allowed from an accepted status
(`server/db.ts:5438-5440`).

Since D-174 stopped unclaimed expiry, a newly closed ask is a hire, so the weekly table counts
hired referrals in **Expired** and drops them from **Accepted**. The same screen's "Expiries"
card counts the sweep's `expire` events (`server/flowBaseline.ts:105-115`), so it contradicts the
table, and the "Referred ≤7d" column counts the same ask while "Accepted" is 0.

A fixture run on main `eee280ce3` (temporary vitest, then deleted): one Hired ask (approve →
progress intro_made → interview → closed), one expired ask (`expire` → closed) and one legacy
closed ask with no transition, all created in the latest week:

```
latest week: {"weekStart":"2026-12-14","asks":3,"accepted":0,"passed":0,"expired":3,"declined":0,"withdrawn":0,"waiting":0,"uncovered":3,"referredWithin7Days":1}
expiries: {"total":1,"last7Days":1}
```

`accepted: 0, expired: 3` while `expiries.total: 1` and `referredWithin7Days: 1` — the hired ask
is shown as expired. No open row or pull request covers this.

## What to build (`owns`)

- **`server/flowBaseline.ts`**: build a `hiredClosedIds` set from the window's transitions where
  `action === "progress" && resultingStatus === "closed"` (the Hired milestone), and pass it to
  `outcomeOf(request, wasPassed, wasHired)` so a `closed` request with that transition counts as
  `accepted`; a `closed` request closed by `expire` (or a legacy closed row with no transition)
  stays `expired`. Keep the `expiries` card, every other bucket and metric unchanged.
- **`server/flowBaseline.test.ts`** (red first): a closed request with a `progress` →
  `closed` transition counts in `accepted` and not `expired`; a closed request with an `expire`
  transition stays `expired`; a closed row with no transition stays `expired`; the existing
  closed-with-expire fixture stays green. Add a week assertion that `accepted + expired` still
  equals the closed/decided asks.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

## 10/10 precheck (D-437)

- **Any admin:** the weekly table's Accepted column includes hired referrals and Expired matches
  the Expiries card; loading, empty and error states unchanged.
- **Truth:** one closing-transition rule (`progress` → `closed` = Hired; `expire` = expired) shared
  with `shared/referrerRecord.ts` and `server/db.ts`.
- **Privacy:** aggregate counts only; no person, email or request row leaves the server; admin-gated.
- **No new cost or risk:** one filter over the transitions the builder already loads; no provider
  call, schema, migration, switch or dependency.
- **Failure stays honest:** a legacy closed row with no transition stays Expired (never guessed as
  accepted), matching `server/flowBaseline.test.ts:42`.

## Acceptance

- Red-first tests fail before the change (hired closed counts expired) and pass after; baseline,
  flow-health and admin-ops suites stay green; `pnpm check`, token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; live `/admin/flow-health` readback after deploy.

No schema change, no migration, no API shape, no panel copy, no switch, no environment key, no
dependency, no provider call, no price, money-rule, login, identity or privacy change (aggregates
only).

## Status

- ADMIN-baseline-hired-outcome: done — DeepSeek V4.1 Flash 1214 · 9777 (re-sync) — 2026-12-28 — the fix merged on 2026-12-19 as PR #3617 (merge `b4b7bf1154a2`): red-first test 1d453abcc, fix 139e0e97d (`hiredClosedIds` from progress-to-closed transitions passed to `outcomeOf`); on main `60491d1c9` `server/flowBaseline.ts:43-52,73-75,130` carries it and `server/flowBaseline.test.ts:74` pins the Hired-closed-as-accepted case; the row was still `todo` and is set to `done` by this re-sync; live `/admin/flow-health` readback is unverified (no admin session).
