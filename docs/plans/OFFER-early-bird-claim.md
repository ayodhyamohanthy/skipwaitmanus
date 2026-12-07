# Packet OFFER-early-bird-claim: bottom-left "Claim offer" pill and BETA Early Bird pricing presentation (D-474)

> Read `docs/BRIEF.md`, `DESIGN.md` and `docs/DECISIONS.md` (D-474) first. This packet registers four file-owned build/release rows for the owner's Dec 5 2026 instruction; registration is not implementation or release acceptance. Each row requires its own picker claim.

## 1. Owner instruction and why

Owner, Dec 5 2026 (with reference screenshot `18.50.33` showing the rounded `Claim offer` pill with a gift icon sitting directly above the user avatar at the bottom-left of the sidebar):
> "add 'claim offer' button at bottom left of our platform so that new users who get excited will click and our and pricing ashould show as BETA early bird pricing. make it look attractive. so people pay. keep the prices we have but have this button"

**Why:** Excited new visitors and signed-in seekers currently have no high-visibility, inviting entry point to SkipWait's paid membership plans from the landing page or app rail, and the pricing screens read dryly rather than celebrating the genuinely locked-in founding-member rate (`PLAN_FAMILY` in `shared/planFamily.ts`: `500` Early to Mid spots, `250` Mid to Senior spots, `100` Senior to Executive spots, locked while membership stays active). Framing the exact frozen prices as **BETA · Early bird pricing** with a clean bottom-left **Claim offer** pill channels user excitement straight into `/plans` while keeping every rupee/dollar price, included referral count and fairness rule 100% honest and unchanged.

## 2. Frozen invariants that NEVER change (enforced by tests)

1. **Exact frozen prices & allowances (`shared/planFamily.ts`, `shared/moneyCopy.ts`):**
   - `Early to Mid`: `₹229 / month` (`$4.49 / month`), 3 Early + 1 Mid, 500 spots
   - `Mid to Senior`: `₹899 / month` (`$17.99 / month`), 3 Mid + 2 Senior, 250 spots
   - `Senior to Executive`: `₹1,299 / month` (`$25.99 / month`), 3 Senior + 1 Executive, 100 spots (by application)
   - Extra referrals (`TOPUP_PRICE`), volume discounts (`VOLUME_DISCOUNTS`), and the `3` free monthly referrals at any level (`FREE_REFERRALS_PER_MONTH`) stay byte-identical. No strike-through invented "was ₹X" fake anchor price, no fake countdown clock (`DESIGN.md` rule 14), no invented spot count (spots remaining come strictly from `sales.offer.offer.plans` when loaded, or `entry.foundingCap` total spots when static).
2. **Referrer never-pay rule (`D-055`, `DESIGN.md` rule 13):**
   - Referrer surfaces (`/queue`, `/referrer`, `/referrer-home`, `/referrer/impact`, `/verify`, `/post-opportunity`, `/plans?role=referrer`) **never** show `Claim offer` or any purchase prompt.
   - Seekers already holding an active paid plan (`memberPlan !== null` or active subscription in `credits` / `summary`) do **not** see `Claim offer` in the shell (they already claimed their early-bird membership).
3. **Design-system compliance (`DESIGN.md` rules 1, 3, 4, 6, 7, 15):**
   - **Single black primary commit (`data-g-primary`) per screen preserved:** `GoalClaimOfferButton` uses an attractive crisp pill (`rounded-full border border-g-ink bg-g-surface hover:bg-g-surface-hover text-g-ink`) with Lucide `Gift` icon — **never** `bg-g-primary` / `data-g-primary`, so it never breaks `assertGoalPage` or competes with the page's primary action (`Find your company`, `Send referral request`, `Buy Mid to Senior`, `See plans and prices`).
   - **No gradients, glows, or Kit v4 classes:** uses goal tokens (`bg-g-surface`, `bg-g-surface-sunken`, `bg-g-surface-selected`, `border-g-ink`, `border-g-hairline`, `text-g-ink`, `font-g-mono` / `GoalNum`) for crisp editorial authority (Stripe / Linear / Vercel caliber).
   - **Existing test contracts preserved:**
     - On `/pricing` (`GoalPricing.tsx`): `GOAL_PAGE.goalLine` stays `"Know what a referral request costs."` (`h1`), `GoalPricing.tsx` remains 100% public, static and fetch-free (no `wouter`, `auth`, or `react-query` imports, no pricing-flag touch, no literal `₹` or `$` in source), and its single `GoalNextStep` black commit to `/plans` stays intact.
     - On `/plans` (`PlansV2.tsx`): `h1` `"Choose your referrers."` stays intact (or carries the `BETA · Early bird pricing` kicker pill directly above it), no literal price numbers appear in `PlansV2.tsx` source (`plansV2.config-guard.test.tsx`), and read-only mode (`sales` absent or `onSale: false`) still renders zero purchase buttons (`["How plans work"]` button list in `PlansV2.test.tsx`).

