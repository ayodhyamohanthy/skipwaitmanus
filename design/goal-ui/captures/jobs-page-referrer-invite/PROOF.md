# JOBS-page-referrer-invite captures

Synthetic, signed-out 1280 × 900 and 390 × 844 captures of the `/jobs` detail panel from the
production build. The synthetic company Northstar Labs has no verified referrer (id 9001), so the
detail carries the employee work-email invitation to `/refer` and the share prompt. A probe of the
same panel for a role at a company with referrers (id 9002) carries the invitation and no share
prompt.

- Source: `dist/public` production build with synthetic `/api/jobs/results` fixtures; no real
  account, posting, request, sign-in or payment. Script: `capture.mjs`.
- Captures: `no-referrer-1280.png` and `no-referrer-390.png`. Both show the invitation link
  `Work at Northstar Labs? Verify your work email to help.` (`href="/refer"`), the policy note and
  `Know someone at Northstar Labs? Share this page so your request reaches them sooner.`
- URL: both widths stay at the canonical `/jobs/9001-senior-product-designer` (and the probe at
  `/jobs/9002-staff-product-designer`); no redirect to the listing.
- Measured: both elements inside the viewport at both widths, no horizontal overflow, no page
  errors, no unmocked API calls; the only optional 404s were the full-description endpoint and the
  device-auto-prompt availability read. The with-referrers probe rendered the invitation with
  `sharePromptVisible: false` at both widths.
- Commands: `pnpm build`, then
  `node design/goal-ui/captures/jobs-page-referrer-invite/capture.mjs`.
- Limit: these are local synthetic captures. The server-rendered `data-job-page-invitation` markup
  is covered by `scripts/jobPageFunction.test.ts`; live readback waits for landing and deploy.
