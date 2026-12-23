// GoalListRow (spec §4.5): one row for company / queue / ask lists. Selected
// is a 2px ink bar inside the left edge — the only stripe in the system
// (BRIEF.md §185). Hover is instant; no filled badges, no row actions.
import type { ReactNode } from "react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { GoalNum } from "./GoalNum";

export type GoalListRowProps = {
  id?: string;
  href?: string;
  onSelect?(): void;
  selected?: boolean;
  selectable?: boolean;
  density: "company" | "queue" | "ask";
  leading?: ReactNode;
  title: ReactNode;
  trailing?: ReactNode;
  meta?: ReactNode;
  metaTrailing?: ReactNode;
  footer?: ReactNode;
};

export function GoalListRow({ id, href, onSelect, selected = false, selectable = true, density, leading, title, trailing, meta, metaTrailing, footer }: GoalListRowProps) {
  const interactive = selectable && (href !== undefined || onSelect !== undefined);
  const body = (
    <>
      {selected && selectable ? (
        <span aria-hidden="true" className="absolute top-3 bottom-3 left-0 w-0.5 rounded-r-[2px] bg-g-ink" />
      ) : null}
      {leading}
      <span className="min-w-0">
        <span className="block truncate text-g-label text-g-ink">{title}</span>
        {meta ? <span className="block truncate text-g-meta text-g-ink-3">{meta}</span> : null}
        {footer ? <span className="mt-1 block text-g-meta text-g-ink-3">{footer}</span> : null}
      </span>
      {(trailing || metaTrailing) ? (
        <span className="ml-auto flex items-center gap-3 text-g-meta text-g-ink-3">
          {trailing}
          {metaTrailing}
        </span>
      ) : null}
    </>
  );
  const className = cn(
    "relative flex w-full items-center gap-3 rounded-g-tile px-3 text-left",
    density === "company" && "h-[52px]",
    density === "queue" && "min-h-16 py-2.5",
    density === "ask" && "min-h-[72px] py-3",
    interactive && "hover:bg-g-surface-hover",
    selected && selectable && "bg-g-surface-selected",
  );
  return (
    <li id={id} data-testid="goal-list-row">
      {href !== undefined ? (
        <Link href={href} aria-current={selected && selectable ? "true" : undefined} onClick={onSelect ? event => { event.preventDefault(); onSelect(); } : undefined} className={className}>{body}</Link>
      ) : (
        <button type="button" aria-current={selected && selectable ? "true" : undefined} onClick={onSelect} className={className}>{body}</button>
      )}
    </li>
  );
}

/**
 * The directory's inline company row (find-a-referral.css:29-39): mark, name
 * and functions on one 52px line; the phone stacks name/function beside the
 * mark at 64px (find-a-referral.css:119-125). D-176 (owner, Oct 24): no
 * availability label, chip or status - availability only routes the sent ask.
 * When href is given the row is a real anchor to the company page (crawlable,
 * openable in a new tab); a plain click is intercepted and progressively
 * enhanced into the ask drawer via onSelect. Without href it stays a button,
 * never a fake link. Its accessible name is its visible text, company first
 * (WCAG 2.5.3): an aria-label of the name alone failed axe's
 * label-content-name-mismatch against the functions line (issue 1948).
 */
/**
 * DEAD-TAP (owner, 23 Dec 2026): a row's link is progressively enhanced into the drawer, so a plain
 * click is prevented and handed to onSelect. If that handler does not navigate, the default is already
 * cancelled and the tap does nothing: a person taps a company and the page sits there. The enhancement
 * is kept, but it is only allowed to swallow the click when it actually moved the page; otherwise the
 * link navigates, as it would have without the enhancement.
 *
 * Scope: the directory row only. A generic list row may open a sheet without moving the URL, and there
 * "the URL did not change" is not evidence of a dead tap, so those rows keep their previous handler.
 */