## 3. Exact UX specification

### 3.1 Bottom-left `Claim offer` pill (`GoalClaimOfferButton.tsx`)

Matching the owner's reference screenshot (`18.50.33`):
- **Visual recipe:** rounded pill (`rounded-full border border-g-ink bg-g-surface px-3.5 text-g-label font-semibold text-g-ink transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover`), minimum touch target `40px` desktop / `44px` phone (`g-hit`), leading Lucide `Gift` icon (`size-4 shrink-0`, `strokeWidth={1.75}`), label `Claim offer`, linking to `/plans?offer=early-bird`.
- **Where it appears (when `EARLY_BIRD_OFFER_ENABLED` is `true`):**
  1. **Desktop app rail (`GoalShell.tsx`):** in the bottom-left stack directly above `<AccountSlot />` (matching the screenshot's exact placement above the user's profile row), compact rail-fitted pill (`Gift` + `Claim offer` stacked or tight pill fitting `--g-rail-w: 104px`, e.g. `w-[92px] rounded-full border border-g-ink bg-g-surface px-2 py-1.5` with `Gift` + `Claim offer`), hidden on referrer surfaces (`!referralCountLinked || active === "queue"`) and hidden on `/plans` itself (`path === "/plans"`) or when `hideClaimOffer` is true (active paid subscriber).
  2. **Signed-out desktop & mobile landing (`GoalLandingV9.tsx` & `GoalMobileLanding.tsx`):**
     - On desktop landing (`GoalLandingV9.tsx`): fixed bottom-left pill (`fixed bottom-5 left-5 z-30`) with `Gift` icon + `Claim offer · Beta`, dismissible for the session (`×` button with `aria-label="Dismiss early bird offer"` or unobtrusive pill that never covers the CookieConsent banner — shifts up or hides while CookieConsent is open so two floating elements never collide).
     - On mobile landing (`GoalMobileLanding.tsx`) & phone app top bar (`GoalShell.tsx` when signed out or free-plan seeker): clean compact `Claim offer` pill link that fits `320px` and `390px` with `0px` horizontal overflow and never crowds the primary CTA or bottom tab bar.

### 3.2 Attractive `BETA · Early bird pricing` presentation on `/plans` (`PlansV2.tsx`) and `/pricing` (`GoalPricing.tsx`)

1. **Top early-bird hero callout (`PlansV2.tsx` & `GoalPricing.tsx`):**
   - Crisp header badge row above the `h1`: `[BETA]` keycap badge + `Early bird pricing — lock in founding rates for life while your plan stays active`.
   - When arriving via `?offer=early-bird` on `/plans`, highlights a clean callout strip at the top of the plan grid:
     - `Beta early bird offer` · `Founding member rates are live for the first 500 Early to Mid and 250 Mid to Senior members. Your monthly rate stays locked as long as your membership remains active — plus 3 free referrals every month.` (numbers interpolated from `PLAN_FAMILY` and `FREE_REFERRALS_PER_MONTH`, never hardcoded literals!).
2. **Elevated plan cards (`PlansV2.tsx` & `GoalPricing.tsx`):**
   - **Featured `Mid to Senior` card (`Recommended · Most popular`):** crisp `border-2 border-g-ink` frame (vs `border border-g-hairline` on sibling cards) with a top pill `Beta early bird · Most popular` (`bg-g-surface-selected text-g-ink text-g-badge font-semibold`), prominent mono price display (`₹899` / `$17.99` `/ month`) with subtitle `Beta early bird rate — locked while active`, clear mono spot counter (`<count> early bird spots left` from live server offer when on sale, or `Limited to <foundingCap> founding spots` when static), and crisp checkmarked value rows (`lucide-react` `Check`).
   - **Sibling cards (`Early to Mid` and `Senior to Executive`):** carry `Beta early bird` eyebrow badge, prominent mono price, spot cap from `PLAN_FAMILY`, and clear band reach.
   - **Action CTA label (`BandedPlanAction.tsx`):** when `EARLY_BIRD_OFFER_ENABLED` is `true` and plans are on sale (`offer.offer.onSale === true`), the purchase CTA reads `Claim Early to Mid` / `Claim Mid to Senior` (or `Claim early bird — <plan label>`), opening the exact same Chargebee hosted checkout with zero backend or billing contract changes. When `onSale` is `false`, keeps the exact honest `Checkout not switched on yet` status box so read-only tests and behavior never break.

