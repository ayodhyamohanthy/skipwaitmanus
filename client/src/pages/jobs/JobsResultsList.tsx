import { GoalListRow } from "@/components/goal";
import type { JobsResultsJob } from "@shared/jobsResults";
import { JobsResultsDate, JobsResultsPresence, JobsResultsSalary } from "./JobsResultsFacts";
import { EMPLOYMENT_TYPE_LABELS, WORK_MODE_LABELS } from "./JobsResultsFilters";

export function JobsResultsList({ jobs, selectedId, onSelect }: { jobs: JobsResultsJob[]; selectedId: number | null; onSelect(id: number): void }) {
  return (
    <ul aria-label="Job results" className="min-w-0 divide-y divide-g-hairline [&_button]:min-h-16 [&_button]:min-w-0">
      {jobs.map(job => <GoalListRow key={job.id} density="queue" selected={selectedId === job.id} onSelect={() => onSelect(job.id)}
        title={<span id={`jobs-result-${job.id}`} className="block whitespace-normal [overflow-wrap:anywhere]">{job.title}</span>}
        meta={<span className="block whitespace-normal [overflow-wrap:anywhere]">{job.companyName} · {job.locations.length ? job.locations.join(" · ") : "Location not specified"}{job.workMode !== "unknown" ? ` · ${WORK_MODE_LABELS[job.workMode]}` : ""}{job.employmentType ? ` · ${EMPLOYMENT_TYPE_LABELS[job.employmentType]}` : ""}</span>}
        footer={<span className="flex flex-col items-start gap-1 whitespace-normal [overflow-wrap:anywhere]"><JobsResultsDate date={job.publishedAt} /><JobsResultsSalary salary={job.postedSalary} /><JobsResultsPresence presence={job.referrerPresence} companyName={job.companyName} /></span>}
      />)}
    </ul>
  );
}
