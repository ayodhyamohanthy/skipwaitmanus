// D-086.ui: the public demand line on a company page. It renders the server's
// payload only, and nothing at all while the switch is off, while loading, on a
// failed read, or at zero demand (packet §5.2).
import { GoalNum } from "@/components/goal/GoalNum";
import { ReferrerVerifyLink } from "@/components/refer/ReferrerVerifyLink";
import { trackClarityEvent } from "@/lib/clarity";
import { COMPANY_DEMAND_PUBLIC_ENABLED, demandCountLine, demandFewLine, demandHelpLine } from "@shared/companyDemand";
import { useCompanyDemand } from "./useCompanyDemand";

/** The count sentence with its figure in mono (DESIGN.md rule 4). */
function CountedSentence({ companyName, people }: { companyName: string; people: number }) {
  const sentence = demandCountLine(companyName, people);
  const splitAt = sentence.indexOf(" ");
  return (
    <p data-testid="demand-sentence" className="text-g-body text-g-ink">
      <GoalNum>{sentence.slice(0, splitAt)}</GoalNum>{sentence.slice(splitAt)}
    </p>
  );
}

/**
 * One copy string, with its instruction as the link so no sentence is retyped.
 * Exported for a caller that already holds the demand state from its own read (the SEO company door's
 * document, EXPLORE-seo-demand-help D-81000), so the help line and its demand_help_clicked event are the
 * same on every company page and no second demand read is needed.
 */
export function DemandHelpLine({ companyName, companyDomain }: { companyName: string; companyDomain?: string | null }) {
  const copy = demandHelpLine(companyName);
  const splitAt = copy.lastIndexOf("?");
  return (
    <div data-testid="demand-help-line" className="text-g-meta text-g-ink-2">
      {splitAt === -1 ? null : <>{copy.slice(0, splitAt + 1)} </>}
      <ReferrerVerifyLink
        companyDomain={companyDomain}
        className="text-g-ink underline underline-offset-2 max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center"
        onClick={() => trackClarityEvent("demand_help_clicked")}
      >
        {splitAt === -1 ? copy : copy.slice(splitAt + 2)}
      </ReferrerVerifyLink>
    </div>
  );
}

export function CompanyDemandLine({ slug, companyName, companyDomain }: { slug: string; companyName: string; companyDomain?: string | null }) {
  const { data } = useCompanyDemand(slug);
  if (!COMPANY_DEMAND_PUBLIC_ENABLED || !data || data.state === "none") return null;
  return (
    <section data-testid="company-demand-line" aria-label={`Demand at ${companyName}`} className="space-y-2">
      {data.state === "count"
        ? <CountedSentence companyName={companyName} people={data.people} />
        : <p data-testid="demand-sentence" className="text-g-body text-g-ink">{demandFewLine(companyName)}</p>}
      <DemandHelpLine companyName={companyName} companyDomain={companyDomain} />
    </section>
  );
}
