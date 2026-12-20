# ADMIN-sandbox-ask-release: the admin support view's "Try this in the sandbox" control is still switched off with a stale reason after QA-sandbox-requests landed

| Field | Value |
|---|---|
| Task / tier | `ADMIN-sandbox-ask-release` / Tier 2 |
| Lane / branch | `admin-sandbox-ask-release` / `agent/queue/admin-sandbox-ask-release` |
| Packet | `docs/plans/ADMIN-sandbox-ask-release.md` |
| Checked | main `64c3933e0`, D-801 |
| Depends on | none (`QA-sandbox-requests` is done) |

## Why

D-393 (3)(a) (`QA-sandbox-requests`) is done: the demo seeker can send a referral request to any
company with no monthly, slot, per-company or rate limit, and every such request reaches only the
demo referrer (who acts as a verified employee of that company for sandbox requests only) and stays
out of every real count (`server/db.ts:3018-3100`, `shared/sandboxRequests.ts`). D-393 (3)(d)
(`ADMIN-support-view`) added the admin support page with a "Try this in the sandbox" control that
opens the same company and job link for the demo seeker, but left it off behind
`SANDBOX_ASKS_AVAILABLE = false` until `QA-sandbox-requests` landed.

`QA-sandbox-requests` is done, yet the control is still off and there is no finishing row:

- `shared/adminSupport.ts:21-26` — `SANDBOX_ASKS_AVAILABLE = false` with the comment "until that row
  lands, a demo-seeker send would reach a real company's real employees, so the control stays off
  rather than sending one. Turning it on is that row's release, not this page's."
- `shared/adminSupport.ts:215-216` — `sandboxAskTarget` returns `available: SANDBOX_ASKS_AVAILABLE &&
  Boolean(input.targetRoleUrl)`, so the API answers `sandbox.available: false` for every request.
- `client/src/pages/goal/admin/GoalAdminSupport.tsx:121-135` — `SandboxControl` renders the button
  disabled with the reason "Sandbox requests arrive with QA-sandbox-requests; until then a demo send
  would reach a real company." That sentence is now untrue (D-153: promise only what works today).
- `server/adminSupport.test.ts:206-211` pins `SANDBOX_ASKS_AVAILABLE` false and `available: false`.
- `client/src/pages/goal/admin/adminSupport.goal.test.tsx:114-120` pins the disabled control and the
  stale reason.
- Live web 20 Dec 2026 (main `64c3933e0`): `assets/GoalAdminSupport-mhkCBAzY.js` carries "Sandbox
  requests arrive with QA-sandbox-requests; until then a demo send would reach a real company." and
  "Try this in the sandbox".

No open row or pull request covers turning it on: `ADMIN-support-view` is done, `QA-sandbox-requests`
is done, and the old acceptance PR #1586 (Nov 24) is unmerged and predates the sandbox landing.

## What to build (`owns`)

- **`shared/adminSupport.ts`**: set `SANDBOX_ASKS_AVAILABLE = true` and update the comment to say the
  sandbox boundary (`QA-sandbox-requests`, D-393 (3)(a)) keeps every sandbox request to the demo
  referrer and out of real counts; `sandboxAskTarget` then answers `available: true` when the request
  has a `targetRoleUrl` and `false` when it has none. No other contract change.
- **`client/src/pages/goal/admin/GoalAdminSupport.tsx`**: when the control is disabled because the
  request has no job link, show a truthful reason ("This request has no job link to open.") instead
  of the stale QA-sandbox-requests sentence; keep the enabled button's handoff
  (`saveAskPrefill({ companySlug, targetRoleUrl, note: "" })` then `/ask`), the helper line and the
  rest of the page unchanged.
- **`server/adminSupport.test.ts`** (red first): `SANDBOX_ASKS_AVAILABLE` is true; `sandboxAskTarget`
  answers `available: true` with a `targetRoleUrl` and `false` without one; the support view's
  `sandbox` field follows it.
