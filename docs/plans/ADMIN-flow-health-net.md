# ADMIN-flow-health-net: the admin flow-health, revenue and funnel reads say plain words, not the browser's raw network error, when the connection drops

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zavzvlsy0bshqea28tt1ohcgus0595nptr7i08p27woa4bp1sne1h0fm5v774huahfmt7rnyrpus1w4ilsk45ymq3tq4md3927h3h4vpd8ylarrax4j1sexc99kz654towsefacnexnmrnfrwsuvvc55gkte5nw9xvlkqpzlq5dgil6dl0z388qb8o0qli8kraz0c2f91q5yghrsv4ahab3o09smqji6dvlguzlofbc3x8bjakwebr04xs.md) · `agent/queue/admin-flow-health-net` · no dependencies.

**Human:** the administrator opens `/admin/flow-health` — the D-018 panel with the D-054 activation funnel and the plan/extra-referral revenue numbers — and the connection drops while its two reads are in flight. The error title reads the browser's own string — "Failed to fetch" on Chrome, "Load failed" on Safari — instead of the plain sentence the other admin layer already uses: "We could not reach skipwait.me. Check your connection and try again."

## Evidence

The full evidence is in the decision, recorded on origin/main `f8cddce4e9` (2 Jan 2027):

`client/src/pages/goal/admin-ops/adminOpsApi.ts:172-190` — `loadFlowHealth(getToken)` awaits `Promise.all([fetch("/api/admin/flow-health", …), fetch("/api/admin/revenue", …)])` at `:175-178` with no `try`/`catch`. A dropped connection rejects with the browser's own `TypeError` — "Failed to fetch" in Chrome, "Load failed" in Safari — and it propagates unchanged; only an HTTP response gets `errorFrom(payload, fallback)` (`:37-39`, `:180-181`).
**Where the raw string renders.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:142` — `<GoalErrorState className="mt-6" title={report.error.message} body="No figures are shown as zero while the flow health failed to load." …/>` — the D-018 flow-health/revenue panel of `/admin/flow-health`, which carries the D-054 activation funnel (`:160-201`) and the plan/extra-referral revenue numbers (`:241-290`).
**The same file's other admin reads are unguarded too.** `loadActivity` `adminOpsApi.ts:84` (shown as `GoalAdminActivity.tsx:136` `title={events.error.message}`), `exportActivity` `:92`, `loadPersonRequestHistory` `:110` (`PersonRequestHistory.tsx:17`), `loadCompanyReferralDemand` `:198`, `loadSignupAttribution` `:214`, schema status/run `:232`/`:242` (`GoalAdminSchema.tsx:98`/`:94`), smoke `:262`/`:268`/`:274` (`GoalAdminSmoke.tsx:61`), partners/sponsorships `:318-319`/`:341`/`:347`/`:352` (`GoalAdminPartners.tsx:190`/`:198`/`:266`).
**The admin network sentence already exists on the other admin layer.** `client/src/components/admin/adminApi.ts:8` defines `ADMIN_NETWORK_ERROR = "We could not reach skipwait.me. Check your connection and try again."` and `adminRequest` wraps its `fetch` in `try`/`catch` (`:20-25`) to throw it. The flow-health family uses `adminOpsApi.ts`'s own raw `fetch` calls and never gets that translation.
**Tests today.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` stubs HTTP replies (200/404/500); no test under `client/src/pages/goal/admin-ops/` stubs a rejecting `fetch` and none pins the raw string.

- Not covered (2 Jan 2027, origin/main `f8cddce4e9`; rows, decision files and open pull-request files checked): no row, packet, decision or open PR names `adminOpsApi.ts` for network error copy. ADMIN-flow-health-malformed-zero (done) covers validation of a 200 answer; ADMIN-revenue-employer (open PR #8151) registers a missing employer unlock-credit slice, not this copy; the referrer network-copy rows cover referrer surfaces only.

## What to do (`owns`)

`client/src/pages/goal/admin-ops/adminOpsApi.ts`, its tests under `client/src/pages/goal/admin-ops/`, this packet and its row file.

1. **Wrap the file's `fetch` calls with the admin network sentence.** Add one helper (for example `readAdminFetch`) that catches a rejected `fetch` and throws `new Error(ADMIN_NETWORK_ERROR)` (the `adminApi.ts:8` sentence "We could not reach skipwait.me. Check your connection and try again."), and route every raw `fetch` in `adminOpsApi.ts` through it — at least `loadFlowHealth` (`:175-178`), and the other reads/writes in the file (`:84`, `:92`, `:110`, `:198`, `:214`, `:232`, `:242`, `:262`, `:268`, `:274`, `:318-319`, `:341`, `:347`, `:352`). Keep `readPayload`, `errorFrom(payload, fallback)`, every access gate and every Zod fallback as today.
2. **Red-first tests** in `client/src/pages/goal/admin-ops/` (additions to `flowHealth.goal.test.tsx` or a new `adminOpsApi.network.test.ts`) with `fetch` rejecting `TypeError("Failed to fetch")` and `TypeError("Load failed")`:
   - `loadFlowHealth` rejects with "We could not reach skipwait.me. Check your connection and try again." and the `/admin/flow-health` panel shows that title, not "Failed to fetch";
   - one more read (for example `loadActivity` or `loadPersonRequestHistory`) shows the same;
   - a 500 refusal keeps its server message and the existing validation tests stay green.
3. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- `GoalAdminFlowHealth.tsx`, `adminApi.ts`, any other admin panel or API module, the server or API, the revenue/funnel numbers or their calculations.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening ADMIN-flow-health-malformed-zero, ADMIN-revenue-employer or the referrer network-copy rows; their cells stand.

## 10/10 precheck (D-437)

- **Truth (D-153):** a dropped connection says what happened in plain words and says what to do; a real server refusal keeps the server's own message.
- **Any device and entry path:** the degraded copy is identical at 390 and 1280 on `/admin/flow-health`; no layout, control or focus change.
- **No surprise:** the error clears on the next re-check exactly as today; no figure is shown as zero; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests cover `loadFlowHealth` and one more `adminOpsApi` read with a `TypeError("Failed to fetch")` and `TypeError("Load failed")` fetch stub; they fail before and pass after.
- The existing HTTP-refusal and validation tests stay green.
- `pnpm check`, the affected Vitest files, `pnpm build` and design-token audit pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- ADMIN-flow-health-net: registered by CEO review (D-085, D-515 stand-in, the money and funnel numbers focus: D-018 panel, D-054 analytics, D-065 money check) on `docs/ceo-review-admin-flow-health-net-20270102`. `todo`, no claim or build yet.
