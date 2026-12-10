import { JobLinkBar } from "@/components/landing/JobLinkBar";
import { NextStep } from "@/components/landing/NextStep";
import { PolicyCheck } from "@/components/landing/PolicyCheck";
import { SideTabs } from "@/components/landing/SideTabs";
import { RequestStage } from "@/components/stage/RequestStage";
import { sideCopy } from "@/lib/copy";
import type { Side } from "@/lib/sides";

/**
 * The first screen: who you are, your goal in your words, your one next step,
 * and the product's promise as a picture you can press. Nothing here asks for
 * a name, an email or a sign-in.
 */
export function Hero({ side }: { side: Side }) {
  const text = sideCopy[side];

  return (
    <section aria-labelledby="hero-heading" className="sw-width pb-14 pt-2 gdesk:pb-20 gdesk:pt-6">
      <div className="animate-g-rise">
        <SideTabs side={side} />
      </div>

      <h1 id="hero-heading" className="g-delay-1 mt-5 animate-g-rise text-sw-hero-sm text-g-ink gdesk:mt-7 gdesk:text-sw-hero-md glap:text-sw-hero">
        {text.heading}
      </h1>

      <div className="mt-7 grid gap-7 gdesk:mt-9 lg:grid-cols-12 lg:items-start lg:gap-12">
        <p className="g-delay-2 max-w-[46ch] animate-g-rise text-g-body text-g-ink-2 lg:col-span-5">{text.support}</p>
        <div className="g-delay-3 animate-g-rise lg:col-span-7">
          <NextStep>{side === "seeker" ? <JobLinkBar /> : <PolicyCheck />}</NextStep>
        </div>
      </div>

      <div className="g-delay-4 mt-8 animate-g-rise gdesk:mt-10">
        <RequestStage side={side} />
      </div>
    </section>
  );
}
