// FIRSTVISIT-company-cls (docs/plans/FIRSTVISIT-fixes.md §2.19): a company page reserves the
// same space its loaded content uses while it waits, so the phone page does not jump:
// the back link, the company mark (logo tile), the header (functions line + title), the
// next-step block, the optional facts line and the job list rows.
const BAR = "rounded bg-g-surface-hover";

/** The inner page skeleton, shared by the pre-SEO loading door and the directory SEO wait. */
export function CompanyPageSkeleton({ rows = 4 }: { rows?: number } = {}) {
  return (
    <div data-skipwait-screen="explore-company-loading" className="max-w-[960px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-4 max-gdesk:pb-6" aria-busy="true">
      <span role="status" className="sr-only">Loading company</span>
      <span aria-hidden="true" data-testid="company-loading-back" className={`block h-11 w-28 ${BAR}`} />
      <div className="mt-4 flex items-center gap-3">
        <span aria-hidden="true" data-testid="company-loading-logo" className={`size-12 shrink-0 rounded-g-tile ${BAR}`} />
        <div className="grid w-full min-w-0 gap-2">
          <span aria-hidden="true" className={`block h-5 w-24 ${BAR}`} />
          <span aria-hidden="true" data-testid="company-loading-header" className={`block h-9 w-3/4 ${BAR}`} />
        </div>
      </div>
      <div data-testid="company-loading-next-step" className="mt-6 border border-g-hairline p-4 gdesk:p-5">
        <span aria-hidden="true" className={`block h-7 w-40 ${BAR}`} />
        <span aria-hidden="true" className={`mt-2 block h-5 w-2/3 ${BAR}`} />
        <span aria-hidden="true" className={`mt-4 block h-12 w-full rounded-g-control ${BAR} gdesk:w-[280px]`} />
        <span aria-hidden="true" className={`mt-3 block h-5 w-3/4 ${BAR}`} />
      </div>
      <div data-testid="company-loading-facts" className="mt-6 grid gap-2">
        <span aria-hidden="true" className={`block h-5 w-1/2 ${BAR}`} />
      </div>
      <div data-testid="company-loading-jobs" className="mt-6 border-t border-g-hairline pt-4">
        <span aria-hidden="true" className={`block h-7 w-44 ${BAR}`} />
        <div data-testid="goal-skeleton-rows" aria-busy="true" className="mt-4 grid gap-2 px-0">
          <span className="sr-only">Loading</span>
          {Array.from({ length: rows }, (_, index) => (
            <span key={index} aria-hidden="true" className={`block h-[52px] ${BAR}`} />
          ))}
        </div>
      </div>
    </div>
  );
}
