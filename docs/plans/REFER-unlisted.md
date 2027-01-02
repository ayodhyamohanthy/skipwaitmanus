# REFER-unlisted: `/verify?company=<domain>` drops an unlisted company, so a colleague with a coverage invite cannot verify there

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000086231.md) · `agent/queue/refer-unlisted` · no dependencies.

**Human:** a colleague at a company with a waiting request is signed in but not yet verified there (a personal-login account, D-057), and opens the company-coverage invite link from the seeker at their company (`/referrer?company=<domain>&invite=<code>`) — an unlisted demand company. The page shows the invite banner and "Verify your work email", which sends them to `/verify?company=<domain>`. `/verify` only matches companies in the listed directory, so the page opens the generic picker without their company, `Continue` stays disabled, and the only route onward is "Company not listed? Suggest it — we add companies after review." They cannot verify at the company that invited them, the coverage invitation is never redeemed, and the company gets no referrer. The same happens from a discovered-company page's "Work at {name}? Verify your work email to give referrals" link (`ExploreDiscoveredCompany.tsx:98`), which passes the discovered domain to `ReferrerVerifyLink`.

## Evidence (1 Jan 2027; origin/main `16c11e12c7`; code read, no signed-in live probe)

- **`/verify` reads any real domain from the query.** `client/src/pages/goal/verify/GoalVerify.tsx:54-60` `readCoverageCompany` parses `?company=` through `normalizeAlertDomain` (`shared/alerts.ts:19-24`, any real host such as `reviewer.skipwait.me`) and returns `{ domain }`.
- **It matches only the listed directory.** `GoalVerify.tsx:259-268`: `directory = useCompanyDirectory()` reads `/api/companies` (`client/src/lib/companyDirectory.ts:45`), and `matchedCompany` is `companies.find(item => item.domains.some(domain => domain.toLowerCase() === companyParam.domain))` (or by slug). An unlisted domain never matches.
- **Only the account's own domain gets an unlisted option.** `GoalVerify.tsx:270-297`: `ownDomainRead` reads the signed-in account's `/api/company-referrals/access` (`fetchCompanyAccess`), and `ownUnlistedCompany` is built only from that `domain`; a signed-in personal-login account with no verified work email has no domain, so `ownCompany` is `undefined`; `selected = pickedCompany ?? matchedCompany ?? ownCompany` is `undefined`.
- **The company step cannot continue.** `GoalVerify.tsx:456-490`: the options list is `visibleCompanyOptions` (listed directory plus `visibleOwnCompany` only), the empty-match text is "No companies match…", the only unlisted path is "Company not listed? Suggest it — we add companies after review." (`:482`), and `Continue` is disabled while `selected` is undefined (`:488`).
- **The links that carry an unlisted domain.**
  - Coverage invite: `GoalReferrer.tsx:614-618` → `GoalVerifyGate` (`:133-145`) builds `/verify?company=<safeInviteCompany>` and the invite code is kept in sessionStorage (`:430-434`). Coverage invitations are created for every waiting request regardless of directory listing: `server/db.ts:3619` (`if(!fastTrackLink&&isWaiting){ ... insert companyCoverageInvitations ... }`).
  - Discovered company: `client/src/pages/ExploreDiscoveredCompany.tsx:98` passes `companyDomain={document.identity.domain}`; `ReferrerVerifyLink.tsx:43-49` turns the unverified branch into `/verify?company=<domain>`.
- **The server would accept the enrollment.** `POST /api/company-referrals/verify-work-email` (`server/privateReferralRoutes.ts:1062-1100`) derives the domain from the verified work email and its OTP receipt (`isWorkEmailDomain`, `completeWorkEmailOtpEnrollment` / `saveVerifiedWorkEmail`), and fulfils a carried invite code; it never requires the domain to be a directory company. Only the client picker blocks the path.
- **Not covered** (1 Jan 2027, origin/main `16c11e12c7`; `docs/plans/rows/`, `docs/decisions/` and the open pull requests' files checked): no row, packet, decision or open PR offers an unlisted `?company=` domain on `/verify`. `REFER-verify-company-context` (D-1012) added `?company=` for listed companies, `REFER-home-reverify-context` (D-33000) added only the account's own unlisted domain, and `REFER-coverage-invite-domain-family` covers aliases at listed companies.

## What to do (`owns`)

`client/src/pages/goal/verify/GoalVerify.tsx`, `client/src/pages/goal/verify/verifyGoal.test.tsx`, `client/src/pages/verifyGoal.test.tsx` (its unmatched `?company=` pin is the same behavior; moved to the new rule), this packet and its row file.

1. **Offer the carried unlisted domain as a selectable company.** In `GoalVerify.tsx`, when `companyParam.domain` is non-empty and `matchedCompany` is undefined, build a factual unlisted company option in the same shape as `ownUnlistedCompany` (`:284-293`: `slug: ownDomainSlug(domain, companies)`, `name` = the domain, `initials: companyInitialsFromDomain(domain)`, empty `industry`/`location`/`functions`/`blurb`, `domains: [domain]`). Include it in the company step's options (filtered by `companyQuery` like the others), let choosing it set `company` to its slug, and make it the default `selected` so the page opens on the email step for that company exactly as a listed match does (`selected` at `:296`; the email step's placeholder and domain check use `primaryDomain`/`selected.domains`). Keep `ownUnlistedCompany`, `matchedCompany`, the invite code read, `sendCode` domain validation and `/suggest-company` unchanged; a bare `/verify` with no `?company=` behaves exactly as today.
2. **Red-first tests** in `client/src/pages/goal/verify/verifyGoal.test.tsx` (mocked directory without `unlisted.example`): `/verify?company=unlisted.example` shows a selectable option named `unlisted.example` and reaches the email step expecting `@unlisted.example`; a listed `?company=wipro.com` keeps today's match; no `?company=` keeps today's picker; the existing cases and `verifyRetirement.test.ts` stay green.
3. **Validate.** `pnpm check`, `verifyGoal.test.tsx`, `verifyRetirement.test.ts`, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers on the branch merged with `origin/main`.

