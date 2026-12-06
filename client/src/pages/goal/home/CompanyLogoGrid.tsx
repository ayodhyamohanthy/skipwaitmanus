import { Link } from "wouter";
import { LANDING_COMPANIES, LANDING_COMPANIES_HEADING, LANDING_COMPANIES_NOTE } from "@shared/landingContent";

/**
 * Owner, Dec 7 2026: company logos and names in the landing hero. Each tile links to that company's
 * existing /explore page. The logo is decorative (the name is the text), shown in grayscale to keep
 * the hero colourless, and the note says outright that a logo is not an endorsement.
 */
export function CompanyLogoGrid({ compact = false }: { compact?: boolean }) {
  return (
    <section aria-labelledby="landing-companies-heading" className={compact ? "mt-1" : "mt-10 gdesk:mt-8"} data-testid="landing-companies">
      <h2 id="landing-companies-heading" className="font-g-mono text-[11px] font-medium uppercase tracking-[0.14em] text-g-ink-3">{LANDING_COMPANIES_HEADING}</h2>
      <ul className={compact ? "mt-2 grid grid-cols-4 gap-1.5" : "mt-4 grid grid-cols-2 gap-3 gdesk:grid-cols-8 gdesk:gap-2.5"}>
        {LANDING_COMPANIES.map(company => (
          <li key={company.slug}>
            <Link href={`/explore/${company.slug}`} className={`flex flex-col items-center justify-center rounded-[12px] border border-g-hairline text-center hover:bg-g-surface-hover ${compact ? "h-[58px] gap-1 px-1" : "h-[92px] gap-2 px-2 gdesk:h-[76px] gdesk:gap-1.5"}`}>
              <img src={`/brand/companies/${company.slug}.svg`} alt="" height={compact ? 16 : 28} loading="lazy" decoding="async" className={`w-auto max-w-full object-contain opacity-70 grayscale ${compact ? "h-4" : "h-7 max-w-[96px] gdesk:h-6"}`} />
              <span className={compact ? "text-[10px] font-medium leading-none text-g-ink-2" : "text-g-small font-medium text-g-ink-2"}>{company.name}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className={compact ? "mt-2 text-[10px] leading-[1.4] text-g-ink-3" : "mt-3 text-[13px] text-g-ink-3"}>{LANDING_COMPANIES_NOTE}</p>
    </section>
  );
}
