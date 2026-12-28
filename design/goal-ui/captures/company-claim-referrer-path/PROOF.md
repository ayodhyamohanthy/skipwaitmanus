# COMPANY-claim-referrer-path — capture proof (D-825)

Synthetic local captures of `/company/claim` and `/explore/google` on the built app with the
D-825 referrer path: the signed-out claim page shows "Want to give referrals instead? Verify your
work email" under the sign-in prompt, and the company page shows "Work at Google? Verify your work
email" beside the claim link near the top. Fictional fixtures only; every API response is
intercepted by `capture.mjs`; no account, database row or production request.

Reproduce from the repository root:

```bash
VITE_COMPANY_CLAIM=true pnpm build && node design/goal-ui/captures/company-claim-referrer-path/capture.mjs
```

| Capture | Viewport | Referrer link | Claim link | Overflow |
|---|---|---|---|---|
| `claim-1280.png` | 1280×900 | `Verify your work email` → `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` under `copy.signin` | n/a | none |
| `claim-390.png` | 390×844 | same | n/a | none |
| `explore-google-1280.png` | 1280×900 | `Work at Google? Verify your work email` → `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` beside the claim link (bottom link kept) | `Claim this company` → `/company/claim` | none |
| `explore-google-390.png` | 390×844 | same | same | none |

`manifest.json` records the DOM facts: the claim page shows the `Verify your work email` link with
the referrer href and no horizontal overflow at 1280 or 390; the company page shows the claim link
to `/company/claim` and the referrer link beside it with the same href at 1280 and 390; no page
errors; no unmatched API call.

Unverified here: signed-in live claim dashboard and live `/explore/google` readback after deploy,
screen-reader/axe audit, non-English and real-device journeys.
