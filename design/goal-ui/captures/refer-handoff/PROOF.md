# REFER-handoff capture and journey proof (D-556, D-577)

Mounted surface: `client/src/components/referrer-review/Handoff.tsx` inside `client/src/components/referrer/ClaimedReview.tsx`
on `/referrer?request=601`, with `REFER_HANDOFF_ENABLED = true` (`shared/referHandoff.ts`; setting it false is the rollback that hides the panel and makes `POST /api/referrer/handoff` answer 404).

Fictional referrer/session and request only; every `/api` call is answered over loopback by `capture.mjs` (no real account, database or message).
Reproduce: `pnpm build && node design/goal-ui/captures/refer-handoff/capture.mjs`.

| State | 1280 | 390 | Checks |
|---|---|---|---|
| Claimed review with the "Hand off to a colleague" entry point | `review-1280.png` | `review-390.png` | Approve/Decline present; entry point under the decision; scrollWidth = clientWidth |
| One-line hand-off form opened and filled | `handoff-form-1280.png` | `handoff-form-390.png` | colleague work-email field, 140-char note counter, no overflow |
| Honest confirmation | `handoff-success-1280.png` | `handoff-success-390.png` | "Handed off." + "Handed off to your colleague. They decide freely."; Approve and Decline are disabled; no overflow |
| Plain refusal (`colleague_not_found`) | `handoff-error-1280.png` | `handoff-error-390.png` | server sentence shown as `role="alert"`; no success state; no overflow |

`results.json`: 8/8 screens at 1280 and 390 with `errors: []`, `unmocked: []`, and `scrollWidth === clientWidth` (zero horizontal overflow).

Focused tests at the same source state: `server/referHandoffRoutes.test.ts` (27, cross-user, privacy, blocks, employment, cap, replay, money unchanged), `server/referrerSessionGate.test.ts` (77, `POST /api/referrer/handoff` gated), `client/src/components/referrer/claimedReview.test.tsx` (14, mount switch/rollback, one operation id, confirmation, refusal), `client/src/components/referrer-review/handoff.test.tsx` (8), `shared/referHandoff.test.ts` (15), `client/src/components/goal/goalBoundary.test.ts` and `scripts/goalUiCoverage.test.ts` — 148 focused tests across the seven files.

Unverified until deploy: the live D-393 sandbox journey (sender hands off, colleague sees the notice and decides, no money changes) and the canonical exact-release check; both follow the deployed merge (D-547).
