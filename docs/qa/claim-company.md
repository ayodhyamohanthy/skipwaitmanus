# Claim-company release proof (D-107, D-481)

Released 2026-12-16 by `COMPANY-claim-release`: `COMPANY_CLAIM_ENABLED: "true"` in `wrangler.jsonc` vars and `VITE_COMPANY_CLAIM: "true"` in the Pages build env (`server/configContract.test.ts` pins both plus the false local defaults and Worker forwarding). `.env.example` keeps both false; rollback sets both back to false.

Entry: /for-companies navigation -> /company/claim -> work-email link -> explicit confirmation -> /company/dashboard/:slug -> /explore/:slug. Unknown companies: /suggest-company. Sign-in uses the generic account sign-in component inline, never referrer OTP (which auto-enrolls referrers). Tokens are removed from browser history on mount and never put in returnTo. Signed-out visitors sign in, then reopen the original email link.

Privacy: mailbox proof is not company ownership. Aggregate-only grants never change account roles or profiles. Every number hidden until 3 verified referrers AND 3 answered asks this calendar month. No seeker identities, resumes, contacts, messages or per-referrer stats in the dashboard response. Verification tokens hashed, bound to user, 10-minute lifetime, one use, POST confirm; fragment avoids HTTP logs. Send uses user/domain/global limits.

## Sandbox proof (2026-12-16)

Real server and guarded local MySQL (`skipwait_claim_cdcf`) with fictional seed data, the provider fetch captured locally (no mail left the machine), Playwright at 1280x900 and 390x844. Captures and raw results: `design/goal-ui/captures/claim-company/release-20261216/` (`PROOF.md`).

- `/for-companies` shows the "Claim your company page" link; `/company/claim` opens on the goal page with the generic seeker sign-in (no referrer-enrollment link).
- A work-email request sends one server email with the canonical link `https://skipwait.me/company/claim#token=...`; the signed-in requesting account confirms explicitly; the token is removed from history on mount and the browser lands on `/company/dashboard/skipwait`.
- Another signed-in account cannot confirm the link (400 "This verification link is invalid or expired") and gets 403 on the dashboard ("Verify a work email for this company first"). Replaying the confirmed token is refused 400; `GET /api/company-claim/confirm` answers 404 (POST only).
- Below the floor (2 verified referrers and 5 current-month answered asks): the payload's `signal` is `{ state: "insufficient" }` and the page shows "Not enough data yet" with every figure hidden. With a third verified referrer: `{ state: "shown", usualFirstReplyDays: 2, answeredThisMonth: 5, referrersInside: 3 }`. Dropping answered asks to 2 hides every figure again with 3 referrers.
- Payload keys are only `company` and `signal`; seeded referrer/seeker names, emails and job titles never appear in the payload or rendered DOM. Confirm creates no profile row and leaves the claimant's account role `user`.
- Desktop 1280 and phone 390 both completed the full journey; zero horizontal overflow. Content became visible in about 0.9 s on `/for-companies` and 0.07 s on `/company/claim` at both widths.

## Remaining after release

- Canonical live check on skipwait.me after the deploy (exact web/API SHAs and the two switches in production); the 24 h Sentry watch starts after activation as monitoring (D-497).
- Honest 30-second gauge for the company audience: intent 2 - win 1 - trust 2 - return 1 = 6/8; Agent: read 1 - act 2 = 3/4. Gaps: the mailbox verification round-trip sits before the dashboard win, no return notification exists, and `/for-companies` plus `/company/claim` are client-rendered (plain curl returns the app shell).

Rollback: disable both claim flags. Existing seeker/referrer APIs are untouched.
