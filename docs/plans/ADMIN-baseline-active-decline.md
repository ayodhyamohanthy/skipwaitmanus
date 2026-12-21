# ADMIN-baseline-active-decline: the D-018 baseline’s “External referrers active” omits a referrer whose only decision is the rules-post decline

| Field | Value |
|---|---|
| Task / tier | `ADMIN-baseline-active-decline` / Tier 2 |
| Lane / branch | `admin-baseline-active-decline` / `agent/queue/admin-baseline-active-decline` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `2d97d49d4`, D-859 |

## Why

The D-018 baseline’s “External referrers active, 7 days / in the whole window” count is meant to measure
referrers who acted. `server/flowBaseline.ts:28` fixes the action set as:

```ts
const ACTIVITY_ACTIONS = new Set(["claim", "approve", "pass", "review"]);
```

D-757 added `decline` to the shared `REFERRAL_DECISION_ACTIONS`
(`shared/referral.ts:29`: `["approve", "review", "pass", "decline"]`) after a rules-post decline started
being recorded as its own transition (`server/db.ts:3421`, rules-post decline). The baseline’s decision
latency uses `DECISION_ACTIONS = new Set(REFERRAL_DECISION_ACTIONS)` (`server/flowBaseline.ts:27,144`)
and the flow-health funnel includes `decline` (`server/flowHealthFunnel.ts:16-17`), but the activity
loop (`server/flowBaseline.ts:193`) still reads the shorter `ACTIVITY_ACTIONS`. A referrer whose only
recorded transition in the window is a rules-post `decline` therefore counts as a decision for latency
and disappears from “External referrers active”.

Fixture on main `2d97d49d4` (`buildFlowBaseline`, fixed clock 2026-12-20 12:00 UTC, one fresh external
referrer at `acme.com`, one declined request created a day ago, one `decline` transition a minute ago):

```
FIXTURE decline active: {"activeLast7Days":0,"activeInWindow":0,"excludedOperatorDomains":[]} latency sample: 1
FIXTURE approve active: {"activeLast7Days":1,"activeInWindow":1,"excludedOperatorDomains":[]} latency sample: 1
```

The same referrer and request with `approve` count as active; with the real `decline` action they do not,
while the latency sample still counts the decision.

### Duplicate check

D-757 (`COMPANY-response-decline-action`) added `decline` to `REFERRAL_DECISION_ACTIONS` and the direct
lists for the company reply signal, latency, flow-health funnel and v1 metrics; it did not touch
`ACTIVITY_ACTIONS` in `server/flowBaseline.ts`. D-794 (`ADMIN-baseline-active-reverify`, done) applied
work-email freshness to the same activity loop. Board and open PRs checked 20 Dec 2026: no open row or
pull request adds `decline` to the baseline activity set.

## What to build (`owns`)

- **`server/flowBaseline.ts`**: include `decline` in the activity set by deriving it from the shared
  source, e.g. `const ACTIVITY_ACTIONS = new Set<string>(["claim", ...REFERRAL_DECISION_ACTIONS]);`
  (or add `"decline"` explicitly with a comment naming D-757); leave the decision-latency set, the
  freshness filter from D-794, the operator-domain exclusion and every other baseline metric unchanged.
- **`server/flowBaseline.test.ts`** (red first): a fresh external referrer whose only transition is
  `decline` counts in `externalReferrers.activeLast7Days` and `activeInWindow`, beside an `approve` or
  `pass` control; a `decline` from an operator domain or a stale/bounced referrer still does not count;
  existing activity fixtures stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, API shape, switch, environment key, dependency, provider call, price, money,
login, identity, privacy, legal-text or ranking-order change; aggregate admin count only.

## 10/10 precheck (D-437)

- **Any admin:** “External referrers active” counts every verified external referrer who acted in the
  window, including one who declined a rules request; the wording and panel stay unchanged.
- **Truth:** the activity set and the decision-latency set use the same shared decision actions; a
  recorded decision is never invisible to the active count.
- **Other inputs unchanged:** operator-domain and freshness exclusions stay as D-794 fixed them;
  claim/approve/pass/review counts keep today’s behaviour.
- **Failure stays honest:** aggregate counts only; no new source read or provider call.
- **No new cost or risk:** one constant derives from the existing shared array.

## Acceptance

- Red-first `server/flowBaseline.test.ts`; existing baseline/flow-health/admin-ops suites stay green;
  `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI green on the exact head
  (D-082).

No schema, migration, API shape, switch, environment key, dependency, provider call, price, money,
login, identity, privacy, legal-text or ranking-order change.

## Sources

- Fixture run 20 Dec 2026 on main `2d97d49d4` (temporary vitest, then deleted): decline-only referrer →
  `externalReferrers {activeLast7Days:0, activeInWindow:0}`, `decisionLatency.sampleSize: 1`; approve
  control → `{activeLast7Days:1, activeInWindow:1}`.
- Code on main `2d97d49d4`: `server/flowBaseline.ts:27-28,144,193`; `shared/referral.ts:29`;
  `server/db.ts:3421`; `server/flowHealthFunnel.ts:16-17`.
- Decisions: D-018, D-757, D-794, D-153, D-437, D-434, D-515, D-085.

## Status

- 20 Dec 2026: done — a8e999e93 — DeepSeek V4.1 Flash · 9bb0 — branch agent/queue/admin-baseline-active-decline. `server/flowBaseline.ts` now derives `ACTIVITY_ACTIONS` from `["claim", ...REFERRAL_DECISION_ACTIONS]`, so a rules-post `decline` (D-757) counts as external referrer activity beside approve and pass, while the D-794 freshness rule and operator-domain exclusion still apply. Red-first tests in `server/flowBaseline.test.ts` failed 2 (the new decline cases, with 42 existing tests passing) before the change and pass 44/44 after. `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` are green. The full local vitest run produced 17 failures across 15 files; isolated reruns pass all but three macOS-host git hook/path tests (`scripts/branchHygiene.test.ts`, `scripts/syncClone.test.ts`, `scripts/syncTidy.test.ts`), which fail on this host also on clean main and are unrelated to this change; required PR CI is the suite of record. Live `/admin/flow-health` readback after deploy is unverified (admin sign-in is not available in this session).
