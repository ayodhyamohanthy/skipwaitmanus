// The frame the four goal sign-in routes share (D-048-p3-signin): a quiet
// header with the brand and one way back, then a single column that opens with
// the page's goal line as its only h1. Each state below it keeps that h1 and
// puts its own title in an h2 (packet section 4 rule 14). No data, no fetch.
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { GoalBrandMark } from "@/components/goal/GoalBrandMark";

export const NETWORK_MESSAGE = "We could not reach SkipWait. Check your connection and try again.";

/** Plain-words reason for a failed request: the server's own words when it sent any, else the fallback. */
export function serverWords(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "error" in body) {
    const error = (body as { error?: unknown }).error;
    if (typeof error === "string" && error.trim()) return error;
  }
  return fallback;
}

// REFER-signin-consent-band (D-1000000000000000000000000000000000000000000000000000000000000):
// on a first-visit phone the pinned cookie notice covers the foot of the first screen, and on these
// routes the foot of the first screen is the one button the page asks the visitor to press. The
// notice publishes the space it covers as `--sw-consent-height`; /explore, /pricing, /queue and
// /conversation/:id already pay it. These are the frame's share: the band as the column's bottom
// reserve, and as the scroll margin every control brought into view must clear. Both are phone-only.
// The reserve is added to each frame's own bottom padding, never in place of it, so at a 0px band it
// is today's pb-4 / pb-16 and a returning visitor's page is unchanged. (A bare `pb-[band]` replaced
// them: measured with a stored choice, /reset-password and /forgot-password lost 64px and /sign-in
// 16px at the foot of every phone screen.) The classes are written out in full so Tailwind emits them.
const BAND = "var(--sw-consent-height,0px)";
const BAND_SCROLL = `max-gdesk:scroll-mb-[calc(0.75rem+${BAND})]`;
const COMPACT_RESERVE = "max-gdesk:pb-[calc(1rem+var(--sw-consent-height,0px))]";
const REGULAR_RESERVE = "max-gdesk:pb-[calc(4rem+var(--sw-consent-height,0px))]";
/** Compact top spacing collapses by the band, so the commit is lifted clear on first load. */
const COMPACT_MAIN = "mx-auto flex min-h-[calc(100svh-57px)] w-full max-w-[480px] flex-col px-4 pt-4 pb-4 max-gdesk:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
const REGULAR_MAIN = "mx-auto w-full max-w-[480px] px-4 pb-16 pt-8 gdesk:pt-14";
/**
 * The commit row's dock. It carries the band as the commit control's scroll margin, and the pin is
 * added from `useConsentBand()` because `position: sticky` is not a length: `bottom-0` still sticks at
 * a 0px band and visibly pulls the commit up on a short screen where the page already overflows
 * (measured at 320x568 on /reset-password with a stored choice: 558-602 became 524-568).
 *
 * The dock carries NO padding, on purpose. `position: sticky` confines the element to its containing
 * block, which for a padded wrapper is only the row's own height, so a row inside one cannot shift at
 * all; and on a single element the band padding made the pinned box 157px tall, and sticky resolves
 * `bottom` against the border box, which put the button at y -61 on a 320x568 screen. The reserve
 * therefore lives on the tall ancestor above (`COMPACT_RESERVE` / `REGULAR_RESERVE`), where it also gives the page the scroll
 * room the card needs.
 */
export const SIGN_IN_COMMIT_DOCK = BAND_SCROLL;
/** The clearance a commit control itself carries, for the case it is brought into view on its own. */
export const SIGN_IN_COMMIT_SCROLL = BAND_SCROLL;
/** Pins the commit row above the notice while it covers the page; static (today's layout) when it does not. */
export const SIGN_IN_COMMIT_DOCK_STUCK = "max-gdesk:sticky max-gdesk:bottom-[var(--sw-consent-height,0px)] max-gdesk:z-20 max-gdesk:bg-g-canvas";

export function GoalAuthFrame({ screen, page, goalLine, lead, back = { href: "/", label: "Back to home" }, skip, compact = false, children }: {
  screen: string;
  page: string;
  goalLine: string;
  lead?: ReactNode;
  back?: { href: string; label: string } | null;
  /** A skip control, first in the tab order and visible only while focused (WCAG 2.4.1 bypass). */
  skip?: { label: string; onActivate: () => void };
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-skipwait-screen={screen} data-goal-page={page} className="g-scope relative min-h-dvh bg-g-canvas font-g-sans text-g-ink">
      {skip ? (
        <button type="button" onClick={skip.onActivate} className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-10 focus:rounded-g-control focus:border focus:border-g-ink focus:bg-g-surface focus:px-3 focus:py-2 focus:text-g-label focus:text-g-ink">
          {skip.label}
        </button>
      ) : null}
      <header className="border-b border-g-hairline">
        <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between gap-4 px-4 gdesk:px-8">
          <Link href="/" aria-label="skipwait.me home" className="inline-flex min-h-11 items-center"><GoalBrandMark /></Link>
          {back ? (
            <Link href={back.href} className="inline-flex min-h-11 items-center gap-1.5 text-g-meta text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink">
              <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.75} />{back.label}
            </Link>
          ) : null}
        </div>
      </header>
      <main id="main-content" tabIndex={-1} data-signin-frame-main className={compact ? `${COMPACT_MAIN} ${COMPACT_RESERVE} ${BAND_SCROLL}` : `${REGULAR_MAIN} ${REGULAR_RESERVE} ${BAND_SCROLL}`}>
        <h1 className="text-balance text-g-display text-g-ink">{goalLine}</h1>
        {lead ? <div className="mt-3 text-g-body text-g-ink-2">{lead}</div> : null}
        {children}
      </main>
    </div>
  );
}
