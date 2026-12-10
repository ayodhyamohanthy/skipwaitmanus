import { ArrowRight } from "lucide-react";
import { SmartBar } from "@/components/bar/SmartBar";
import type { LandingMotion } from "@/hooks/useLandingMotion";
import type { SmartBar as Bar } from "@/hooks/useSmartBar";
import { copy } from "@/lib/copy";
import type { LinkPick } from "@/lib/jobLink/pickForLink";
import { skipwaitLinks } from "@/lib/skipwait";
import { HeroHeading } from "./HeroHeading";
import { LandingGlobe } from "./LandingGlobe";
import { MotionToggle } from "./MotionToggle";

/** The second role, offered up front as the product does: someone who can refer. */
function ReferrerLink() {
  return (
    <a
      href={skipwaitLinks.referrerSignIn}
      target="_blank"
      rel="noopener"
      data-testid="landing-referrer-link"
      className="inline-flex min-h-11 shrink-0 items-center gap-2 self-start rounded-g-keycap text-g-label font-medium text-g-ink underline-offset-4 hover:underline gdesk:ml-auto gdesk:self-auto"
    >
      {copy.hero.referrerLink}
      <ArrowRight aria-hidden="true" className="size-4" strokeWidth={1.75} />
      <span className="sr-only">{copy.nav.newTab}</span>
    </a>
  );
}

/**
 * The hero, as the owner approved it and with next to no words: the heading
 * that ends in a company, the globe of companies, and one bar. On a wide
 * screen the heading and bar sit beside the globe. On a phone the globe leads
 * and the bar comes last, under the thumb, with all three on the first screen.
 */
export function LandingHero({ bar, pick, motion }: { bar: Bar; pick: LinkPick | null; motion: LandingMotion }) {
  return (
    // The section clips sideways, so nothing on the globe can ever cause a sideways scroll.
    <section aria-labelledby="landing-heading" className="overflow-x-clip">
      <div className="sw-width grid gap-y-4 pt-4 gdesk:pt-8 glap:grid-cols-2 glap:items-center glap:gap-x-6 glap:gap-y-0 glap:pt-6">
        <div className="min-w-0 max-glap:order-2">
          <HeroHeading pick={pick} moving={motion.moving} />
          <div className="g-delay-2 mt-6 max-w-xl animate-g-rise glap:mt-9">
            <SmartBar bar={bar} linkLabel={pick?.company ?? null} aside={<ReferrerLink />} />
          </div>
        </div>

        <div className="min-w-0 max-glap:order-1">
          <LandingGlobe pick={pick} />
        </div>

        {/* The logos' small print, and the control for anything that moves. */}
        <div className="flex min-h-14 items-center justify-between gap-4 border-t border-g-hairline max-glap:order-3 glap:col-span-2 glap:mt-6">
          <p className="py-3 text-g-meta font-normal text-g-ink-3">{copy.globe.qualifier.join(" · ")}</p>
          <MotionToggle motion={motion} />
        </div>
      </div>
    </section>
  );
}
