import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { isClarityConfigured } from "@/lib/clarityConfig";
import { isMixpanelConfigured } from "@/lib/mixpanelConfig";
import { useLandingContent } from "@/lib/landingLocale";
import { applyAnalyticsConsent, readCookieConsent, saveCookieConsent, type CookieConsentChoice } from "@/lib/cookieConsent";

export { applyAnalyticsConsent, readCookieConsent, saveCookieConsent };
export type { CookieConsentChoice };

// Both choices wear GoalButton's ink-outline recipe at the large phone height
// (variant="outline" touch="large"), class for class: the page under the banner
// owns the one black commit on its screen (DESIGN.md §1), and refusing looks
// exactly as easy as accepting. shellParts.goal.test.tsx compares these classes
// with GoalButton itself; importing it here waits for goalBoundary.test.ts to
// list this file.
const CHOICE_CLASS = "inline-flex items-center justify-center gap-2 rounded-g-control border border-g-ink text-g-label text-g-ink whitespace-nowrap transition-colors duration-(--g-dur-hover) ease-g-out select-none h-(--g-control-h) px-[14px] max-gdesk:h-12";

function CookieWords({ className, essentialOnly = false }: { className: string; essentialOnly?: boolean }) {
  // I18N-es-pt-landing: locale landings render the banner in the locale's copy; everywhere else the context default is the English singleton, byte-identical.
  const { global } = useLandingContent();
  // D-490 A5: without an analytics project id built in, the notice says essential cookies only and offers no analytics choice.
  return <p className={className}><strong>{global.cookieStrong}</strong> {essentialOnly ? global.cookieEssentialOnly : global.cookieBody} <Link href="/privacy" className="g-hit underline">Privacy</Link></p>;
}

/**
 * The notice's controls: two equal choices when analytics is configured, or one
 * acknowledgement when the build has no analytics project id (D-490 A5).
 */
function CookieActions({ className, rowClassName, essentialOnly, onChoose }: {
  className: string;
  rowClassName: string;
  essentialOnly: boolean;
  onChoose: (choice: CookieConsentChoice) => void;
}) {
  const { global } = useLandingContent();
  if (essentialOnly) {
    return (
      <div className={rowClassName}>
        <button type="button" onClick={() => onChoose("essential")} className={className}>{global.cookieDismiss}</button>
      </div>
    );
  }
  return (
    <div className={rowClassName}>
      <button type="button" onClick={() => onChoose("essential")} className={className}>{global.cookieEssential}</button>
      <button type="button" onClick={() => onChoose("all")} className={className}>{global.cookieAcceptAll}</button>
    </div>
  );
}

/** Where the floating notice sits: centred, docked to the side of a wide window, or in the page's own flow. */
export type CookiePlace = "default" | "aside" | "flow";
type Box = { top: number; bottom: number; left: number; right: number };

// BUG-2387: the floating notice yields to the page's first step. It used to sit centred at the bottom of the
// window whatever was under it; on the landing that was the black Search commit at every laptop-sized window
// (all of it at 1366x768), and on /how-it-works the commit at 320x568. A fixed place cannot know the page, so
// the notice measures: it stays where it is when that is clear, docks to the side of a wide window when it is
// not, and joins the page's flow when no floating place is clear.

/** True when a floating notice's box shares area with a box on the first screen (both as the page stands at its top). */
export function coversOnFirstScreen(notice: Box, box: Box | null, viewportHeight: number): boolean {
  if (!box || box.right <= box.left || box.bottom <= box.top) return false;
  if (notice.right <= notice.left || notice.bottom <= notice.top) return false;
  if (box.top >= viewportHeight) return false;
  return notice.left < box.right && notice.right > box.left && notice.top < box.bottom && notice.bottom > box.top;
}

/** The next place to try once the current one covers the first step. */
export function nextCookiePlace(current: CookiePlace, wide: boolean): CookiePlace {
  return current === "default" && wide ? "aside" : "flow";
}

// The first step is the page's one black commit (DESIGN.md rule 1, marked data-g-primary) with the search form
// or "Your next step" box it belongs to. The id is GoalNextStep's GOAL_NEXT_STEP_HEADING_ID: this file may not
// import the goal primitives (goalBoundary.test.ts), so CookieConsent.placement.test.tsx pins the two together.
const FIRST_STEP_SELECTOR = 'form, section[aria-labelledby="goal-next-step-heading"]';
const CONTROL_SELECTOR = "a[href], button, input, select, textarea, summary";

