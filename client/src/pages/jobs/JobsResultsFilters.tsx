import { useEffect, useId, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { GoalButton, GoalNum, GoalSearchInput } from "@/components/goal";
import { jobsResultsQuerySchema, type JobsResultsFacets, type JobsResultsFilters as Filters } from "@shared/jobsResults";
import { LocationPicker } from "@/components/location/LocationPicker";
import { JOB_FUNCTIONS } from "@shared/jobFunctions";
import { JOB_LEVEL_LABELS } from "@shared/jobLevel";

export const WORK_MODE_LABELS = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote", unknown: "Work mode not specified" } as const;
const POSTED_LABELS = { day: "Past 1 day", week: "Past 7 days", month: "Past 30 days" } as const;
type Choices = Readonly<Record<string, string>>;

function FacetSelect({ label, value, choices, counts, onChange }: {
  label: string; value?: string; choices: Choices; counts?: Readonly<Partial<Record<string, number>>>; onChange(value: string): void;
}) {
  const id = useId();
  // Sparse server facets mean zero, not an unavailable option. Keep known choices
  // and the selected location so an empty result never hides its own reset path.
  const keys = Array.from(new Set([...Object.keys(choices), ...(value ? [value] : [])]));
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 flex min-h-5 items-center gap-2 text-g-meta text-g-ink-2">
        {label}{value && counts ? <span aria-hidden="true">(<GoalNum>{counts[value] ?? 0}</GoalNum>)</span> : null}
      </label>
      <select id={id} value={value ?? ""} onChange={event => onChange(event.target.value)} className="h-11 w-full min-w-0 max-w-full rounded-g-control border border-g-control-edge bg-g-surface px-2 text-g-meta text-g-ink max-gdesk:h-12">
        <option value="">Any {label.toLowerCase()}</option>
        {keys.map(key => <option key={key} value={key} className="font-g-mono">{choices[key] ?? key}{counts ? ` (${counts[key] ?? 0})` : ""}</option>)}
      </select>
    </div>
  );
}

export function JobsResultsFilters({ filters, facets, desktop, onChange, onPaste }: {
  filters: Filters; facets?: JobsResultsFacets; desktop: boolean; onChange(filters: Filters): void; onPaste(): void;
}) {
  const [query, setQuery] = useState(filters.q);
  const [open, setOpen] = useState(false);
  useEffect(() => { setQuery(filters.q); }, [filters.q]);
  const update = (key: "location" | "workMode" | "level" | "function" | "posted", value: string) => {
    // Native selects carry strings; the shared URL boundary validates/narrows every value.
    const parsed = jobsResultsQuerySchema.safeParse({ ...filters, [key]: value || undefined });
    if (parsed.success) {
      const { offset: _offset, ...next } = parsed.data;
      onChange(next);
    }
  };
  const activeCount = [filters.location, filters.workMode, filters.level, filters.function, filters.posted].filter(value => value !== undefined && value !== "").length;
  const reset = () => onChange({ q: filters.q, location: undefined });
  const countHelp = <p className="mt-2 text-g-meta text-g-ink-3">Counts show matches with the other filters applied. Date windows overlap.</p>;
  const fields = (
      <div role="group" aria-label="Filter jobs" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 gdesk:grid-cols-[repeat(5,minmax(0,1fr))]">
        <FacetSelect label="Date posted" value={filters.posted} choices={POSTED_LABELS} counts={facets?.posted} onChange={value => update("posted", value)} />
        <div className="min-w-0"><label className="mb-1 block min-h-5 text-g-meta text-g-ink-2" htmlFor="jobs-location-filter">Location</label>
          <LocationPicker id="jobs-location-filter" value={filters.location ?? ""} counts={facets?.locations} onChange={value => update("location", value)} />
          {filters.location && facets?.locations[filters.location] !== undefined ? <p className="mt-1 text-g-meta text-g-ink-2"><GoalNum>{facets.locations[filters.location]}</GoalNum> matches with other filters applied</p> : null}
        </div>
        <FacetSelect label="Work mode" value={filters.workMode} choices={WORK_MODE_LABELS} counts={facets?.workModes} onChange={value => update("workMode", value)} />
        <FacetSelect label="Level" value={filters.level === undefined ? undefined : String(filters.level)} choices={JOB_LEVEL_LABELS} counts={facets?.levels} onChange={value => update("level", value)} />
        <FacetSelect label="Job function" value={filters.function} choices={Object.fromEntries(JOB_FUNCTIONS.map(key => [key, key]))} counts={facets?.functions} onChange={value => update("function", value)} />
      </div>
  );
  return (
    <div className="mt-4 min-w-0 gdesk:mt-5">
      <form role="search" aria-label="Search jobs" className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2" onSubmit={event => { event.preventDefault(); onChange({ ...filters, q: query }); }}>
        <GoalSearchInput label="Search jobs" value={query} onChange={setQuery} placeholder="Role, company, or keyword" />
        <GoalButton type="submit" variant="outline" className="h-11" touch="large">Search</GoalButton>
      </form>
      {desktop ? <div className="mt-4">
        {fields}{countHelp}
        <div className="mt-1 flex flex-wrap gap-x-4">
          <GoalButton className="min-h-11" onClick={reset}>Reset filters</GoalButton>
          <GoalButton className="min-h-11" onClick={onPaste}>Paste a job link</GoalButton>
        </div>
      </div> : <Dialog.Root open={open} onOpenChange={setOpen}>
        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
          <Dialog.Trigger asChild><GoalButton variant="outline" touch="large">Filters{activeCount ? <GoalNum>{activeCount}</GoalNum> : null}</GoalButton></Dialog.Trigger>
          <GoalButton touch="large" onClick={onPaste}>Paste a job link</GoalButton>
        </div>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-g-scrim" />
          <Dialog.Content aria-modal="true" className="g-scope fixed inset-0 z-50 flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-g-surface font-g-sans text-g-ink motion-reduce:animate-none">
            <header className="shrink-0 border-b border-g-hairline px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))]">
              <Dialog.Title className="text-g-heading">Filter jobs</Dialog.Title>
              <Dialog.Description className="mt-1 text-g-meta text-g-ink-2">Changes update your results immediately.</Dialog.Description>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{fields}{countHelp}</div>
            <footer className="flex shrink-0 flex-wrap justify-between gap-2 border-t border-g-hairline px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <GoalButton touch="large" onClick={reset}>Reset filters</GoalButton>
              <Dialog.Close asChild><GoalButton variant="outline" touch="large">Close filters</GoalButton></Dialog.Close>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>}
    </div>
  );
}
