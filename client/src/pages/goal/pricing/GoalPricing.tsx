// The goal /pricing page (D-048 phase 3, row D-048-p3-pricing; packet
// docs/plans/D-048-money.md). Pricing.tsx switches here when
// goalSurfaceOn("pricing") is true.
//
// Rules this page keeps (packet §2, §4, §7):
// - Public, prerendered and fetch-free: GoalStaticFrame and plain markup only,
//   no auth, no query, no router state (D-048-F-static-frame). Every link is a
//   plain <a>, so the prerendered HTML and the SPA agree.
// - Prices and allowance rules come from shared/planFamily.ts and shared/moneyCopy.ts.
//   This static comparison fetches nothing, so what is on sale and the free-card condition
//   come from the same shared mirrors of the deployed switches that /plans and /premium use
//   (BANDED_SALES_ON, FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD; FIRSTVISIT-pricing-consistency).
//   /plans owns the live offer. It enables no pricing flag (D-219, D-146, D-123).
// - Referral-only wording (D-173, D-180): no "credit"/"credits" and no noun
//   "ask" on screen; a bought balance is never a guaranteed referral.
// - One black commit, in "Your next step": "See plans and prices" -> /plans.
import { useEffect } from "react";
import { ArrowRight } from "lucide-react";
import { EARLY_BIRD_OFFER_COPY, EARLY_BIRD_OFFER_ENABLED } from "@shared/earlyBirdOffer";
import { GoalStaticFrame } from "@/components/goal/GoalStaticFrame";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalBreadcrumbs } from "@/pages/goal/policy/GoalPolicyPage";
import { staticSignInHref } from "@/lib/staticSignInHref";
import { money } from "@/components/plans/format";
import { applySeo } from "@/lib/seo";
import { publicRoute } from "@shared/publicRoutes";
import { PLAN_FAMILY, planFeeMinor } from "@shared/planFamily";
import { PRICING_CATEGORY_SUMMARY } from "@shared/landingContent";
import { ASK_COST_SENTENCE, CREDIT_RULE, FREE_ALLOWANCE_LINE, ON_SALE_SENTENCE, REFERRER_MONEY_SENTENCE } from "@shared/moneyCopy";

export const GOAL_PAGE = { goalLine: "Know what a referral request costs." } as const;

const PATH = "/pricing";
const LINK = "g-hit font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

function Plans() {
  return (
    <section aria-labelledby="goal-pricing-plans" className="grid gap-3">
      <h2 id="goal-pricing-plans" className="text-g-heading text-g-ink">Plans</h2>
      <p className="text-g-meta text-g-ink-2">Founding prices, a month. Each plan includes monthly referrals inside its band.</p>
      <div className="grid gap-3 gdesk:grid-cols-3">
        {PLAN_FAMILY.map(plan => {
          const featured = plan.id === "mid_to_senior";
          return (
            <article key={plan.id} className={`bg-g-surface p-5 ${featured ? "border-2 border-g-ink" : "border border-g-hairline"}`}>
              {EARLY_BIRD_OFFER_ENABLED ? (
                <p className="mb-2 text-g-badge font-semibold text-g-ink-2">
                  {plan.byApplication ? `${EARLY_BIRD_OFFER_COPY.cardBadge} · By application` : EARLY_BIRD_OFFER_COPY.cardBadge}
                </p>
              ) : null}
              <h3 className="text-g-label text-g-ink">{plan.label}</h3>
              <dl className="mt-3 grid gap-2">
                <div>
                  <dt className="text-g-meta text-g-ink-3">India</dt>
                  <dd className="font-g-mono text-g-heading text-g-ink">{money(planFeeMinor(plan.id, "INR"), "INR")}</dd>
                </div>
                <div>
                  <dt className="text-g-meta text-g-ink-3">Everywhere else</dt>
                  <dd className="font-g-mono text-g-heading text-g-ink">{money(planFeeMinor(plan.id, "USD"), "USD")}</dd>
                </div>
              </dl>
            </article>
          );
        })}
      </div>
      <p className="text-g-meta text-g-ink-2">
        {ON_SALE_SENTENCE} The full list and current availability are on the plans page.
      </p>
    </section>
  );
}

