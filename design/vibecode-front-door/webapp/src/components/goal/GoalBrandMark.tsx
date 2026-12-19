import { copy } from "@/lib/copy";
import { cn } from "@/lib/utils";

/**
 * The SkipWait lockup: the three rising figures and the wordmark, as one image.
 * It is sized by width and may shrink, so a narrow phone header never overflows.
 */
export function GoalBrandMark({ className }: { className?: string }) {
  return <img src="/brand/lockup.svg" alt={copy.brand.name} width={712} height={112} className={cn("block h-auto w-36 min-w-0 shrink gdesk:w-48", className)} />;
}
