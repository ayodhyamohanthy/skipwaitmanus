# LEGAL-banded-plans-copy: /terms, /refunds and /cancellations still say new paid plans are not on sale and extra credits are sold as one-off packs (owner-approved legal text)

| Field | Value |
|---|---|
| Task / tier | `LEGAL-banded-plans-copy` / Tier 1 (owner-approved legal text) |
| Lane / branch | `legal-banded-plans-copy` / `agent/queue/legal-banded-plans-copy` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `c50a3563e` (live web and API `3665fafca`, 2026-12-19), D-732 |

## Why

The banded plans are on sale (`BANDED_SALES_ENABLED=true`, D-219/D-367/D-370) and extra referrals can be
bought for the levels a plan covers, while legacy referral packs are paused. The live legal pages still
describe the pre-banded state:

| Live page | Live text |
|---|---|
| `/terms` | "Legacy referral packs are paused, and **new paid plans are not on sale right now**. Existing balances and already-started payments remain subject to their applicable terms and recovery process. If you have an existing renewing plan, cancellation stops renewal at the end of its paid term." |
| `/refunds` | "…no further charges are made. **New paid plans are not on sale right now; extra credits are sold as one-off packs that never expire.**" |
| `/cancellations` | "**New paid plans are not on sale right now.** These cancellation rights continue to apply to existing renewing plans." |

Meanwhile live `/pricing` says "Plans are on sale: Early to Mid and Mid to Senior can be bought, and Senior
to Executive is by application. Extra referrals can be bought for the referral levels your plan covers,
with volume discounts. Legacy referral packs are paused…", `/premium` says "Extra referrals come with a
plan.", and `/plans` sells the plans.

Code facts on `c50a3563e`:

- `client/src/pages/Terms.tsx:56` — "Legacy referral packs are paused, and new paid plans are not on sale
  right now."
- `client/src/pages/RefundPolicy.tsx:42` — "New paid plans are not on sale right now; extra credits are
  sold as one-off packs that never expire." (Section 02 "One-off credit purchases" and the rest of the
  page describe legacy credit packs.)
- `client/src/pages/CancellationPolicy.tsx:30` — "New paid plans are not on sale right now. These
  cancellation rights continue to apply to existing renewing plans." (Section 03 "Cancelling a credit
  purchase" describes legacy packs.)
- `client/src/pages/policyPages.test.tsx` pins the policy pages; the owner-approved wording must be
  reflected there.
- `COPY-credit-words-public` (D-588) explicitly leaves the policy-page copy to the owner; the `/about`
  page is the separate agent row `COPY-about-plans-on-sale` (D-732).

Legal text is on the founder's reserved list (D-434 (3)): Terms and Privacy text, and the policy pages
are owner-controlled. This row is parked at `owner` for a one-line yes to the exact wording below; no
agent edits legal text before that yes.

## Proposed wording for the owner (one-line yes)

The owner approves or edits these exact sentences; the builder applies only the approved wording and
keeps every other legal sentence unchanged:

1. **`/terms` line 56** — replace "Legacy referral packs are paused, and new paid plans are not on sale
   right now." with: "Legacy referral packs are paused. Paid plans are on sale: Early to Mid and Mid to
   Senior can be bought, and Senior to Executive is by application. Extra referrals can be bought for the
   referral levels a plan covers, with volume discounts."
2. **`/refunds` line 42** — replace "New paid plans are not on sale right now; extra credits are sold as
   one-off packs that never expire." with: "Paid plans are on sale: Early to Mid and Mid to Senior can be
   bought, and Senior to Executive is by application. Extra referrals can be bought for the referral
   levels a plan covers, with volume discounts; legacy referral packs are paused and existing packs still
   work."
3. **`/cancellations` line 30** — replace "New paid plans are not on sale right now. These cancellation
   rights continue to apply to existing renewing plans." with: "Paid plans are on sale: Early to Mid and
   Mid to Senior can be bought, and Senior to Executive is by application. These cancellation rights
   apply to new and existing renewing plans."

No price is stated in the proposed wording (prices stay on `/pricing` and `/plans`, D-219). The owner may
prefer different words; the row stays at `owner` until the owner answers.

## What to build (`owns`, after the owner's yes)

- **`client/src/pages/Terms.tsx`**, **`client/src/pages/RefundPolicy.tsx`**,
  **`client/src/pages/CancellationPolicy.tsx`**: apply the owner-approved wording only; keep every other
  sentence, section and link unchanged.
- **`client/src/pages/policyPages.test.tsx`**: pin the approved sentences red-first and keep the existing
  policy-page assertions.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price, money,
login, identity, privacy or route change.

## 10/10 precheck (D-437)

- **Any visitor** on `/terms`, `/refunds` and `/cancellations` reads the same on-sale truth as `/pricing`,
  `/premium` and `/plans`; no legal sentence contradicts the live catalog.
- **Truth:** the wording matches `BANDED_SALES_ENABLED=true`, the three banded plans and the paused legacy
  packs; no price or plan content is invented.
- **Failure stays honest:** static copy, no loading or error state; the pages still render without
  JavaScript through the existing prerender.
- **Privacy and legal:** only the owner-approved sentences change; every other legal sentence stays.

## Acceptance

- Owner one-line yes recorded in this packet's Status line before any edit.
- Red-first `client/src/pages/policyPages.test.tsx` fails on the old sentences and passes after; the
  affected public-page suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current `main`.
- Required CI green on the exact head; after deploy, live `/terms`, `/refunds` and `/cancellations` show
  the approved wording and no "new paid plans are not on sale right now" or "extra credits are sold as
  one-off packs" sentence.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  route change.

## Sources

- Live reads 2026-12-19 (web `3665fafca`): `GET https://skipwait.me/terms`, `/refunds`, `/cancellations`,
  `/pricing`, `/premium`, `/plans`.
- `client/src/pages/Terms.tsx:56`; `client/src/pages/RefundPolicy.tsx:42`;
  `client/src/pages/CancellationPolicy.tsx:30`; `client/src/pages/policyPages.test.tsx`;
  `shared/moneyCopy.ts:36-41`; `docs/plans/COPY-credit-words-public.md`.
- D-153, D-219, D-367, D-370, D-434 (3), D-588, D-085.

## Status

- LEGAL-banded-plans-copy: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 9f58 — 2026-12-19 — branch agent/queue/legal-banded-plans-copy — nothing left to build without the owner's one-line yes to the exact sentences in §"Proposed wording for the owner"; no legal text edited.
