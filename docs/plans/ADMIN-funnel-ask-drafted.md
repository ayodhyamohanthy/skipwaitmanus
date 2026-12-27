# ADMIN-funnel-ask-drafted: the activation funnel's "Drafted a request" step is not measured while its server event exists

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-admin-funnel-ask-drafted.md) · `agent/queue/admin-funnel-ask-drafted` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder opens `/admin/flow-health` to read the activation funnel and sees "Drafted a request — Not measured" between Signed in and Request sent, so the drop-off between signing in and sending a request cannot be seen — while the server has recorded an `ask_draft.saved` event on every explicit draft save.

## Evidence (27 Dec 2026; main `fe93e473a`)

**The funnel contract and the panel:**

- `shared/activationFunnel.ts:21-26` — `ACTIVATION_FUNNEL_STEPS` is `visit, sign_in, ask_drafted, request_sent, seen_by_referrer, accepted, referred`. `MEASURED_STEPS` (`:155`) holds `sign_in, request_sent, seen_by_referrer, accepted, referred`; `visit` is measured through the D-937 `funnelDaily` counter (ANALYTICS-funnel-visit). `counts.ask_drafted` is hard-coded `null` (`:306`) and the step gets `measured: false` (`:316`).
- `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:120` — the panel subtitle says "Visit counts valid job-link previews; drafted is not measured server-side."; a step with `measured: false` renders `"Not measured"` in the count column (`:134`) and `"Not measured server-side"` in the conversion helper (`:51`).
- `docs/plans/ANALYTICS-funnel-visit.md:65,103,114,146` kept `ask_drafted` unmeasured so a valid job-link preview (`ask_link_valid`) is never mapped to it. `ask_draft.saved` is the actual draft save, not a preview.

**The server-side drafting event already exists:**

- `server/askDraftRoutes.ts:35-46` — `PUT /api/ask-drafts` saves the signed-in user's draft and calls `record("ask_draft.saved", identity.account.id)`; `record` (`:24`) writes `recordActivity({ actorUserId, action: "ask_draft.saved", outcome: "success", resourceType: "ask_draft" })`. `server/_core/index.ts:656` wires `recordActivity: db.recordOperationalActivity`, so dated `operationalActivityLogs` rows with the account id exist. `DELETE /api/ask-drafts` records `ask_draft.discarded` (`:52`).
- `server/db.ts:4856-4917` — `getReferralFlowHealth` already reads `operationalActivityLogs` in the funnel window for sign-in events (`activationAuthEvents`, `:4884-4886`: success, `createdAt >= activationSince`) and calls `buildActivationFunnel` (`:4915`). There is no query for `ask_draft.saved`.
- **Scope rules already exist:** `shared/activationFunnel.ts:203-218` excludes sandbox (`sandboxSeekerId`), operator domains and admin/suspended seekers through `isDemandEligibleSeeker` (`shared/companyDemand.ts:83-87`); the sign-in step counts distinct seeker-plane people (`:220-253`). A draft-save step must apply the same real-seeker scope.

**Not covered:** the board (1,610 rows on main `fe93e473a`) and open pull requests checked 27 Dec 2026 show no row or PR for measuring `ask_drafted` or reading `ask_draft.saved` in the funnel.

## What to build (`owns`)

- **`shared/activationFunnel.ts`**:
  - add `export type ActivationFunnelDraftSaveRow = { actorUserId: number; createdAt: Date | string; role?: string | null; userSuspended?: boolean | null; personSuspended?: boolean | null }` and an optional `draftSaves?: readonly ActivationFunnelDraftSaveRow[] | null` to `ActivationFunnelInput` (`:132-143`); absent or null keeps `ask_drafted` not measured;
  - in `buildActivationFunnel`, when `draftSaves` is non-null: collect the distinct `actorUserId`s of in-window rows that are not `sandboxSeekerId`, are valid positive integers and pass `isDemandEligibleSeeker`; set `counts.ask_drafted` to that count and mark the step measured (the existing `:311-323` loop then computes its `conversionPct` from the previous measured step). Repeats by one account count once. Out-of-window rows are ignored.
