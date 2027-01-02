---
id: D-PENDING
date: 2027-01-02
status: active
affects: ADMIN-supply-reading-wish-demand
---
**Register `ADMIN-supply-reading-wish-demand`: the Monday D-064 supply reading must carry the wish-demand ranking ("Companies people asked to be referred at — no verified employee yet") beside the D-018 baseline, because the ranking lives only on `/admin/flow-health` and the founder's weekly reading cannot see the other half of the companies seekers ask for most.**

CEO review under D-085 and D-515 (stand-in — referrer supply at the companies seekers ask for most, D-064), on main `2cd45e47db5bce0e17fdcc94a96e6d9a82025340` (2 January 2027). Registers [ADMIN-supply-reading-wish-demand](../plans/ADMIN-supply-reading-wish-demand.md) only. Registration is not a release or a change in authority.

## (1) The gap

- **D-064's weekly reading.** `docs/decisions/D-064.md:9` makes the Monday reading the founder's D-064 ritual (messages sent, outside referrers verified, available referrers at the focus company), and `docs/SUPPLY_SPRINT.md:25` names "Waiting demand by company" and "Verified coverage by company" as the panel inputs. Neither names the wish-demand ranking (`grep -c wish docs/SUPPLY_SPRINT.md` = 0).
- **The Monday ops email carries the baseline only.** `server/dailyOpsCheck.ts:190-197` appends `formatJobsCoverageEmail(coverage)` and `formatSupplyReadingEmail(baseline)` inside the UTC-Monday block. `server/flowBaselineEmail.ts:13-43` renders `flowBaselineSchema` fields only (coverage totals, 1+/2+/3+ counts, waiting-demand rows, external active referrers, median first decision, panel link), pinned line-for-line by `server/flowBaselineEmail.test.ts:41-56` and the Monday tests at `server/dailyOpsCheck.test.ts:509-545`.
- **The wish-demand ranking exists and is admin-panel-only.** `server/companyReferralDemandRoutes.ts:247-317` builds the ranking (distinct real demand actors by canonical person, D-300000000; listed companies with a joined verified employee excluded, D-36000000) and is served only by `GET /api/admin/company-referral-demand` (`:373-392`, default 50 at `:24`, max 200 at `:23`). `CompanyReferralDemandPanel` on `/admin/flow-health` (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:238`) is its only screen; no other reader exists (`grep -rn "\.ranked(" server` finds only the admin route and lazy store).
- **Nothing brings it into the Monday reading.** `server/dailyOpsCheck.ts` neither imports the demand store nor the panel contract; the join email (`server/companyReferralDemandJoin.ts:67-164`, D-1700002) is a separate once-only notice, not the ranking. Live 2 Jan 2027: `/api/health/ready` answers `commitSha 5b2cb6eabff9c4207d8f6b41eb8bf94524052576`; signed-out `GET /api/admin/company-referral-demand` answers `401 {"error":"Sign in first."}` with `Cache-Control: private, no-store`; `GET /api/company-demand` answers `200` with two `few` companies.
- **Not covered** (2 Jan 2027, origin/main `2cd45e47db`; rows, decisions, packets and open PR files checked): `ADMIN-supply-reading-email` (D-1219, done) predates wish demand (KEYWORD-demand landed 30–31 Dec); `KEYWORD-demand-admin-ranking` (D-1700001, done) mounted the panel and left the D-064 baseline/email out of scope; `KEYWORD-demand-join-email` (D-1700002, done) is the join notice; `ADMIN-demand-ranking-joined` (D-36000000, done) changes the ranking exclusion only; `ADMIN-ops-request-drought-real-asks` (D-60000000, done) changes `readRequests()` only. The only non-done row owning `server/dailyOpsCheck.ts` is `JOBS-coverage-report` (todo, `needsAccess: admin-session`), about the Jobs coverage section; no row, packet, decision or open PR adds a wish-demand section to the Monday email or names the ranking in `docs/SUPPLY_SPRINT.md`. Open PR #8248 touches `server/scheduledJobRegistry.ts` only of the owned list.
- **Counter-argument (D-023).** The founder already opens `/admin/flow-health` on Mondays. **Answer:** D-064's reading is the Monday email (D-1219): without the ranking the email's view of "companies seekers ask for most" is half the truth, and a founder reading only the email misses every company whose seekers saved a wish but sent no waiting request. Rated 7/10: real, specific, one read on an existing Monday job and one formatter, with no money, identity, privacy, price or ranking-order change.

## (2) What to build (`owns`)

`server/wishDemandEmail.ts` (new), `server/wishDemandEmail.test.ts` (new), `server/dailyOpsCheck.ts`, `server/dailyOpsCheck.test.ts`, `server/scheduledJobRegistry.ts`, `docs/SUPPLY_SPRINT.md`, the packet and its row file.

1. **`server/wishDemandEmail.ts`** — `WISH_DEMAND_EMAIL_LIMIT = 50`; `formatWishDemandEmail(input?: unknown): string` validates the rows with `z.array(adminCompanyReferralDemandRowSchema).safeParse` (`shared/companyReferralDemand.ts:33-47`): invalid or absent input returns only `Wish demand (D-064): unavailable. The wish-demand ranking could not be read or validated; no counts are reported.`; a valid list renders the header, an explanatory line (distinct signed-in people who asked to be referred at a company where no verified employee has joined yet, most first; counts and dates only), `Wish demand: none.` when empty, one line per row (`- <slug>: <n> person asked` / `people asked, first asked <firstAskedAt>, last asked <lastAskedAt>`), and the `Live panel: https://skipwait.me/admin/flow-health` link. `readWishDemandRanking(limit)` calls `(await createDrizzleCompanyReferralDemandStore()).ranked(limit)` so the email reads the same ranked store and actor/joined rules the admin route uses.
2. **`server/dailyOpsCheck.ts`** — add `wishDemand: (limit: number) => Promise<unknown>` to `DailyOpsCheckDeps` (`:37-43`) and its default (`:156-164`), and inside the existing UTC-Monday block (`:190-197`) read it in `try`/`catch` and append `\n\n${formatWishDemandEmail(wish)}` after the supply reading to the same single send. A failed read prints only the unavailable sentence, never the raw error; non-Monday behaviour, the four checks, subject, recipients and all-clear text stay unchanged.
3. **`server/scheduledJobRegistry.ts:157`** — name the wish-demand ranking beside job coverage and the D-064 supply reading.
4. **`docs/SUPPLY_SPRINT.md`** — name the ranking at `:25`, `:31-36` and add a `Wish demand` definition under `## 8. Reviews` at `:254`, using the panel's own title and rule.
5. **Tests** — red-first `server/wishDemandEmail.test.ts` (valid rows, singular/plural wording, empty, invalid shapes → unavailable only, privacy canary, limit passed through) and `server/dailyOpsCheck.test.ts` (Monday all-clear and findings carry the section after the supply reading in one send; Tuesday/Sunday read nothing; rejected read → unavailable sentence, no counts, no raw error, one send). Existing suites stay green.

**Not in scope:** the ranking maths, store, admin route or panel (read-only imports); the join email; the baseline maths; the waiting-demand rows, Jobs coverage section, supply-reading lines, subject, recipients or all-clear text; `/api/admin/flow-health`; any new send, switch, environment key, dependency, schema, migration, price, money rule, login rule, identity, privacy or ranking-order change.

## 10/10 precheck (D-437)

- **Any founder opening the Monday email:** sees both demand inputs (waiting-demand rows already there, the wish-demand ranking beside them) without signing in.
- **Truth (D-153):** the section reads the same ranked store the admin route serves; a missing, failed or malformed read says unavailable and never prints zeros; an empty ranking says none.
- **Privacy and safety:** company slugs, counts and dates only — no person, email, user id or request text; existing recipients only.
- **Failures stay honest:** a ranking read failure never fails or duplicates the ops email and never puts the raw error in the message.
- **No new cost or risk:** one read on the existing Monday run; no new send or recipient.

## Acceptance

- Red-first `server/wishDemandEmail.test.ts` and extended `server/dailyOpsCheck.test.ts` fail before the change and pass after; `server/dailyOpsCheck.test.ts`, `server/flowBaselineEmail.test.ts` and affected ops suites stay green.
- A fixed-clock Monday fixture produces one email containing the Jobs coverage section, the supply reading and the wish-demand ranking with the same rows `readWishDemandRanking` returns; a rejected ranking read produces the unavailable sentence with no counts and one send; non-Monday windows read nothing.
- `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, route, API shape, switch, environment key, dependency, price, money rule, login rule, identity, privacy, legal or ranking-order change.

## Sources

- `docs/decisions/D-064.md:9`; `docs/SUPPLY_SPRINT.md:25,31-36,254`; `server/dailyOpsCheck.ts:34-44,155-163,187-197`; `server/flowBaselineEmail.ts:13-43`; `server/flowBaselineEmail.test.ts:41-56`; `server/dailyOpsCheck.test.ts:509-545`; `server/scheduledJobRegistry.ts:157`; `server/companyReferralDemandRoutes.ts:23-24,247-317,373-392`; `shared/companyReferralDemand.ts:33-47`; `server/companyReferralDemandJoin.ts:67-164`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:238`; `client/src/pages/goal/admin-ops/CompanyReferralDemandPanel.tsx:13-61`.
- Live 2 Jan 2027: `GET https://skipwait.me/api/health/ready` → `commitSha 5b2cb6eabff9c4207d8f6b41eb8bf94524052576`; signed-out `GET https://skipwait.me/api/admin/company-referral-demand` → `401 {"error":"Sign in first."}` with `Cache-Control: private, no-store`; `GET https://skipwait.me/api/company-demand` → `200` with two `few` companies.
- D-064, D-1219, D-1700000, D-1700001, D-1700002, D-36000000, D-60000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-supply-reading-wish-demand: todo — registered by the CEO review (D-085, D-515 stand-in, D-064 supply focus; docs only); no build yet.
