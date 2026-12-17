// SEARCH-universal (D-394): the results under the one box. A resolved posting
// shows its company and role with "Apply on the careers site" and "Ask for a
// referral"; a title or keyword answer lists open careers-site jobs, newest
// first, each with the company, its locations, the honest presence label
// ("Referrers here" / "Request now · goes to <Company> employees as they join", D-439) and the same two actions.
// An empty job list while no source is live says so instead of claiming no
// such job (D-175).
import { Link } from "wouter";
import type { SearchJobHit, SearchJobLink } from "@shared/search";
import { GoalButton } from "@/components/goal";
import type { UniversalSearchState } from "./universalSearch";
import { referrerPresenceLabel } from "@shared/referrerPresenceCopy";
import { ALERTS_DIGEST_ENABLED } from "@shared/seekerJobAlerts";
import { SaveSearchAlertButton } from "./SaveSearchAlertButton";

const TEXT_LINK = "text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

/** Case, accent and punctuation folded, so "Stripe " and "stripe" name the same company. */
const fold = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * SEARCH-company-first-jobs (D-426, D-360 (3)): the company the query names, when it names one exactly: a directory
 * suggestion (whose own jobs carry its slug) or a worldwide candidate (no catalog jobs of its own). Null for a title
 * or keyword search, which keeps the one plain list.
 */
export function namedCompany(state: Pick<UniversalSearchState, "query" | "suggestions" | "discovered">): { name: string; slug: string | null } | null {
  const q = fold(state.query);
  if (!q) return null;
  const listed = state.suggestions.find(company => fold(company.name) === q || fold(company.slug) === q);
  if (listed) return { name: listed.name, slug: listed.slug };
  const worldwide = state.discovered.find(company => fold(company.name) === q);
  return worldwide ? { name: worldwide.name, slug: null } : null;
}

export interface UniversalSearchResultsProps {
  state: UniversalSearchState;
  onOpenJobLink(slug: string, url: string): void;
}

