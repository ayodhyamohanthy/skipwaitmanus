import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { isClarityConfigured } from "@/lib/clarityConfig";
import { isMixpanelConfigured } from "@/lib/mixpanelConfig";
import { COOKIE_COPY } from "@shared/cookieCopy";
import { useLandingLocaleCode } from "@/lib/landingLocaleCode";
import { applyAnalyticsConsent, readCookieConsent, saveCookieConsent as persistCookieConsent, type CookieConsentChoice } from "@/lib/cookieConsent";

/**
 * Stores the visitor's choice and applies it, then tells the inline Umami loader in client/index.html
 * (which reads the same stored choice itself) so an Accept all or withdrawal made after load starts or
 * stops the analytics script (D-4702).
 */
function saveCookieConsent(choice: CookieConsentChoice): void {
  persistCookieConsent(choice);
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new Event("skipwait:cookie-consent-change"));
  }
}

export { applyAnalyticsConsent, readCookieConsent, saveCookieConsent };
export type { CookieConsentChoice };

/**
 * D-4702: true only when this build carries both Umami build-time values, so the cookie notice offers
 * the analytics choice as it does for Clarity and Mixpanel. Mirrors clarityConfig.ts: the bundle reads
 * import.meta.env and the Node prerender reads process.env; a blank or placeholder value counts as absent.
 */
function umamiValue(key: "VITE_ANALYTICS_ENDPOINT" | "VITE_ANALYTICS_WEBSITE_ID"): string | null {
  const metaValue = import.meta.env?.[key];
  const nodeValue = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[key];
  const value = typeof metaValue === "string" ? metaValue : nodeValue;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.indexOf("%") !== 0 ? trimmed : null;
}

function isUmamiConfigured(): boolean {
  return umamiValue("VITE_ANALYTICS_ENDPOINT") !== null && umamiValue("VITE_ANALYTICS_WEBSITE_ID") !== null;
}

// Both choices wear GoalButton's ink-outline recipe at the large phone height
// (variant="outline" touch="large"), class for class: the page under the banner
// owns the one black commit on its screen (DESIGN.md §1), and refusing looks
// exactly as easy as accepting. shellParts.goal.test.tsx compares these classes
// with GoalButton itself; importing it here waits for goalBoundary.test.ts to
// list this file.
const CHOICE_CLASS = "inline-flex items-center justify-center gap-2 rounded-g-control border border-g-ink text-g-label text-g-ink whitespace-nowrap transition-colors duration-(--g-dur-hover) ease-g-out select-none h-(--g-control-h) px-[14px] max-gdesk:h-12";

// MOBILE-landing-choice (D-414 rule 4): the phone landing's slim bar. Same words and choices
// as the card (the wording is the owner's privacy text, so both render COOKIE_WORDS); smaller
// controls, and it sits in the page's flow at the bottom of the one-screen layout instead of
// floating over it, so nothing on that screen is ever covered.
const BAR_CHOICE_CLASS = "g-hit inline-flex items-center justify-center rounded-g-control border border-g-ink text-g-meta text-g-ink whitespace-nowrap h-8 px-3 select-none";

function CookieWords({ className, essentialOnly = false }: { className: string; essentialOnly?: boolean }) {
  // I18N-es-pt-landing: locale landings render the banner in the locale's copy; everywhere else the context default is English, byte-identical.
  // PERF-phone-budget-2500-next: the banner reads the small cookie copy, not the whole landing deck.
  const copy = COOKIE_COPY[useLandingLocaleCode()];
  // D-490 A5: without an analytics project id built in, the notice says essential cookies only and offers no analytics choice.
  return <p className={className}><strong>{copy.cookieStrong}</strong> {essentialOnly ? copy.cookieEssentialOnly : copy.cookieBody} <Link href="/privacy" className="g-hit underline">{copy.cookiePrivacy}</Link></p>;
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
  const copy = COOKIE_COPY[useLandingLocaleCode()];
  if (essentialOnly) {
    return (
      <div className={rowClassName}>
        <button type="button" onClick={() => onChoose("essential")} className={className}>{copy.cookieDismiss}</button>
      </div>
    );
  }
  return (
    <div className={rowClassName}>
      <button type="button" onClick={() => onChoose("essential")} className={className}>{copy.cookieEssential}</button>
      <button type="button" onClick={() => onChoose("all")} className={className}>{copy.cookieAcceptAll}</button>
    </div>
  );
}

