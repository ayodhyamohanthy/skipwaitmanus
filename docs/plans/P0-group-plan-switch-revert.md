# P0-group-plan-switch-revert: switch the Group Plan back off until the owner's wording yes and GROUP-qa pass

| Field | Value |
|---|---|
| Task / tier | `P0-group-plan-switch-revert` / Tier 1 |
| Lane / branch | `group-plan-switch-revert` / `agent/queue/p0-group-plan-switch-revert` |
| Depends on | none |
| Priority | P0 (note line `Fixes release: e2f7ca72c505638376236188f738733a1d9ea452`; D-826) |
| Checked | main `1fc468b2f3f6506900f58c02adba65bcbd9ab5a9`, live API `4834fab273644d7b5297f2d8d325fe133c912b99`, live web `e2f7ca72c505638376236188f738733a1d9ea452`, D-826 |

## Why (evidence)

The Group Plan is a paid flow (buyer orders, checkout, candidate claim and on-behalf send). Its
release conditions were recorded before the flip and are not met:

- **D-760 (2026-12-19)** moved `GROUP-release` to `owner`: "the flip is held on the owner's one-line
  yes to that wording (D-434 (3), D-542 (3)) and on QA gaps 1–9 (real Chargebee plan/recurring
  mapping, production quote witness `group_terms_unconfirmed`, multi-seat grant `ER_DUP_ENTRY`,
  etc.)".
- **D-542 (3)** (owner, Dec 17 2026): "`GROUP-release` turns `GROUP_PLAN_ENABLED` on as soon as
  `GROUP-qa` passes on the exact commit (D-497) ... and the Group sales and consent wording is
  shown to him once for a one-line yes before the flip because legal-adjacent text stays his
  (D-434 (3))."
- **`docs/plans/assignments.json` on main**: `GROUP-release` is `owner`, `GROUP-qa` is `todo`
  (also `GROUP-checkout`, `GROUP-payments`, `GROUP-api`, `GROUP-buyer-ui`, `GROUP-candidate-ui`
  and the other open `GROUP-*` rows are `todo`).
- **`docs/qa/group-plan-acceptance.md`** (2026-12-19): "The remaining gaps below block a
  real-provider or live release; both switches stay off." The nine gaps include: (1) the
  multi-seat shared plan component fails on `token_balances_subscription_unique` with
  `ER_DUP_ENTRY`; (2) the real Chargebee adapter refuses plan/recurring components
  (`unsupported_composition`), so a real plan checkout stops there; (3) the production quote
  witness refuses `group_terms_unconfirmed`; (4) activation email enqueue is only reachable via
  admin retry; (5) `recoverRefund` has no mounted route or job caller; (6) the candidate proposal
  view exposes the numeric `buyerId` and proposal `idempotencyKey`; (7) banded plan wallets
  resolve to Free entitlements; (8) term starts at payment, not at candidate claim (D-413 (4));
  (9) the claim route returns the numeric activation-outbox id.
- **PR #3752** (`feat/group-plan-on`, commit `685aaef4f`, merged `68af2fde3` at
  2026-12-19T22:43:47Z) flipped both switches:
  - `wrangler.jsonc:86` `"GROUP_PLAN_ENABLED": "true"` (beside a comment citing
    `GROUP-plan-release (D-413)`);
  - `.github/workflows/deploy-pages.yml:112` `VITE_GROUP_PLAN: "true"`.
  Its own comment (2026-12-19T21:33:47Z) says: "The payment leg behind this is not proven ...
  A buyer who reaches the hosted page may be declined by the gateway, and that is a real person
  hitting a wall. ... It must not be described as a way to buy a group plan until a payment is
  observed end to end."
- **No decision entry** on main through D-820 records the owner's one-line yes to the Group
  sales and consent wording, nor a `GROUP-qa` pass on the exact commit (register read through
  D-817).
- **Live, 20 Dec 2026 03:15Z**: `GET https://skipwait.me/api/health` answers commitSha
  `4834fab273644d7b5297f2d8d325fe133c912b99` and the home page `git-commit` meta is
  `e2f7ca72c505638376236188f738733a1d9ea452`; both are descendants of `68af2fde3`, so both live
  releases carry the flip. `POST https://skipwait.me/api/group-plans/orders` with
  `content-type: application/json` and `{}` answers `403 {"code":"forbidden_origin","error":"Use
  SkipWait to manage a Group Plan order."}`; with `Origin: https://skipwait.me` it answers
  `401 {"code":"sign_in_required","error":"Sign in to manage a Group Plan order."}`;
  `POST https://skipwait.me/api/group-plans/delegations` with the same headers answers
  `401 {"code":"sign_in_required","error":"Sign in to consent to a permission."}`. While the
  switch is off `orderGate` (`server/groupPlanRoutes.ts:534-538`) answers
  `404 {"code":"not_available","error":"Group Plan is not available."}` before the origin and
  identity checks; the 401 proves `safeEnabled()` is true in the production container.
