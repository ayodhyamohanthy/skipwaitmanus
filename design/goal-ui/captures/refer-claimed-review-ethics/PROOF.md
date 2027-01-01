# REFER-claimed-review-ethics proof (D-970)

Captures of `/referrer?request=501` from the production build (`pnpm build`), served on loopback with
synthetic API fixtures only (fictional referrer `Ravi Referrer`, company `acme.com`, no real
request data). Every `/api` answer is made by `capture.mjs`; no request is sent and no write occurs.

Reproduce:

```bash
pnpm build
node design/goal-ui/captures/refer-claimed-review-ethics/capture.mjs
```

## What is proved

- **Official-process checkbox on the claimed review:** the decision block renders
  “I’ll refer only through acme.com’s official process and won’t accept anything in return.”
  (`<input type="checkbox">`) directly under the vouch choice, unchecked on arrival.
- **Approve stays gated:** at 1280 and 390 the “Approve referral” button is disabled
  (`aria-disabled="true"`) on arrival, stays disabled after the vouch choice alone, and becomes
  enabled only after both the vouch choice and the tick are given.
- **Layout:** `overflow.scrollWidth === overflow.clientWidth` at 1280 (=1280) and 390 (=390);
  `errors: []`; `unmocked: []` for every state and width.
- **Decline unchanged:** “Decline respectfully” remains available and needs no tick (also covered
  by `client/src/components/referrer/claimedReview.test.tsx`).

| File | Width | State |
| --- | --- | --- |
| `review-1280.png` | 1280 | vouch chosen + tick → approve enabled |
| `review-390.png` | 390 | vouch chosen + tick → approve enabled |
| `review-untouched-1280.png` | 1280 | arrival: checkbox unchecked, approve disabled |
| `review-untouched-390.png` | 390 | arrival: checkbox unchecked, approve disabled |

`results.json` records the checkbox copy, each state's overflow, page errors and unmocked paths.

## Automated coverage

- `client/src/components/referrer/claimedReview.test.tsx`: tick required as well as vouch; starts
  unchecked; tick resets on request change and on a failed decision; decline needs no tick; phone
  reading order (D-585) kept.
- `server/privateReferralRoutes.review.test.ts`: approve without `ethicsConfirmed: true` refused 400
  with the one-click message before any block check or write; string/false/numeric values refused;
  approve with it succeeds and never forwards the flag to the store; decline without it unchanged.
- `client/src/pages/goal/referrer/goalReferrer.vouch.test.tsx`: the page sends
  `{ decision: "approved", ethicsConfirmed: true, vouchBasis: … }`.
- Related server tests updated to send the confirmation on approve (`referralVouch.test.ts`,
  `documentAccessLifecycle.test.ts`, `referralBlockAvailability.test.ts`,
  `referralOperatingSystemRoutes.test.ts`, `blockEnforcement.test.ts`).

Live readback remains after deploy.
