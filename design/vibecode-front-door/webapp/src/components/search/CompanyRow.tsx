import { ArrowRight, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { CompanyTile, GoalStatus } from "@/components/goal";
import { Button } from "@/components/ui/button";
import type { DiscoveredCompany, SearchCompany } from "@/lib/apiTypes";
import { copy } from "@/lib/copy";

const text = copy.search;
const initialOf = (name: string) => name.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? null;

function CompanyLine({ name, initial, facts, present, action, testId }: { name: string; initial: string | null; facts: string[]; present: boolean; action: ReactNode; testId: string }) {
  return (
    <li className="flex items-center gap-3.5 py-4" data-testid={testId}>
      <CompanyTile initial={initial} />
      <div className="min-w-0 flex-1">
        <h3 className="wrap-anywhere text-g-body font-semibold text-g-ink">{name}</h3>
        {facts.length > 0 ? <p className="truncate text-g-meta font-normal text-g-ink-3">{facts.join(" · ")}</p> : null}
        {present ? <GoalStatus tone="ink" label={text.referrersHere} className="mt-1" /> : null}
      </div>
      {action}
    </li>
  );
}

/** The company's own site: where to find the job whose link can be pasted. */
function OpenSite({ name, domain }: { name: string; domain: string }) {
  return (
    <Button asChild variant="ghost" className="-mr-2 shrink-0">
      <a href={`https://${domain}`} target="_blank" rel="noopener noreferrer" aria-label={text.openSiteFor(name) + copy.nav.newTab} data-testid="company-open-site">
        {text.openSite}
        <ArrowUpRight aria-hidden="true" strokeWidth={1.75} />
      </a>
    </Button>
  );
}

/**
 * A company the directory holds. `jobs` says what the page knows: "elsewhere"
 * (one press away), "listed" (already below) or "none" (it has none to list,
 * so the way on is the company's own site and a pasted link).
 */
export function CompanyRow({ company, jobs, onSeeJobs }: { company: SearchCompany; jobs: "elsewhere" | "listed" | "none"; onSeeJobs: (name: string) => void }) {
  const facts = [company.industry, company.location, jobs === "none" ? text.notListed : ""].filter(Boolean);
  const action =
    jobs === "elsewhere" ? (
      <Button type="button" variant="ghost" className="-mr-2 shrink-0" onClick={() => onSeeJobs(company.name)} data-testid="company-see-jobs">
        {text.seeJobs}
        <ArrowRight aria-hidden="true" className="max-gdesk:hidden" strokeWidth={1.75} />
      </Button>
    ) : jobs === "none" && company.domain ? (
      <OpenSite name={company.name} domain={company.domain} />
    ) : null;

  return (
    <CompanyLine
      testId="company-row"
      name={company.name}
      // One letter, so every tile reads at the same size whatever the directory holds ("IBM").
      initial={initialOf(company.name)}
      facts={facts}
      present={company.referrerPresence === "present"}
      action={action}
    />
  );
}

/** A company found worldwide whose jobs we cannot list. Never a dead end: its site is one press away. */
export function DiscoveredCompanyRow({ company }: { company: DiscoveredCompany }) {
  return (
    <CompanyLine
      testId="discovered-company-row"
      name={company.name}
      initial={initialOf(company.name)}
      facts={[company.domain, text.notListed]}
      present={false}
      action={<OpenSite name={company.name} domain={company.domain} />}
    />
  );
}
