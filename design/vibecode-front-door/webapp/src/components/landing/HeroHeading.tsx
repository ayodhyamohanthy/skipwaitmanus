import { copy } from "@/lib/copy";
import type { LinkPick } from "@/lib/jobLink/pickForLink";
import { HeroCompanySlot, type SlotCompany } from "./HeroCompanySlot";

/**
 * The owner's approved heading, kept as written: two lines, then the company
 * in the slot beneath. A pasted link finishes the sentence with its own
 * company, so the heading itself says the link was understood.
 */
export function HeroHeading({ pick, moving }: { pick: LinkPick | null; moving: boolean }) {
  const text = copy.hero;
  const company: SlotCompany | null = pick ? { label: pick.company ?? text.unknownCompany, logo: pick.logo, known: pick.company !== null } : null;

  return (
    <>
      <h1 id="landing-heading" className="animate-g-rise text-sw-hero-sm text-g-ink gdesk:text-sw-hero-md glap:text-sw-hero">
        {text.headingLines.map((line) => (
          <span key={line} className="block">
            {line}{" "}
          </span>
        ))}
        {/* What the slot shows, in words. */}
        <span className="sr-only" data-testid="hero-company-name">
          {company ? company.label : text.anyCompany}.
        </span>
      </h1>
      <HeroCompanySlot company={company} running={moving} />
    </>
  );
}