export function enhancedRowClick(
  event: { preventDefault(): void; currentTarget: { getAttribute(name: string): string | null }; button?: number; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean },
  onSelect: (() => void) | undefined,
  options: { location?: { pathname: string; search: string }; assign?: (href: string) => void } = {},
): void {
  if (!onSelect) return;
  if ((event.button ?? 0) !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const href = event.currentTarget.getAttribute("href");
  const location = options.location ?? window.location;
  const before = `${location.pathname}${location.search}`;
  event.preventDefault();
  try { onSelect(); } catch { /* the enhancement failed; the link below is the fallback */ }
  if (!href) return;
  const after = `${location.pathname}${location.search}`;
  if (after !== before) return;
  (options.assign ?? ((target: string) => window.location.assign(target)))(href);
}

export function GoalCompanyRow({ name, initials, functions, selected = false, onSelect, href, testId }: {
  name: string;
  initials: string;
  functions: readonly string[];
  selected?: boolean;
  onSelect?(): void;
  href?: string;
  testId?: string;
}) {
  const className = cn(
    "relative grid w-full items-center gap-x-3 rounded-g-tile px-3 pl-2.5 text-left transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover",
    "h-[52px] grid-cols-[28px_auto_minmax(0,1fr)] [grid-template-areas:'mark_name_fn']",
    "max-gdesk:h-auto max-gdesk:min-h-16 max-gdesk:grid-cols-[32px_minmax(0,1fr)] max-gdesk:gap-y-0 max-gdesk:py-2.5 max-gdesk:[grid-template-areas:'mark_name'_'mark_fn']",
    selected && "bg-g-surface-selected",
  );
  const body = (
    <>
      {selected ? <span aria-hidden="true" className="absolute top-3 bottom-3 left-0 w-0.5 rounded-r-[2px] bg-g-ink" /> : null}
      <span className="[grid-area:mark] inline-flex"><GoalCompanyMark initials={initials} /></span>
      <span className="[grid-area:name] truncate text-g-label text-g-ink">{name}</span>
      {/* The space keeps "Wipro Engineering" apart in the accessible name; a grid drops it from layout. */}
      {" "}
      <span className="[grid-area:fn] truncate text-g-meta text-g-ink-3">{functions.join(" · ")}</span>
    </>
  );
  return (
    <li data-testid={testId ?? "goal-company-row"}>
      {href !== undefined ? (
        <Link
          href={href}
          aria-current={selected ? "true" : undefined}
          onClick={onSelect ? event => enhancedRowClick(event, onSelect) : undefined}
          className={className}
        >
          {body}
        </Link>
      ) : (
        <button
          type="button"
          aria-current={selected ? "true" : undefined}
          onClick={onSelect}
          className={className}
        >
          {body}
        </button>
      )}
    </li>
  );
}

/** Company mark: initials only, never a logo (BRIEF.md §750). */
export function GoalCompanyMark({ initials }: { initials: string }) {
  return (
    <span aria-hidden="true" className="inline-flex size-7 shrink-0 items-center justify-center rounded-g-control bg-g-surface-selected text-[12px]/4 font-semibold tracking-[0.02em] text-g-ink-2 max-gdesk:size-8">
      {initials}
    </span>
  );
}

/** Availability dot (company rows): open = solid ink, not open = ringed. Never green or blue. */
export function GoalAvailability({ open, label }: { open: boolean; label: string }) {
  return (
    <span data-testid="goal-availability" className={cn("inline-flex items-center gap-1.5 text-g-meta", open ? "text-g-ink" : "text-g-ink-3")}>
      <span aria-hidden="true" className={cn("size-(--g-dot) rounded-full", open ? "bg-g-ink" : "border-[1.5px] border-g-control-edge")} />
      {label}
    </span>
  );
}

export function GoalListSection({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const headingId = `goal-section-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <section aria-labelledby={headingId} data-testid="goal-list-section">
      <h2 id={headingId} className="px-3 pt-5 pb-1.5 text-g-meta text-g-ink-3">
        {label} · <GoalNum>{count}</GoalNum>
      </h2>
      <ul className="grid gap-0.5">{children}</ul>
    </section>
  );
}
