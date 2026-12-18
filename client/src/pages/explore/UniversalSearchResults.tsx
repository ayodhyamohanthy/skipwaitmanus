// SEARCH-universal (D-394): the results under the one box. A resolved posting
// shows its company and role, the role title opening the original posting, and
// "Ask for a referral"; a title or keyword answer lists open careers-site jobs,
// newest first, each with the company, its locations, the honest presence label
// ("Referrers here" / "Request now · goes to <Company> employees as they join", D-439),
// the title as the posting link and "Ask for a referral" as the one action (owner, Dec 17 2026, issue 3031).
// An empty job list while no source is live says so instead of claiming no
// such job (D-175).
import { Link, useLocation } from "wouter";
import { SEARCH_JOB_LIMIT, type SearchJobHit, type SearchJobLink } from "@shared/search";
import { GoalButton, GoalJobTitleLink } from "@/components/goal";
import type { UniversalSearchState } from "./universalSearch";
import { referrerPresenceLabel } from "@shared/referrerPresenceCopy";
import { ALERTS_DIGEST_ENABLED } from "@shared/seekerJobAlerts";
import { SaveSearchAlertButton } from "./SaveSearchAlertButton";
import { useWallJobMarkers } from "@/lib/wallJobMarkers";
import { WALL_JOB_MARKER_TEXT, wallJobAskHref } from "@shared/wallJobMarker";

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

