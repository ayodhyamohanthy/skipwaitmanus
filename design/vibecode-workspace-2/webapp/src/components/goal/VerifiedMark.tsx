import { BadgeCheck } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The verified mark, and the one word that may sit with it. This is the only
 * place trust blue appears anywhere in the goal UI.
 */
export function VerifiedMark({ label, className, iconClassName }: { label?: string; className?: string; iconClassName?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-g-meta text-g-trust", className)}>
      <BadgeCheck aria-hidden="true" className={cn("size-4 shrink-0", iconClassName)} />
      {label ? <span>{label}</span> : null}
    </span>
  );
}
