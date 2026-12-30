// The goal frame for the employer surfaces (/employer, /employer/opportunities,
// later /employer/talent, /employer/billing, /for-companies via their own
// rows). Public entry pages that sit outside the goal app shell: brand link,
// the employer doors, the shared account menu and the page body. Employer data
// stays with each page. Sibling employer rows share this frame.
import type { ReactNode } from "react";
import { AccountMenu } from "@/components/AccountMenu";
import { GoalBrandMark } from "@/components/goal/GoalBrandMark";

// D-420: the kit EmployerFrame's doors, in its order, so retiring the kit page loses no way in.
const DOORS = [
  { href: "/employer", label: "Overview" },
  { href: "/employer/talent", label: "Talent" },
  { href: "/employer/opportunities", label: "Sponsor roles" },
  { href: "/employer/billing", label: "Billing" },
] as const;
type Door = (typeof DOORS)[number]["href"];
// D-9450 (EMPLOYER-frame-talent-controls-target): phone doors are 44px tall targets; desktop stays inline.
const DOOR_PHONE = "max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center max-gdesk:justify-center";

export function EmployerGoalFrame({ screen, page, current, children }: { screen: string; page: string; current?: Door; children: ReactNode }) {
  return (
    <div data-skipwait-screen={screen} data-goal-page={page} className="g-scope min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink">
      <header className="border-b border-g-hairline bg-g-surface">
        <div className="mx-auto flex min-h-14 max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 gdesk:h-14 gdesk:flex-nowrap gdesk:px-5 gdesk:py-0">
          <a href="/" aria-label="skipwait.me home" className="inline-flex shrink-0 items-center max-gdesk:min-h-11"><GoalBrandMark /></a>
          <nav aria-label="Employer" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-g-meta text-g-ink-2 max-gdesk:order-3 max-gdesk:w-full gdesk:flex-nowrap gdesk:gap-4">
            {current
              ? DOORS.map(door => (
                <a key={door.href} href={door.href} aria-current={door.href === current ? "page" : undefined}
                  className={door.href === current ? `${DOOR_PHONE} text-g-ink underline decoration-g-ink underline-offset-[6px]` : `${DOOR_PHONE} hover:text-g-ink`}>
                  {door.label}
                </a>
              ))
              : null}
            {current ? <a href="/for-companies" className={`${DOOR_PHONE} hover:text-g-ink`}>For companies</a> : null}
          </nav>
          <AccountMenu />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 pb-12 pt-6 gdesk:px-5 gdesk:pt-8">{children}</main>
    </div>
  );
}