**Not in scope:** the verify server routes, `saveVerifiedWorkEmail`, `fulfillCompanyCoverageInvitation`, `ReferrerVerifyLink`, `GoalReferrer`, `/suggest-company`, copy, schema, migrations, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any signed-in unverified colleague on desk and phone:** a `/verify?company=<domain>` link for an unlisted company shows that company and lets them send a code to its domain; listed-company behavior and `/verify` without a company are unchanged.
- **Truth (D-153):** the unlisted option's name is the domain itself, with no invented industry, location, functions or blurb; the page still says companies are added after review.
- **Privacy and security:** no new read or grant; the code still must go to a matching work-email domain, and personal/operator domains keep today's refusals.
- **No new cost or risk:** no new provider, dependency, schema, migration, switch or spend.

## Acceptance

- Red-first pins fail before the change and pass after; `verifyGoal.test.tsx` and `verifyRetirement.test.ts` stay green; `pnpm check`, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`; required CI is green on the exact head.
- No change to the login rule, identity, money, schema, migrations, switches, environment keys, dependencies or legal text.

## Sources

- Code on `origin/main` `16c11e12c7`: `client/src/pages/goal/verify/GoalVerify.tsx:54-60,259-297,454-490`; `client/src/components/refer/ReferrerVerifyLink.tsx:43-49`; `client/src/pages/ExploreDiscoveredCompany.tsx:98`; `client/src/pages/goal/referrer/GoalReferrer.tsx:133-145,430-434,614-618`; `server/db.ts:3619`; `server/privateReferralRoutes.ts:1062-1100`; `server/_core/otpLogin.ts:180`; `shared/alerts.ts:19-24`.
- Decisions: D-064, D-1012, D-363, D-086, D-1004, D-057, D-153, D-437, D-434, D-200.

## Status

- REFER-unlisted: PR open — deepseek-v4-1-flash-1214 · e20c — 2027-01-01 — carried unlisted `?company=` domain offered and default-selected on /verify (`8c1fcd9f6b`, merged with main `3313f4dfb8`); the legacy `client/src/pages/verifyGoal.test.tsx` unmatched-domain pin moved to the new rule; verifyGoal 27/27 + legacy verifyGoal 44/44 + verifyRetirement 1/1, `pnpm check`, `pnpm build`, design-token-audit, lint-deploy-migrations, check-deploy-triggers pass; landing held by red live release (D-212), required CI pending.
- REFER-unlisted: registered by CEO review (D-085, D-515 stand-in — referrer supply at the companies seekers ask for most, D-064) on `docs/ceo-review-refer-unlisted-20270101`, 1 Jan 2027. `todo`, no claim or build yet.
- REFER-unlisted: verification re-sync (D-986), live leg unverified — DeepSeek · 27b6 — 2027-01-02 — branch agent/architect/refer-unlisted @ 9d3a0b58d4 · PR #7936 merged ea9ee55f28 (required checks 19 pass / 3 skipped; focused verifyGoal + legacy verifyGoal + verifyRetirement 3 files / 72 tests pass). Live web `<meta name="git-commit">` and `/api/health/ready` are still 5b2cb6eabf, which does not contain ea9ee55f28, so the carried unlisted `?company=` option is not live yet. Row stays todo on fresh carrier agent/queue/refer-unlisted-20270102; remaining leg: deploy a main commit containing ea9ee55f28, then verify `/verify?company=<unlisted-domain>` on live.