// BUG-2382 (D-414 rule 4): the notice for a phone page that has its own first step, such as Explore. A pinned
// notice sits over whatever that page put at the bottom of its first screen: at 320x568 it hid Explore's
// whole commit, and at 390x664 the commit's lower edge. This one is part of the page instead, placed by the
// page after its first step, so there is nothing it can cover at any width, height, zoom or language. Same
// words and choices as the card (the wording is the owner's privacy text). The controls stay 32px tall so
// the notice stays slim; .g-hit (index.css) widens each tap area to --g-touch (44px) inside the 6px above
// and below them. No safe-area padding: mid-page it would only add a blank band in the installed app.
const INLINE_CLASS = "g-scope mt-4 border-y border-g-hairline py-1.5";
const INLINE_CHOICE_CLASS = "g-hit inline-flex items-center justify-center rounded-g-control border border-g-ink text-g-meta text-g-ink whitespace-nowrap h-8 px-3 select-none";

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

// PERF-consent-font-swap: the card's copy is set in the app's Instrument Sans, and a landing never loads those
// faces - its own early reveal waits for SW Instrument Sans instead - so the card's own mount started the fetch.
// The copy painted in the fallback at three lines, the face landed about 400ms later, and the copy rewrapped to
// two. A fixed, bottom-anchored card moves its top edge when its content shrinks: measured on the live landing
// at 412x823, the card went from 135px tall at y688 to 113px at y710 at 3.9s, 0.0534 CLS. Loading the faces
// before the first render makes the first render the final one. On every route whose reveal already waits for
// these faces (index.html loads 400/500/600/700 before it shows) the check is true at mount and nothing waits.
const CONSENT_FACES = ['400 13px "Instrument Sans"', '700 13px "Instrument Sans"', '400 1rem "Instrument Sans"', '700 1rem "Instrument Sans"'];
const CONSENT_FACE_TEXT = "Abc 123 skipwait.me";
const CONSENT_FACE_WAIT_MS = 1200;

/** True when the card's faces are already in, so that its first render is its final one. */
export function consentFacesSettled(): boolean {
  // A browser without the API, or one that has it and fails on it, renders the card: an invisible consent
  // notice is worse than a card that shifts, and a throw here would take the whole app down with it.
  try {
    if (typeof document === "undefined" || !document.fonts || typeof document.fonts.load !== "function") return true;
    return CONSENT_FACES.every(face => document.fonts.check(face, CONSENT_FACE_TEXT));
  } catch {
    return true;
  }
}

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
 * accepts all. The choice is stored on-device only. `variant="bar"` is the
 * phone landing's slim in-flow bar and `variant="inline"` the slim notice a phone
 * page places after its own first step (both layout only).
 */
