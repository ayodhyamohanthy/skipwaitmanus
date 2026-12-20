// MOBILE-landing-choice (D-414 rule 5): the landing's proof content on one indexable page, linked
// from the phone landing. The sections are the landing's own (LandingProofSections), so the
// figures and their Jobvite source are the same words in both places. Linked, prerendered and in the
// sitemap only while MOBILE_LANDING_V2 is on.
import { Link } from "wouter";
import CookieConsent from "@/components/CookieConsent";
import { GoalButton, GoalNextStep } from "@/components/goal";
import { GoalBrandMark } from "@/components/goal/GoalBrandMark";
import { HOW_IT_WORKS } from "@shared/landingContent";
import { LandingFooter, LandingProofSections } from "./LandingProofSections";
import { PublicProof } from "@/pages/goal/home/PublicProof";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export default function GoalHowItWorks() {
  useGoalPageTitle("howItWorks");
  return (
    <div className="g-scope min-h-screen bg-white font-g-sans text-g-ink" data-testid="goal-how-it-works">
      <header className="border-b border-g-hairline">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between gap-4 px-5 gdesk:px-8">
          <Link href="/" aria-label="skipwait.me home" className="inline-flex items-center"><GoalBrandMark /></Link>
          <div className="flex items-center gap-4">
            <nav aria-label="Main navigation" className="hidden items-center gap-5 gdesk:flex">
              <Link href="/explore" className="text-g-small font-medium text-g-ink-2 hover:text-g-ink">Explore</Link>
              <Link href="/jobs" className="text-g-small font-medium text-g-ink-2 hover:text-g-ink">Jobs</Link>
              <Link href="/pricing" className="text-g-small font-medium text-g-ink-2 hover:text-g-ink">Pricing</Link>
              <Link href="/plans" className="text-g-small font-medium text-g-ink-2 hover:text-g-ink">Plans</Link>
            </nav>
            <details className="relative gdesk:hidden">
              <summary className="cursor-pointer list-none rounded-g-control border border-g-hairline px-3 py-2 text-g-small font-medium text-g-ink [&::-webkit-details-marker]:hidden">Menu</summary>
              <nav aria-label="Mobile navigation" className="absolute right-0 z-20 mt-2 w-44 rounded-g-control border border-g-hairline bg-g-surface p-1 shadow-g-popover">
                {([["Explore", "/explore"], ["Jobs", "/jobs"], ["Pricing", "/pricing"], ["Plans", "/plans"]] as const).map(([label, href]) => (
                  <Link key={href} href={href} className="flex h-11 items-center rounded-g-control px-3 text-sm text-g-ink hover:bg-g-surface-hover">{label}</Link>
                ))}
              </nav>
            </details>
            <Link href="/sign-in" className="text-g-small font-medium">Sign in</Link>
          </div>
        </div>
      </header>
      {/* A11Y-public-one-main: the page's single main landmark, target of the skip link (#main-content). */}
      <main id="main-content" tabIndex={-1} className="outline-none">
        <section className="border-b border-g-hairline">
          <div className="mx-auto max-w-[1120px] px-5 pb-10 pt-10 gdesk:px-8 gdesk:pb-16 gdesk:pt-16">
            <h1 className="text-[36px] font-semibold leading-[1.02] tracking-[-0.04em] gdesk:text-[56px]">{HOW_IT_WORKS.h1}</h1>
            <p className="mt-4 max-w-[560px] text-g-body leading-[1.6] text-g-ink-2">{HOW_IT_WORKS.lead}</p>
            <div className="mt-6 max-w-[560px]">
              <GoalNextStep reason={HOW_IT_WORKS.nextStepReason}>
                <GoalButton asChild variant="primary" touch="large" className="mt-3 w-full gdesk:w-auto">
                  <Link href="/explore">{HOW_IT_WORKS.nextStepCta}</Link>
                </GoalButton>
              </GoalNextStep>
            </div>
          </div>
        </section>
        <PublicProof />
        <LandingProofSections />
      </main>
      <LandingFooter />
      <CookieConsent />
    </div>
  );
}
