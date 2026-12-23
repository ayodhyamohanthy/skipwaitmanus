import { GoalButton, GoalJobTitleLink } from "@/components/goal";
import type { JobsResultsJob } from "@shared/jobsResults";
import { JobsResultsDate, JobsResultsPresence, JobsResultsSalary } from "./JobsResultsFacts";
import { EMPLOYMENT_TYPE_LABELS, WORK_MODE_LABELS } from "./JobsResultsFilters";
import { useWallJobMarkers } from "@/lib/wallJobMarkers";
import { useAfterFirstPaint } from "@/lib/useAfterFirstPaint";
import { WALL_JOB_MARKER_TEXT } from "@shared/wallJobMarker";

/**
 * Each result's title opens the original posting (D-562, owner, Dec 17 2026, issue 3031); the in-app detail
 * panel, with its summary, full description and the referral step, opens from the row's "Details" button.
 * Selected keeps the goal list row's 2px ink bar and selected surface (GoalListRow, spec §4.5).
 */
export function JobsResultsList({ jobs, selectedId, onSelect }: { jobs: JobsResultsJob[]; selectedId: number | null; onSelect(id: number): void }) {
  // WALL-job-marker (D-568): live verified-employee posts for the listed posting links, matched by link.
  // PERF-jobs-marker-after-paint (#5054): the sentence fills in after the first paint, so the read never
  // holds the row's first paint up for an enhancement.
  const markers = useWallJobMarkers(jobs.map(job => job.applyUrl), { enabled: useAfterFirstPaint() });
  return (
    <ul aria-label="Job results" className="min-w-0 divide-y divide-g-hairline">
      {jobs.map(job => {
        const selected = selectedId === job.id;
        return <li key={job.id} data-testid="goal-list-row" className={`relative flex min-h-16 w-full min-w-0 items-start gap-3 rounded-g-tile px-3 py-2.5${selected ? " bg-g-surface-selected" : ""}`}>
          {selected ? <span aria-hidden="true" className="absolute top-3 bottom-3 left-0 w-0.5 rounded-r-[2px] bg-g-ink" /> : null}
          <span className="min-w-0 flex-1">
            <span id={`jobs-result-${job.id}`} className="block whitespace-normal text-g-label text-g-ink [overflow-wrap:anywhere]"><GoalJobTitleLink title={job.title} companyName={job.companyName} applyUrl={job.applyUrl} /></span>
            <span className="block whitespace-normal text-g-meta text-g-ink-3 [overflow-wrap:anywhere]">{job.companyName} · {job.locations.length ? job.locations.join(" · ") : "Location not specified"}{job.workMode !== "unknown" ? ` · ${WORK_MODE_LABELS[job.workMode]}` : ""}{job.employmentType ? ` · ${EMPLOYMENT_TYPE_LABELS[job.employmentType]}` : ""}</span>
            <span className="mt-1 flex flex-col items-start gap-1 whitespace-normal text-g-meta text-g-ink-3 [overflow-wrap:anywhere]"><JobsResultsDate date={job.publishedAt} /><JobsResultsSalary salary={job.postedSalary} /><JobsResultsPresence presence={job.referrerPresence} companyName={job.companyName} /></span>
            {markers.has(job.applyUrl) ? <span data-testid="wall-job-marker" className="block whitespace-normal text-g-meta text-g-ink-2 [overflow-wrap:anywhere]">{WALL_JOB_MARKER_TEXT}</span> : null}
          </span>
          <GoalButton id={`jobs-result-details-${job.id}`} variant="ghost" size="sm" className="shrink-0 max-gdesk:min-h-11" aria-label={`Details for ${job.title}`} aria-current={selected ? "true" : undefined} onClick={() => onSelect(job.id)}>Details</GoalButton>
        </li>;
      })}
    </ul>
  );
}
