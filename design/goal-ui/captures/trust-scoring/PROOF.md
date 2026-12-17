# TRUST-scoring-release proof (D-478, 2026-12-17)

`TRUST_SCORING_ENABLED` is `true` in `shared/twoSidedScoring.ts` (`false` is the one-line rollback: both `/api/trust/score-summary` and the pre-accept readiness route answer 404 before identity or storage work, and `TrustScoreCard` renders nothing).

## Captures and axe

Run against the built server (`pnpm build`) on the local MySQL E2E database with the seeded accounts from `scripts/e2e-server.mjs start` (`e2e/.auth/seed.json`):

```
PATH="$HOME/.local/node22/bin:$PATH" node design/goal-ui/captures/trust-scoring/capture.mjs
```

The script visits each page signed in as the right seeded persona at 1280x900, 390x844 and 320x568, waits for the private card ("Your private referral score") where it is mounted, runs axe with WCAG 2 A/AA + 2.1/2.2 tags, checks horizontal overflow, page errors and referrer-surface PII tokens, and saves a full-page PNG. Machine results are in `capture-results.json`.

| Page | Persona | 1280 | 390 | 320 | Card |
|---|---|---|---|---|---|
| `/referrer-home` | seeded referrer (`qa.referrer@acme.example`) | `referrer-home-1280.png` | `referrer-home-390.png` | `referrer-home-320.png` | "0 landed interviews / 0 referrals · Score: Building record" |
| `/queue` | seeded referrer | `queue-1280.png` | `queue-390.png` | `queue-320.png` | n/a (queue before accept) |
| `/requests` | seeded seeker (`qa.seeker@example.com`) | `requests-1280.png` | `requests-390.png` | `requests-320.png` | "0 landed interviews / 0 decided referral requests · Score: Building record" |
| `/ask` | seeded seeker | `ask-1280.png` | `ask-390.png` | `ask-320.png` | as above |

All 12 captures: axe violations `[]`, horizontal overflow `0`, page errors `[]`, no card load error, and no seeker PII token in the referrer pages' DOM. One `/ask` 320 `target-size` node (`Paste job link`) sits at the fold under the fixed phone bottom bar; the repo's `remeasureBottomBarTargets` (QA-a11y-precision, #2014) scrolled it clear of the bar and axe then passed it, the same handling the live a11y QA uses. The four PNGs were visually inspected (card present and readable, no overlay or clipping of the primary commit).

## Privacy and pre-accept check

`preAcceptReadinessProjectionSchema` carries only `tag` and `label`; the readiness test in `shared/twoSidedScoring.test.ts` pins a label with no score digits, rejection wording or identity, and the referrer captures above contain none of the seeker's name or email. Scores and ratios stay private to the signed-in canonical person on `/api/trust/score-summary` (`private, no-store`).

## Unchanged gates

No schema, migration, price, legal, login, identity or dependency change. The 24-hour Sentry watch names the release and routes and follows the deploy (D-497); elapsed time alone is not claimed here.
