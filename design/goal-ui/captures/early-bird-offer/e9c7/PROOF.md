# Local phone action verification — Cline · e9c7, December 9, 2026

These captures use the real `GoalShell` and `PlansV2` components with an in-memory sales fixture. They are local layout/accessibility evidence; no account, payment provider, canonical release or feature activation is involved.

At 320×568 the original selected action started at 624.64px and ended at 668.64px, below the viewport and the bottom navigation. The repair keeps the introduction in the existing **How plans work** disclosure on phones and places the explanatory card heading after its price/action. Desktop retains the existing introduction and card order.

| Viewport | Before action bottom | After action bottom | Bottom navigation top | Horizontal overflow | Main WCAG A/AA axe violations |
| --- | --- | --- | --- | --- | --- |
| 320×568 | 668.64px | 477.39px | 512px | 0px | 0 |
| 390×664 | 620.89px | 477.39px | 608px | 0px | 0 |
| 1280×800 | 1492.69px | 1492.69px | desktop sidebar | 0px | 0 |

The after-run also used Enter to open/close the existing disclosure, changed the currency to USD and confirmed the Mid to Senior catalog price `$17.99`, and clicked the fixture action to confirm the selected plan reached its existing callback. The callback only sets a local DOM attribute. The 44px phone action is unchanged; desktop action coordinates are unchanged. Raw measurements are in `before-results.json` and `after-results.json`.

Verification observed during this continuation:

- The explanation-preservation regression first failed because the introductory paragraph was outside the controlled disclosure. The final `PlansV2.test.tsx` suite passes all 17 tests (`pnpm vitest run client/src/pages/PlansV2.test.tsx --maxWorkers=1 --pool=threads`). No assertions/timeouts were weakened.
- An earlier focused run passed 62 tests across `PlansV2`, `PlansV2Connected` and the shared offer contract. A broader forked run passed 110 tests before worker-response timeouts; it is not claimed as a passing suite.
- `pnpm check`, `pnpm build`, design-token audit, migration lint, deploy-trigger coverage and decision-aware assignment validation passed. No dependency installation or manifest change.
- Exact required CI, the full authenticated journey, hosted checkout, canonical deployment and 24-hour monitoring remain separate. `EARLY_BIRD_OFFER_ENABLED` stays false.
