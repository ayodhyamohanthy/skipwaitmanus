import { cn } from "@/lib/utils";

/**
 * A person, drawn the way the SkipWait mark draws its three figures: a head
 * and a pair of shoulders. `you` is ink; anyone else is the quieter grey.
 */
export type PersonTone = "you" | "other" | "inverse";

const TONES: Record<PersonTone, string> = {
  you: "text-g-ink",
  other: "text-g-control-edge",
  inverse: "text-g-ink-inverse",
};

export function Person({ tone = "other", className }: { tone?: PersonTone; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 40" className={cn("h-10 w-8 shrink-0", TONES[tone], className)} fill="currentColor">
      <circle cx="16" cy="9" r="8.5" />
      <path d="M0 40A16 19.5 0 0 1 32 40Z" />
    </svg>
  );
}