- **`server/db.ts`** — in `getReferralFlowHealth` (`:4864-4915`), add one query to the existing `Promise.all`: `operationalActivityLogs` rows where `action = "ask_draft.saved"`, `outcome = "success"`, `createdAt >= activationSince`, left-joined to `users` and `canonicalPeople` on `actorUserId`, selecting `actorUserId`, `createdAt`, `role`, `users.suspended`, `canonicalPeople.suspended`, bounded like the auth-events read (`limit(5000)`); pass the rows as `draftSaves` to `buildActivationFunnel`. Aggregate inputs only — never `metadata`, a note, email or job link.
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — replace the "drafted is not measured server-side" clause in the subtitle (`:120`) with the true source line (for example "Drafted counts signed-in accounts that saved an ask draft in the window; counts only"); keep the `"Not measured"` rendering (`:51`, `:134`) for a `measured: false` step (old payloads or null input).
- **Tests (red first):**
  - `shared/activationFunnel.test.ts`: `draftSaves` absent/null leaves `ask_drafted` `{ measured: false, count: null }` (existing assertions unchanged); non-null marks it measured with distinct accounts (one account saving twice counts once); sandbox, `role: "admin"`, suspended user and suspended person are excluded; saves outside the window are ignored.
  - `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`: the panel renders the measured `ask_drafted` count and the new subtitle; a `measured: false` step still renders "Not measured".
  - `server/flowHealth.test.ts`: the flow-health read passes draft-save rows through the source (or keeps the zero funnel with no database).
- **`docs/plans/ADMIN-funnel-ask-drafted.md`**, **`docs/plans/tasks/1493-ADMIN-funnel-ask-drafted.json`**, **`docs/plans/assignments.json`** — row state only.

Design notes (recommended, not prescriptive): `activationFunnelSchema`/`activationFunnelStepSchema` stay unchanged (the step already exists in `steps`); an older payload with `measured: false` must still parse and render; keep the conversion semantics the builder already applies (the panel footnote "From “Seen” onward, each percentage is a share of the previous request step." stays as written).

Not in scope: counting in-page typing or autosave that does not reach `PUT /api/ask-drafts`; the agent ask-draft store (`/api/agent/v1/ask-draft`); the `visit` counter; any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any admin reader:** `/admin/flow-health` shows a count for "Drafted a request" when `draftSaves` is present and "Not measured" when it is absent; the subtitle states the source plainly.
- **Truth (D-153):** the number is distinct signed-in accounts that saved an ask draft in the window, excluding sandbox/operator/admin/suspended accounts; it never claims to count every typed draft.
- **Empty, error, offline:** no database → zero funnel with `ask_drafted` not measured; an older payload with `measured: false` renders unchanged; no personal data enters the payload.
- **No visible regression:** every other funnel step, the visit counts block and the sign-in code funnel are unchanged.

## Acceptance

- Red-first `shared/activationFunnel.test.ts`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` and `server/flowHealth.test.ts` fail before the change and pass after; focused suites pass.
- Live after deploy: the admin flow-health answer carries `ask_drafted` with `measured: true` and a whole count (or `measured: false` when the source is absent), and `/admin/flow-health` shows the count and the updated subtitle.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `fe93e473a`: `shared/activationFunnel.ts:21-26,132-143,155,203-218,220-253,306,311-323`; `shared/companyDemand.ts:83-87`; `server/askDraftRoutes.ts:24,35-52`; `server/_core/index.ts:656`; `server/db.ts:4856-4917`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:51,120,134`; `docs/plans/ANALYTICS-funnel-visit.md:65,103,114,146`.
- D-054, D-937, D-807, D-086, D-153, D-437, D-434, D-200, D-085.

## Status

- ADMIN-funnel-ask-drafted: todo — registered by CEO review (decision file `D-PENDING-admin-funnel-ask-drafted`, 27 Dec 2026) — DeepSeek V4.1 Flash · e667 — no implementation yet.
