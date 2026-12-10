import { LANDING_FAQ } from "@shared/landingContent";
import { useLandingContent } from "@/lib/landingLocale";

/** The cost answer carries the full credit rule (D-063) and is long; it lives on /pricing and in the fair rules, so the home block keeps the three short answers. Locale landings resolve their own homeFaq through the landing locale context. */
export const HOME_FAQ = LANDING_FAQ.filter(item => item.question !== "What does it cost?");

/**
 * Visible questions on the landing. The same HOME_FAQ entries are also written as FAQPage
 * structured data by the prerender, so the markup only ever describes text a visitor can read.
 */
export function LandingFaq() {
  const content = useLandingContent();
  return (
    <section aria-label={content.faqKicker} className="border-b border-g-hairline">
      <div className="mx-auto max-w-[1120px] px-5 py-12 gdesk:px-8 gdesk:py-24">
        <p className="flex items-center gap-2 font-g-mono text-[11px] font-medium uppercase tracking-[0.14em] text-g-ink-3">
          <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-g-ink" />{content.faqKicker}
        </p>
        <h2 className="mt-4 text-[26px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{content.faqHeading}</h2>
        <div className="mt-8 gdesk:mt-10">
          {content.homeFaq.map(item => (
            <div key={item.question} className="border-t border-g-hairline py-5">
              <h3 className="text-[17px] font-semibold gdesk:text-[20px]">{item.question}</h3>
              <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2">{item.answer}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
