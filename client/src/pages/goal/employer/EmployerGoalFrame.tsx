// The goal frame for the employer surfaces (/employer, /employer/opportunities,
// later /employer/talent, /employer/billing, /for-companies via their own
// rows). Public entry pages that sit outside the goal app shell: brand link,
// the employer doors, an account slot and the page body. It fetches nothing
// itself. Sibling employer rows import this read-only (D-048-employer.md §3).
import type { ReactNode } from "react";
import { GoalBrandMark } from "@/components/goal/GoalBrandMark";

// D-420: the kit EmployerFrame's doors, in its order, so retiring the kit page loses no way in.
const DOORS = [
  { href: "/employer", label: "Overview" },
  { href: "/employer/talent", label: "Talent" },
  { href: "/employer/opportunities", label: "Sponsor roles" },
  { href: "/employer/billing", label: "Billing" },
] as const;
type Door = (typeof DOORS)[number]["href"];

export function EmployerGoalFrame({ screen, page, current, account, children }: { screen: string; page: string; current?: Door; account?: ReactNode; children: ReactNode }) {
  return (
    <div data-skipwait-screen={screen} data-goal-page={page} className="g-scope min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink">
      <header className="border-b border-g-hairline bg-g-surface">
        <div className="mx-auto flex min-h-14 max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 gdesk:h-14 gdesk:flex-nowrap gdesk:px-5 gdesk:py-0">
          <a href="/" aria-label="skipwait.me home" className="inline-flex shrink-0 items-center"><GoalBrandMark /></a>
          <nav aria-label="Employer" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-g-meta text-g-ink-2 gdesk:flex-nowrap gdesk:gap-4">
            {current
              ? DOORS.map(door => (
                <a key={door.href} href={door.href} aria-current={door.href === current ? "page" : undefined}
                  className={door.href === current ? "text-g-ink underline decoration-g-ink underline-offset-[6px]" : "hover:text-g-ink"}>
                  {door.label}
                </a>
              ))
              : null}
            {current ? <a href="/for-companies" className="hover:text-g-ink">For companies</a> : null}
            {account}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 pb-12 pt-6 gdesk:px-5 gdesk:pt-8">{children}</main>
    </div>
  );
}
