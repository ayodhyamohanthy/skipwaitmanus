import { Info } from "lucide-react";
import type { ReactNode } from "react";
import type { SearchJob, SearchResult } from "@/lib/apiTypes";
import { copy } from "@/lib/copy";
import { CompanyRow, DiscoveredCompanyRow } from "./CompanyRow";
import { JobRow } from "./JobRow";

const text = copy.search;

/** Case, accent and punctuation folded, so "Stripe " and "stripe" name the same company. */
const fold = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * The company the search names, when it names one exactly. Its own jobs are
 * listed first; another company's job that only mentions the name is labelled,
 * never listed as the named company's.
 */
function namedCompany(result: SearchResult, query: string): { name: string; slug: string | null } | null {
  const q = fold(query);
  if (!q) return null;
  const listed = result.companies.find((company) => fold(company.name) === q || fold(company.slug) === q);
  if (listed) return { name: listed.name, slug: listed.slug };
  const worldwide = result.discovered.find((company) => fold(company.name) === q);
  return worldwide ? { name: worldwide.name, slug: null } : null;
}

function Section({ heading, children, testId }: { heading: string; children: ReactNode; testId: string }) {
  return (
    <section aria-label={heading} data-testid={testId}>
      <h2 className="wrap-anywhere pb-2 text-g-meta font-normal text-g-ink-3">{heading}</h2>
      <ul className="divide-y divide-g-hairline border-y border-g-hairline">{children}</ul>
    </section>
  );
}

function JobSection({ heading, jobs, showCompany, testId }: { heading: string; jobs: SearchJob[]; showCompany: boolean; testId: string }) {
  if (jobs.length === 0) return null;
  return (
    <Section heading={heading} testId={testId}>
      {jobs.map((job) => (
        <JobRow key={job.id} job={job} showCompany={showCompany} />
      ))}
    </Section>
  );
}

function Caveat({ children }: { children: string }) {
  return (
    <p className="flex items-center gap-2 text-g-meta font-normal text-g-ink-3">
      <Info aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
      {children}
    </p>
  );
}

/**
 * Real answers from the live search, as it returned them. A company search
 * leads with the company; a title search leads with jobs. Anything the search
 * could not do this time is said in a line, so an absence is never mistaken
 * for "there is no such job".
 */
export function SearchResults({ result, query, onSeeJobs }: { result: SearchResult; query: string; onSeeJobs: (name: string) => void }) {
  const named = namedCompany(result, query);
  const own = named?.slug ? result.jobs.filter((job) => job.companySlug === named.slug) : [];
  const others = named ? result.jobs.filter((job) => !own.includes(job)) : [];
  const hasCompanies = result.companies.length > 0 || result.discovered.length > 0;

  const companies = hasCompanies ? (
    <Section heading={text.companies} testId="company-results">
      {result.companies.map((company) => (
        <CompanyRow
          key={company.slug}
          company={company}
          // The named company's jobs are already on the page (or it has none); another company's are one search away.
          jobs={named?.slug === company.slug ? (own.length > 0 ? "listed" : "none") : "elsewhere"}
          onSeeJobs={onSeeJobs}
        />
      ))}
      {result.discovered.map((company) => (
        <DiscoveredCompanyRow key={company.domain} company={company} />
      ))}
    </Section>
  ) : null;

  const jobs = named ? (
    <>
      {/* The heading already names the company; its rows need only say what and where. */}
      <JobSection heading={text.jobsAt(named.name)} jobs={own} showCompany={false} testId="job-results" />
      <JobSection heading={text.otherJobs(query)} jobs={others} showCompany testId="other-job-results" />
    </>
  ) : (
    <JobSection heading={text.jobs} jobs={result.jobs} showCompany testId="job-results" />
  );

  const companyFirst = result.kind === "company-name" || result.kind === "company-website";

  return (
    // One column that may shrink: a long, cut-off line must never widen the page.
    <div className="grid animate-g-settle grid-cols-1 gap-8" data-testid="search-results">
      <p role="status" className="sr-only">
        {text.resultsSummary(result.jobs.length, result.companies.length + result.discovered.length)}
      </p>
      {result.catalogState === "unavailable" || result.discoveryState === "degraded" ? (
        <div className="grid gap-1.5">
          {result.catalogState === "unavailable" ? <Caveat>{text.catalogUnavailable}</Caveat> : null}
          {result.discoveryState === "degraded" ? <Caveat>{text.discoveryLimited}</Caveat> : null}
        </div>
      ) : null}
      {companyFirst ? companies : jobs}
      {companyFirst ? jobs : companies}
    </div>
  );
}
