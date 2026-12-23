# DEMAND-save-confirmation: Tell seekers what was saved

ROADMAP · Tier 2 · L1 (finding the first referrer) · [D-1153](../decisions/D-1153.md)

**Branch:** `agent/queue/demand-save-confirmation`

**Status:** Registered for implementation; existing behavior reproduced locally. No delivery or live usage verified.

**Human:** A seeker wants to know whether anyone will see their request. An email promise could leave
them waiting. Reduce uncertainty by naming what was saved ([Hirsh, Mar & Peterson](../PSYCHOLOGY.md#principles-we-use-and-what-each-means-here)).

**10/10 precheck:** On the first save and every retry, name the company and confirm interest once.
Give the same answer from every entry point. A failed save must never sound successful.

## Evidence, 23 Dec 2026 at `ab7f81e24`

- `./node_modules/.bin/vitest run server/companyReferralDemandRoutes.test.ts --maxWorkers=1 --no-cache`:
  10/10 passed. Lines 51–69 check the first message against its own helper and skip the repeat message.
- Supertest called the real local Express route with a recording in-memory store, synthetic account 7
  and a fictional company. `jobs_row` then `company_page` returned HTTP 200 twice, `alreadySaved`
  false then true, one record. Both replies promised email and said an employee could see a request.
- `server/companyReferralDemandRoutes.ts:64–81,140–154` records interest and returns the message.
  It creates no alert or referral request. The digest reads `seekerAlerts` in `server/seekerJobAlertsSweep.ts:257–261`.
- Review of 1,489 assignments and 96 open PRs found no duplicate. [#4838](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4838)
  (`fe4b82b4d`) explicitly left sending to the separate digest. No client caller found; real usage unknown.

## Change and acceptance

1. First extend `server/companyReferralDemandRoutes.test.ts`. Keep every existing assertion. For both
   POST replies, parse the strict response and assert the literal sentence independently of the helper.
   Cover a supplied display name and the fallback `fictional-orbit` → `Fictional Orbit` (route lines 54–58).
   Check both replies for zero promises of email, notification, a sent request or employee visibility.
   Show these tests fail on the old message.
2. In `shared/companyReferralDemand.ts:5–6,29,49–52`, correct the comments and keep
   `companyReferralDemandMessage(companyName: string): string`. Return exactly:
   `Saved your interest in a referral at {Company}.` Substitute the existing display name.
3. Repeat both POSTs locally at `/api/company-referral-demand`. Target: unsupported promises 2/2 → 0/2,
   exact confirmations 2/2, HTTP 200 twice, `alreadySaved` false then true and one record. Keep the strict
   schema, all status codes, headers, access checks, error handling and all other behavior unchanged.
4. Rerun the focused suite, `pnpm check` and `pnpm build`. Record the before and after here.
5. Link passing required CI for the exact PR head. After deployment, record the expected API release SHA
   and the SHA returned by `GET https://skipwait.me/api/health/ready`. Require an exact match, HTTP 200,
   `service=skipwait-api` and `state=ready`. Keep the live check read-only. No live user writes.

Use only synthetic data. No real users or providers, email enrollment, sends, UI changes, or changes to
alerts, requests, ranking, money or consent. D-060 and D-455 still apply. Any future alert needs real opt-in.
