# FIRSTVISIT-demo-accounts proof — 2026-12-18

Build-ahead of `FIRSTVISIT-demo-isolation` (draft only; do not land or mark done while the dependency is open).
Sandbox only (D-086/D-087, D-393): only `seeker@reviewer.skipwait.me` and `referrer@reviewer.skipwait.me` and their old sandbox rows are reset; all real-account rows, identities, credits and payment records are untouched.

## What changed

- `scripts/reset-demo-accounts.ts` exports `resetDemoAccounts()` and a `--reset` CLI. It validates both fixed reviewer identities, refuses if any request/message/event/outcome/share/proof/pre-accept row mixes a real account, removes the old sandbox data (requests, alerts, messages, documents, share links, pre-accept questions, referral-search/open-referral rows, saved alerts, drafts, blocks, demo opportunities/links), and writes exactly one labelled sandbox journey: a private demo job and one `referralRequests` row at `intro_made` (UI: **Referred**) with `claim` → `review approved` → `progress intro_made` transition events.
- `scripts/seed-test-accounts.ts` now owns the fixed `DEMO_ACCOUNTS`, `DEMO_JOURNEY` copy and the pure demo journey row builders used by the reset and its tests. The existing QA seeder behaviour is unchanged.

## Verification

- Focused tests: `server/reset-demo-accounts.test.ts` 5/5 and `server/seed-test-accounts.test.ts` 2/2 pass (`pnpm vitest` focused).
- `pnpm check` passes.
- Real MySQL 8.0.46 (fresh `skipwait_demo_reset_test` from `scripts/e2e-server.mjs prepare`) seeded with old demo requests/alerts/messages plus real rows: two consecutive CLI runs returned `removedRequests:1` and kept one labelled demo request + job, one real request untouched, and exited `0`:

```
Demo accounts reset to one labelled Referred journey (request 63, job 603); removed 1 requests, 0 alerts, 0 messages.
{"seekerUserId":11,"referrerUserId":12,"requestId":63,"jobId":603,"removedRequests":1,"removedNotifications":0,"removedMessages":0}
```

- Real server readback on that database (after resetting the seeded old demo rows):
  - `listJobSeekerCompanyReferrals(seeker)`: one request, `title: "Demo referral — Product Designer"`, `companyDomain: "reviewer.skipwait.me"`, `status: "intro_made"` (Referred), `referrerId: referrer`.
  - `getReferrerRecord(referrer)`: one person, same title/domain, `state: "referred"`.
  - `getPrivateReferrerImpactSummary(referrer)`: `reviewed:1, approved:1, introductions:1`; `getReferrerHome(referrer)`: `waiting:0, usedThisMonth:1`; `listSeekerAlerts(seeker)`: `[]`.
  - Referrer profile readback: `workEmailDomain: "reviewer.skipwait.me"`, verified, `headline: "Demo referrer (sandbox)"`.
- Production build (`pnpm build`) served locally with reviewer sign-in, headless Chromium at 1280 and 390, no page errors:
  - Seeker `/requests` shows one row, `Referred`, `Demo referral — Product Designer`, `Open requests 0 of 3`, no alerts in the header.
  - Referrer `/referrer-home` shows `Introductions 1`, `People helped 1`, `0 Referral requests waiting`, `3 / 3 capacity remaining`.
  - Both `/alerts` pages show `You are all caught up` and `No notifications yet.`

Screenshots:

| View | 1280 | 390 |
|---|---|---|
| Seeker `/requests` | [seeker-requests-1280.png](seeker-requests-1280.png) | [seeker-requests-390.png](seeker-requests-390.png) |
| Referrer `/referrer-home` | [referrer-home-1280.png](referrer-home-1280.png) | [referrer-home-390.png](referrer-home-390.png) |
| Seeker `/alerts` | — | [seeker-alerts-390.png](seeker-alerts-390.png) |
| Referrer `/alerts` | — | [referrer-alerts-390.png](referrer-alerts-390.png) |

## Not yet

- Required CI on the draft PR, merge of `FIRSTVISIT-demo-isolation`, and a live sandbox reset run (the CLI needs `DATABASE_URL` for the target sandbox). No owner input or spend was needed.