export default function CookieConsent({ variant = "card" }: { variant?: "card" | "bar" | "inline" } = {}) {
  const [visible, setVisible] = useState(() => readCookieConsent() === null);
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const [bannerHeight, setBannerHeight] = useState(0);
  // PERF-consent-font-swap: the card waits for the faces it is set in, so it appears once at its final height
  // instead of appearing a line too tall and shrinking. The bar and inline variants are unaffected.
  const [facesSettled, setFacesSettled] = useState(consentFacesSettled);
  useEffect(() => {
    if (facesSettled) return;
    let live = true;
    const settle = () => { if (live) setFacesSettled(true); };
    // CONSENT-visible (owner, 24 Dec 2026): a first-time visitor must see the notice without scrolling, so a
    // slow or broken face shows the fallback rather than holding the notice back.
    const failsafe = setTimeout(settle, CONSENT_FACE_WAIT_MS);
    const loading = CONSENT_FACES.map(face => {
      try { return document.fonts.load(face, CONSENT_FACE_TEXT).catch(() => []); } catch { return Promise.resolve([]); }
    });
    Promise.all(loading).then(settle, settle);
    return () => { live = false; clearTimeout(failsafe); };
  }, [facesSettled]);
  // D-490 A5 / D-715 / D-4702: no analytics project id built in (Clarity, Mixpanel or Umami) -> an essential-cookies notice, not a choice.
  const essentialOnly = !isClarityConfigured() && !isMixpanelConfigured() && !isUmamiConfigured();
  const dialogLabel = essentialOnly ? "Cookie notice" : "Cookie choices";

  useEffect(() => { applyAnalyticsConsent(readCookieConsent()); }, []);

  // BUG-1948 / CONSENT-modal (owner, 29 Dec 2026): an open modal sheet hides the page behind it and traps focus and
  // taps, so the notice steps aside until it closes instead of covering the sheet's controls. The class rule that was
  // meant to do this keys on an aria-hidden ancestor, and Radix does not mark one on this route, so the sheet's Close
  // button sat under the notice. A dialog is up when the DOM carries an aria-modal dialog (the notice is role=dialog
  // too, but never aria-modal) or when a modal has locked the body's scroll.
  const [modalOpen, setModalOpen] = useState(false);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const read = () => setModalOpen(
      document.body.dataset.scrollLocked === "1" || document.querySelector('[role="dialog"][aria-modal="true"]') !== null,
    );
    read();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(read);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal", "data-scroll-locked"] });
    return () => observer.disconnect();
  }, []);


  // BUG-2387: after each layout in a floating place, move on if that place covers the page's first step.
  // CONSENT-visible (owner, 24 Dec 2026): on a phone the notice no longer yields at all. Measured on the live
  // landing at 18:49 on 23 Dec at 390x844: the notice sat at document y 4291-4323 in a 4,331px page, so a
  // first-time visitor never saw it, never chose, and analytics never fired for mobile arrivals. It stays a
  // fixed bottom sheet there - anchored to the bottom edge, the page still scrolls and stays usable, and the
  // two choices dismiss it - and only a wide window keeps the BUG-2387 yielding below.
  const [place, setPlace] = useState<CookiePlace>("default");
  const [lift, setLift] = useState(0);
  const [measureRun, setMeasureRun] = useState(0);
  // CONSENT-nav-clear (owner, 29 Dec 2026): the phone tab bar is sticky, not fixed, so it rises off the viewport's
  // bottom edge as the page scrolls and a static offset cannot stay above it. Measured at 390 on /jobs: the bar sits
  // at 788-844 at the top of the page and at 651-707 at the end of the list, where the notice's fixed 56px offset put
  // the band over all five labels. This is the bar's live top, read from its own box, so the notice rides above it.
  const [navClear, setNavClear] = useState(0);

  // CONSENT-overlap (owner, 26 Dec 2026): the pinned sheet sits over the foot of the page, and on a job page the foot
  // of the first screen is the "Request referral" button - the one control the product exists for was behind it. The
  // page now reserves the sheet's own height while the choice is up, so nothing is underneath: the button scrolls
  // clear of the sheet and is clickable without accepting anything. The space is removed the moment the choice is
  // made, and a page that already reserves a bottom bar keeps its own space rather than getting two.
  useEffect(() => {
    if (!visible || variant !== "card" || !facesSettled || place === "flow") return;
    const node = bannerRef.current;
    if (!node) return;
    // CONSENT-dock-offset (owner, 26 Dec 2026): the body reserve cannot move a fixed dock. The job page's referral CTA
    // lives in a full-screen dialog's bottom dock, and the sheet covered the top of the button on a 412-wide phone even
    // with the reserve applied, because a fixed overlay ignores body padding. So the height is published as a custom
    // property as well, and the dock offsets itself by it. One measurement, two consumers.
    const apply = () => {
      // CONSENT-overlap-bar (owner, 26 Dec 2026): a page with its own bottom bar already reserves that space, so the
      // body reserve is skipped there - but the published band must still happen. Clearing it on this branch is what
      // put the job page's referral CTA back under the card: the app nav satisfies the bar selector as soon as it
      // mounts, and the dock that offsets itself by the band was then told the band was zero.
      const hasBottomBar = Boolean(document.querySelector("[data-goal-bottom-bar]"));
      const box = node.getBoundingClientRect();
      const height = Math.ceil(box.height);
      // The bar's own box, not a guessed height: a sticky bar's top is wherever the scroll left it. The page's own
      // spacer lifts the bar off the viewport's bottom edge at the end of a list, leaving the band's space under it;
      // there the notice belongs in that space. When the bar is flush with the bottom edge, the notice goes above it.
      const bar = document.querySelector<HTMLElement>("[data-goal-bottom-bar]");
      let clear = 0;
      if (bar && !isWideWindow()) {
        const barBox = bar.getBoundingClientRect();
        const under = Math.ceil(window.innerHeight - barBox.bottom - height - LIFT_GAP);
        clear = under >= 0 ? under : Math.max(0, Math.ceil(window.innerHeight - barBox.top + LIFT_GAP));
      }
      setNavClear(current => (current === clear ? current : clear));
      document.body.style.paddingBottom = !hasBottomBar && height > 0 ? `${height + LIFT_GAP}px` : "";
      // The dock needs the whole band the sheet covers, not the sheet's own height: the sheet sits above the
      // viewport's bottom edge (its own bottom offset and the safe-area inset), so a reserve of height + gap left
      // the job page's CTA 15px under the card at 390. Measured from the sheet's top to the viewport's bottom.
      const covered = height > 0 ? Math.ceil(window.innerHeight - box.top) : 0;
      if (covered > 0) document.documentElement.style.setProperty("--sw-consent-height", `${covered}px`);
      else document.documentElement.style.removeProperty("--sw-consent-height");
    };
    // CONSENT-overlap-move (owner, 26 Dec 2026): a ResizeObserver watches size, and the sheet moves without
    // resizing when the app nav mounts under it and the sheet lifts 56px. The band then stayed at the value measured
    // while the sheet was flush with the viewport bottom - 145 instead of 201 at 390x844, 23px of the CTA under the
    // card. So the same measurement runs again when the document's structure changes or the sheet's position does,
    // coalesced into one frame so a burst of mutations costs one measurement.
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; apply(); });
    };
    apply();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    observer?.observe(node);
    const mutations = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(schedule);
    mutations?.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-goal-bottom-bar"] });
    window.addEventListener("resize", schedule);
    // The sticky bar moves on scroll, so the placement is measured again there too, one frame per burst.
    window.addEventListener("scroll", schedule, { passive: true });
    return () => {
      observer?.disconnect();
      mutations?.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule);
      document.body.style.paddingBottom = "";
      document.documentElement.style.removeProperty("--sw-consent-height");
    };
  }, [visible, variant, facesSettled, place]);
  useLayoutEffect(() => {
    if (!visible || variant !== "card" || !facesSettled || place === "flow") return;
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
    // CONSENT-jobs-dock: on a cold /jobs the results list grows the page first and the lazy detail dock's
    // "Request a referral" mounts afterwards without changing the body's height, so the ResizeObserver never
    // fires and data-cookie-place stayed "default" over the commit. A late-mounting first step (or control)
    // is a childList change: look again then, coalesced to one frame per burst like the band effect's schedule.
    let mutationFrame = 0;
    const scheduleYield = () => {
      if (mutationFrame || typeof requestAnimationFrame !== "function") return;
      mutationFrame = requestAnimationFrame(() => { mutationFrame = 0; yieldToFirstStep(); });
    };
    const mutations = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(scheduleYield);
    mutations?.observe(document.body, { childList: true, subtree: true });
    return () => {
      watching = false;
      if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      if (mutationFrame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(mutationFrame);
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [visible, variant, facesSettled, place, lift, measureRun]);

  // A resized window is a new layout: start again from the centred place. A phone's notice that has joined the
  // page stays there (a phone "resizes" every time its address bar hides); turning it to landscape measures again.
  useEffect(() => {
    if (!visible || variant !== "card" || !facesSettled) return;
    const measureAgain = () => {
      setPlace(current => (current === "flow" && !isWideWindow() ? current : "default"));
      setLift(0);
      setMeasureRun(run => run + 1);
    };
    window.addEventListener("resize", measureAgain);
    return () => window.removeEventListener("resize", measureAgain);
  }, [visible, variant, facesSettled]);

  // The banner is fixed, so reserve the same height in flow: footer content and
  // links stay reachable and nothing renders underneath the dialog.
  useLayoutEffect(() => {
    if (!visible || !facesSettled) return;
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
  }, [visible, facesSettled]);

  if (!visible || !facesSettled) return null;

  const save = (choice: CookieConsentChoice) => {
    saveCookieConsent(choice);
    setVisible(false);
  };

  if (variant === "inline") {
    return (
      <div role="dialog" aria-label={dialogLabel} data-cookie-consent="true" data-testid="cookie-consent-inline" className={INLINE_CLASS}>
        <CookieWords className="text-[12px] leading-[1.35] text-g-ink" essentialOnly={essentialOnly} />
        <CookieActions className={INLINE_CHOICE_CLASS} rowClassName="mt-1.5 flex justify-end gap-2" essentialOnly={essentialOnly} onChoose={save} />
      </div>
    );
  }

  if (variant === "bar") {
    return (
      <div role="dialog" aria-label={dialogLabel} data-cookie-consent="true" data-testid="cookie-consent-bar" className="g-scope shrink-0 border-t border-g-hairline bg-g-surface px-4 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
        <CookieWords className="text-[12px] leading-[1.35] text-g-ink" essentialOnly={essentialOnly} />
        <CookieActions className={BAR_CHOICE_CLASS} rowClassName="mt-3.5 flex flex-wrap justify-end gap-x-2 gap-y-5" essentialOnly={essentialOnly} onChoose={save} />
      </div>
    );
  }

  return (
    <>
      {/* The floating notice reserves its height at the end of the page so the footer stays reachable. */}
      {place === "flow" ? null : <div aria-hidden="true" style={{ height: bannerHeight }} data-testid="cookie-consent-spacer" />}
      <div ref={bannerRef} role="dialog" aria-label={dialogLabel} data-cookie-consent="true" data-cookie-place={place} className={`${CARD_SURFACE} ${place === "flow" ? CARD_IN_FLOW : CARD_FLOATING}${place === "aside" ? ` ${CARD_ASIDE}` : ""}${modalOpen ? " hidden" : ""}`} style={place === "aside" && lift > 0 ? { bottom: `calc(max(1.5rem, env(safe-area-inset-bottom)) + ${lift}px)` } : navClear > 0 ? { bottom: `${navClear}px` } : undefined}>
        <CookieWords className="text-g-body text-g-ink max-gdesk:text-g-meta" essentialOnly={essentialOnly} />
        <CookieActions className={CHOICE_CLASS} rowClassName="mt-4 flex flex-wrap justify-end gap-2 max-gdesk:mt-2" essentialOnly={essentialOnly} onChoose={save} />
      </div>
    </>
  );
}
