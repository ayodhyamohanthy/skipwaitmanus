import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { GoalButton, GoalNum, GoalSearchInput, GoalTextInput } from "@/components/goal";
import {
  JOBS_RESULTS_MAX_COMPANIES,
  jobsResultsQuerySchema,
  type JobsResultsCompanyFacet,
  type JobsResultsFacets,
  type JobsResultsFilters as Filters,
} from "@shared/jobsResults";
import { LocationPicker } from "@/components/location/LocationPicker";
import { JOB_FUNCTIONS } from "@shared/jobFunctions";
import { JOB_LEVEL_LABELS } from "@shared/jobLevel";

// PERF-jobs-filters-sheet: the mobile sheet's Radix dialog is its own module, imported when the
// Filters button is tapped, so the catalogue's first-load graph no longer carries Radix.
const JobsFiltersSheet = lazy(() => import("./JobsFiltersSheet").then(module => ({ default: module.JobsFiltersSheet })));

/** The tap's immediate answer while the sheet module loads; no dialog role, so focus stays on the button. */
function FiltersSheetLoading() {
  return (
    <div aria-busy="true" className="g-scope fixed inset-0 z-50 flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-g-surface font-g-sans text-g-ink">
      <header className="shrink-0 border-b border-g-hairline px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <p className="text-g-heading">Filter jobs</p>
        <p className="mt-1 text-g-meta text-g-ink-2">Loading filters…</p>
      </header>
    </div>
  );
}

export const WORK_MODE_LABELS = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote", unknown: "Work mode not specified" } as const;
export const EMPLOYMENT_TYPE_LABELS = { full_time: "Full-time", part_time: "Part-time", contract: "Contract", temporary: "Temporary", internship: "Internship" } as const;
const POSTED_LABELS = { day: "Past 1 day", week: "Past 7 days", month: "Past 30 days" } as const;
const SORT_LABELS = { newest: "Newest", relevant: "Most relevant" } as const;
type Choices = Readonly<Record<string, string>>;

function FacetSelect({ label, value, choices, counts, includeAny = true, onChange }: {
  label: string; value?: string; choices: Choices; counts?: Readonly<Partial<Record<string, number>>>; includeAny?: boolean; onChange(value: string): void;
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
      <select id={id} value={value ?? (includeAny ? "" : keys[0] ?? "")} onChange={event => onChange(event.target.value)} className="h-11 w-full min-w-0 max-w-full rounded-g-control border border-g-control-edge bg-g-surface px-2 text-g-meta text-g-ink max-gdesk:h-12">
        {includeAny ? <option value="">Any {label.toLowerCase()}</option> : null}
        {keys.map(key => <option key={key} value={key} className="font-g-mono">{choices[key] ?? key}{counts ? ` (${counts[key] ?? 0})` : ""}</option>)}
      </select>
    </div>
  );
}

function CheckboxFilter({ label, checked, count, onChange }: {
  label: string; checked: boolean; count?: number; onChange(next: boolean): void;
}) {
  // A boolean facet (JOBS-filters-more): its disjunctive count is shown next to the label, never hidden.
  return (
    <div className="min-w-0 gdesk:pt-6">
      <label className="flex h-11 min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-g-control border border-g-control-edge bg-g-surface px-2 text-g-meta text-g-ink max-gdesk:h-12">
        <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} className="size-4 shrink-0 accent-g-ink" />
        <span className="truncate">{label}</span>
        {count !== undefined ? <span aria-hidden="true" className="ml-auto shrink-0 font-g-mono text-g-ink-2">(<GoalNum>{count}</GoalNum>)</span> : null}
      </label>
    </div>
  );
}

