# REFER-setup-dialog-settings-error: the `/referrer` setup dialog tells a verified referrer to verify again when the settings read fails

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2347.md) · `agent/queue/refer-setup-dialog-settings-error` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer taps "Set up as a referrer" on `/referrer` (or opens `/referrer?setup=work-email`) while `GET /api/referrer-preferences` fails (5xx or offline). On step 2 of the dialog they see the heading "Verify work email." and a "Verify with a one-time code" button to `/verify` — no error, no retry — although the account is already verified. `/referrer?view=setup`'s capacity panel shows an honest error with `Try again` for the same failed read.

## Evidence (28 Dec 2026, main `06d365647`; code read; temporary vitest probe on the real `Referrer`)

- **The dialog and its read.** `GoalSetupDialog` (`client/src/pages/goal/referrer/GoalReferrer.tsx:158-269`) is opened by the signed-in "Set up as a referrer" button (`:565`) and by `/referrer?setup=work-email` (`:405` opens it at step 1). `stepsOpen = access.status === "unverified" || access.status === "verified"` (`:166`) enables `settings = useQuery({ queryKey: capacitySettingsKey, queryFn: () => fetchCapacitySettings(fetchToken), retry: false, enabled: stepsOpen })` (`:167`); `fetchCapacitySettings` (`client/src/components/referrer/capacitySettingsData.ts:56-73`) reads `GET /api/company-referrals/access` and `GET /api/referrer-preferences` in parallel and throws on a failed read.
- **Step 1 has no error branch.** `domain = settings.data?.companyDomain ?? null` (`:192`). Step 1 renders `settings.isPending ? "Checking your work email…" : domain ? the "Verified · …" card : <GoalButton variant="outline" asChild><Link href="/verify">Verify with a one-time code</Link></GoalButton>` (`:214-226`). With `settings.isError` and no data, `isPending` is false and `domain` is null, so the verified referrer sees the verify heading and link. The only `settings.isError` alert is on step 2 (`:241`); `finish()` only refetches when there is no data (`:193-197`).
- **Temporary vitest probe (28 Dec 2026, main `06d365647`, then removed).** Rendered the real `Referrer` (`client/src/pages/Referrer.tsx` → `GoalReferrer`) signed in with `/api/company-referrals/access` answering `{ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" }`, `GET /api/referrer-preferences` answering 500 `{ error: "We could not load your referrer settings" }`, and `/api/company-referrals/inbox` `{ requests: [] }`; clicked "Set up as a referrer" then "Continue". Result (1/1 passed): dialog text `REFERRER SETUP · 2 OF 3Verify work email.This confirms access to a company email address - not employment or employer endorsement.Verify with a one-time codeBackContinue`, link href `/verify`, and `ALERTS: []`.
- **Tests leave it open.** `client/src/pages/referrer.otp.test.tsx` pins the dialog's verify link for a signed-in personal account with `verifiedCompanyAccess: false` (`:90-108`) and the "Verified · acme.com" card on a healthy `GET /api/referrer-preferences` (`:116-130`); no test gives a verified account a failed settings read in the dialog.
- **Sibling surface handles it.** `/referrer?view=setup`'s `GoalCapacityPanel` (`GoalReferrer.tsx:324,338-342`) shows a `GoalErrorState` with `Try again` when the same query fails — "We couldn't load your settings … Nothing changed." The dialog shows the verify step instead.
- **Not covered** (28 Dec 2026, main `06d365647`; `docs/plans/rows/` and open pull requests checked): no row, packet, decision or open PR names the setup dialog's settings-error step; `REFER-setup-dialog-gate` (D-969) added the `stepsOpen` access gate and `REFER-setup-dialog-capacity` (D-945) added capacity to the dialog; `REFER-setup-gate`, `REFER-setup-controls-targets` (D-1629) and `REFER-remaining-action-stepup` (D-1638) cover the panel, phone targets and step-up elsewhere.

## What to build (`owns`)

`client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/referrer.otp.test.tsx`, this packet and its row file.

- In `GoalSetupDialog` step 1 (`client/src/pages/goal/referrer/GoalReferrer.tsx:214-226`), add a `settings.isError` branch before the `domain ?` fallback: a `role="alert"` with `settings.error.message || "We could not load your referrer settings."` and a `Try again` control calling `settings.refetch()` (same pattern as step 2's alert at `:241` and `GoalCapacityPanel`'s `GoalErrorState` at `:340-342`). With `settings.isError`, do not render the "Verify with a one-time code" link; keep the verified card when `domain` is present (a healthy read) and the verify link for an unverified account (`access.status === "unverified"`, where `domain` is null because the access check answered unverified).
- Red-first tests in `client/src/pages/referrer.otp.test.tsx`:
  - verified account + `GET /api/referrer-preferences` 500 → step 2 shows the alert `We could not load your referrer settings` and a `Try again` control, and **no** `Verify with a one-time code` link (fails before: link present, no alert);
  - clicking `Try again` refetches; when the read then answers, the `Verified · acme.com` card shows;
  - the healthy verified path stays `Verified · acme.com` with no link (existing case); the unverified path keeps the verify link (existing case);
  - existing dialog cases stay green.
- **Not in scope:** no change to step 0, step 2, `stepsOpen`/the access gate, `finish`/the save mutation, the verify link for unverified accounts, the server, API contract, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Truth (D-153):** a failed settings read says it failed and offers `Try again`; a verified account is never told to verify again; a healthy read still shows `Verified · …`; an unverified account still gets its verify link.
- **Any device, keyboard and screen reader:** same DOM order and controls at 390, 320 and 1280; the alert is `role="alert"` and the retry is a labelled button; no focus or layout change.
- **Empty, error, offline:** error → alert + retry on step 1; offline → same failed read → same alert + retry; retry succeeds → verified card; save errors stay on step 2 as today.
- **Privacy:** no data change.

## Acceptance

- Red-first pins in `client/src/pages/referrer.otp.test.tsx` fail before (verify link shown, no alert on a failed settings read for a verified account) and pass after; the existing dialog, verified-path and `/referrer` cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/referrer.otp.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Measured readback at 390x844 and 1280x900 on `/referrer` (fixture from main `06d365647`) with `GET /api/referrer-preferences` failing: step 2 shows the alert and `Try again`, no `/verify` link; healthy fixture: `Verified · acme.com`; or state plainly it is unverified live.
- No server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `06d365647`: `client/src/pages/goal/referrer/GoalReferrer.tsx:158-269,166-167,192-197,214-226,241,324,338-342,405,565`; `client/src/components/referrer/capacitySettingsData.ts:56-73`; `client/src/pages/referrer.otp.test.tsx:90-130`.
- Temporary vitest probe: rendered the real `Referrer` with verified access and `GET /api/referrer-preferences` 500; dialog text `REFERRER SETUP · 2 OF 3Verify work email.…Verify with a one-time code…`, link `/verify`, `ALERTS: []` (1/1 passed; file removed).
- Decisions and packets: D-2347, D-969 (`REFER-setup-dialog-gate`), D-945 (`REFER-setup-dialog-capacity`), D-437, D-153, D-010, D-026, D-434, D-200, D-085, D-515.

## Status

- REFER-setup-dialog-settings-error: done — 92ef7d5e8e — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 206c — 2026-12-28 — branch agent/queue/refer-setup-dialog-settings-error
