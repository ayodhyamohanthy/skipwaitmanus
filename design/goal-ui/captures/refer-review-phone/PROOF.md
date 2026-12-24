# Claimed review phone decision: before/after captures and measurement (D-414, D-585)

Task row `REFER-review-phone-decision` (session `new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · ec7a`,
December 18, 2026), packet `docs/plans/REFER-review-phone-decision.md`. Fictional fixture data only (acme.com;
no real person, company or file).

## What is captured

`/referrer?request=9` claimed review, pending (locked document count) and approved (`DecisionRecorded`), at
1280 and 390, before and after the phone-first layout:

| State | Before | After |
|---|---|---|
| Pending review | `before/live/{web,mobile}/claimed-review.png` | `after/live/{web,mobile}/claimed-review.png` |
| Approval recorded | `before/live/{web,mobile}/claimed-review-approved.png` | `after/live/{web,mobile}/claimed-review-approved.png` |

Fixtures: `fixtures/claimed-review__pending.json` and `fixtures/claimed-review__approved.json` (fictional;
mock `/api/dev-auth/session`, `/api/company-referrals/access`, `/api/company-referrals/9`, `/fit-packet`,
`/evidence`, `/notifications` and the review POST).

## Reproduce

Use Node >= 22.12 (`.nvmrc` is 22). Serve the before build (branch base `fa1d3e1e5`) on 48746 and the after
build (this branch) on 48745:

```sh
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 48746 --strictPort   # before
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 48745 --strictPort   # after

node design/goal-ui/captures/refer-review-phone/measure.mjs \
  --base http://127.0.0.1:48746 --out design/goal-ui/captures/refer-review-phone/before/measure-receipt.json
node design/goal-ui/captures/refer-review-phone/measure.mjs \
  --base http://127.0.0.1:48745 --out design/goal-ui/captures/refer-review-phone/after/measure-receipt.json

node scripts/kit-screens/capture.mjs --route "/referrer?request=9" --name claimed-review \
  --fixture design/goal-ui/captures/refer-review-phone/fixtures/claimed-review__pending.json \
  --base http://127.0.0.1:48745 --out design/goal-ui/captures/refer-review-phone/after --viewport both
# repeat for --base 48746 / --out before and for --name claimed-review-approved with the approved fixture
```

The tool's `compare/` slices were removed (obsolete kit references, not design authority).

## Measured result (`measure-receipt.json`)

| Viewport | Before | After | Pass |
|---|---|---|---|
| 390×844 | doc 2,063 px; approve top 1,801.6 / bottom 1,845.6; decline top 1,857.6 / bottom 1,901.6; last vouch radio top 1,751.6; `nextStepBeforeEvidence` false | doc 2,099 px; approve top 724 / bottom 768; decline top 780 / bottom 824; last vouch radio top 674; `nextStepBeforeEvidence` true, `vouchGroupInNextStep` true | approve and decline bottom ≤ 844; vouch group visible with them ✅ |
| 1280×900 | doc 1,122 px; approve top 788 / bottom 828; decline top 840 / bottom 880 | doc 1,102 px; approve top 680 / bottom 720; decline top 732 / bottom 772 | approve inside the first screen ✅ |
| 320×568 | doc 2,351 px; approve top 2,090 / bottom 2,134; overflow 0 | doc 2,367 px; approve top 832 / bottom 876; overflow 0 | zero horizontal overflow ✅ |

All four capture reports show `horizontalOverflowPx: 0` at 1280 and 390. Unmatched APIs are identical before
and after (`GET /api/account/preferences`, `GET /api/credits/summary` — shell-only reads outside this surface).
Local preview console noise is disclosed: the local missing `VITE_WORKOS_CLIENT_ID` fallback warning and
asset-error entries (the before worktree logs 403 asset errors; the after build logs the credits 404), with no
page error from the claimed-review surface.

Visual inspection of the after captures: on 390 the first screen shows the title, the "Your next step" block
with "Reviewing costs you nothing.", both vouch choices, `Approve referral` (inert until an answer is chosen)
and `Decline respectfully`, then the optional note and hand-off control, with the evidence card and documents
directly below. On 1280 the two-column layout is kept (evidence left, decision right, already inside the first
screen). The approval screen is unchanged.

## Automated proof

- `LANG=en_US.UTF-8 pnpm exec vitest run client/src/components/referrer/claimedReview.test.tsx client/src/pages/referrer.otp.test.tsx client/src/pages/goal/referrer/goalReferrer.vouch.test.tsx client/src/test/goalDesignRatchet.test.ts client/src/components/goal/goalBoundary.test.ts --maxWorkers=1` → 5 files / 56 tests passed.
- `pnpm check` and `node scripts/design-token-audit.mjs` pass.
- Red first: the new "Your next step" test failed at the missing goal heading before the change.
- Required CI, landing and canonical signed-in acceptance remain unverified here.
