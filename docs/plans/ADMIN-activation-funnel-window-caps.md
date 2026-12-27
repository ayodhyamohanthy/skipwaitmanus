# ADMIN-activation-funnel-window-caps: the activation funnel's sign-in and draft reads take the newest 5,000 in-window rows, not the whole 30-day window

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1483.md) · `agent/queue/admin-activation-funnel-window-caps` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder reads `/admin/flow-health` → Activation funnel, whose subtitle says "Last 30 days, counted from existing server rows and auth events." Two of the reads behind it — successful sign-in auth events and `ask_draft.saved` rows — stop at the newest 5,000 in-window rows, and the auth read also lets referrer/admin sign-ins eat the cap before the builder discards them. Past 5,000 in-window rows, the older in-window events are silently dropped and the 30-day Sign in / Drafted figures and Request conversion skew. Same defect class as the sign-in code read just fixed by D-1420.

## Evidence (28 Dec 2026; main `d7aa315af`)

- **Panel promise.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:120`: Activation funnel subtitle `Last ${health.activationFunnel.windowDays} days, counted from existing server rows and auth events. Counts only — no person, address or request text.`
- **Auth read cap.** `server/db.ts:4923-4926` selects `action, outcome, actorUserId, metadata, createdAt` from `operationalActivityLogs` where `action in ACTIVATION_SIGN_IN_ACTIONS`, `outcome = "success"`, `createdAt >= activationSince`, ordered `desc(createdAt)`, `.limit(5000)`. `ACTIVATION_SIGN_IN_ACTIONS` (`shared/activationFunnel.ts:55-62`) includes referrer-only `auth.work_email_code_verified` and shared password/passkey actions; the builder discards non-seeker planes (`:255-262`).
- **Draft read cap.** `server/db.ts:4928-4931` selects `actorUserId, createdAt, role, userSuspended, personSuspended` from `operationalActivityLogs` left-joined to `users` and `canonicalPeople`, `ask_draft.saved` + `outcome = "success"` + `createdAt >= activationSince`, `desc(createdAt)`, `.limit(5000)`; the builder counts distinct eligible accounts (`shared/activationFunnel.ts:328-341`).
- **D-1420 fixed only the sibling read.** `server/db.ts:4914-4916` now uses `readSignInCodeEventsSince(db, new Date(nowMs - DEFAULT_CODE_FUNNEL_DAYS * 86_400_000))`; the two activation reads and `buildActivationFunnel(...)` at `:4967` are unchanged.
- **Probe** (28 Dec 2026, main `d7aa315af`, `buildActivationFunnel`, deleted after the run): 5,001 in-window successful seeker sign-ins (accounts 1-5000 today, 5001 ten days ago), one request from 5001, 5,001 `ask_draft.saved` rows (5001 ten days ago, 5000 today). Full window: `{"sign_in":5001,"ask_drafted":5001,"requestConversion":{"signedInAccounts":5001,"sendingAccounts":1,"conversionPct":0}}`. Newest-5,000 slice: `{"sign_in":5000,"ask_drafted":5000,"requestConversion":{"signedInAccounts":5000,"sendingAccounts":0,"conversionPct":0}}` — the dropped account's request conversion disappears.
- **Not covered.** Board rows and open pull requests checked 28 Dec 2026 name neither cap. `ADMIN-funnel-drawer-counters` (D-1365, PR #6161), `ADMIN-funnel-seen-referrer` (D-1405), `ADMIN-funnel-drafted-share-copy` (D-1423), `ADMIN-instrumentation-health-window` (D-1406), `ADMIN-signin-code-funnel-window` (D-1420, PR #6261, which explicitly kept every other flow-health read unchanged).

## What to build (`owns`)

- **`server/activationFunnelReads.ts`** (new) — two keyset loaders following `readSignInCodeEventsSince` (D-1420):
  - `readActivationAuthEventsSince(db, since, batch = 500)`: select `action, outcome, actorUserId, metadata, createdAt` from `operationalActivityLogs` where `action in ACTIVATION_SIGN_IN_ACTIONS`, `outcome = "success"`, `createdAt >= since`, ordered by `id` asc and paged with `gt(id, afterId)` until a short page;
  - `readActivationDraftSavesSince(db, since, batch = 500)`: select `actorUserId, createdAt, role, userSuspended, personSuspended` from `operationalActivityLogs` left-joined to `users` and `canonicalPeople` where `action = "ask_draft.saved"`, `outcome = "success"`, `createdAt >= since`, same ascending-id keyset paging;
  - a page that does not move past the last id throws rather than returning a partial window; rows returned without `id`.
- **`server/db.ts`** (`getReferralFlowHealth`) — replace the two queries at `:4923-4926` and `:4928-4931` with the loaders on `activationSince` inside the existing `Promise.all`; keep every other flow-health read, the builder, its counts, the contract and the panel unchanged.
- **`server/activationFunnelReads.test.ts`** (new, red first) — with `createInMemoryDrizzle`: a batch smaller than the in-window count returns every in-window row of both reads across multiple pages; older rows, other actions and failed outcomes are excluded; the draft read keeps the joined role/suspension fields; an empty window returns `[]`.
- **`docs/plans/ADMIN-activation-funnel-window-caps.md`** and **`docs/plans/rows/1686-ADMIN-activation-funnel-window-caps.json`** — row state only.

**Not in scope:** no change to `shared/activationFunnel.ts`, `buildActivationFunnel`, the counts, the API shape, panel copy or layout, any other flow-health read, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the "Last 30 days" activation funnel counts every in-window successful sign-in and draft-save row, including rows older than the newest 5,000; failed/denied, out-of-window and sandbox rows are still dropped by the builder as today.
- **Empty, error, offline:** an empty window returns zeros; a failed read fails the health read as today and never shows zero.
- **Any admin reader, desktop and phone:** the numbers render in the existing panel; no layout change.
- **Privacy:** the same aggregate columns are read; no address, code or link enters the contract.

## Acceptance

- Red-first `server/activationFunnelReads.test.ts` fails before the change and passes after; existing `shared/activationFunnel.test.ts`, `server/flowHealth.test.ts`, `server/funnelSandboxExclusion.test.ts` and `server/flowHealthInstrumentation.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the focused `pnpm vitest run` set, `pnpm build` and required CI on the exact head pass (D-082).
- No server route/API shape, panel copy, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `d7aa315af`: `server/db.ts:4902-4903,4923-4931,4967`; `server/signInCodeFunnel.ts` (`readSignInCodeEventsSince`); `shared/activationFunnel.ts:55-62,255-262,328-341`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:120`; `server/flowHealthInstrumentation.ts`.
- Decisions and packets: D-1483, D-1420, D-1406, D-1365, D-1405, D-1423, D-054, D-1325, D-937, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-activation-funnel-window-caps: done — 9815edae1 — DeepSeek V4.1 Flash · c22c — 2026-12-28 — branch agent/queue/admin-activation-funnel-window-caps. Built: `server/activationFunnelReads.ts` adds `readActivationAuthEventsSince` and `readActivationDraftSavesSince` (ascending-id keyset pages, `createdAt >= since`, same action/outcome filters and draft joins, throws on a stalled page); `server/db.ts` `getReferralFlowHealth` uses both loaders on `activationSince`; builder counts, contract and panel unchanged. Evidence: red-first `server/activationFunnelReads.test.ts` failed on the missing module then 3/3 pass; activationFunnelReads + shared/activationFunnel + flowHealth + funnelSandboxExclusion + flowHealthInstrumentation 92/92; `pnpm check`, design-token audit, migration lint, deploy trigger check and `pnpm build` pass. Live readback after release unverified.
