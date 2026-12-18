# Best referral bets: local release proof

`MATCH-best-bets-release` turns deterministic Best Referral Bets on (`BEST_BETS_ENABLED = true`, rollback `false`; D-456, D-475, D-497, D-539). These are fictional local fixtures rendered through the built production bundle, with the real `GET /api/best-bets` route and `getBestBets` ranking over an in-memory store — not production accounts, live jobs or real referral availability.

## Reproduce

```sh
pnpm build
pnpm exec tsx design/goal-ui/captures/match-best-bets/capture.mjs
```

The capture harness starts Express with the real route registration and ranking, blocks every external request, and serves the built web bundle on loopback. Only `/api/account/signup-language` writes, as the existing language bootstrap; no referral, message, money, email or provider write occurs.

## Observed

- Chromium 151.0.7922.34; 1280×800, 390×844 and 320×640 browser viewports.
- Six full-page captures: enabled bets and zero-profile prompt at each width. `local-proof.json` records dimensions, hashes, the captured source commit, overflow, serious axe findings, fixture writes and page errors.
- Enabled: the real route answers `200 private, no-store` with strict schema-valid `{ profilePrompt: false, bets }`, the ranked bets show one-line reasons with no "likely" promise, and every "Ask for a referral" and job title links to `/ask?jobUrl=` with the bet's `applyUrl`.
- Zero profile: the real route answers `{ profilePrompt: true, bets: [] }`, the component shows one prompt with the `/onboarding` link and no bet actions.
- Keyboard focus reaches the first "Ask for a referral" action; scoped WCAG 2.0/2.1/2.2 A/AA axe scans report zero serious or critical findings; zero horizontal overflow and zero page exceptions in every state.
- The phone app shell's fixed bottom navigation can cross content in a full-page capture; this is existing shell behavior, not redirected layout.

## Engineering checks

`pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` passed. Focused suites passed 8 files / 113 tests, with the shared switch spec red first (`expected false to be true`) before the one-line flip; the suite covers the contract/ranking, store shaping, route 404/401/400/503 boundaries, component loading/error/empty/offline/zero-profile states, the `/jobs` and `/explore` mounts, and the Goal boundary pins.

## Limits

Local fixtures do not establish real signed-in production auth, live catalog coverage, canonical deployment or measured request conversion. The canonical signed-in on-state check follows the release deploy; the 24 h Sentry watch follows the flip as monitoring (D-497). Rollback is the single source line `BEST_BETS_ENABLED = false` in `shared/bestBets.ts`.
