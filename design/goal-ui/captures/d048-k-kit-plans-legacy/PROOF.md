# D-048-K-kit-plans-legacy proof (2026-12-18)

Session: `new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · bc03`
Branch: `agent/queue/d048-k-kit-plans-legacy-runtime-20261218` (D-580 carrier)
Packet: `docs/plans/D-048-retire.md` §5c and §5e.

## What changed

- `client/src/pages/Plans.tsx` and `client/src/components/plans/{PlanCards,PlansCredits,PlansKitSections,PlansReference}.tsx` no longer import `client/src/components/kit`; they render with Goal primitives (`GoalButton`) and goal tokens (`g-scope`, `--g-*` colours, hairlines, mono eyebrows, ink focus outlines, 44px phone hits).
- `client/src/components/plans/UpgradeMoments.tsx` (rendered by the same legacy /plans body) lost its Kit CSS classes for goal tokens; its exported logic is unchanged.
- `/plans?payment=pending` (hosted-checkout return) and the `VITE_PLAN_FAMILY_V2=false` rollback still render the same legacy `Plans` body, now Goal-styled; `PendingCheckoutReturn.tsx` is unchanged from the December 6 checkpoint.
- No flow, copy, route, price, catalog, checkout, refund, switch, sign-in or legal change.
- `client/src/test/goalDesignRatchet.baseline.json` prunes the five legacy-file allowances; `client/src/components/goal/goalBoundary.test.ts` registers the five migrated files; `plans.kit.test.tsx` ports two presentation selectors to `data-featured` / `data-plan-price` (table in §5e).

## Before / after captures

The committed `before-*` images and `before-receipt.json` (3 baseline states × 1280/390/320, 2026-12-06) are the immutable baseline. The committed `after-*` images and `after-all-receipt.json` are the Goal-styled legacy page: 19 states × 1280/390/320 = 57 screenshots.

Synthetic fixtures only (all `/api/*` responses intercepted in the browser; no provider, production or real-payment request). Captures record `passed: true`, `complete: true`, `sourcesStable: true`, zero horizontal overflow, zero axe WCAG 2.1/2.2 AA violations, keyboard Tab/Shift+Tab and focus-visible evidence, the exact expected recovery/cancellation call counts, and pending-checkout receipt retention/clearing.

### Reproduce

```bash
export PATH="/Users/ayodhya/.local/node22/bin:$PATH"   # Node 22 for Vite 7
# server must not add the dev-only Manus debug collector POST (/__manus__/logs)
pnpm exec vite --mode production --host 127.0.0.1 --port 33146 --strictPort
node --import tsx design/goal-ui/captures/d048-k-kit-plans-legacy/capture.mjs after all
```

`capture.mjs` marks a console error from the app's shared QueryCache (`[API Query Error] …`) as `expected: true` only when the harness itself made that read fail on purpose (`expectedFailure` on the synthetic catalog 503/offline runs), matching the existing expected `http-error` and `request-failed` diagnostics. The alert UI, its retry and the request counts on those runs are still asserted; no failing condition is hidden.

## Focused tests

Ten plans/ratchet/boundary suites pass (10 files / 72 tests): `plans.kit`, `plans.goLive`, `plans.paymentRoute`, `plans.paymentRecovery`, `creditPacksOnSale`, `creditPacksOffSale`, `coverageBlock`, `PendingCheckoutReturn`, `goalBoundary`, `goalDesignRatchet`.

`node scripts/design-token-audit.mjs` passes (692 files); `pnpm check` passes; `node scripts/scope-check.mjs D-048-K-kit-plans-legacy` passes.

## Unverified at capture time

Full Vitest, `pnpm build`, required CI on the exact head, landing and the canonical live readback are recorded in the pull request and the row's `--report` note (D-520 (4)).
