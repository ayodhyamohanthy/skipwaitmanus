# COPY-credit-words-public: replace buyer-facing "credits" on the public footer, /plans title and /about with referral words

| Field | Value |
|---|---|
| Task / tier | `COPY-credit-words-public` / Tier 3 |
| Lane / branch | `copy-credit-words-public` / `agent/queue/copy-credit-words-public` |
| Depends on | none |
| Checked | main `159e17651`, D-587 |

## Why

D-173 (owner, Oct 23 2026) makes the buyer-facing unit a **referral** (formerly "credit") and supersedes the
"credits" name in buyer-facing copy; D-180 (owner, Oct 24 2026) makes public terminology **referral only**;
D-153 (frozen) says names, CTAs and benefit wording state the actual action, outcome and cost plainly.

Live on 2026-12-18 (`https://skipwait.me/` and `/plans`, `/about`):

- The homepage footer renders the `LANDING_EXPLORE` links **"Credit packs"** (summary "Credit packs are paused
  while we update our plans.") and **"Plans and credits"**, and the Pricing summary "The free monthly allowance,
  extra referral credits, and what a referral credit buys." (`shared/landingContent.ts:68-72`).
- The `/plans` `<title>` and `og:title` are **"Plans and credits — skipwait.me"** (`shared/publicRoutes.ts:49`
  and `client/src/pages/Plans.tsx:55`).
- `/about` §02 says "Job seekers get 3 free referrals a month; extra referrals are included with monthly plans
  (one-off **credit packs** are currently paused)." (`client/src/pages/About.tsx:26`).

The goal billing panels already follow the rule (`client/src/pages/goal/plans/GoalBillingPanels.tsx:4`: "no
string here says 'credit', 'credits' or the noun 'ask'"), and `/premium` already says "Extra referral requests
are paused." The public footer, `/plans` title and `/about` sentence are the remaining buyer-facing "credits"
copy. No open row or PR covers them (`COPY-referral-words` covered the noun "ask" on the seeker request
screens; `HELP-plan-carryover-truth` covered `/help` and `/support`).

## What to build (`owns`)

- **`shared/landingContent.ts`** (`LANDING_EXPLORE`): replace the buyer-facing "credits" labels and summaries
  with referral words while keeping the paused-pack truth: "Credit packs" → "Extra referral requests" (or
  "Referral packs"), summary "Extra referral requests are paused while we update our plans."; "Plans and
  credits" → "Plans and pricing"; the Pricing summary "The free monthly allowance, extra referral requests, and
  what a referral request costs." Keep every href, order and the `CREDIT_PACKS_ON_SALE` branch shape.
- **`shared/publicRoutes.ts`**: `/plans` title "Plans and pricing" (keep the route, description, changefreq and
  priority). Leave the policy-page meta descriptions (`/refunds`, `/cancellations`, `/shipping`) unchanged:
  they are policy-page copy and any change there is the owner's.
- **`client/src/pages/Plans.tsx`**: the `applySeo` title "Plans and pricing" (same string as `publicRoutes.ts`).
- **`client/src/pages/About.tsx`**: the off-sale sentence "one-off credit packs are currently paused" →
  "one-off extra referral requests are currently paused" (the on-sale branch keeps its meaning; no price,
  money or legal-body change).
- **`scripts/prerenderPublicPages.test.ts`** and **`client/src/pages/policyPages.test.tsx`**: update the pins
  red-first (`route("/plans").title`, the `LANDING_EXPLORE` label, the about text) so they require the referral
  words and refuse "credit"/"credits" in these buyer-facing strings.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No price, money, legal-text, login, identity, privacy, switch, dependency or
route change; internal identifiers (`creditsPerMonth`, `/api/credits/summary`, `CREDIT_PACKS_ON_SALE`) stay.

## 10/10 precheck (D-437)

- **Any visitor** on `/`, `/plans` and `/about` reads referral words, not "credits"; the paused-pack truth stays
  ("Extra referral requests are paused while we update our plans.").
- **Truth:** every sentence still matches what works today (D-153); no price or plan content changes.
- **No new cost or block risk:** copy and its pins only; no layout, route, switch or dependency change.
- **Privacy and legal:** no legal body changes; policy-page meta descriptions stay as they are.

## Acceptance

- Red-first pins in `scripts/prerenderPublicPages.test.ts` and `client/src/pages/policyPages.test.tsx` fail on
  the old strings and pass after the copy change; the affected public-page suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the
  exact head.
- After deploy, live readback of `https://skipwait.me/` footer, `/plans` `<title>` and `/about` §02 shows the
  referral words and no buyer-facing "credit"/"credits" in those strings.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Live reads 2026-12-18: `https://skipwait.me/` (footer), `https://skipwait.me/plans` (`<title>`, `og:title`),
  `https://skipwait.me/about` §02, `https://skipwait.me/premium`.
- `shared/landingContent.ts` (`LANDING_EXPLORE`), `shared/publicRoutes.ts` (`/plans`), `client/src/pages/Plans.tsx`,
  `client/src/pages/About.tsx`, `client/src/pages/goal/plans/GoalBillingPanels.tsx`,
  `scripts/prerenderPublicPages.test.ts`, `client/src/pages/policyPages.test.tsx`.
- D-173, D-180, D-153, D-219, D-554 (`COPY-referral-words`), `HELP-plan-carryover-truth`.

## Status

- COPY-credit-words-public: registered — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-18 — row registered by D-588 (CEO review); live footer, `/plans` title and `/about` still say "credits"/"credit packs"; copy change, pins and live readback pending.