/**
 * The boxes the notice keeps clear of, as the page stands at its top (the notice is fixed to the window, the
 * page scrolls): the first step, and every control in the section that holds it. On the landing that section
 * is the hero, so the motion control in its footer is kept clear too.
 */
function firstStepBoxes(): Box[] {
  const commit = document.querySelector<HTMLElement>('[data-g-primary="true"]');
  if (!commit) return [];
  const step = commit.closest<HTMLElement>(FIRST_STEP_SELECTOR) ?? commit;
  const section = step.closest<HTMLElement>("section") ?? step;
  const scrolled = window.scrollY || 0;
  return [step, ...Array.from(section.querySelectorAll<HTMLElement>(CONTROL_SELECTOR))].map(element => {
    const box = element.getBoundingClientRect();
    return { left: box.left, right: box.right, top: box.top + scrolled, bottom: box.bottom + scrolled };
  });
}

const isWideWindow = () => typeof window.matchMedia === "function" && window.matchMedia("(min-width: 641px)").matches;

// The card's look, then where it sits. Desktop floats a card; phones pin an edge-to-edge bar, above the shell's
// tab bar where one shows (GoalShell's marker).
// BUG-1948: an open modal sheet hides the page (aria-hidden) and traps focus and taps, so the notice steps
// aside until it closes instead of covering the sheet's cost lines and Send; a docked desktop drawer is not
// modal, so the card stays answerable in the column beside it.
const CARD_SURFACE = "g-scope z-[60] rounded-g-popover border border-g-control-edge bg-g-surface p-5 shadow-g-popover max-gdesk:rounded-none max-gdesk:border-x-0 max-gdesk:border-b-0 max-gdesk:border-g-hairline max-gdesk:px-4 max-gdesk:pt-2 max-gdesk:pb-[max(0.5rem,env(safe-area-inset-bottom))] max-gdesk:shadow-none [[aria-hidden=true]_&]:hidden";
const CARD_FLOATING = "fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] mx-auto max-w-xl max-gdesk:inset-x-0 max-gdesk:bottom-0 max-gdesk:max-w-none max-gdesk:[body:has([data-goal-bottom-bar])_&]:bottom-14 gdesk:bottom-[max(1.5rem,env(safe-area-inset-bottom))] gdesk:[body:has([data-testid=goal-drawer][data-state=open])_&]:right-[calc(var(--g-drawer-w)+0.75rem)]";
// Docked to the right of a wide window and narrower, out of the first step's column.
const CARD_ASIDE = "gdesk:left-auto gdesk:right-6 gdesk:mx-0 gdesk:max-w-[420px]";
/** The clear space, in px, left between a lifted notice and the control it was lifted off. */
const LIFT_GAP = 8;
// Part of the page, where it was mounted: nothing is under it, so it needs no reserved space.
const CARD_IN_FLOW = "static mx-auto my-6 max-w-xl max-gdesk:my-0 max-gdesk:max-w-none";

/**
 * Cookie consent banner for the public launch page (first visit). Essential
 * cookies keep sign-in working; optional analytics stay off unless the visitor
 * accepts all. The choice is stored on-device only.
 *
 * CONSENT-visible (owner, 24 Dec 2026): there is one shape. The slim bar and the in-flow inline notice are
 * gone, because on a phone they put the notice below the fold - the landing at 390 is 4,364 px tall and the
 * bar sat at y 4271 - so a first-time visitor never chose. Every surface renders this card, which pins to the
 * bottom edge on a phone and yields only on a wide window.
 */
