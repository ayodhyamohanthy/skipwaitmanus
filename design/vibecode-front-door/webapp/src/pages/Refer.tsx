import { LandingFooter } from "@/components/landing/LandingFooter";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { PolicyCheck } from "@/components/refer/PolicyCheck";
import { ReferBand } from "@/components/refer/ReferBand";
import { RequestArt } from "@/components/refer/RequestArt";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { copy } from "@/lib/copy";

const text = copy.refer;

/**
 * The referrer's door. An employee's fears come before their work email does:
 * what reaches me, what am I agreeing to, and does my company allow it? The
 * page answers the first two with a picture to press and asks the third out
 * loud, because some employers do not allow it and theirs is the rule that wins.
 */
const Refer = () => {
  useDocumentTitle(text.documentTitle);
  return (
    <div className="flex min-h-dvh flex-col bg-g-canvas">
      <LandingHeader onLanding={false} />
      <main className="flex-1">
        <section aria-labelledby="refer-heading" className="sw-width grid gap-10 py-10 gdesk:py-16 glap:grid-cols-2 glap:items-center glap:gap-x-12 glap:py-20">
          <div className="min-w-0">
            <h1 id="refer-heading" className="animate-g-rise text-sw-hero-sm text-g-ink gdesk:text-sw-hero-md glap:text-sw-hero">
              {text.heading.map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </h1>
            <div className="g-delay-2 mt-8 animate-g-rise glap:mt-10">
              <PolicyCheck />
            </div>
          </div>
          <div className="g-delay-1 flex animate-g-rise glap:justify-end">
            <RequestArt />
          </div>
        </section>
        <ReferBand />
      </main>
      <LandingFooter />
    </div>
  );
};

export default Refer;
