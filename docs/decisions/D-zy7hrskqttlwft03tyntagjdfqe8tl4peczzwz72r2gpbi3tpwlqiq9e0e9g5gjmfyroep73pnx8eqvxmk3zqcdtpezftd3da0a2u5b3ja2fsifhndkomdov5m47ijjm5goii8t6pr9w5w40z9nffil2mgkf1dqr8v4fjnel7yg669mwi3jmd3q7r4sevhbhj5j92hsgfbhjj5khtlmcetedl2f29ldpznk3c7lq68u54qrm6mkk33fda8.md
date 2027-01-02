---
id: D-3141592653589793000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
date: 2027-01-02
status: active
affects: ADMIN-flow-health-net
---
**CEO review (D-085, D-515 stand-in — the money and funnel numbers: D-018 panel, D-054 analytics, D-065 money check): the admin flow-health and revenue read (the D-018 panel carrying the D-054 activation funnel) shows the browser's raw network error ("Failed to fetch" / "Load failed") when the connection drops — `adminOpsApi.loadFlowHealth` awaits `Promise.all([fetch flow-health, fetch revenue])` with no translation — register Tier 2 row `ADMIN-flow-health-net`.**

CEO review under D-085 and D-515 (stand-in — starting focus: the money and funnel numbers: D-018 panel, D-054 analytics, D-065 money check), with D-153, D-437, D-434, D-200, D-085 and D-515. Registers [ADMIN-flow-health-net](../plans/ADMIN-flow-health-net.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 2 Jan 2027 (origin/main `f8cddce4e9`; code, tests, rows and open pull requests read)

- `client/src/pages/goal/admin-ops/adminOpsApi.ts:172-190` — `loadFlowHealth(getToken)` awaits `Promise.all([fetch("/api/admin/flow-health", …), fetch("/api/admin/revenue", …)])` at `:175-178` with no `try`/`catch`. A dropped connection rejects with the browser's own `TypeError` — "Failed to fetch" in Chrome, "Load failed" in Safari — and it propagates unchanged; only an HTTP response gets `errorFrom(payload, fallback)` (`:37-39`, `:180-181`).
- **Where the raw string renders.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:142` — `<GoalErrorState className="mt-6" title={report.error.message} body="No figures are shown as zero while the flow health failed to load." …/>`. That is the D-018 flow-health/revenue panel of `/admin/flow-health`, the panel that carries the D-054 activation funnel (`:160-201`) and the plan/extra-referral revenue numbers (`:241-290`).
- **The same file's other admin reads are unguarded too.** `loadActivity` `adminOpsApi.ts:84` (shown as `GoalAdminActivity.tsx:136` `title={events.error.message}`), `exportActivity` `:92`, `loadPersonRequestHistory` `:110` (`PersonRequestHistory.tsx:17`), `loadCompanyReferralDemand` `:198`, `loadSignupAttribution` `:214`, schema status/run `:232`/`:242` (`GoalAdminSchema.tsx:98`/`:94`), smoke `:262`/`:268`/`:274` (`GoalAdminSmoke.tsx:61`), partners/sponsorships `:318-319`/`:341`/`:347`/`:352` (`GoalAdminPartners.tsx:190`/`:198`/`:266`).
- **The admin network sentence already exists on the other admin layer.** `client/src/components/admin/adminApi.ts:8` defines `ADMIN_NETWORK_ERROR = "We could not reach skipwait.me. Check your connection and try again."` and `adminRequest` wraps its `fetch` in `try`/`catch` (`:20-25`) to throw it. The flow-health family uses `adminOpsApi.ts`'s own raw `fetch` calls and never gets that translation.
- **Tests today.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` stubs HTTP replies (200/404/500) on `fetch`; no test in `client/src/pages/goal/admin-ops/` stubs a rejecting `fetch` (`TypeError("Failed to fetch")`) and none pins the raw string.
- **Not covered (2 Jan 2027, origin/main `f8cddce4e9`; rows, decision files and open pull-request files checked):** no row, packet, decision or open pull request names `adminOpsApi.ts` for network error copy. `ADMIN-flow-health-malformed-zero` (done) covers validation of a 200 answer, not a rejection; `ADMIN-revenue-employer` (open PR #8151) registers a missing employer unlock-credit slice in the revenue panel, not this error copy; `REFER-inbox-impact-net` (PR #8115) and the referrer network-copy rows cover referrer surfaces only; `SENTRY-dec3` and `SENTRY-qa-traffic` do not touch this file.

## (2) Ruling

**(a) Register Tier 2 row `ADMIN-flow-health-net`** (lane `admin-flow-health-net`, branch `agent/queue/admin-flow-health-net`, packet `docs/plans/ADMIN-flow-health-net.md`, row file `docs/plans/rows/2027010400000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000-ADMIN-flow-health-net.json`, `status: "todo"`, `syncedTo: "D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000"`, `dependsOn: []`, tier 2, ROADMAP). It owns `client/src/pages/goal/admin-ops/adminOpsApi.ts`, its tests under `client/src/pages/goal/admin-ops/`, this packet and its row file.

- **The fix.** Route `adminOpsApi.ts`'s `fetch` calls through one small helper that catches a rejected `fetch` and throws `new Error(ADMIN_NETWORK_ERROR)` (the sentence `adminApi.ts:8` already uses: "We could not reach skipwait.me. Check your connection and try again."), keeping every HTTP refusal's `errorFrom(payload, fallback)`, access gate and Zod validation as today. A malformed 200 answer keeps its existing fallback sentence.
- **Red-first tests** in `client/src/pages/goal/admin-ops/` (additions to `flowHealth.goal.test.tsx` or a new `adminOpsApi.network.test.ts`) with `fetch` rejecting `TypeError("Failed to fetch")` and `TypeError("Load failed")`: `loadFlowHealth` rejects with "We could not reach skipwait.me. Check your connection and try again." and the flow-health panel shows that title (not "Failed to fetch"); one more read (for example `loadActivity` or `loadPersonRequestHistory`) shows the same; a 500 refusal keeps its server message.
- **No change to** `GoalAdminFlowHealth.tsx`, `adminApi.ts`, any server or API handler, the revenue/funnel numbers or their calculations, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

**(b) No other row changes.**

## (3) Rating and the case against

Rated 5/10: `/admin/flow-health` is the D-018 panel the owner uses to read the referral funnel, revenue and supply numbers; a dropped connection on its two parallel reads currently prints the browser's own "Failed to fetch" / "Load failed" as the error title, while the other admin API layer already holds the plain sentence for exactly this failure. The fix is one small fetch wrapper in `adminOpsApi.ts` with no number, logic, money or privacy change. It is rated 5 rather than higher because the panel is admin-only, the figures are not shown wrong (the body says nothing is shown as zero), and a retry button is present.

**Strongest counterargument:** the reader can tap "Try again", the surface is staff-only and the same network-copy class already has many rows open; a reviewer could call this a cosmetic string behind the admin gate. It is not rated lower because the D-018 panel is the money-and-funnel surface this focus names, the error is what the owner reads first when the panel fails, and the admin layer's own `ADMIN_NETWORK_ERROR` shows the intended behaviour.

**What would change the rating:** evidence that `adminOpsApi.ts` is retired or that `/admin/flow-health` reads through `adminRequest` already.

## Unchanged

No decision, code, price, login, privacy, legal or money rule changes. This registers one Tier 2 row and its packet.

Affects tasks: ADMIN-flow-health-net
