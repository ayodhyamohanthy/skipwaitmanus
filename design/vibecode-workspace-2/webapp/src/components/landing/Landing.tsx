import { FearExplorer } from "@/components/fears/FearExplorer";
import { Closing } from "@/components/landing/Closing";
import { Hero } from "@/components/landing/Hero";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { PileBand } from "@/components/landing/PileBand";
import { RulesAndLimits } from "@/components/landing/RulesAndLimits";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { sideCopy } from "@/lib/copy";
import type { Side } from "@/lib/sides";

/**
 * The whole landing, from one point of view. A job seeker and an employee get
 * the same page built around their own goal, their own fears and their own
 * one next step.
 */
export function Landing({ side }: { side: Side }) {
  useDocumentTitle(sideCopy[side].documentTitle);

  return (
    <div className="flex min-h-dvh flex-col bg-g-canvas" data-side={side}>
      <LandingHeader side={side} />
      <main className="flex-1">
        <Hero side={side} />
        <FearExplorer side={side} />
        <PileBand side={side} />
        <RulesAndLimits side={side} />
        <Closing side={side} />
      </main>
      <LandingFooter />
    </div>
  );
}
