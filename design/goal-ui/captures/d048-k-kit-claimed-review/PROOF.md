# Claimed review and recorded decision: Kit → Goal UI captures (D-332, D-048-K-kit-claimed-review)

Task row `D-048-K-kit-claimed-review` (session `new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · ec7a`, December 18, 2026),
built from `docs/plans/D-048-retire.md` §5e. Fictional fixture data only (acme.com, no real person, company or file).

## What was captured

Both states of the referrer's claimed review at 1280 and 390 CSS pixels, before (kit `ClaimedReview`) and after
(Goal primitives and tokens):

| State | Before | After |
|---|---|---|
| Pending private review (`/referrer?request=9`, locked file count, no vouch answer chosen) | `before/live/{web,mobile}/claimed-review.png` | `after/live/{web,mobile}/claimed-review.png` |
| Approval recorded (`DecisionRecorded`, approved) | `before/live/{web,mobile}/claimed-review-approved.png` | `after/live/{web,mobile}/claimed-review-approved.png` |

Every capture is a full-page screenshot from `scripts/kit-screens/capture.mjs` with the API mocked at the network
layer by the committed fixtures in `fixtures/` (`claimed-review__pending.json`, `claimed-review__approved.json`).

## Reproduce

Use Node >= 22.12 (the repo `.nvmrc` is 22). The before build is the pre-change checkout; the after build is this
branch.

```sh
# before (pre-change main checkout with the kit ClaimedReview)
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 48742 --strictPort
# after (this branch)
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 48743 --strictPort

node scripts/kit-screens/capture.mjs --route "/referrer?request=9" --name claimed-review \
  --fixture design/goal-ui/captures/d048-k-kit-claimed-review/fixtures/claimed-review__pending.json \
  --base http://127.0.0.1:48742 --out design/goal-ui/captures/d048-k-kit-claimed-review/before --viewport both
node scripts/kit-screens/capture.mjs --route "/referrer?request=9" --name claimed-review \
  --fixture design/goal-ui/captures/d048-k-kit-claimed-review/fixtures/claimed-review__pending.json \
  --base http://127.0.0.1:48743 --out design/goal-ui/captures/d048-k-kit-claimed-review/after --viewport both
# repeat both commands with --name claimed-review-approved and fixtures/claimed-review__approved.json
```

The tool's `compare/` slices were removed because they compare against obsolete kit reference PNGs and are not
design authority (same rule as the privacy-link retirement).

## Checks

From the saved reports (`before/report.json`, `before/approved-report.json`, `after/report.json`,
`after/approved-report.json`):

- Horizontal overflow: **0 px** at 1280 and 390 in all four reports.
- Document heights (full page): pending before 1082 (1280) / 3914 (390); pending after 1017 / 3828; approved before
  900 / 1932; approved after 900 / 1864.
- Unmatched APIs are identical before and after: `GET /api/account/preferences`, `GET /api/credits/summary`
  (shell-only reads outside this row; both fixtures answer every review, access, fit-packet and notification call).
- Console errors are identical before and after: the local missing `VITE_WORKOS_CLIENT_ID` fallback warning, its
  related 404 resource errors, and the shell's `[API Query Error] Error: We could not load your credits` from the
  unmatched shell read. No page errors from this surface.

Visual inspection of all four after captures: the claimed review uses Goal UI (white surfaces, hairlines, ink
primary, quiet type); the approve button is the single black commit once the vouch answer is chosen and is inert
(`aria-disabled`) until then; the approval screen keeps one primary ("Message Job Seeker") and the ghost
"Return to My Company Inbox". The `ReferralCoverageInviteBanner` remains its existing styling and is owned by
`D-048-K-kit` (D-580 (2)).

## Automated proof

- `LANG=en_US.UTF-8 pnpm exec vitest run client/src/components/referrer client/src/components/referrer-review client/src/pages/goal/referrer client/src/pages/referrer.otp.test.tsx --maxWorkers=1` → 24 files / 216 tests passed.
- Directly affected suites → 5 files / 53 tests passed (`claimedReview.test.tsx` 12, `referrer.otp.test.tsx` 16,
  `goalReferrer.vouch.test.tsx` 3, `goalDesignRatchet.test.ts` 19, `goalBoundary.test.ts` 3).
- `pnpm check` and `node scripts/design-token-audit.mjs` pass.
- Red first: the 4 new goal-presentation cases failed on the kit version (no `goal-button`/`data-g-primary`;
  native `disabled` instead of `aria-disabled`) before the conversion.
- Required CI, landing and canonical signed-in acceptance remain unverified here.
