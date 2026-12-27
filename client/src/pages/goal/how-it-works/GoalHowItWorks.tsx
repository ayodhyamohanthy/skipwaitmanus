// MOBILE-landing-choice (D-414 rule 5): the landing's proof content on one indexable page, linked
// from the phone landing. The sections are the landing's own (LandingProofSections), so the
// figures and their Jobvite source are the same words in both places. Linked, prerendered and in the
// sitemap only while MOBILE_LANDING_V2 is on.
import { Link } from "wouter";
import { StateShell } from "@/components/nav/StateShell";
import { GoalButton, GoalNextStep } from "@/components/goal";
import { HOW_IT_WORKS } from "@shared/landingContent";
import { LandingProofSections } from "./LandingProofSections";
import { PublicProof } from "@/pages/goal/home/PublicProof";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export default function GoalHowItWorks() {
  useGoalPageTitle("howItWorks");
  return (
    // SHELL-by-state (owner ruling, 27 Dec 2026): the frame owns the header, the one main landmark and the
    // footer, at both widths and in both sign-in states. The page supplies its sections only - its own
    // <main> and LandingFooter are gone, because a second main landmark and a second footer is what the
    // frame exists to prevent.
    <StateShell current="/how-it-works" width="wide" pageTitle="How it works">
      <div className="g-scope font-g-sans text-g-ink" data-testid="goal-how-it-works">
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
      </div>
    </StateShell>
  );
}
