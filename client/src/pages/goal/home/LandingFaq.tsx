import { Plus } from "lucide-react";
import { LANDING_FAQ } from "@shared/landingContent";
import { useLandingContent } from "@/lib/landingLocale";

/** The cost answer carries the full credit rule (D-063) and is long; it lives on /pricing and in the fair rules, so the home block keeps the three short answers. Locale landings resolve their own homeFaq through the landing locale context. */
export const HOME_FAQ = LANDING_FAQ.filter(item => item.question !== "What does it cost?");

/**
 * The landing's questions, closed until asked (LANDING-link-first, D-508 (4): the page is told in
 * pictures, and the FAQ stays under the band so every answer is still there for people and agents,
 * D-443). Each is a native <details>: the answer is in the HTML, opens without the bundle and with a
 * keyboard. The same HOME_FAQ entries are also written as FAQPage structured data by the prerender,
 * so the markup only ever describes text a visitor can read.
 */
export function LandingFaq() {
  const content = useLandingContent();
  return (
    <section aria-label={content.faqKicker} data-testid="landing-faq" className="border-b border-g-hairline">
      <div className="mx-auto max-w-[1120px] px-5 py-12 gdesk:px-8 gdesk:py-24">
        <p className="flex items-center gap-2 font-g-mono text-[11px] font-medium uppercase tracking-[0.14em] text-g-ink-3">
          <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-g-ink" />{content.faqKicker}
        </p>
        <h2 className="mt-4 text-[26px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{content.faqHeading}</h2>
        <div className="mt-8 gdesk:mt-10">
          {content.homeFaq.map(item => (
            <details key={item.question} className="sw-faq-item group border-t border-g-hairline" data-testid="landing-faq-item">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-4 py-5 [&::-webkit-details-marker]:hidden">
                <h3 className="text-[17px] font-semibold gdesk:text-[20px]">{item.question}</h3>
                <Plus aria-hidden="true" focusable="false" width={18} height={18} strokeWidth={1.75} className="shrink-0 text-g-ink-3 transition-transform duration-200 group-open:rotate-45 motion-reduce:transition-none" />
              </summary>
              <p className="pb-5 text-g-body leading-[1.6] text-g-ink-2">{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
