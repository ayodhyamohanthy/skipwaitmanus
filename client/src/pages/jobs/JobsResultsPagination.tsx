import { GoalButton } from "@/components/goal";
import { jobsResultsPageHref, type JobsResultsFilters, type JobsResultsPagination as Pagination } from "@shared/jobsResults";

/**
 * JOBS-numbered-pages (D-612): real links to numbered /jobs pages — first, the two pages either side of the
 * current one, an ellipsis and the last page, plus Previous and Next. Real anchors so a reload, a shared link,
 * a crawler or an agent without JavaScript reads the same page links; 44px targets on phones.
 */
export function JobsResultsPagination({ pagination, filters, selectedId, onGo, disabled = false, linkMode = "anchors" }: {
  pagination: Pagination;
  filters: JobsResultsFilters;
  selectedId: number | null;
  onGo(page: number): void;
  disabled?: boolean;
  /** "buttons" keeps the same pager on a client-rendered surface that has no numbered URL of its own. */
  linkMode?: "anchors" | "buttons";
}) {
  if (pagination.lastPage <= 1) return null;
  const link = (page: number, label: string, text: string, rel?: "prev" | "next", current = false) => {
    if (linkMode === "buttons") {
      return (
        <GoalButton
          key={`page-${page}`}
          variant={current ? "outline" : "ghost"}
          touch="large"
          className="min-w-11 px-2 font-g-mono"
          aria-label={label}
          aria-current={current ? "page" : undefined}
          disabledReason={disabled ? "Go online to change pages" : undefined}
          onClick={() => onGo(page)}
        >
          {text}
        </GoalButton>
      );
    }
    return (
      <GoalButton key={`page-${page}`} asChild variant={current ? "outline" : "ghost"} touch="large" className="min-w-11 px-2 font-g-mono">
        <a
          href={jobsResultsPageHref(filters, page, selectedId)}
          aria-label={label}
          aria-current={current ? "page" : undefined}
          aria-disabled={disabled ? "true" : undefined}
          rel={rel}
          onClick={event => {
            if (disabled) { event.preventDefault(); return; }
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
            event.preventDefault();
            onGo(page);
          }}
        >
          {text}
        </a>
      </GoalButton>
    );
  };
  return (
    <nav aria-label="Job results pages" className="mt-4 flex flex-wrap items-center gap-1">
      {pagination.previous !== null ? link(pagination.previous, "Previous page", "Previous", "prev") : null}
      {pagination.items.map(item => item.kind === "ellipsis"
        ? <span key={item.key} aria-hidden="true" className="inline-flex min-h-11 min-w-6 items-center justify-center text-g-meta text-g-ink-2">…</span>
        : link(item.page, `Page ${item.page}`, String(item.page), undefined, item.page === pagination.page))}
      {pagination.next !== null ? link(pagination.next, "Next page", "Next", "next") : null}
    </nav>
  );
}
