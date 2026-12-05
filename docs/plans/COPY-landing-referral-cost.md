# COPY-landing-referral-cost: the landing explains the current referral request cost

> Read `docs/BRIEF.md`, `docs/PRICING.md` and this packet. This is a residual marketing-copy repair under existing decisions, not a new price or money rule.

| Field | Value |
|---|---|
| Task / row | `COPY-landing-referral-cost` / D-180 |
| Tier / lane | 1 (shared money-copy boundary) / `copy-landing-referral-cost` |
| Branch | `agent/queue/copy-landing-referral-cost` |
| Depends on | `BANDED-release` (already merged) |
| Decisions checked | D-034, D-042, D-153, D-173, D-180, D-219, D-367, D-370, D-411, D-421, through D-424 |
| Source base | main `26e3eb0a4ffe5edae0125b023c8f5fad23e93f11`, December 1, 2026 |

## 1. Goal and evidence

A seeker should understand the request's cost before starting, without learning the retired internal ask/credit model or inferring identical prices across levels. Referrers remain unpaid and decide independently; no wording promises acceptance or a submitted referral. This protects trust in the existing discovery-to-request journey (L1/L6), not a new monetization flow.

On December 1, canonical `/` identified web `77aea2efbd8464f49236e72639e0add422a2a5c9` and rendered **"Every ask costs the same."** in `#how`. Independent Chromium contexts at 1280 and 390 both returned that text; their public screenshots were captured and inspected outside the repository. Browser DOM and the served HTML agreed. The fairness list also says **"Every referral request uses the same amount: 1 from your balance"**. The observation is about public language, not proof that billing charged a wrong amount.

Current source explains the drift:

- `shared/moneyCopy.ts:166-183`, `askCostLanding(levelCost)`, chooses either flat-balance wording or the superseded D-132 job-level-in-credits explanation. Neither branch explains D-219's included/free/purchased request-level allowances.
- `client/src/pages/GoalLanding.tsx:25-26`, `COST_COPY`, selects that copy with `VITE_ASK_LEVEL_COST`, a retired model switch which must remain off.
- `client/src/pages/goal/how-it-works/LandingProofSections.tsx:6-10` consumes that same value for the released V9 page and the dormant How it works surface.
- `scripts/prerender-public-pages.tsx:80-85`, `landingSnapshot`, explicitly selects `askCostLanding(false)`, so a mounted-only patch would leave stale first-paint/crawler claims.
- `shared/moneyCopy.test.ts:103-109` and `client/src/pages/GoalLanding.test.tsx:42-56` currently pin the obsolete marketing wording. `client/src/pages/home.snapshotParity.test.tsx:44-68` checks the first-paint contract.

The existing D-180 wording implementation and BANDED release are preserved; this row repairs only this observed residual. Search of current packets and open/merged landing-cost PRs found no separate current repair carrier. Do not reopen completed pricing work or duplicate the independent worldwide-search QA registration in #1846.

## 2. Binding contract

- D-153: the page says truthfully what the person can do, what they get and what it costs; promise only working behavior.
- D-173/D-180 and `docs/PRICING.md` §The model: use **referral request** for the object and **referral** for its allowance. "Credit" and the noun "ask" stay internal. Requested, accepted and submitted remain different stages.
- D-219/D-367: one request uses an eligible referral at its job level: included allowance at that level, then monthly free allowance, then purchased allowance at that level; outside a plan's band only the free allowance applies. This does not mean identical monetary prices across levels.
- D-034/D-047: nothing is used while a request waits; first visibility spends once or holds on shortfall. D-411's approved refund/no-expiry/legal strings and D-038 timers do not change.
- D-042/D-219: no retired billing path, catalog, price, sale state or recovery is changed or removed. Never enable `VITE_ASK_LEVEL_COST`, `ASK_LEVEL_COST` or another retired model to fix words.
- D-370: protected PR and exact green required CI; no independent-review or model-name gate. D-421 leaves the mobile/reasons-coach switches unchanged.

## 3. Target behavior

1. The landing's cost step and fairness explanation use current referral-request language, explain cost review before sending and no usage while waiting, and do not claim an undifferentiated universal price or an L1-L10 credit charge.
2. Explain the eligible allowance at the request's level in ordinary words, without new hardcoded prices, a new refund promise or a promise that payment buys an employee's decision. Any source-order explanation follows §2 exactly; do not imply included or purchased allowance is usable outside its band.
3. Keep the current truthful withdrawal caveat. Do not edit `CREDIT_RULE*`, their no-expiry/expiring variants, `MONEY_SENTENCE*`, global free-allowance claims or any legal page in this row.
4. Give the mounted landing and `landingSnapshot` one current copy value independent of the retired D-132 switch. Migrate every caller of the landing-only helper/value together; remove its obsolete flat-vs-level landing selection and dead landing-only aliases, not unrelated legacy billing code.
5. Preserve page hierarchy, search/navigation, the single primary action, figures/sources, privacy/referrer claims, mobile switch state, layout and tokens. This is not a landing redesign or a rewrite of other marketing claims.

