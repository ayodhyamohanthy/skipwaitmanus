import { useEffect } from "react";
import type { SearchJobHit } from "@shared/search";
import { searchListUpdatedLabel } from "@shared/search";
import { locatedJobsNoMatchSentence } from "@shared/jobsResults";
import { postalAddress } from "@shared/jobPostingPlace";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalJobTitleLink } from "@/components/goal/GoalJobTitleLink";
import { referrerPresenceLabel } from "@shared/referrerPresenceCopy";
import { WALL_JOB_MARKER_TEXT } from "@shared/wallJobMarker";
import { markJobRowsPainted } from "@/lib/jobRowsPainted";

/** D-755/D-452 (8): when the list's catalog snapshot was last updated; nothing when the API gives no time. */
export function ListUpdatedLine({ updatedAt, className = "mt-4 text-g-meta text-g-ink-3" }: { updatedAt?: string; className?: string }) {
  const label = searchListUpdatedLabel(updatedAt);
  if (!updatedAt || !label) return null;
  return <p data-testid="list-updated" className={className}><time dateTime={updatedAt}>{label}</time></p>;
}

/** One list of catalog jobs: the posting title, company, locations, honest presence label and one action. */
export function JobList({ jobs, label, heading, markers, onOpenJobLink }: { jobs: SearchJobHit[]; label: string; heading: boolean; markers: ReadonlyMap<string, number>; onOpenJobLink(slug: string, url: string, job?: SearchJobHit): void }) {
  // EXPLORE-rows-gate (31 Dec 2026): the shell's account-scoped reads wait for this. One row on screen is
  // enough - the gate is about the list having painted, not about how many rows the answer carried.
  useEffect(() => { if (jobs.length > 0) markJobRowsPainted(); }, [jobs.length]);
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
                <GoalButton variant="outline" aria-label={`Ask for a referral for ${job.title} at ${job.companyName}`} onClick={() => onOpenJobLink(job.companySlug, job.applyUrl, job)}>Ask for a referral</GoalButton>
              </div>
            </li>
          ))}
      </ul>
    </div>
  );
}

/** D-463: the search supplies the verdict. The visible list can contradict it, never infer it. */
export function cityEmptyNotice(message: string | undefined, jobs: SearchJobHit[], locationTotal = 0) {
  if (!message || locationTotal > 0 || jobs.some(job => job.locationMatch)) return null;
  const showsCity = jobs.some(job => job.locations.some(location => postalAddress(location)?.addressLocality));
  return <p data-testid="universal-search-no-location-jobs" role="status" className="mt-4 break-words text-g-meta text-g-ink-2">{message}{showsCity ? " Showing other cities." : ""}</p>;
}

/** D-441: keep local jobs first. A positive total can explain a later page without local rows. */
export function LocatedJobs({ jobs, label, location, locationTotal, markers, onOpenJobLink }: { jobs: SearchJobHit[]; label: string; location: string; locationTotal?: number; markers: ReadonlyMap<string, number>; onOpenJobLink(slug: string, url: string, job?: SearchJobHit): void }) {
  if (!location) return <JobList jobs={jobs} label={label} heading markers={markers} onOpenJobLink={onOpenJobLink} />;
  const here = jobs.filter(job => job.locationMatch === true);
  const elsewhere = jobs.filter(job => !here.includes(job));
  const noHere = locationTotal !== undefined && locationTotal > 0
    ? locatedJobsNoMatchSentence(location, locationTotal, elsewhere.length > 0) : null;
  return (
    <>
      {here.length > 0
        ? <JobList jobs={here} label={`${label} in ${location}`} heading markers={markers} onOpenJobLink={onOpenJobLink} />
        : noHere && <p data-testid="universal-search-no-location-jobs" role="status" className="mt-4 text-g-meta text-g-ink-2">{noHere}</p>}
      {elsewhere.length > 0 ? <JobList jobs={elsewhere} label={`${label} in other locations`} heading markers={markers} onOpenJobLink={onOpenJobLink} /> : null}
    </>
  );
}
