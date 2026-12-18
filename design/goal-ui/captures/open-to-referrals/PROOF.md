# OPEN-release sandbox proof (2026-12-18)

Session: `DeepSeek V4.1 Flash 1214 · 87e9`
Branch: `agent/queue/open-release` (implementation commit `996acbb33` plus this proof/docs and test sync commit)
Switch: `OPEN_TO_REFERRALS_ENABLED = true` in `shared/openToReferrals.ts`; `false` is the one-line rollback. The pilot allowlist is retired: `OPEN_REFERRAL_PILOT_COMPANIES` is empty and every consumer (seeker store, referrer service, interest decision) treats empty as every listed company.

## Environment

- Real Express server built from this branch (`pnpm build`), real client bundle, real MySQL 8.0.46 on the local e2e schema, no WorkOS keys (local dev-auth plane), `NODE_ENV=test`, `TZ=UTC`, fictional accounts and a fictional company per run.
- The release e2e starts its own server on a free loopback port with the released production sales configuration (`BANDED_SALES_ENABLED=true`, as in `wrangler.jsonc`) so the seeker Accept quote and banded spend follow the real path; the shared e2e server stays on its legacy config for the other journeys. No payment, email provider or real person is reached.
- One verified referrer session completes the real D-057 in-session work-email step-up through `e2e/openReferralsStepUp.ts` (code captured in-process, never a provider).

## Reproduce

```bash
pnpm build
# with local MySQL 8 on 127.0.0.1:3306, root/e2e and database skipwait (scripts/e2e-server.mjs prepare)
OPEN_REFERRAL_CAPTURE_DIR=design/goal-ui/captures/open-to-referrals \
  pnpm exec playwright test -c e2e/playwright.config.ts e2e/open-referrals-release.e2e.ts

pnpm exec vitest run server/openToReferralsSweep.test.ts server/askQuoteRoute.test.ts
# real-MySQL sweep proof: e2e/open-referrals-sweep.e2e.ts (runs in `pnpm e2e` in CI)
```

## Results (Playwright Chromium, 1280×900 and 390×844)

`e2e/open-referrals-release.e2e.ts` runs the whole journey twice (one fresh fictional company and accounts per width):

1. **Seeker opt-in** — Ada opens `/settings?section=privacy`, chooses Engineering · Mid-level · Remote, adds the listed company and its `Platform Engineer` role, clicks **Preview what a referrer can see** and sees the ceiling heading "The most a verified employee at <Company> can see" with function, level, preference and role, then ticks the consent box and turns on Open to referrals. `openReferralConsents` has exactly one grant.
2. **k = 3 floor** — two more opted-in seekers are created (one with `source: "after_request"` through the real route) before the referrer loads.
3. **Referrer cards** — Rita (verified work email at the company, work-email step-up complete) opens `/referrer-home` and sees exactly 3 anonymous cards at her own company; the response and DOM carry no seeker name, email or résumé.
4. **Role-tied interest** — Rita taps **Interested**, sees only her own company's open roles, picks `Platform Engineer` and sends; the real `openReferralInterests` row belongs to Ada (the first opted-in seeker) and its `interest_created` outbox row is pending (`deliveredAt` null).
5. **Seeker decides** — Ada opens `/requests`, lands on **Interested in you** with the company and role, opens **Accept & prepare request**, sees the real quote ("This request uses 1 referral. You have 3 available."), attaches her own unattached résumé, writes her fit note and sends. The interest moves to `accepted` with a real `referralRequestId`; the normal request is created and appears under **Pending**.
6. **Admin metrics** — an administrator opens `/admin/open-referrals` for a 14-day UTC window including today; the aggregate-only supplied snapshot renders with the chosen company and no seeker email or name anywhere in the page.

All 18 captured states (9 per width) passed `overflow <= 0` and `axe WCAG 2.2 AA` with zero violations; every page error or 5xx fails the fixture-guarded journey. Raw per-state results: `results.json`.

E2E sweep proof (`e2e/open-referrals-sweep.e2e.ts`, 2 real-MySQL tests): expiry closes the 14-day window exactly once, releases the pair slot, writes one `interest_closed` event and closes its pending interest email; a second run is idempotent; exclusive claims, failure reset, sent/skipped receipts, the per-person UTC-day cap and canonical recipient resolution (verified email first, active account fallback, suspended person refused) all hold.

## Captures (`design/goal-ui/captures/open-to-referrals/`)

- `seeker-optin-{1280,390}.png` — Settings Privacy opt-in editor with company and roles chosen
- `seeker-preview-{1280,390}.png` — the ceiling preview
- `seeker-on-{1280,390}.png` — opt-in active, with the immediate **Turn off** action
- `referrer-cards-{1280,390}.png` — three anonymous cards at the referrer's company
- `referrer-interest-{1280,390}.png` — role-tied **Interested** step
- `seeker-inbox-{1280,390}.png` — **Interested in you** with the real interest
- `seeker-accept-{1280,390}.png` — quote, résumé and fit note before accepting
- `seeker-pending-{1280,390}.png` — the created request under **Pending**
- `admin-metrics-{1280,390}.png` — the aggregate-only admin panel
- `results.json` — overflow and axe results for every state

## Defects fixed during release QA

- Empty retired allowlist denied every company for seeker opt-in while referrer routes allowed them; `server/openToReferralsStore.ts` now matches referrer/interest semantics (empty = every listed company).
- `open-referrals-sweep` job added (`server/openToReferralsSweep.ts`, scheduled before the two search sweeps) for the packet's 14-day close and D-060 one-email-per-day promise.
- Legacy `/api/company-referrals/quote?catalogJobId=...` failed when banded sales was off (OPEN accept composer); it now resolves the catalog job level via `resolveAskJobContext`.
- Phone GoalShell header overflowed 84 px at 390 when the Claim offer pill, Give a referral, credits and alerts were all visible; the offer pill is hidden below 500 px.
- The opt-in editor's selected-company row now wraps long names instead of forcing 15 px of overflow at 390.

## Local gate and limits

- Focused OPEN suites 445/445, sweep unit 14/14, quote route 10/10, settings/admin/shell focused checks pass; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass.
- Full local Vitest (final run recorded in the PR): the only failures are the known macOS-only process tests (`scripts/branchHygiene.test.ts`, `scripts/syncClone.test.ts`, `scripts/syncTidy.test.ts`). `server/publicMcp.test.ts` passed on an isolated rerun.
- Required CI on the exact PR head, the deploy, and the post-deploy canonical live check remain to be confirmed in the release report (D-520 (4)). The 24 h Sentry watch follows the flip as monitoring (D-497).
- Captures are local sandbox proof, not production acceptance; live provider email delivery was not reached (the sweep tests inject the email sender).
