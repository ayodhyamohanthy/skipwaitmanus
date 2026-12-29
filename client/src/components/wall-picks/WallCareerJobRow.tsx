// WALL-refer-from-careers: one open catalog job row with the tick that creates
// or closes its D-022 wall post. Goal tokens only; the native checkbox is the
// tick, named "Refer for <role>", never a primary black commit.
import { useId } from "react";
import type { WallCareersJob } from "@shared/wallCareersPicks";

const WORK_MODE_LABEL: Readonly<Record<WallCareersJob["workMode"], string | null>> = {
  onsite: "On-site",
  hybrid: "Hybrid",
  remote: "Remote",
  unknown: null,
};

function formatPostExpiry(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function WallCareerJobRow({
  job,
  disabled,
  busy,
  disabledReason,
  onToggle,
}: {
  job: WallCareersJob;
  disabled: boolean;
  busy: boolean;
  disabledReason?: string;
  onToggle(job: WallCareersJob, next: boolean): void;
}) {
  const inputId = useId();
  const locationLine = [job.rawLocation || job.locations.join(", "), WORK_MODE_LABEL[job.workMode], job.department].filter(Boolean).join(" · ");
  return (
    <li data-testid={`wall-job-${job.id}`} aria-busy={busy ? "true" : undefined} className="rounded-g-tile border border-g-hairline p-4">
      <div className="flex items-start gap-3">
        <input
          id={inputId}
          type="checkbox"
          className="mt-0.5 size-5 shrink-0 accent-g-ink"
          checked={job.picked}
          disabled={disabled}
          aria-label={`Refer for ${job.title}`}
          aria-describedby={disabledReason ? `${inputId}-reason` : undefined}
          onChange={event => onToggle(job, event.target.checked)}
        />
        <div className="min-w-0 flex-1">
          <label htmlFor={inputId} className="block cursor-pointer text-g-label font-semibold text-g-ink max-gdesk:flex max-gdesk:min-h-11 max-gdesk:items-center">
            {job.title}
          </label>
          {locationLine ? <p className="mt-1 text-g-meta text-g-ink-3">{locationLine}</p> : null}
          {job.snippet ? <p className="mt-1 line-clamp-2 text-g-meta text-g-ink-2">{job.snippet}</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-g-meta">
            <a href={job.applyUrl} target="_blank" rel="noreferrer" className="g-hit font-medium text-g-ink underline underline-offset-2">
              View job posting
            </a>
            {job.picked && job.postExpiresAt ? <span className="text-g-ink-3">On the wall until {formatPostExpiry(job.postExpiresAt)}</span> : null}
            {busy ? <span role="status" className="text-g-ink-3">Saving…</span> : null}
          </div>
        </div>
      </div>
      {disabledReason ? <p id={`${inputId}-reason`} className="mt-2 text-g-meta text-g-ink-3">{disabledReason}</p> : null}
    </li>
  );
}