## 4. Owned paths

- `shared/moneyCopy.ts` (landing-only copy/helper and its directly obsolete comments)
- `shared/moneyCopy.test.ts` (landing-copy contract only)
- `shared/landingContent.ts` (landing cost builders/comments only, if needed)
- `client/src/pages/GoalLanding.tsx` (`COST_COPY` selection only)
- `client/src/pages/GoalLanding.test.tsx`
- `client/src/pages/GoalLandingV9.test.tsx`
- `client/src/pages/home.snapshotParity.test.tsx`
- `scripts/referralCopyPrep.test.ts` (migrate the removed landing helper; retain every non-landing assertion)
- `scripts/prerender-public-pages.tsx` (landing cost import/selection only)
- `design/goal-ui/captures/landing-referral-cost/**`
- this packet and this task's status in `docs/plans/assignments.json`

Read only: `docs/PRICING.md`, `shared/acceptedAskCost.ts`, `shared/subscriptionManagement.ts`, `server/bandedSpend.ts`, `shared/planFamily.ts`, `client/src/pages/GoalLandingV9.tsx`, and `client/src/pages/goal/how-it-works/LandingProofSections.tsx`.

Out of scope: Terms, Privacy, Refund and Cancellation pages; every legal/money-rule constant named in §3; billing/provider/ledger/server logic; flags, environment, catalog and prices; global terminology sweeps, dependencies, schema and route changes. A discovered adjacent defect gets its own normal routing, not extra source edits here.

## 5. Implementation and proof

1. Take the normal picker claim. Fetch current main and check this residual against active decisions and any new carrier. Record current canonical web/API identities; retain the existing pre-fix text and 1280/390 captures without user data.
2. Add a focused regression through the released `GoalLandingV9` rendering and `landingSnapshot([])` which fails on today's public noun/retired-cost explanation. Exercise default and stubbed retired client-flag states without enabling a production flag. Assert the user-visible contract, not source text, a matching copy of the implementation, or a new incidental sentence literal.
3. Replace the current landing-only cost explanation and migrate its mounted/prerender callers in one coherent change. Do not re-pin tests to new incidental prose: remove the obsolete wording-only assertions and retain meaningful source/charge-timing, terminology, no-outcome-promise and real snapshot/render parity checks. Existing legal-string and non-landing money tests stay unchanged.
4. Run once after implementation: `pnpm vitest run shared/moneyCopy.test.ts shared/moneyCopy.noExpiry.test.ts client/src/pages/GoalLanding.test.tsx client/src/pages/GoalLandingV9.test.tsx client/src/pages/home.snapshotParity.test.tsx --maxWorkers=1`, `pnpm check`, `node scripts/design-token-audit.mjs` and `pnpm build`. Report any baseline failure without weakening coverage. Required current-head CI and the repository's applicable release gates still apply.
5. Inspect the actual built surface at 1280 and 390: the cost step, trust line and fairness rule are readable, preserve layout and match the prerendered text before the bundle mounts. Check the ordinary signed-out search CTA/navigation without sending, authenticating or paying. Capture before/after screenshots; no fake app state or provider request.
6. Update this packet's one-line Status, commit/push as `fix(copy): explain the current landing referral cost`, open a ready protected PR and enable merge-commit auto-merge. After the path-filtered deployment, compare the canonical web/API identities against their expected compatible releases, inspect both widths again and record the release proof. Mark done only against that actual outcome. No real payment or new QA credential is required.

## 6. Acceptance and recommendation

Missing evidence is implementation/acceptance, not an owner policy question or task-wide block. All behavior is already decided. If the repair appears to need a legal rule, a new amount/price, a card-eligibility change, a billing switch or another holder's source, stop only that expansion and report its exact boundary.

**9/10:** correct one source and both consumers instead of fixing the DOM or turning on an obsolete pricing flag. Strongest counterargument: a public-money-copy repair could silently rewrite legal or charging semantics. The narrow landing-only scope and unchanged legal/non-landing controls prevent that expansion. The remaining point is observed current-head mounted/prerender parity and exact-release 1280/390 acceptance, not a new feature or more status prose.

No conversion, payment, supply or revenue effect has been measured. Use the existing aggregate funnel/annoyance measurement path after release; add no tracking in this copy repair.

## Status

COPY-landing-referral-cost: implemented — GPT-6.1 Sol · a5a9 — 2026-12-01 — preserves takeover [ac5482041](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/ac5482041); 54 focused tests, typecheck, production build, token/migration/trigger checks pass; [1280/390 built-surface captures](../../design/goal-ui/captures/landing-referral-cost/) show readable cost/trust/rules with mounted/first-paint parity and no sideways scroll; required CI and exact-release acceptance unverified.
