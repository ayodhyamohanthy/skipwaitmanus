---
id: D-PENDING
date: 2026-12-27
status: active
affects: ADMIN-funnel-ask-drafted
---
**Register `ADMIN-funnel-ask-drafted`: the D-054 activation funnel's "Drafted a request" step is shown as "Not measured" and the flow-health panel says drafted is not measured server-side, while `PUT /api/ask-drafts` already records an `ask_draft.saved` activity event with the signed-in account — measure the step from those events for the same real-seeker cohort instead of leaving the funnel blind between sign-in and request sent (changeable; rated 6/10).**

CEO review under D-085, D-515 (stand-in, money and funnel numbers focus: D-018 panel, D-054 analytics, D-065 money check), D-054, D-937, D-807, D-086, D-153, D-437, D-434 and D-200. Registers [ADMIN-funnel-ask-drafted](../plans/ADMIN-funnel-ask-drafted.md) only. Registration is not a release or a change in authority.

No row or open pull request covered it: the board on main `fe93e473a` (1,610 rows) and open pull requests checked 27 Dec 2026 show no row or PR for measuring `ask_drafted` or reading `ask_draft.saved` in the funnel. `ANALYTICS-funnel-visit` (D-937) measured `visit` and explicitly kept `ask_drafted` not measured.

## (1) Evidence, 27 Dec 2026 (main `fe93e473a`)

- **The funnel contract has a step with no measured count.** `shared/activationFunnel.ts:21-26` lists `visit, sign_in, ask_drafted, request_sent, seen_by_referrer, accepted, referred`; `MEASURED_STEPS` (`:155`) omits `ask_drafted`; `counts.ask_drafted` is `null` (`:306`) and `measured` is false for it (`:316`). `visit` became measured with the D-937 `funnelDaily` counter; `ask_drafted` is the only step left unmeasured.
- **The admin panel says so to the reader.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:120` subtitle: "Visit counts valid job-link previews; drafted is not measured server-side." A not-measured step renders `"Not measured"` (`:134`) and `"Not measured server-side"` in the conversion helper (`:51`).
- **A server-side drafting event already exists.** `server/askDraftRoutes.ts:35-46`: `PUT /api/ask-drafts` saves the signed-in user's draft and calls `record("ask_draft.saved", identity.account.id)`; `record` (`:24`) writes `recordActivity({ actorUserId, action: "ask_draft.saved", outcome: "success", resourceType: "ask_draft" })`, wired to `db.recordOperationalActivity` at `server/_core/index.ts:656`. `DELETE /api/ask-drafts` records `ask_draft.discarded` (`:52`). So `operationalActivityLogs` already holds dated `ask_draft.saved` rows with the account id.
- **The flow-health read already reads activity rows for the funnel window.** `getReferralFlowHealth` (`server/db.ts:4856-4917`) queries `operationalActivityLogs` for the sign-in step (`activationAuthEvents`, `:4884-4886`: success, in window) and passes the inputs to `buildActivationFunnel` (`:4915`); it has no query for `ask_draft.saved`.
- **The funnel's real-seeker scope is defined and reusable.** `buildActivationFunnel` (`shared/activationFunnel.ts:203-218`) excludes sandbox (`sandboxSeekerId`), operator domains and admin/suspended seekers (`isDemandEligibleSeeker`, `shared/companyDemand.ts:83-87`: not `role === "admin"`, not suspended user, not suspended canonical person) from the request cohort; the sign-in step counts distinct seeker-plane people (`:220-253`). A draft-save step needs the same scope.
- **Why this is not the preview conflation D-937 warned about.** `docs/plans/ANALYTICS-funnel-visit.md:65,103,114,146` kept `ask_drafted` unmeasured so that a valid job-link preview (`ask_link_valid`) is never mapped to it. `ask_draft.saved` is the actual explicit draft save (the composer's Save draft action and the pre-top-up save), not a preview.

## (2) Ruling

Register Tier 2 row `ADMIN-funnel-ask-drafted` (lane `admin-funnel-ask-drafted`, branch `agent/queue/admin-funnel-ask-drafted`, packet `docs/plans/ADMIN-funnel-ask-drafted.md`, task row `docs/plans/tasks/1493-ADMIN-funnel-ask-drafted.json`, `syncedTo: D-1321`, `dependsOn: []`, owns `shared/activationFunnel.ts`, `shared/activationFunnel.test.ts`, `server/db.ts`, `server/flowHealth.test.ts`, `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, the packet, its task row file and `docs/plans/assignments.json`):