export default function GoalPricing() {
  const route = publicRoute(PATH);
  useEffect(() => {
    // The same title, description and canonical PolicyPageShell sets for /pricing.
    if (route) applySeo({ title: route.title, description: route.description, path: PATH });
  }, [route]);
  return (
    <div data-goal-page="pricing" data-skipwait-screen="pricing">
      {/* /pricing is the documented sign-in-return exclusion (NO_SIGN_IN_LANDING_PATHS): staticSignInHref leaves its header Sign in bare. */}
      <GoalStaticFrame signInHref={staticSignInHref("/pricing")}>
        {/* CONSENT-first-step-band (D-10002): .goal-pricing-grid lets index.css close these gaps by the pinned
            consent card's published band on tall phones (390x844), lifting See plans and prices clear of it. */}
        <div className="goal-pricing-grid grid gap-6">
          <GoalBreadcrumbs path={PATH} />
          <section>
            {EARLY_BIRD_OFFER_ENABLED ? <p className="text-g-meta text-g-ink-3">{EARLY_BIRD_OFFER_COPY.heading}</p> : null}
            <h1 className="mt-1 text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
            <p className="mt-2 max-w-xl text-g-body text-g-ink">{PRICING_CATEGORY_SUMMARY}</p>
            <p className="mt-2 max-w-xl text-g-meta text-g-ink-2">Prices are in Indian rupees (INR) for India and US dollars (USD) everywhere else. The price you pay is shown before checkout.</p>
          </section>
          <section aria-labelledby="goal-pricing-free" className="border border-g-hairline bg-g-surface p-5">
            <h2 id="goal-pricing-free" className="text-g-heading text-g-ink">Free</h2>
            <p className="mt-2 text-g-body text-g-ink">{FREE_ALLOWANCE_LINE}</p>
            <p className="mt-1 text-g-meta text-g-ink-2">{REFERRER_MONEY_SENTENCE}</p>
          </section>
          {/* CONSENT-first-step-band (D-10002): the next-step block pays the consent card's published band as its
              scroll margin and bottom padding so the commit clears the pinned card when brought into view. */}
          <div className="max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] max-gdesk:pb-[var(--sw-consent-height,0px)]">
            <GoalNextStep reason="Compare the plans, what each includes and the extra referral prices before you choose.">
              <GoalButton asChild variant="primary" touch="large" className="mt-4 w-full gdesk:w-auto max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]">
                <a href="/plans">See plans and prices <ArrowRight aria-hidden="true" className="size-4" strokeWidth={1.75} /></a>
              </GoalButton>
            </GoalNextStep>
          </div>
          <Plans />
          <section aria-labelledby="goal-pricing-balance" className="grid gap-2">
            <h2 id="goal-pricing-balance" className="text-g-heading text-g-ink">How referral requests use your balance</h2>
            <p className="text-g-meta text-g-ink-2">{ASK_COST_SENTENCE}</p>
            <p className="text-g-meta text-g-ink-2">{CREDIT_RULE}</p>
          </section>
          <section aria-labelledby="goal-pricing-payment" className="grid gap-2">
            <h2 id="goal-pricing-payment" className="text-g-heading text-g-ink">Payment</h2>
            <p className="text-g-meta text-g-ink-2">
              Payments are processed securely by Razorpay through Chargebee for INR and USD. Everything is delivered digitally: referral requests are added to your account once the payment provider confirms the payment; see <a href="/shipping" className={LINK}>Shipping &amp; delivery</a>.
            </p>
          </section>
          <section aria-labelledby="goal-pricing-employers" className="grid gap-2">
            <h2 id="goal-pricing-employers" className="text-g-heading text-g-ink">Employers</h2>
            <p className="text-g-meta text-g-ink-2">
              Everything above prices the job-seeker and employee side. Companies pay separately to sponsor roles and unlock anonymized opt-in talent; see <a href="/employer" className={LINK}>Hire on skipwait.me</a>.
            </p>
          </section>
        </div>
      </GoalStaticFrame>
    </div>
  );
}
