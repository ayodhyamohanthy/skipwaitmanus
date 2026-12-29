# SUPPLY-kit-door-reward-truth: the founder's supply sprint kit sends every outreach message to the bare work-email sign-in, skipping the `/refer` policy door, and says there is no reward for inviting a referrer

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-18000.md) · `agent/queue/supply-kit-door-reward-truth` · no dependencies. Implementation needs a separate assignment.

**Human:** A founder sends a warm contact, mutual or past colleague the outreach message from `docs/SUPPLY_SPRINT.md`. The link in every template is `https://skipwait.me/sign-in?intent=referrer`, which opens a work-email field immediately — the moment D-508 (5) and D-511 (1) built `/refer` to answer, where the employer-policy question tells a "No" to pass and is not offered sign-in. The same kit says "SkipWait offers no bonus, reward or gift for inviting a referrer" while the live product gives a seeker 3 extra referral requests for bringing a verified employee who makes a first decision.

## Evidence (29 Dec 2026, origin/main `6fb4d865b4`; live https://skipwait.me; code read)

- **The rule.** D-508 (5): "`/refer` comes before any work-email field … No is told to pass and is not offered sign-in … Its one commit is the existing work-email sign-in (`referrerSignInHref()`; login rule `D-030` unchanged)." D-511 (1): "`REFER-door` (D-508 (5)) before any work email." The owner's stated reason was employees' fear that their employer will punish them for referring people they do not know.
- **The kit's link.** `docs/SUPPLY_SPRINT.md:72`: "In outreach, send only this link: https://skipwait.me/sign-in?intent=referrer. It opens \"Give a referral\" (work email only, D-030, D-494)." The same URL is at `:83` (template A), `:92` (B), `:101` (C), `:108` (follow-up), `:119` (after they verify) and `:235` (§7 table).
- **What the live links serve.** Live `GET https://skipwait.me/sign-in?intent=referrer` answers 200; `client/src/pages/GoalSignIn.tsx:142` sets intent `referrer` from the query and `:172-173` renders `<ReferrerOtpSignIn>` (the work-email field) with no policy question. Live `GET https://skipwait.me/refer` answers 200 with "Does your company let you refer someone you haven't worked with?", "Yes / Not sure / No", "Then pass. Your policy wins." and "Continue with work email"; `client/src/pages/ReferDoor.tsx:39` builds that commit link with `referrerSignInHref(...)`, so `/refer` adds the policy question and the five rules, not another sign-in. Live `/explore/sigmoid` already links "Work at Sigmoid? Verify your work email to help." to `/refer`.
- **The reward sentence.** `docs/SUPPLY_SPRINT.md:73`: "Never send a link that contains `invite=`, including your own `/invite` or `/share` links, and never point anyone to those pages. Outreach uses only the plain sign-in link above; SkipWait offers no bonus, reward or gift for inviting a referrer (D-015, D-055)." Live: `shared/supplyReward.ts:6-15` sets `SUPPLY_REWARD_V2_ENABLED = true`, `requestsPerCompany: 3`, `monthlyCompaniesCap: 3`, `expiryDays: 90`, `cashValue: 0`, not refundable, transferable or convertible; `client/src/components/requests/CoverageInviteSheet.tsx:79-80` tells the seeker "Bring a verified employee at {companyName}: earn 3 extra referral requests once they make their first decision (once per company, up to 3 companies a month; valid 90 days, non-refundable)." and "No monetary value; cannot be transferred or converted. Employees choose whether to help and are never paid to refer." D-055's rule is that referrers are never paid; the inviter's extra referral requests are not a referrer payout. The `invite=` prohibition and the "never mention a reward in outreach" line (`:75`) stay.
- **No guard.** `scripts/supplyKitContract.test.ts` (D-814) pins the referral-link panel, no-expiry, money words, founder-only rule and `invite=` refusal; no case checks the outreach URL or the reward sentence.
- **Not covered** (29 Dec 2026, origin/main `6fb4d865b4`; `docs/plans/rows/`, `docs/decisions/` searched for `SUPPLY_SPRINT`, kit, outreach, `/refer` and supply reward; every open pull request's changed files checked): `SUPPLY-kit-truth` (D-814, done) is the earlier kit rewrite; `REFER-door-referrer-pages` (D-973), `REFER-door-remaining-entries` (D-1017), `REFER-appshell-door` (D-1118) and `REFER-door` (D-508/D-511) changed app links only; `FLYWHEEL-supply-*` (done) built the reward and `REFER-coverage-invite-*` (done) built the company invitation. No row, packet, decision or open pull request names the kit's outreach link or reward sentence; no open pull request changes `docs/SUPPLY_SPRINT.md` or `scripts/supplyKitContract.test.ts`.

## What to build (`owns`)

`docs/SUPPLY_SPRINT.md`, `scripts/supplyKitContract.test.ts`, this packet and its row file.

- In `docs/SUPPLY_SPRINT.md`:
  - `:72` → `- In outreach, send only this link: https://skipwait.me/refer. It asks the employer-policy question and shows the five rules first; "Continue with work email" opens the work-email sign-in (work email only, D-030, D-494, D-508, D-511). A "No" answer is told to pass and is not offered sign-in.`
  - Replace `https://skipwait.me/sign-in?intent=referrer` with `https://skipwait.me/refer` at `:83`, `:92`, `:101`, `:108`, `:119` and in the §7 table row at `:235`; in `:235` add that the page first asks the employer-policy question and shows the five rules, then "Continue with work email" opens the work-email-only sign-in. Keep every other template word and the "Please follow your company's referral policy." line unchanged.
  - `:73` → keep the `invite=` prohibition, then correct the reward fact: `Outreach uses only the plain /refer link above; SkipWait never pays referrers (D-055), and outreach messages never mention any reward. Separately, the product's in-product company invitation gives the seeker who shares it 3 extra referral requests once the brought-in employee makes their first decision (once per company, up to 3 companies a month, 90 days, no monetary value, not transferable; D-450, D-473).`
  - No other kit section changes; in particular the "Never mention … a referral bonus, or anything for them (perks, rewards, gifts)" rule stays.
- Red-first in `scripts/supplyKitContract.test.ts` (beside the existing D-814 cases):
  - assert the kit contains `https://skipwait.me/refer` and not `https://skipwait.me/sign-in?intent=referrer`, and matches the employer-policy question wording and "Continue with work email"; these fail on origin/main `6fb4d865b4` (the seven direct sign-in links are present);
  - assert the kit no longer matches `/no bonus, reward or gift/i`, states `3 extra referral requests` with its no-monetary-value limit (`no monetary value` / `cannot be transferred`) and still says `Referrers are never paid`; the first of these fails on `6fb4d865b4`;
  - keep every existing D-814 case green and keep the kit free of the word "credit(s)" (existing `\bcredits?\b` pin).
- **Not in scope:** no product, route, API, server, schema, migration, switch, environment key, dependency, price, money, login-rule, identity, privacy, legal-text or ranking-order change; no outreach is sent; no other document changes.

## 10/10 precheck (D-437)

- **Truth (D-153):** the kit's outreach link matches the live `/refer` policy door (D-508 (5), D-511 (1)); the reward sentence matches the live `SUPPLY_REWARD_V2_ENABLED` rules and keeps D-055 (referrers are never paid).
- **Any phone:** documentation only; no layout, control or hit-area change.
- **Accessibility:** documentation only.
- **Empty, error, offline:** documentation only.

## Acceptance

- Red-first pins in `scripts/supplyKitContract.test.ts` fail on origin/main `6fb4d865b4` (the direct sign-in links and the "no bonus, reward or gift" sentence are present) and pass after; all existing D-814 cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `node scripts/queueJsonCanonical.mjs --check`, `node scripts/taskRows.mjs --check`, focused vitest on `scripts/supplyKitContract.test.ts`, and required CI on the exact head pass (D-082).
- Live checks after release: `GET https://skipwait.me/refer` returns 200 and shows the employer-policy question and "Continue with work email"; the kit in the merged tree carries no `https://skipwait.me/sign-in?intent=referrer`.
- No change to any route, price, money, login rule, identity, privacy, legal text, schema, migration, switch, environment key, dependency or ranking order.

## Sources

- Code on origin/main `6fb4d865b4`: `docs/SUPPLY_SPRINT.md:72,73,83,92,101,108,119,235`; `client/src/pages/GoalSignIn.tsx:142,172-173`; `client/src/pages/ReferDoor.tsx:39`; `shared/supplyReward.ts:6-15`; `client/src/components/requests/CoverageInviteSheet.tsx:79-80`; `scripts/supplyKitContract.test.ts`.
- Live `https://skipwait.me`, 29 Dec 2026: `GET /sign-in?intent=referrer` 200; `GET /refer` 200; `GET /explore/sigmoid` → `/refer`; `GET /api/company-demand` (Sigmoid, `few`).
- Decisions: D-18000, D-508, D-511, D-973, D-1017, D-1118, D-450, D-473, D-814, D-055, D-015, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- SUPPLY-kit-door-reward-truth: done — 674646369 — DeepSeek V4.1 Flash · 506e — 2026-12-29 — branch agent/queue/supply-kit-door-reward-truth. Built: `docs/SUPPLY_SPRINT.md` now sends outreach to `https://skipwait.me/refer` (rule `:72`, templates A/B/C, follow-up, after-verify colleague line and the §7 table row) with the policy question, five rules and "Continue with work email" wording; `:73` keeps the `invite=` ban and states D-055 (referrers never paid) plus the live supply reward (3 extra referral requests once a brought-in verified employee makes first decision, cap 3/month, 90 days, no monetary value, not transferable; D-450, D-473). Red-first pins in `scripts/supplyKitContract.test.ts`: both new cases failed on origin/main `6fb4d865b4` (direct sign-in links and "no bonus, reward or gift"), 7/7 pass after; existing D-814 cases stay green. Evidence: `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `node scripts/queueJsonCanonical.mjs --check`, `node scripts/taskRows.mjs --check`, focused vitest 7/7 pass on the merged head; required CI on the exact head is the proof of record. Live readback after release unverified.