- **Input:** add an optional `draftSaves?: readonly ActivationFunnelDraftSaveRow[] | null` to `ActivationFunnelInput` (`shared/activationFunnel.ts:132-143`), each row `{ actorUserId: number; createdAt: Date | string; role?: string | null; userSuspended?: boolean | null; personSuspended?: boolean | null }`. Absent or null keeps `ask_drafted` not measured (old payloads and `emptyActivationFunnel` unchanged).
- **Builder:** when `draftSaves` is non-null, count distinct real-seeker accounts with an `ask_draft.saved` save in the window (`[now - windowDays, now]`, `actorUserId` not `sandboxSeekerId`, `isDemandEligibleSeeker`), add that count to `counts.ask_drafted`, and mark the step measured; its `conversionPct` follows the builder's existing previous-measured-step rule (`:311-323`). Repeats by one account count once.
- **Flow-health read (`server/db.ts:4864-4915`):** add one query in the same `Promise.all` for `operationalActivityLogs` rows where `action = "ask_draft.saved"`, `outcome = "success"`, `createdAt >= activationSince`, joined to `users` and `canonicalPeople` (`actorUserId`, `createdAt`, `role`, `userSuspended`, `personSuspended`), bounded (for example `limit(5000)` like the auth-events read), and pass it as `draftSaves`. Counts only — no metadata, note text, email or job link.
- **Panel copy (`GoalAdminFlowHealth.tsx:51,120,134`):** replace "drafted is not measured server-side" with the true source line (for example "Drafted counts signed-in accounts that saved an ask draft in the window; counts only"), keep the "Not measured" rendering when `measured` is false (an older payload or null input), and keep the existing "share of the previous request step" footnote.
- **Tests (red first):** `shared/activationFunnel.test.ts` — `draftSaves: null`/absent keeps `ask_drafted` `measured: false, count: null`; non-null marks it measured with distinct accounts (one account saving twice counts once); sandbox, admin (`role: "admin"`), suspended user and suspended person are excluded; saves outside the window are ignored; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` — the panel renders the measured count and the new subtitle, and still renders "Not measured" when `measured` is false; `server/flowHealth.test.ts` — the flow-health read passes the draft-save rows through (or keeps the zero funnel with no database).
- No schema or migration: the activity rows and timestamps already exist (`operationalActivityLogs`); `activationFunnelSchema` and the step schema are unchanged. No switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 6/10, and the case against

The admin funnel is the only place the team reads sign-in → drafted → sent → accepted; one of its seven steps has been "Not measured" while the server has recorded the event on every explicit draft save, so the drop-off between sign-in and request sent is invisible. The fix reads existing rows, adds no writes or user-facing change, and extends a contract with an optional input so old payloads stay valid. It is not higher because no seeker or referrer is affected, the step measures explicit saved drafts rather than every keystroke, and the admin-only audience makes this a measurement improvement.

**Strongest counterargument:** a saved draft is not every drafted request — a seeker who types without pressing Save draft never records one — so the step would undercount drafting. Answer: the panel already counts only server-observed actions (sign-in events, requests); the draft save is the one server-observed drafting action, it is labelled as such in the panel subtitle and the packet, and a step that reads "Not measured" tells the team less than a labelled count of explicit draft saves.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration; no report is rewritten; no block is lifted.

Affects tasks: ADMIN-funnel-ask-drafted