function JobLinkCard({ link, onOpen }: { link: SearchJobLink; onOpen(slug: string, url: string): void }) {
  const slug = link.companySlug;
  return (
    <div data-testid="universal-search-job-link" className="rounded-g-tile border border-g-hairline p-4">
      <p className="text-g-label text-g-ink">{link.roleTitle ?? "A role"}{link.companyName ? ` at ${link.companyName}` : ""}</p>
      <p className="mt-1 text-g-meta text-g-ink-3">From the posting.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <a href={link.url} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 items-center text-g-meta ${TEXT_LINK}`}>Apply on the careers site<span className="sr-only"> (opens in a new tab)</span></a>
        {slug ? <GoalButton variant="outline" onClick={() => onOpen(slug, link.url)}>Ask for a referral</GoalButton> : null}
      </div>
      {slug ? null : <p className="mt-2 text-g-meta text-g-ink-3">We could not match this posting to a company in the directory. <Link href="/invite" className={TEXT_LINK}>Request this company</Link>.</p>}
    </div>
  );
}

function JobList({ jobs, label, heading, onOpenJobLink }: { jobs: SearchJobHit[]; label: string; heading: boolean; onOpenJobLink(slug: string, url: string): void }) {
  return (
    <div className="mt-4">
      {heading ? <h2 className="text-g-label text-g-ink">{label}</h2> : null}
      <ul aria-label={label} className={`${heading ? "mt-2 " : ""}divide-y divide-g-hairline border-t border-g-hairline`}>
          {jobs.map(job => (
            <li key={job.id} className="flex gap-4 py-4 max-gdesk:flex-col max-gdesk:gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-g-label text-g-ink">{job.title}</h3>
                <p className="mt-1 break-words text-g-meta text-g-ink-3">{job.companyName}{job.locations.length ? ` · ${job.locations.join(" · ")}` : ""}</p>
                <p className="mt-2 inline-flex items-center gap-2 text-g-meta text-g-ink-2"><span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />{referrerPresenceLabel(job.referrerPresence, job.companyName)}</p>
              </div>
              <div className="flex shrink-0 flex-col items-start gap-1 gdesk:items-end">
                <a href={job.applyUrl} target="_blank" rel="noopener noreferrer" aria-label={`Apply on the careers site for ${job.title}`} className={`inline-flex min-h-11 items-center text-g-meta ${TEXT_LINK}`}>Apply on the careers site<span className="sr-only"> (opens in a new tab)</span></a>
                <GoalButton variant="outline" onClick={() => onOpenJobLink(job.companySlug, job.applyUrl)}>Ask for a referral</GoalButton>
              </div>
            </li>
          ))}
      </ul>
    </div>
  );
}

/**
 * D-441: with a location picked, jobs there come first under their own heading; with none there, one plain line
 * says so and the jobs elsewhere follow, so an answer is never silently empty or silently somewhere else.
 */
function LocatedJobs({ jobs, label, location, onOpenJobLink }: { jobs: SearchJobHit[]; label: string; location: string; onOpenJobLink(slug: string, url: string): void }) {
  if (!location) return <JobList jobs={jobs} label={label} heading onOpenJobLink={onOpenJobLink} />;
  const here = jobs.filter(job => job.locationMatch === true);
  const elsewhere = jobs.filter(job => !here.includes(job));
  return (
    <>
      {here.length > 0
        ? <JobList jobs={here} label={`${label} in ${location}`} heading onOpenJobLink={onOpenJobLink} />
        : <p data-testid="universal-search-no-location-jobs" className="mt-4 text-g-meta text-g-ink-2">No {label.charAt(0).toLowerCase() + label.slice(1)} in {location} right now.{elsewhere.length > 0 ? " Here are jobs in other locations." : ""}</p>}
      {elsewhere.length > 0 ? <JobList jobs={elsewhere} label={`${label} in other locations`} heading onOpenJobLink={onOpenJobLink} /> : null}
    </>
  );
}

export function UniversalSearchResults({ state, onOpenJobLink }: UniversalSearchResultsProps) {
  if (state.status !== "ready") return null;
  const { jobLink, jobs } = state;
  const location = state.location ?? "";
  // D-514/D-441 (BUG-2671): a place typed in the one box may have won over the connection's country default;
  // the lists name the place the answer ranked, while an alert keeps the saved place it was offered with.
  const rankedLocation = state.rankedLocation ?? location;
  // A search that names a company shows its own jobs first; another company's job that only mentions the name is
  // labelled, never listed as the named company's (D-360 (3)).
  const named = namedCompany(state);
  // ALERTS-ui: a job-title search can become a saved alert, whether or not anything matches yet (hidden while the
  // digest switch is off). A company or a job link is not a title search, so it never offers one.
  const alert = ALERTS_DIGEST_ENABLED && state.kind === "job-title" && !jobLink && !named && state.query.trim().length >= 2
    ? <SaveSearchAlertButton filters={{ query: state.query, location: location || null }} /> : null;
  // No result of its own: the box's existing no-match line already says what to
  // try next (paste the job link, request the company), so this section stays
  // silent instead of repeating it, apart from the alert offer.
  if (!jobLink && jobs.length === 0) return alert ? <section aria-label="Search results" data-testid="universal-search-results" className="mt-6">{alert}</section> : null;
  const own = named?.slug ? jobs.filter(job => job.companySlug === named.slug) : [];
  const others = named ? jobs.filter(job => !own.includes(job)) : [];
  return (
    <section aria-label="Search results" data-testid="universal-search-results" className="mt-6">
      {jobLink ? <JobLinkCard link={jobLink} onOpen={onOpenJobLink} /> : null}
      {alert}
      {named ? (
        <>
          {own.length > 0 ? <LocatedJobs jobs={own} label={`Jobs at ${named.name}`} location={rankedLocation} onOpenJobLink={onOpenJobLink} /> : null}
          {others.length > 0 ? <JobList jobs={others} label={`Other jobs that mention “${state.query.trim()}”`} heading onOpenJobLink={onOpenJobLink} /> : null}
        </>
      ) : jobs.length > 0 ? (rankedLocation ? <LocatedJobs jobs={jobs} label="Matching jobs" location={rankedLocation} onOpenJobLink={onOpenJobLink} /> : <JobList jobs={jobs} label="Jobs" heading={false} onOpenJobLink={onOpenJobLink} />) : null}
    </section>
  );
}