## 4. Four file-owned queue rows (Base, D-474)

1. **`OFFER-early-bird-contracts` (Tier 2, `todo`, dependsOn: `[]`)**
   - **Owns:** `shared/earlyBirdOffer.ts`, `shared/earlyBirdOffer.test.ts`, `docs/plans/OFFER-early-bird-claim.md`, `docs/plans/assignments.json`
   - **Delivers:** `EARLY_BIRD_OFFER_ENABLED = false` switch, `CLAIM_OFFER_HREF = "/plans?offer=early-bird"`, shared copy constants (`BETA · Early bird pricing`, card badges, price-lock guarantee line built dynamically from `PLAN_FAMILY` and `FREE_REFERRALS_PER_MONTH` with zero hardcoded price literals), visibility predicate `shouldShowClaimOffer({ enabled, onReferrerSurface, onPlansRoute, hasActivePaidPlan })`, and red-first unit tests.
2. **`OFFER-claim-button-shell` (Tier 2, `todo`, dependsOn: `["OFFER-early-bird-contracts"]`)**
   - **Owns:** `client/src/components/goal/GoalClaimOfferButton.tsx`, `client/src/components/goal/goalClaimOfferButton.test.tsx`, `client/src/components/goal/GoalShell.tsx`, `client/src/components/goal/GoalAppShell.tsx`, `client/src/components/AppShell.tsx`, `client/src/pages/GoalLandingV9.tsx`, `client/src/pages/goal/home/GoalMobileLanding.tsx`, `docs/plans/GOAL_UI_COVERAGE.md`, `scripts/goalUiCoverage.test.ts`, `docs/plans/OFFER-early-bird-claim.md`, `docs/plans/assignments.json`
   - **Delivers:** `GoalClaimOfferButton` (Gift icon + `Claim offer`, outline pill, never `data-g-primary`), mounted at the bottom-left of `GoalShell` above the user avatar on desktop, on `GoalLandingV9` (bottom-left, respecting `CookieConsent` so they never overlap) and compactly on phone surfaces (`390px`/`320px` zero overflow); hidden on referrer surfaces, on `/plans`, for active paid subscribers, and while `EARLY_BIRD_OFFER_ENABLED` is `false`.
3. **`OFFER-early-bird-pricing-ui` (Tier 2, `todo`, dependsOn: `["OFFER-early-bird-contracts"]`)**
   - **Owns:** `client/src/pages/PlansV2.tsx`, `client/src/pages/PlansV2.test.tsx`, `client/src/pages/PlansV2Connected.tsx`, `client/src/pages/goal/pricing/GoalPricing.tsx`, `client/src/pages/pricingGoal.test.tsx`, `client/src/components/plans/BandedPlanAction.tsx`, `docs/plans/OFFER-early-bird-claim.md`, `docs/plans/assignments.json`
   - **Delivers:** `BETA · Early bird pricing` header badge and offer banner on `/plans` (`PlansV2`) and `/pricing` (`GoalPricing`), elevated `border-2 border-g-ink` featured `Mid to Senior` card (`Beta early bird · Most popular`), checkmarked benefit hierarchy, real remaining early-bird spots readout, and `Claim <Plan>` checkout button copy when `EARLY_BIRD_OFFER_ENABLED` and `onSale` are true — while keeping `GoalPricing` 100% static/fetch-free, keeping zero price literals in UI source (`plansV2.config-guard.test.tsx` green), and preserving single `data-g-primary` per screen.
4. **`OFFER-early-bird-release` (Tier 2, `todo`, dependsOn: `["OFFER-claim-button-shell", "OFFER-early-bird-pricing-ui"]`)**
   - **Owns:** `shared/earlyBirdOffer.ts`, `shared/earlyBirdOffer.test.ts`, `design/goal-ui/captures/early-bird-offer/**`, `docs/plans/OFFER-early-bird-claim.md`, `docs/plans/assignments.json`
   - **Delivers:** flips `EARLY_BIRD_OFFER_ENABLED = true`, verifies end-to-end click from bottom-left `Claim offer` -> `/plans?offer=early-bird` -> Chargebee checkout initiation (and honest referrer suppression on `/queue` & `/referrer-home`), captures desktop `1280` and phone `390`/`320` across landing, `/explore`, `/pricing` and `/plans` with zero axe violations and zero horizontal overflow, verifies live deployment and 24 h Sentry watch. Rollback: `EARLY_BIRD_OFFER_ENABLED = false`.

## D-477 Addendum (sidebar footer placement & 4-column layout sync)

