// WALL-front (D-568 (3)(d)): company, role and location filters on the public wall.
// Goal primitives and goal tokens only; live filtering updates the shareable URL.
import { GoalButton, GoalField, GoalTextInput } from "@/components/goal";
import { wallFiltersActive, type WallFilters } from "./wallFront";

export function WallFilterBar({ filters, onChange, onClear, companyOptions, shownCount, totalCount }: {
  filters: WallFilters;
  onChange(patch: Partial<WallFilters>): void;
  onClear(): void;
  companyOptions: readonly string[];
  shownCount: number;
  totalCount: number;
}) {
  const active = wallFiltersActive(filters);
  return (
    <form role="search" aria-label="Filter referrals offered" onSubmit={event => event.preventDefault()} className="mt-6">
      <div className="grid gap-3 gdesk:grid-cols-3">
        <GoalField label="Company" htmlFor="wall-filter-company">
          <GoalTextInput
            id="wall-filter-company"
            list="wall-filter-company-options"
            value={filters.company}
            onChange={event => onChange({ company: event.target.value })}
            placeholder="Company name or domain"
            autoComplete="off"
          />
          <datalist id="wall-filter-company-options">
            {companyOptions.map(option => <option key={option} value={option} />)}
          </datalist>
        </GoalField>
        <GoalField label="Role" htmlFor="wall-filter-role">
          <GoalTextInput
            id="wall-filter-role"
            value={filters.role}
            onChange={event => onChange({ role: event.target.value })}
            placeholder="Role title"
            autoComplete="off"
          />
        </GoalField>
        <GoalField label="Location" htmlFor="wall-filter-location">
          <GoalTextInput
            id="wall-filter-location"
            value={filters.location}
            onChange={event => onChange({ location: event.target.value })}
            placeholder="City, country or Remote"
            autoComplete="off"
          />
        </GoalField>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">
        <p role="status" aria-live="polite" data-testid="wall-filter-count">
          {active ? `Showing ${shownCount} of ${totalCount}` : `${totalCount} listed`}
        </p>
        {active ? <GoalButton variant="ghost" size="xs" onClick={onClear}>Clear filters</GoalButton> : null}
      </div>
    </form>
  );
}
