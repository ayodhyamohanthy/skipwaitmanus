import { copy } from "@/lib/copy";
import { cn } from "@/lib/utils";

/** The plain BETA tag: letterspaced text beside the thing that is in beta, never a filled pill. */
export function BetaTag({ className }: { className?: string }) {
  return (
    <span data-testid="beta-tag" className={cn("text-sw-tag text-g-ink-3", className)}>
      {copy.brand.beta}
    </span>
  );
}
