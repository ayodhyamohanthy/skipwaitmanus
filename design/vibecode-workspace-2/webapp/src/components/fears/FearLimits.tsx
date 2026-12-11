import { copy } from "@/lib/copy";

/**
 * What nobody here can promise, struck through. A page that lists its own
 * limits is the one a sceptic can believe about everything else.
 */
export function FearLimits({ limits }: { limits: readonly string[] }) {
  return (
    <div className="mt-12 border-t border-g-hairline pt-6 glap:mt-16" data-testid="fear-limits">
      <h3 className="text-g-meta font-normal text-g-ink-3">{copy.fears.limitsLabel}</h3>
      <ul className="mt-3 flex flex-col gap-x-10 gap-y-2 gdesk:flex-row gdesk:flex-wrap">
        {limits.map((limit) => (
          <li key={limit} className="text-sw-step text-g-ink-3 line-through decoration-g-ink">
            {limit}
          </li>
        ))}
      </ul>
    </div>
  );
}