export default function CookieConsent() {
  const [visible, setVisible] = useState(() => readCookieConsent() === null);
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const [bannerHeight, setBannerHeight] = useState(0);
  // D-490 A5 / D-715: no analytics project id built in (Clarity or Mixpanel) -> an essential-cookies notice, not a choice.
  const essentialOnly = !isClarityConfigured() && !isMixpanelConfigured();
  const dialogLabel = essentialOnly ? "Cookie notice" : "Cookie choices";

  useEffect(() => { applyAnalyticsConsent(readCookieConsent()); }, []);

  // BUG-2387: after each layout in a floating place, move on if that place covers the page's first step.
  // CONSENT-visible (owner, 24 Dec 2026): on a phone the notice no longer yields at all. Measured on the live
  // landing at 18:49 on 23 Dec at 390x844: the notice sat at document y 4291-4323 in a 4,331px page, so a
  // first-time visitor never saw it, never chose, and analytics never fired for mobile arrivals. It stays a
  // fixed bottom sheet there - anchored to the bottom edge, the page still scrolls and stays usable, and the
  // two choices dismiss it - and only a wide window keeps the BUG-2387 yielding below.
  const [place, setPlace] = useState<CookiePlace>("default");
  const [lift, setLift] = useState(0);
  const [measureRun, setMeasureRun] = useState(0);
  useLayoutEffect(() => {
    if (!visible || place === "flow") return;
    const node = bannerRef.current;
    if (!node) return;
    // A phone keeps the pinned sheet: it is the only place a first-time visitor can see the notice without
    // scrolling to the end of the page, and covering the foot of the first screen is the price of being seen.
    if (!isWideWindow()) return;
    let watching = true;
    const yieldToFirstStep = () => {
      if (!watching) return;
      const box = node.getBoundingClientRect();
      const [step, ...controls] = firstStepBoxes();
      const under = [step, ...controls].filter(kept => coversOnFirstScreen(box, kept, window.innerHeight));
      if (under.length === 0 && box.top >= 0) return;
      // Docked aside and clear of the step itself, a notice that only reaches down onto other controls (the
      // landing hero's footer) is lifted just clear of them, once, instead of leaving the first screen. It is
      // never lifted off the step: above the step is the page's own heading. If lifting is not enough it moves on.
      const reach = Math.min(...under.map(kept => kept.top));
      if (place === "aside" && lift === 0 && under.length > 0 && reach > box.top && !coversOnFirstScreen(box, step, window.innerHeight)) {
        setLift(current => (current === 0 ? Math.ceil(box.bottom - reach) + LIFT_GAP : current));
        return;
      }
      // Only from the place that was measured: a second report before the next render must not skip a place.
      setPlace(current => (current === place ? nextCookiePlace(current, isWideWindow()) : current));
    };
    yieldToFirstStep();
    // The step can move, and controls can appear, after this first measure: look again on the next frame
    // (controls that mount after their own effect), when the fonts are in, and when the page's height changes.
    const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(yieldToFirstStep) : 0;
    void document.fonts?.ready?.then(yieldToFirstStep, () => {});
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(yieldToFirstStep);
    observer?.observe(document.body);
    return () => {
      watching = false;
      if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [visible, place, lift, measureRun]);

  // A resized window is a new layout: start again from the centred place. A phone's notice that has joined the
  // page stays there (a phone "resizes" every time its address bar hides); turning it to landscape measures again.
  useEffect(() => {
    if (!visible) return;
    const measureAgain = () => {
      setPlace(current => (current === "flow" && !isWideWindow() ? current : "default"));
      setLift(0);
      setMeasureRun(run => run + 1);
    };
    window.addEventListener("resize", measureAgain);
    return () => window.removeEventListener("resize", measureAgain);
  }, [visible]);

  // The banner is fixed, so reserve the same height in flow: footer content and
  // links stay reachable and nothing renders underneath the dialog.
  useLayoutEffect(() => {
    if (!visible) return;
    const node = bannerRef.current;
    if (!node) return;
    const measure = () => setBannerHeight(node.getBoundingClientRect().height + 24);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [visible]);

  if (!visible) return null;

  const save = (choice: CookieConsentChoice) => {
    saveCookieConsent(choice);
    setVisible(false);
  };

  return (
    <>
      {/* The floating notice reserves its height at the end of the page so the footer stays reachable. */}
      {place === "flow" ? null : <div aria-hidden="true" style={{ height: bannerHeight }} data-testid="cookie-consent-spacer" />}
      <div ref={bannerRef} role="dialog" aria-label={dialogLabel} data-cookie-consent="true" data-cookie-place={place} className={`${CARD_SURFACE} ${place === "flow" ? CARD_IN_FLOW : CARD_FLOATING}${place === "aside" ? ` ${CARD_ASIDE}` : ""}`} style={place === "aside" && lift > 0 ? { bottom: `calc(max(1.5rem, env(safe-area-inset-bottom)) + ${lift}px)` } : undefined}>
        <CookieWords className="text-g-body text-g-ink max-gdesk:text-g-meta" essentialOnly={essentialOnly} />
        <CookieActions className={CHOICE_CLASS} rowClassName="mt-4 flex flex-wrap justify-end gap-2 max-gdesk:mt-2" essentialOnly={essentialOnly} onChoose={save} />
      </div>
    </>
  );
}