function JobLinkCard({ link, onOpen, marked }: { link: SearchJobLink; onOpen(slug: string, url: string): void; marked: boolean }) {
  const slug = link.companySlug;
  return (
    <div data-testid="universal-search-job-link" className="rounded-g-tile border border-g-hairline p-4">
      <p className="text-g-label text-g-ink"><GoalJobTitleLink title={`${link.roleTitle ?? "A role"}${link.companyName ? ` at ${link.companyName}` : ""}`} applyUrl={link.url} /></p>
      <p className="mt-1 text-g-meta text-g-ink-3">From the posting.</p>
      {marked ? <p data-testid="wall-job-marker" className="mt-1 text-g-meta text-g-ink-2">{WALL_JOB_MARKER_TEXT}</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {slug ? <GoalButton variant="outline" onClick={() => onOpen(slug, link.url)}>Ask for a referral</GoalButton> : null}
      </div>
      {slug ? null : <p className="mt-2 text-g-meta text-g-ink-3">We could not match this posting to a company in the directory. <Link href="/invite" className={TEXT_LINK}>Request this company</Link>.</p>}
    </div>
  );
}

function JobList({ jobs, label, heading, markers, onOpenJobLink }: { jobs: SearchJobHit[]; label: string; heading: boolean; markers: ReadonlyMap<string, number>; onOpenJobLink(slug: string, url: string): void }) {
  return (
    <div className="mt-4">
      {heading ? <h2 className="text-g-label text-g-ink">{label}</h2> : null}
      <ul aria-label={label} className={`${heading ? "mt-2 " : ""}divide-y divide-g-hairline border-t border-g-hairline`}>
          {jobs.map(job => (
            <li key={job.id} className="flex gap-4 py-4 max-gdesk:flex-col max-gdesk:gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-g-label text-g-ink"><GoalJobTitleLink title={job.title} companyName={job.companyName} applyUrl={job.applyUrl} /></h3>
                <p className="mt-1 break-words text-g-meta text-g-ink-3">{job.companyName}{job.locations.length ? ` · ${job.locations.join(" · ")}` : ""}</p>
                <p className="mt-2 inline-flex items-center gap-2 text-g-meta text-g-ink-2"><span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />{referrerPresenceLabel(job.referrerPresence, job.companyName)}</p>
                {markers.has(job.applyUrl) ? <p data-testid="wall-job-marker" className="mt-1 text-g-meta text-g-ink-2">{WALL_JOB_MARKER_TEXT}</p> : null}
              </div>
              <div className="flex shrink-0 flex-col items-start gap-1 gdesk:items-end">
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
function LocatedJobs({ jobs, label, location, markers, onOpenJobLink }: { jobs: SearchJobHit[]; label: string; location: string; markers: ReadonlyMap<string, number>; onOpenJobLink(slug: string, url: string): void }) {
  if (!location) return <JobList jobs={jobs} label={label} heading markers={markers} onOpenJobLink={onOpenJobLink} />;
  const here = jobs.filter(job => job.locationMatch === true);
  const elsewhere = jobs.filter(job => !here.includes(job));
  return (
    <>
      {here.length > 0
        ? <JobList jobs={here} label={`${label} in ${location}`} heading markers={markers} onOpenJobLink={onOpenJobLink} />
        : <p data-testid="universal-search-no-location-jobs" className="mt-4 text-g-meta text-g-ink-2">No {label.charAt(0).toLowerCase() + label.slice(1)} in {location} right now.{elsewhere.length > 0 ? " Here are jobs in other locations." : ""}</p>}
      {elsewhere.length > 0 ? <JobList jobs={elsewhere} label={`${label} in other locations`} heading markers={markers} onOpenJobLink={onOpenJobLink} /> : null}
    </>
  );
}

export function UniversalSearchResults({ state, onOpenJobLink }: UniversalSearchResultsProps) {
  const [, navigate] = useLocation();
  const listedJobs = state.status === "ready" ? state.jobs : [];
  const listedLink = state.status === "ready" && state.jobLink ? state.jobLink.url : "";
  // WALL-job-marker (D-568): live verified-employee posts for the listed posting links, matched by link.
  const markers = useWallJobMarkers([...listedJobs.map(job => job.applyUrl), ...(listedLink ? [listedLink] : [])]);
  if (state.status !== "ready") return null;
  const { jobLink, jobs } = state;
  // A marked job's ask opens that post's own link (/ask?post=<id>&job=<link>), so the request carries the
  // post id (first look, or the poster alone with rules) and the composer reads its rules and cost first.
  const askFor = (slug: string, url: string) => {
    const opportunityId = markers.get(url);
    if (opportunityId !== undefined) { navigate(wallJobAskHref(opportunityId, url)); return; }
    onOpenJobLink(slug, url);
  };
  const location = state.location ?? "";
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
  // #3396: the box shows the first SEARCH_JOB_LIMIT jobs; a full page means more may match, so the whole list (with
  // paging, filters and sort) is one link away on /jobs, for the same words and place.
  const seeAll = !jobLink && jobs.length >= SEARCH_JOB_LIMIT && state.query.trim()
    ? `/jobs?${new URLSearchParams({ q: state.query.trim(), ...(location ? { location } : {}) }).toString()}` : null;
  const own = named?.slug ? jobs.filter(job => job.companySlug === named.slug) : [];
  const others = named ? jobs.filter(job => !own.includes(job)) : [];
  return (
    <section aria-label="Search results" data-testid="universal-search-results" className="mt-6">
      {jobLink ? <JobLinkCard link={jobLink} onOpen={askFor} marked={markers.has(jobLink.url)} /> : null}
      {alert}
      {named ? (
        <>
          {own.length > 0 ? <LocatedJobs jobs={own} label={`Jobs at ${named.name}`} location={location} markers={markers} onOpenJobLink={askFor} /> : null}
          {others.length > 0 ? <JobList jobs={others} label={`Other jobs that mention “${state.query.trim()}”`} heading markers={markers} onOpenJobLink={askFor} /> : null}
        </>
      ) : jobs.length > 0 ? (location ? <LocatedJobs jobs={jobs} label="Matching jobs" location={location} markers={markers} onOpenJobLink={askFor} /> : <JobList jobs={jobs} label="Jobs" heading={false} markers={markers} onOpenJobLink={askFor} />) : null}
      {seeAll ? <p className="mt-4 text-g-body"><Link href={seeAll} className={TEXT_LINK}>See all jobs for “{state.query.trim()}”</Link></p> : null}
    </section>
  );
}