- On the client, `VITE_GROUP_PLAN` gates the `/groups` route (`client/src/App.tsx:311`), the
  account menu `Groups` entry (`client/src/components/AccountMenu.tsx:117`) and the
  `MyRequests` group proposals query (`client/src/pages/MyRequests.tsx:229`), so the live web
  build (built with `VITE_GROUP_PLAN: "true"`) shows them.

## Ruling (D-826)

- **Switch both flags back off on main** — the exact rollback PR #3752 documents:
  - `wrangler.jsonc`: `"GROUP_PLAN_ENABLED": "true"` → `"false"` and update the comment beside it
    to cite D-826 and the two open conditions (the owner's one-line yes to the sales and consent
    wording; `GROUP-qa` passing on the exact commit).
  - `.github/workflows/deploy-pages.yml`: `VITE_GROUP_PLAN: "true"` → `"false"` and the same
    comment update.
- Leave every Group Plan route, store, table, migration and test intact. No schema, migration,
  price, money rule, dependency, environment key or API-shape change; recovery routes keep their
  D-042 behaviour (they ignore the creation switch).
- Do not finish or move `GROUP-release`: it stays at `owner` with D-542 (3)'s two conditions
  (the owner's one-line yes to the exact Group sales and consent wording, D-434 (3); `GROUP-qa`
  passing on the exact commit with the nine gaps above closed).
- The note line `Fixes release: e2f7ca72c505638376236188f738733a1d9ea452` makes this row the
  registered repair allowed to land while the live release has red light 5 (D-520 (5), D-212).
  The change is a switch rollback only, not a schema or money-logic revert.

## What to build (`owns`)

- **`wrangler.jsonc`**: flip `GROUP_PLAN_ENABLED` to `"false"`; update the comment above it.
- **`.github/workflows/deploy-pages.yml`**: flip `VITE_GROUP_PLAN` to `"false"`; update the
  comment above it.
- **`docs/plans/P0-group-plan-switch-revert.md`**: this packet.
- **`docs/plans/assignments.json`**: this row's status to `done` only in the pull request that
  lands the fix, with the proof links in its `note`.

## Verification

- Focused: `pnpm check`; `server/configContract.test.ts` (the group flags default-off test) and
  `server/groupPlanFlags.test.ts`; `node scripts/design-token-audit.mjs`;
  `bash scripts/lint-deploy-migrations.sh`; `node scripts/check-deploy-triggers.mjs`.
- After the exact-release deploy, live readback:
  - `POST https://skipwait.me/api/group-plans/orders` with `content-type: application/json`,
    `Origin: https://skipwait.me` and `{}` answers `404 {"code":"not_available","error":"Group
    Plan is not available."}` (and with no `Origin`, the same 404 — the gate runs first).
  - `POST https://skipwait.me/api/group-plans/delegations` answers the same 404.
  - `GET https://skipwait.me/api/health` commitSha and the home `git-commit` meta equal the
    exact release that flipped both flags.
  - Signed-in `/groups` renders the not-found page, the account menu has no `Groups` entry, and
    `/requests` makes no `/api/group-plans/proposals` call (all gated on `VITE_GROUP_PLAN`).

## Stop and ask

- Stop and report `blocked` if a decision entry newer than D-826 records the owner's one-line yes
  to the Group sales and consent wording **and** a `GROUP-qa` pass on the exact commit: then the
  flip has its recorded conditions and this row must not revert it. Leave the switches as they
  are and let the CEO review decide.

## Status

- P0-group-plan-switch-revert: done — 80423ddaa — DeepSeek V4.1 Flash 1214 · e1d6 — 2026-12-20 — branch agent/queue/p0-group-plan-switch-revert, [PR #3867](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3867). Flipped `GROUP_PLAN_ENABLED` to `"false"` in `wrangler.jsonc` and `VITE_GROUP_PLAN` to `"false"` in `.github/workflows/deploy-pages.yml`, with the comments updated to cite D-826 and the two open conditions (the owner's one-line yes to the exact Group sales and consent wording; `GROUP-qa` passing on the exact commit). `server/configContract.test.ts` and `server/groupPlanFlags.test.ts` 68/68 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; live readback pending the merge and deploys.