- **`OFFER-claim-button-shell`:** mounts `GoalClaimOfferButton` into `GoalShell`'s `240px` bottom-left utility stack (`SHELL-sidebar-240`, directly above `Give Feedback` / `AccountSlot`) as a full-width rounded pill (`Gift` + `Claim offer` + `BETA` badge), rather than squishing into a `104px` rail; preserves referrer/queue/`/plans`/subscriber suppression and keeps desktop landing/mobile bottom placement.
- **`OFFER-early-bird-pricing-ui`:** builds atop `PLANS-four-col-toggle`'s 4-column `/plans` grid (`Free` $0/₹0 column + `Early to Mid`, highlighted `Mid to Senior`, `Senior to Executive` + inline `₹ INR / $ USD` switcher) by activating `EARLY_BIRD_OFFER_ENABLED` banner, live `foundingPlacesLeft` readouts and `Claim <Plan>` CTAs when on sale. Keeps `GoalPricing` static/fetch-free, `plansV2.config-guard.test.tsx` green, and `D-219` frozen prices untouched.

## Contracts precheck and consumer handoff (D-474–D-477)

- **Human / 10/10 precheck, recorded before implementation:** a visitor or free seeker comparing a paid plan wants known costs, fears hidden conditions or manufactured urgency, and expects a useful plan comparison without purchase prompts on referrer surfaces. Clarity and autonomy (Ryan & Deci 2000, self-determination theory; `docs/PSYCHOLOGY.md`) mean naming the continuous-active base monthly rate lock and its lapse condition, total issued-membership caps rather than remaining availability, Senior to Executive by application, and the catalog's 3 monthly free referrals at any level with a verified card and no carry-forward. They should thank us for a plain comparison, not feel pressured.
- **Contract boundary:** `EARLY_BIRD_OFFER_ENABLED = false`, `CLAIM_OFFER_HREF = "/plans?offer=early-bird"`, frozen readonly `EARLY_BIRD_OFFER_COPY` (`heading`, `cardBadge`, `rateLock`, `summary`, `freeAllowance`), `ClaimOfferVisibility = Readonly<{ enabled: boolean; onReferrerSurface: boolean; onPlansRoute: boolean; hasActivePaidPlan: boolean }>`, and `shouldShowClaimOffer(input: ClaimOfferVisibility): boolean`. Copy derives labels/caps/application status and free-allowance count/requirements from `shared/planFamily.ts`; no frozen billing or money-copy changes.
- **Caller obligations:** pass literal booleans based on resolved route, audience and subscription state; unknown/loading/failed audience or subscription state must suppress, never default to eligible. Only `enabled === true` with every suppression flag `=== false` allows the entry point; missing, null and nonboolean inputs fail closed. Use the exported href. Enablement is presentation only, never `onSale` or checkout authority: existing live offer, authenticated eligibility, by-application and checkout gates remain mandatory. Static caps never become “spots left”; remaining availability requires the current server offer. Neutral `Beta early bird` is not evidence of popularity, live rates or a purchased referral outcome.
- **Proof boundary:** this pure shared contract adds no UI, API, I/O, runtime env read/passthrough, dependency, migration, billing change or activation. `.env.example` documents the default-off source constant, not an override. Desktop/phone (1280/390/320), keyboard/screen-reader, supported-language, country/currency, slow/offline/error/empty states, direct/query/landing entry and signed-in seeker/referrer journeys remain downstream UI/release proof; none is claimed by these unit tests.

## Status

- `OFFER-early-bird-contracts`: done — merged in [PR #2168](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2168) (`shared/earlyBirdOffer.ts`, `EARLY_BIRD_OFFER_ENABLED = false`).
- `OFFER-claim-button-shell`: in progress — GPT-6.1 Sol · 8fad — 2026-12-07 — branch `agent/queue/offer-claim-button-shell`; integrated current main `ddfef095b`; eligibility repair, captures and CI pending.
- `OFFER-early-bird-pricing-ui`: done — merged in [PR #2232](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2232) (`PlansV2`, `PlansV2Connected`, `BandedPlanAction`, `GoalPricing`; static/live `BETA · Early bird pricing` presentation, checkmarks, `Claim <Plan>` CTA copy).
- `OFFER-early-bird-release`: in progress — GPT-6.1 Sol · 5e79 — 2026-12-08 — inherited referrer-banner repair validated by 79 focused tests, typecheck and build; [draft PR #2361](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2361); remaining eligibility, presentation, browser captures, checkout initiation, live deployment and 24 h monitoring acceptance unverified; source `EARLY_BIRD_OFFER_ENABLED = false`.
