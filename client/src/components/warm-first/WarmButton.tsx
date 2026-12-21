// WARM-first-routing (D-553): a small goal-token button for the warm-first block. It keeps the goal
// contract (never the native disabled attribute; aria-disabled plus a described reason) without
// importing the goal primitive layer, so the goal boundary stays unchanged.
import { useId, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function WarmButton({
  variant = "ghost", busy = false, busyLabel, disabledReason, onClick, className, children, ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & {
  variant?: "outline" | "ghost";
  busy?: boolean;
  busyLabel?: string;
  disabledReason?: string;
}) {
  const reasonId = useId();
  const inert = busy || disabledReason !== undefined;
  return (
    <>
      <button
        type="button"
        aria-disabled={inert ? "true" : undefined}
        aria-busy={busy ? "true" : undefined}
        aria-describedby={disabledReason !== undefined ? reasonId : undefined}
        onClick={inert ? event => { event.preventDefault(); event.stopPropagation(); } : onClick}
        className={cn(
          "inline-flex h-9 items-center justify-center gap-2 rounded-g-control border border-transparent px-3 text-g-label whitespace-nowrap transition-colors duration-(--g-dur-hover) ease-g-out select-none max-gdesk:h-11",
          variant === "ghost" && !inert && "text-g-ink hover:bg-g-surface-hover",
          variant === "outline" && !inert && "border-g-ink text-g-ink",
          inert && "cursor-not-allowed border-g-control-edge bg-transparent text-g-ink-3",
          className,
        )}
        {...rest}
      >
        {busy && busyLabel ? busyLabel : children}
      </button>
      {disabledReason !== undefined ? <span id={reasonId} className="sr-only">{disabledReason}</span> : null}
    </>
  );
}