function CompanyMultiSelect({ selected, companies, onChange }: {
  selected: readonly string[];
  companies?: readonly JobsResultsCompanyFacet[];
  onChange(next: string[]): void;
}) {
  const [open, setOpen] = useState(false);
  const [filterText, setFilterText] = useState("");
  const buttonId = useId();
  const panelId = `${buttonId}-panel`;
  const searchId = `${buttonId}-search`;

  const allOptions = useMemo(() => {
    const bySlug = new Map<string, JobsResultsCompanyFacet>();
    for (const item of companies ?? []) bySlug.set(item.slug, item);
    for (const slug of selected) {
      if (!bySlug.has(slug)) bySlug.set(slug, { slug, name: slug, count: 0 });
    }
    return Array.from(bySlug.values());
  }, [companies, selected]);

  const visibleOptions = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return allOptions;
    return allOptions.filter(item => item.name.toLowerCase().includes(q) || item.slug.toLowerCase().includes(q));
  }, [allOptions, filterText]);

  const summary = selected.length === 0
    ? "Any company"
    : selected.length === 1
      ? (allOptions.find(item => item.slug === selected[0])?.name ?? selected[0]!)
      : `${selected.length} companies`;

  const toggle = (slug: string) => {
    if (selected.includes(slug)) {
      onChange(selected.filter(item => item !== slug));
    } else if (selected.length < JOBS_RESULTS_MAX_COMPANIES) {
      onChange([...selected, slug]);
    }
  };

  return (
    <div
      className="relative min-w-0"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          document.getElementById(buttonId)?.focus();
        }
      }}
    >
      <span className="mb-1 flex min-h-5 items-center gap-2 text-g-meta text-g-ink-2">
        Company{selected.length > 0 ? <span aria-hidden="true">(<GoalNum>{selected.length}</GoalNum>)</span> : null}
      </span>
      <button
        id={buttonId}
        type="button"
        aria-label={`Company: ${summary}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(current => !current)}
        className="flex h-11 w-full min-w-0 max-w-full items-center justify-between rounded-g-control border border-g-control-edge bg-g-surface px-2 text-left text-g-meta text-g-ink max-gdesk:h-12"
      >
        <span className="truncate">{summary}</span>
        <span aria-hidden="true" className="ml-1 shrink-0 text-g-ink-3">▾</span>
      </button>
      {open ? (
        <div
          id={panelId}
          role="group"
          aria-label="Company options"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 min-w-56 overflow-y-auto overscroll-contain rounded-g-popover border border-g-control-edge bg-g-surface p-2 text-g-meta text-g-ink"
        >
          {allOptions.length > 5 ? (
            <div className="mb-2">
              <GoalTextInput
                id={searchId}
                aria-label="Filter companies"
                placeholder="Filter companies"
                value={filterText}
                onChange={event => setFilterText(event.target.value)}
                className="h-9 min-w-0"
              />
            </div>
          ) : null}
          {visibleOptions.length === 0 ? (
            <p className="px-2 py-2 text-g-ink-2">No matching companies.</p>
          ) : (
            <ul className="space-y-1">
              {visibleOptions.map(option => {
                const checked = selected.includes(option.slug);
                return (
                  <li key={option.slug}>
                    <label
                      className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-g-control px-2 py-1.5 hover:bg-g-surface-hover"
                      // JOBS-company-filter-row-click (D-914): pressing the row text would blur the
                      // focused control to the body and close the panel before the label click toggles
                      // the checkbox; keep focus where it is so the click selects the company. The
                      // checkbox itself keeps its native focus and keyboard behavior.
                      onMouseDown={event => { if (!(event.target instanceof HTMLInputElement)) event.preventDefault(); }}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label={`${option.name} (${option.count})`}
                          checked={checked}
                          onChange={() => toggle(option.slug)}
                          className="size-4 shrink-0 accent-g-ink"
                        />
                        <span aria-hidden="true" className="truncate">{option.name}</span>
                      </span>
                      <span aria-hidden="true" className="shrink-0 font-g-mono text-g-ink-2">(<GoalNum>{option.count}</GoalNum>)</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {selected.length > 0 ? (
            <div className="mt-2 border-t border-g-hairline pt-2">
              <GoalButton
                type="button"
                size="sm"
                variant="ghost"
                // Clear removes the only selected companies, so the button itself unmounts; keep
                // focus on the Company button so Escape and keyboard navigation still work.
                onClick={() => { onChange([]); document.getElementById(buttonId)?.focus(); }}
              >
                Clear companies
              </GoalButton>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function JobsResultsFilters({ filters, facets, desktop, onChange, onPaste }: {
  filters: Filters; facets?: JobsResultsFacets; desktop: boolean; onChange(filters: Filters): void; onPaste(): void;
}) {
  const [query, setQuery] = useState(filters.q);
  const [open, setOpen] = useState(false);
  const filtersButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { setQuery(filters.q); }, [filters.q]);
  const update = (key: "location" | "workMode" | "level" | "function" | "posted" | "employmentType" | "industry" | "sort", value: string) => {
    // Native selects carry strings; the shared URL boundary validates/narrows every value.
    const nextValue = key === "sort" && value === "newest" ? undefined : value || undefined;
    // D-1029: choosing or clearing the Location filter drops a ranked loc — one place meaning at a time.
    const base = key === "location" && filters.loc !== undefined
      ? (() => { const { loc: _loc, ...rest } = filters; return rest; })()
      : filters;
    const parsed = jobsResultsQuerySchema.safeParse({ ...base, [key]: nextValue });
    if (parsed.success) {
      const { offset: _offset, ...next } = parsed.data;
      onChange(next);
    }
  };
  const updateToggle = (key: "postedSalary" | "referrer", value: string) => {
    const parsed = jobsResultsQuerySchema.safeParse({ ...filters, [key]: value || undefined });
    if (parsed.success) {
      const { offset: _offset, ...next } = parsed.data;
      onChange(next);
    }
  };
  const updateCompanies = (slugs: string[]) => {
    const parsed = jobsResultsQuerySchema.safeParse({ ...filters, company: slugs.length > 0 ? slugs : undefined });
    if (parsed.success) {
      const { offset: _offset, ...next } = parsed.data;
      onChange(next);
    }
  };
  const industryChoices = Object.fromEntries(Object.keys(facets?.industries ?? {}).map(key => [key, key]));
  const activeCount = [
    filters.location,
    filters.company?.length ? "company" : undefined,
    filters.workMode,
    filters.level,
    filters.function,
    filters.posted,
    filters.employmentType,
    filters.industry,
    filters.postedSalary,
    filters.referrer,
    filters.sort && filters.sort !== "newest" ? filters.sort : undefined,
  ].filter(value => value !== undefined && value !== "").length;
  const reset = () => onChange({ q: filters.q, location: undefined, industry: undefined });
  const countHelp = <p className="mt-2 text-g-meta text-g-ink-3">Counts show matches with the other filters applied. Date windows overlap. Posted salary is shown only where the posting states it; it is never estimated.</p>;
  const fields = (
      <div role="group" aria-label="Filter jobs" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 gdesk:grid-cols-[repeat(4,minmax(0,1fr))]">
        <FacetSelect label="Date posted" value={filters.posted} choices={POSTED_LABELS} counts={facets?.posted} onChange={value => update("posted", value)} />
        <div className="min-w-0"><label className="mb-1 block min-h-5 text-g-meta text-g-ink-2" htmlFor="jobs-location-filter">Location</label>
          <LocationPicker id="jobs-location-filter" value={filters.location ?? ""} counts={facets?.locations} onChange={value => update("location", value)} />
          {filters.location && facets?.locations[filters.location] !== undefined ? <p className="mt-1 text-g-meta text-g-ink-2"><GoalNum>{facets.locations[filters.location]}</GoalNum> matches with other filters applied</p> : null}
        </div>
        <CompanyMultiSelect selected={filters.company ?? []} companies={facets?.companies} onChange={updateCompanies} />
        <FacetSelect label="Work mode" value={filters.workMode} choices={WORK_MODE_LABELS} counts={facets?.workModes} onChange={value => update("workMode", value)} />
        <FacetSelect label="Employment type" value={filters.employmentType} choices={EMPLOYMENT_TYPE_LABELS} counts={facets?.employmentTypes} onChange={value => update("employmentType", value)} />
        <FacetSelect label="Level" value={filters.level === undefined ? undefined : String(filters.level)} choices={JOB_LEVEL_LABELS} counts={facets?.levels} onChange={value => update("level", value)} />
        <FacetSelect label="Job function" value={filters.function} choices={Object.fromEntries(JOB_FUNCTIONS.map(key => [key, key]))} counts={facets?.functions} onChange={value => update("function", value)} />
        <FacetSelect label="Industry" value={filters.industry} choices={industryChoices} counts={facets?.industries} onChange={value => update("industry", value)} />
        <CheckboxFilter label="Posted salary" checked={Boolean(filters.postedSalary)} count={facets?.postedSalary?.posted} onChange={on => updateToggle("postedSalary", on ? "posted" : "")} />
        <CheckboxFilter label="Has a verified referrer" checked={Boolean(filters.referrer)} count={facets?.referrer?.verified} onChange={on => updateToggle("referrer", on ? "verified" : "")} />
        <FacetSelect label="Sort" value={filters.sort ?? "newest"} choices={SORT_LABELS} includeAny={false} onChange={value => update("sort", value)} />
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
      </div> : <>
        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
          <GoalButton ref={filtersButton} variant="outline" touch="large" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>Filters{activeCount ? <GoalNum>{activeCount}</GoalNum> : null}</GoalButton>
          <GoalButton touch="large" onClick={onPaste}>Paste a job link</GoalButton>
        </div>
        {open ? <Suspense fallback={<FiltersSheetLoading />}>
          <JobsFiltersSheet
            open
            onOpenChange={setOpen}
            returnFocusTo={filtersButton}
            title="Filter jobs"
            description="Changes update your results immediately."
            footer={<GoalButton touch="large" onClick={reset}>Reset filters</GoalButton>}
          >
            {fields}{countHelp}
          </JobsFiltersSheet>
        </Suspense> : null}
      </>}
    </div>
  );
}
