# D-057 continuity release — switch-on browser proof (2026-12-21)

Session `new-provider-19/deepseekv4.1-flash-1214 · 7f19`, branch `agent/queue/d057-continuity-release`
(build-ahead of the owner-held release row; `REFERRER_CONTINUITY_ENABLED = true` on the branch,
`REFERRER_EMPLOYMENT_CHANGE_ENABLED = false`). This closes the QA matrix's named gap: Find/Settings/record
browser journeys at 1280/390/320 against a seeded session on the real server and real MySQL. It is not
activation and does not clear the row's owner hold.

## What ran

- **Server:** the branch's built `dist/index.js` (`pnpm build` at `f1c0caa24`), Node v22.21.1, `NODE_ENV=test`,
  no WorkOS keys (dev-auth plane), on `http://127.0.0.1:3210`.
- **Database:** local MySQL 8.0.46 (`mysql://root:e2e@127.0.0.1:3306/skipwait`), schema built by
  `MIGRATION_BASE_SHA=0de7479719ad node scripts/e2e-server.mjs prepare`: base schema push, deploy migrations
  run 1 = 107 applied, run 2 = 0 applied, drift check completed (`Migration gate: passed with warnings`,
  `database ready`).
- **Seeded session:** `seed-session.ts` inserts one fictional verified referrer (canonical person, work-email
  alias `work_email_otp`, referrer profile on `acme-fixture.example`, wallet, ledger, two accepted / one
  referred history rows) and mints a real work-email-code session cookie through `sdk.createSessionToken`
  (`amr: "work_email_otp"`). All rows are deleted by id after the run.
- **Command:** `RELEASE_CAPTURE_BASE_URL=http://127.0.0.1:3210 node design/goal-ui/captures/d057-continuity/release/capture.mjs`
- **Result:** 18 cases / 18 captures at 1280×800, 390×844 and 320×640; 0 horizontal overflow; 0
  serious/critical axe WCAG 2.2 AA findings in `main`; 0 page errors; every continuity/access/impact API call
  answered 200 (`local-proof.json` records the request lines and capture hashes).

## Observed

- **`explore-nudge` (1280/390/320):** `/explore` shows the inline nudge above the page (`Keep your job search
  and referral record with you`, one black `Add a personal login`, quiet `Not now`), exactly one black primary
  inside the nudge.
- **`explore-sheet` (1280/390/320):** clicking `Add a personal login` opens the real `PersonalLoginSheet`
  (dialog `Add a personal login`), fits each viewport, keeps `/explore?q=engineer` unchanged, and Escape
  closes it and restores focus to `Add a personal login`.
- **`settings-account` (1280/390/320):** `/settings?section=account` chooses **Keep your referral record** as
  the one next step, shows `Personal login · Not added yet`, the private record `2 referrals accepted · 1
  marked referred`, and exactly one black primary.
- **`impact` (1280/390/320):** `/referrer/impact` loads the verified referrer's real summary (`Your private
  impact at a glance.`) with the seeded history; the private record panel is on Settings and on the impact
  page's gap/step-up/setup states (the existing `account/impact-gap-*` captures cover the gap state).
- **`jobs-nudge`, `wall-nudge` (1280/390/320):** `/jobs` and `/wall` mount the nudge once each.

## Local-server artifacts (filtered, recorded)

- The local Express server sends the stricter API CSP (`server/securityHeaders.ts`, no inline hashes), so the
  built shell's inline scripts/styles and data fonts log CSP console errors; production Pages middleware
  (`functions/_middleware.ts`) allows them. Only those CSP messages are filtered.
- `/api/account/sessions` answers 503 `Session management is unavailable right now` without WorkOS keys
  (`server/accountSessions.ts`); the Sessions panel is unrelated to D-057 continuity. That 503 and its
  console line are recorded in `local-proof.json` and filtered from the page-error check.

## Limits

Local rendering does not establish real WorkOS password/inbox or Google attestations, same-account later
sign-ins, MySQL contention, production data, exact-release verification or the 24-hour Sentry watch. Those
remain the owner's release prerequisites in `docs/plans/D-057-referrer-continuity-release.md`.

## Reproduce

```sh
# local MySQL 8 on 127.0.0.1:3306, root/e2e, database skipwait
MIGRATION_BASE_SHA=$(git rev-parse origin/main) node scripts/e2e-server.mjs prepare
pnpm build
NODE_ENV=test PORT=3210 DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait \
  JWT_SECRET=e2e-only-session-secret-not-used-anywhere-else VITE_APP_ID=skipwait BILLING_ENV=test \
  CHARGEBEE_SITE=e2e-placeholder CHARGEBEE_API_KEY=e2e-placeholder CHARGEBEE_WEBHOOK_SECRET=e2e-placeholder \
  node dist/index.js
RELEASE_CAPTURE_BASE_URL=http://127.0.0.1:3210 node design/goal-ui/captures/d057-continuity/release/capture.mjs
```