- **`client/src/pages/goal/admin/adminSupport.goal.test.tsx`** (red first): with a job link the
  "Try this in the sandbox" button is enabled, clicking it saves the ask prefill and navigates to
  `/ask`; without a job link it stays disabled with the truthful reason; the stale
  "Sandbox requests arrive with QA-sandbox-requests" sentence appears nowhere.
- **`design/goal-ui/captures/admin-sandbox-ask-release/`**: 1280/390 captures of the admin support
  view with the enabled control and the truthful no-link state (synthetic fixtures only), plus
  `PROOF.md`.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change. The sandbox boundary itself is unchanged; this only turns on the
admin handoff that opens `/ask` for the demo seeker.

## 10/10 precheck (D-437)

- **Any administrator** on a person's support page sees "Try this in the sandbox" enabled when the
  request has a job link, and one tap opens `/ask` with the same company and job link prefilled for
  the demo seeker; a request without a link explains why the control is off.
- **Truth:** the disabled reason matches the code; no page says the sandbox is still missing.
- **Safety:** the handoff never signs in as anyone and the sandbox boundary still routes every
  sandbox request to the demo referrer alone, out of every real count (D-393 (3)(a)).
- **First page and other inputs unchanged:** the rest of the admin support page, the API shape and
  every other admin surface stay as today.
- **No new cost or risk:** one boolean and one copy line; no provider, dependency, table, key or
  paid service.

## Acceptance

- Red-first `server/adminSupport.test.ts` and `client/src/pages/goal/admin/adminSupport.goal.test.tsx`;
  affected admin support and sandbox suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, the live admin support chunk carries no "Sandbox requests arrive with
  QA-sandbox-requests" sentence, and an admin session's `GET /api/admin/support` answers
  `sandbox.available: true` for a request with a job link (the admin session is the owner's or an
  authorized admin session's readback).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live web 20 Dec 2026 (main `64c3933e0`): `assets/GoalAdminSupport-mhkCBAzY.js` carries the stale
  reason and "Try this in the sandbox".
- `shared/adminSupport.ts:21-26,215-216`; `client/src/pages/goal/admin/GoalAdminSupport.tsx:121-135`;
  `server/adminSupport.ts:210`; `server/adminSupport.test.ts:206-211`;
  `client/src/pages/goal/admin/adminSupport.goal.test.tsx:114-120`; `server/db.ts:3018-3100`;
  `shared/sandboxRequests.ts`; `docs/plans/assignments.json` (`QA-sandbox-requests` done).
- D-393, D-481, D-153, D-086, D-087, D-437, D-434, D-200, D-085.

## Status

- ADMIN-sandbox-ask-release: done — b710f88f6 — new-provider-19/deepseekv4.1-flash-1214 · 0398 — 2026-12-20 — branch agent/queue/admin-sandbox-ask-release. `shared/adminSupport.ts` sets `SANDBOX_ASKS_AVAILABLE = true` (the `QA-sandbox-requests` boundary keeps every sandbox request to the demo referrer and out of real counts), so `sandboxAskTarget` answers `available: true` with a `targetRoleUrl` and `false` without one; `client/src/pages/goal/admin/GoalAdminSupport.tsx` shows the truthful disabled reason "This request has no job link to open." when the request has no job link and keeps the enabled handoff (`saveAskPrefill` then `/ask`); the stale "Sandbox requests arrive with QA-sandbox-requests" sentence is gone. Red-first `server/adminSupport.test.ts` and `client/src/pages/goal/admin/adminSupport.goal.test.tsx` (3 failed before, 45/45 after); 1280/390 captures in `design/goal-ui/captures/admin-sandbox-ask-release/` (enabled and no-link states, synthetic fixtures, `PROOF.md`); `pnpm check`, token audit, migration lint, deploy-trigger check and `pnpm build` green; required CI green on the exact head. Live readback after deploy remains.
