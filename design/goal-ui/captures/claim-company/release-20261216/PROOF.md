# COMPANY-claim-release sandbox proof (2026-12-16)

Session: `new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · cdcf`
Branch: `agent/queue/company-claim-release`
Switches: `COMPANY_CLAIM_ENABLED="true"` in `wrangler.jsonc` vars and `VITE_COMPANY_CLAIM="true"` in the Pages build env; `.env.example` keeps both `false`; setting both back to false is the rollback. Pinned red-first in `server/configContract.test.ts` (failed before the flip, passed after).

## Environment

- Client built with `VITE_COMPANY_CLAIM=true pnpm build`; real Express server (`NODE_ENV=test`, `TZ=UTC`) on Node 22 against a guarded local MySQL 8.0.46 database (`skipwait_claim_cdcf`, migrations applied twice, no drift accepted for this proof), no WorkOS keys (local dev-auth plane).
- Fictional seed data only: listed company `skipwait` (`skipwait.me`), 2 verified referrers and 5 current-month answered asks for the below-threshold state; a third referrer added mid-run, then answered asks reduced to 2.
- `sendTransactionalEmail` reached the real ZeptoMail request builder; the outbound HTTP call was captured by a local preload shim (`api.zeptomail.com`), so no email left the machine. The captured body held the canonical link `https://skipwait.me/company/claim#token=<64 hex>` and was opened at the same path and fragment on the local origin.

## Results (Playwright Chromium, 1280×900 and 390×844)

Raw log: `results.json`.

1. `/for-companies` shows "Already work there? Claim your company page"; it navigates to `/company/claim`.
2. Signed-out `/company/claim` shows the Goal seeker sign-in (Google, Microsoft, GitHub, LinkedIn, Slack, email) and no referrer-enrollment link.
3. Signed in as the requesting account, the work-email form posts to `/api/company-claim/send` and shows "Check your work email...". One captured email was addressed to that work email with subject "Verify company aggregate access on skipwait.me".
4. A different signed-in account posting the same token to `/api/company-claim/confirm` gets 400 "This verification link is invalid or expired"; its dashboard read gets 403 "Verify a work email for this company first".
5. Opening the link in a fresh tab as the requesting account shows "Confirm company access", removes the token from the URL on mount, and confirm redirects to `/company/dashboard/skipwait`.
6. Below the floor (2 referrers, 5 answered asks): payload is `{"company":{"name":"skipwait.me","slug":"skipwait","domain":"skipwait.me","openToReferrals":true},"signal":{"state":"insufficient"}}`; page shows "Not enough data yet" with no KPI numbers.
7. Replaying the confirmed token returns 400; `GET /api/company-claim/confirm?token=...` returns 404 (POST only).
8. No per-person data: payload keys are exactly `company` and `signal`; seeded referrer/seeker names, emails, ids and job titles are absent from the payload and rendered DOM.
9. Phone 390: the full journey (claim link, signed-out claim page, mailbox link, confirm, dashboard) completes with zero horizontal overflow.
10. Third verified referrer added: payload becomes `{"company":{...},"signal":{"state":"shown","usualFirstReplyDays":2,"answeredThisMonth":5,"referrersInside":3}}`; page shows the three KPI values; no per-person data in payload or DOM.
11. Answered asks reduced from 5 to 2 (3 referrers remain): payload returns to `{"state":"insufficient"}` and every figure is hidden again.
12. Confirm leaves the claimant's account role `user` and creates no profile row.

Timing (local Playwright, content visible): `/for-companies` 896 ms at 1280 and 852 ms at 390; `/company/claim` 66 ms at 1280 and 64 ms at 390.

## Captures

- `desktop-for-companies-1280.png`, `mobile-for-companies-390.png`
- `desktop-claim-signed-out-1280.png`, `mobile-claim-signed-out-390.png`
- `desktop-claim-sent-1280.png`, `mobile-claim-sent-390.png`
- `desktop-claim-confirm-1280.png`
- `desktop-dashboard-insufficient-1280.png`, `mobile-dashboard-insufficient-390.png`
- `desktop-dashboard-shown-1280.png`, `mobile-dashboard-shown-390.png`

Captures are local sandbox proof, not production acceptance. Canonical live check after the deploy and the 24 h Sentry watch (monitoring, D-497) remain separate.
