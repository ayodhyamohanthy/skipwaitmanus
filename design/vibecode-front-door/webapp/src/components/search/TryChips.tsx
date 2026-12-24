import { Button } from "@/components/ui/button";
import { copy } from "@/lib/copy";

/** A few searches to start from. Each is only a query: what comes back is whatever the live search holds. */
export function TryChips({ onPick }: { onPick: (query: string) => void }) {
  return (
    <div role="group" aria-label={copy.search.tryLabel} className="flex flex-wrap items-center gap-2" data-testid="try-chips">
      {copy.search.tries.map((query) => (
        <Button key={query} type="button" variant="chip" size="sm" onClick={() => onPick(query)}>
          {query}
        </Button>
      ))}
    </div>
  );
}
