import { cn } from "@/lib/utils";

/**
 * Status is a dot plus text in one hue, never a fill or a badge (DESIGN.md
 * rule 5). `quiet` is for something not started; `ink` for something ready.
 * `as="span"` is for a status that sits inside a button or a line of text.
 */
export type GoalStatusTone = "quiet" | "ink" | "pending" | "done" | "ended";

const TONES: Record<GoalStatusTone, string> = {
  quiet: "text-g-ink-3",
  ink: "text-g-ink",
  pending: "text-g-amber",
  done: "text-g-emerald",
  ended: "text-g-crimson",
};

export function GoalStatus({ tone, label, className, as: Tag = "p" }: { tone: GoalStatusTone; label: string; className?: string; as?: "p" | "span" }) {
  return (
    <Tag data-testid="goal-status" className={cn("inline-flex items-center gap-2 text-g-meta", TONES[tone], className)}>
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-current" />
      {label}
    </Tag>
  );
}
