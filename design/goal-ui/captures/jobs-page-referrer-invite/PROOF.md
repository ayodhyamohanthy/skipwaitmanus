# JOBS-page-referrer-invite captures

Synthetic, signed-out and signed-in 1280 × 900 and 390 × 844 captures of the `/jobs` detail panel
from the production build. The synthetic company Northstar Labs has no verified referrer (id 9001),
so the detail carries the employee work-email invitation and the share prompt. A probe of the same
panel for a role at a company with referrers (id 9002) carries the invitation and no share prompt.

- Source: `dist/public` production build with synthetic `/api/jobs/results` fixtures; the signed-in
  pair adds a fictional `auth.me` account whose work email is unverified, not a real account. No
  real posting, request, sign-in or payment. Script: `capture.mjs`.
- Signed-out: `no-referrer-1280.png` and `no-referrer-390.png` show the invitation link
  `Work at Northstar Labs? Verify your work email to help.` (`href="/refer"`), the policy note and
  `Know someone at Northstar Labs? Share this page so your request reaches them sooner.`
- Signed-in: `signed-in-1280.png` and `signed-in-390.png` show the same invitation copy pointing at
  the in-portal work-email step (`href="/verify"`), the same note and the same share prompt. The
  files are byte-identical to the signed-out pair because the public job page shows no other
  signed-in chrome; the signed-in fixture and measured `/verify` target are in the manifest.
- Share control: the job page passes job labels to the shared `CompanyPresence`
  (`Copy job link`, `Share job page`, `Job link copied.`); company pages keep their existing
  company labels.
- URL: both widths stay at the canonical `/jobs/9001-senior-product-designer` (and the probe at
  `/jobs/9002-staff-product-designer`); no redirect to the listing.
- Measured: the invitation and share prompt are inside the viewport at both widths in both auth
  states, no horizontal overflow, no page errors, no unmocked API calls. The with-referrers probe
  rendered the invitation with `sharePromptVisible: false` at both widths. Playwright finds the
  invitation by its role and accessible name and the share control by its button role and name
  (`Copy job link`). The signed-in run answers the existing `GET /api/company-referrals/access`
  read; no endpoint was added.
- Commands: `pnpm build`, then
  `node design/goal-ui/captures/jobs-page-referrer-invite/capture.mjs`.
- Limit: these are local synthetic captures. The server-rendered `data-job-page-invitation` markup
  is covered by `scripts/jobPageFunction.test.ts`; live readback waits for landing and deploy.
