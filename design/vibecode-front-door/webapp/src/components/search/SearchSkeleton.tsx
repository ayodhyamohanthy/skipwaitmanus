import { useEffect, useState } from "react";
import { copy } from "@/lib/copy";

const ROWS = ["w-3/5", "w-2/5", "w-1/2", "w-2/3", "w-2/5"] as const;
const SLOW_AFTER_MS = 4_000;

/**
 * Loading shows as still rows where the answers will be. Skeletons do not
 * pulse. If the answer is slow, the page says so rather than sitting silent.
 */
export function SearchSkeleton() {
  const [slow, setSlow] = useState<boolean>(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div role="status" aria-busy="true" data-testid="search-loading">
      <span className="sr-only">{copy.search.loading}</span>
      {slow ? (
        <p className="animate-g-fade-in pb-3 text-g-meta font-normal text-g-ink-2" data-testid="search-slow">
          {copy.search.slow}
        </p>
      ) : null}
      <ul aria-hidden="true" className="divide-y divide-g-hairline border-y border-g-hairline">
        {ROWS.map((width, index) => (
          <li key={index} className="flex items-center gap-3.5 py-4">
            <span className="g-skeleton size-11 shrink-0 rounded-g-tile" />
            <span className="grid flex-1 gap-2.5">
              <span className={`g-skeleton h-4 ${width}`} />
              <span className="g-skeleton h-3 w-1/3" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
