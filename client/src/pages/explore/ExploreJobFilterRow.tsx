// EXPLORE-filters: the filter row under the /explore search bar.
//
// Four filters a job seeker expects, all from fields the job records already carry, all applied by
// the /jobs results aggregate when the search commits. No counts here on purpose: /explore has no
// aggregate of its own before a search, and asking for facets would add the round trip the
// combined-aggregates work just removed. The counts appear on /jobs, from the one request that
// already returns them.
//
// Salary is a yes/no, never a band: a posting that states no salary is absent from this filter, and
// nothing here estimates one.
//
// Three differences from the /jobs panel are deliberate and should not be "fixed" into it:
// - No facet counts beside the options. /explore has no results aggregate before a search, and asking
//   for facets here would add the round trip the combined-aggregates work just removed. The counts
//   appear on /jobs, from the one request that already returns them.
// - "Clear job filters" clears only this row. The page's Location field is visible state with its own
//   clear, so a button that silently emptied it would be clearing something the person can see and
//   did not point at. The button says "job filters" for that reason, not just a count.
// - sr-only labels inside a compact strip rather than visible labels above each control: this is a
//   row under a search box, not a panel. Every control still has an accessible name.
//
// Labels match the /jobs panel word for word (Level, Work mode, Posted salary, Date posted,
// Employment type) and the Any option follows the label. Two surfaces for one field must not disagree
// about what it is called, or a person who filters here and lands there has to work out that
// "Seniority" and "Level" are the same control.
import { JOB_LEVEL_LABELS } from "@shared/jobLevel";
import {
  activeExploreFilterCount, setExploreJobFilter, type ExploreJobFilterKey, type ExploreJobFilters,
} from "./exploreJobFilters";

const LEVEL_KEYS = Object.keys(JOB_LEVEL_LABELS).map(Number).sort((left, right) => left - right);
const POSTED_LABELS = { day: "Past 1 day", week: "Past 7 days", month: "Past 30 days" } as const;
const WORK_MODE_LABELS = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote", unknown: "Work mode not specified" } as const;
const EMPLOYMENT_TYPE_LABELS = { full_time: "Full-time", part_time: "Part-time", contract: "Contract", temporary: "Temporary", internship: "Internship" } as const;

function FilterSelect({ label, value, choices, onChange }: {
  label: string;
  value: string | undefined;
  choices: Readonly<Record<string, string>>;
  onChange(value: string): void;
}) {
  return (
    <label className="min-w-0 text-g-meta text-g-ink-2">
      <span className="sr-only">{label}</span>
      <select
        aria-label={label}
        value={value ?? ""}
        onChange={event => onChange(event.target.value)}
        className="h-11 w-full min-w-0 rounded-g-control border border-g-control-edge bg-g-surface px-2 text-g-meta text-g-ink"
      >
        <option value="">Any {label.toLowerCase()}</option>
        {Object.entries(choices).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </label>
  );
}

export function ExploreJobFilterRow({ value, onChange }: {
  value: ExploreJobFilters;
  onChange(next: ExploreJobFilters): void;
}) {
  const set = (key: ExploreJobFilterKey) => (raw: string) => onChange(setExploreJobFilter(value, key, raw));
  const active = activeExploreFilterCount(value);
  return (
    <div role="group" aria-label="Filter jobs" className="mt-3 grid min-w-0 grid-cols-2 gap-2 @3xl:grid-cols-4">
      <FilterSelect label="Level" value={value.level === undefined ? undefined : String(value.level)} choices={Object.fromEntries(LEVEL_KEYS.map(key => [String(key), JOB_LEVEL_LABELS[key as keyof typeof JOB_LEVEL_LABELS]]))} onChange={set("level")} />
      <FilterSelect label="Date posted" value={value.posted} choices={POSTED_LABELS} onChange={set("posted")} />
      <FilterSelect label="Work mode" value={value.workMode} choices={WORK_MODE_LABELS} onChange={set("workMode")} />
      <FilterSelect label="Employment type" value={value.employmentType} choices={EMPLOYMENT_TYPE_LABELS} onChange={set("employmentType")} />
      <label className="flex h-11 min-w-0 cursor-pointer items-center gap-2 rounded-g-control border border-g-control-edge bg-g-surface px-2 text-g-meta text-g-ink">
        <input
          type="checkbox"
          checked={value.postedSalary !== undefined}
          onChange={event => onChange(setExploreJobFilter(value, "postedSalary", event.target.checked))}
          className="size-4 shrink-0 accent-g-ink"
        />
        <span className="truncate">Posted salary</span>
      </label>
      {active > 0 ? (
        <button type="button" onClick={() => onChange({})} className="col-span-2 min-h-11 text-left text-g-meta text-g-ink-2 underline underline-offset-2 @3xl:col-span-4">
          Clear job filters ({active})
        </button>
      ) : null}
    </div>
  );
}
