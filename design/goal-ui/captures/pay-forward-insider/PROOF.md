# Pay-It-Forward insider card captures — PAYFORWARD-ui-release (2026-12-18)

Task `PAYFORWARD-ui-release` (D-476), branch `agent/queue/payforward-ui-release`, session
`new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 3c8e`.

## What was captured

The real `GoalLanded` and `PayForwardInsiderCard` components, served through a local Vite
fixture (`fixture-server.mjs`) with a **fictional** signed-in seeker (Quillmint, request 41) and
synthetic API answers (`/api/company-referrals/mine`, `/api/landed/journey`,
`/api/account/pay-forward-insider`). The shared switch override (`PAY_FORWARD_INSIDER_ENABLED = true`)
exists only inside that local fixture: the repository switch stays `false` and the row stays
`todo` until `D-057-referrer-continuity.employment-release` lands (D-315 build-ahead draft).

Each viewport walks the real `/landed` flow: **Thank your referrer → Send thanks → Yes, I will
pay it forward**, then shows the step-3 next step with its one black **Verify work email** commit
and the new **Become a Verified Insider at Quillmint** card with the one-line milestone.

| File | State | Width | Horizontal overflow | Controls inside card | Page errors | Axe (WCAG 2.2 AA tags) | Copied milestone |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eligible-1280.png` | eligible card | 1280 | 0 px | yes | 0 | 0 findings | exact match |
| `eligible-390.png` | eligible card | 390 | 0 px | yes | 0 | 0 findings | exact match |
| `eligible-320.png` | eligible card | 320 | 0 px | yes | 0 | 0 findings | exact match |
| `error-1280.png` | eligibility 503 | 1280 | 0 px | — | 0 | — | — |
| `error-390.png` | eligibility 503 | 390 | 0 px | — | 0 | — | — |

The card keeps the page's single `[data-g-primary]` commit, renders no retired `ask`/`asks` noun,
never shows a score, rank or guaranteed outcome, and the card's copy action performs zero network
calls or writes (asserted before and after the copy in `capture.mjs`). Clicking **Copy milestone**
writes exactly:

> An insider opened the door for me at Quillmint. Now I'm paying it forward on SkipWait.

At 320 px the pre-existing ghost action **Close my other referral requests** wrapped within its
card (it previously overflowed by 14 px); the 1280/390/320 captures show all controls contained.

## Automated proof

- `shared/payForwardInsider.test.ts` (23): switch stays false, strict eligibility query/response
  contract, milestone copy exact/whitespace/control-character/empty/company-cap and no retired
  noun or outcome claim.
- `client/src/pages/goal/seeker-small/payForwardInsiderCard.test.tsx` (16): switch off and
  signed-out render/fetch nothing; invalid id fetches nothing; loading → honest card with no
  second black commit; not-eligible and 404 render nothing; error + working retry; offline with
  and without cached card; clipboard success and refusal messages; request-change cache
  isolation; fallback heading/milestone; mount on `/landed` after **Yes** with one black commit,
  no card on **Maybe later**, and no read/card while off.
- `client/src/pages/goal/seeker-small/landedGoal.test.tsx` (7) and
  `client/src/test/goalPagesBoundary.test.ts` + `goalDesignRatchet.test.ts` (99) remain green.
- `pnpm check` clean; `node scripts/design-token-audit.mjs` OK.

## Reproduce

```bash
RUN=$(mktemp -d /tmp/payforward-capture.XXXXXX)
node design/goal-ui/captures/pay-forward-insider/fixture-server.mjs "$RUN" &
# wait for "$RUN/server.json"
node design/goal-ui/captures/pay-forward-insider/capture.mjs "$RUN"
```

## Not proven here

`PAY_FORWARD_INSIDER_ENABLED` stays `false`; the release flip, deployed/live readback, real
`/landed` database journey, and the `D-057-referrer-continuity.employment-release` dependency
remain unverified and are withheld until the dependencies land (D-315, D-497). Captures use
fictional fixture data only (D-086/D-087).
