# D-048-K-kit-request-states — candidate captures and keyboard checks

Candidate production build of `main` `c4f5ce2bc` (merged into the verification branch as `3418a39ee`),
served on `http://127.0.0.1:3209` with network-level API mocks from the committed fixtures
`../landed__loading.json` and `../landed__error.json`.

## Captures (1280 and 390)

| State | 1280 | 390 | Horizontal overflow |
|---|---|---|---|
| Loading | `loading-1280.png` | `loading-390.png` | 0 / 0 |
| Error | `error-1280.png` | `error-390.png` | 0 / 0 |

Receipts: `loading-receipt.json`, `error-receipt.json` (written by `scripts/kit-screens/capture.mjs --goal landed`).
The receipts' console errors are the production server's enforced CSP on inline scripts and the
`/api/csp-report`, `/api/chargebee/banded/offer` and `/api/trust/score-summary` calls the state fixtures do not mock;
the state components themselves render without page errors.

## Keyboard and state checks (1280x900, 390x844, 320x568)

Local Playwright run against the same candidate build: 51/51 checks passed.

- Error: `role="alert"` on the goal error state, exact title/detail/reassurance, both controls are
  `data-testid="goal-button"` with no `[data-g-primary]`, no kit class, 0 horizontal overflow.
- Keyboard: Tab reaches **Try again** with `:focus-visible`, Enter retries exactly once; Tab reaches
  **Back to requests** with `:focus-visible`, Enter returns to `/requests`.
- Retry: a failed read retried once recovers to the existing empty next step ("No hires to thank yet.").
- Loading: `role="status"`, `aria-busy="true"`, `aria-live="polite"`, exact copy, static
  `goal-skeleton-rows` with no `animate-pulse`, 0 horizontal overflow; slow reassurance absent before
  15 s and present after 15 s.

## Not covered here

Signed-in `/landed` on the canonical site and real-device `/landed` remain unverified; see the packet
Status line in `docs/plans/D-048-retire.md`.
