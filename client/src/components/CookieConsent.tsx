import Clarity from "@microsoft/clarity";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { isClarityActive } from "@/lib/clarity";
import { useLandingContent } from "@/lib/landingLocale";

const STORAGE_KEY = "skipwait:cookie-consent";

// Both choices wear GoalButton's ink-outline recipe at the large phone height
// (variant="outline" touch="large"), class for class: the page under the banner
// owns the one black commit on its screen (DESIGN.md §1), and refusing looks
// exactly as easy as accepting. shellParts.goal.test.tsx compares these classes
// with GoalButton itself; importing it here waits for goalBoundary.test.ts to
// list this file.
const CHOICE_CLASS = "inline-flex items-center justify-center gap-2 rounded-g-control border border-g-ink text-g-label text-g-ink whitespace-nowrap transition-colors duration-(--g-dur-hover) ease-g-out select-none h-(--g-control-h) px-[14px] max-gdesk:h-12";

export type CookieConsentChoice = "essential" | "all";

function parseChoice(value: string | null): CookieConsentChoice | null {
  return value === "essential" || value === "all" ? value : null;
}

/** The visitor's stored choice; null before they choose or when storage is blocked. */
export function readCookieConsent(): CookieConsentChoice | null {
  try {
    return parseChoice(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Stores the choice on this device and applies it to Clarity. Used by the banner and by Settings > Privacy. */
export function saveCookieConsent(choice: CookieConsentChoice): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Storage blocked (private mode): the choice still applies for this visit.
  }
  applyAnalyticsConsent(choice);
}

/**
 * Optional analytics are the Clarity replay cookies. They are granted only
 * after "Accept all"; until then (and after "Essential only") Clarity is told
 * analytics storage is denied. No-op when Clarity is not configured.
 */
export function applyAnalyticsConsent(choice: CookieConsentChoice | null): void {
  if (!isClarityActive()) return;
  try {
    Clarity.consentV2({ ad_Storage: "denied", analytics_Storage: choice === "all" ? "granted" : "denied" });
  } catch {
    // Analytics is best-effort; the visitor's choice is still stored.
  }
}

// MOBILE-landing-choice (D-414 rule 4): the phone landing's slim bar. Same words and choices
// as the card (the wording is the owner's privacy text, so both render COOKIE_WORDS); smaller
// controls, and it sits in the page's flow at the bottom of the one-screen layout instead of
// floating over it, so nothing on that screen is ever covered.
const BAR_CHOICE_CLASS = "inline-flex items-center justify-center rounded-g-control border border-g-ink text-g-meta text-g-ink whitespace-nowrap h-8 px-3 select-none";

function CookieWords({ className }: { className: string }) {
  // I18N-es-pt-landing: locale landings render the banner in the locale's copy; everywhere else the context default is the English singleton, byte-identical.
  const { global } = useLandingContent();
  return <p className={className}><strong>{global.cookieStrong}</strong> {global.cookieBody} <Link href="/privacy" className="underline">Privacy</Link></p>;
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

/**
 * Cookie consent banner for the public launch page (first visit). Essential
 * cookies keep sign-in working; optional analytics stay off unless the visitor
 * accepts all. The choice is stored on-device only. `variant="bar"` is the
 * phone landing's slim in-flow bar and `variant="inline"` the slim notice a phone
 * page places after its own first step (both layout only).
 */
export default function CookieConsent({ variant = "card" }: { variant?: "card" | "bar" | "inline" } = {}) {
  const { global } = useLandingContent();
  const [visible, setVisible] = useState(() => readCookieConsent() === null);
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const [bannerHeight, setBannerHeight] = useState(0);

  useEffect(() => { applyAnalyticsConsent(readCookieConsent()); }, []);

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

  if (variant === "inline") {
    return (
      <div role="dialog" aria-label="Cookie choices" data-testid="cookie-consent-inline" className={INLINE_CLASS}>
        <CookieWords className="text-[12px] leading-[1.35] text-g-ink" />
        <div className="mt-1.5 flex justify-end gap-2">
          <button type="button" onClick={() => save("essential")} className={INLINE_CHOICE_CLASS}>{global.cookieEssential}</button>
          <button type="button" onClick={() => save("all")} className={INLINE_CHOICE_CLASS}>{global.cookieAcceptAll}</button>
        </div>
      </div>
    );
  }

  if (variant === "bar") {
    return (
      <div role="dialog" aria-label="Cookie choices" data-testid="cookie-consent-bar" className="g-scope shrink-0 border-t border-g-hairline bg-g-surface px-4 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
        <CookieWords className="text-[12px] leading-[1.35] text-g-ink" />
        <div className="mt-1 flex justify-end gap-2">
          <button type="button" onClick={() => save("essential")} className={BAR_CHOICE_CLASS}>{global.cookieEssential}</button>
          <button type="button" onClick={() => save("all")} className={BAR_CHOICE_CLASS}>{global.cookieAcceptAll}</button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div aria-hidden="true" style={{ height: bannerHeight }} data-testid="cookie-consent-spacer" />
      {/* Desktop keeps the floating card; phones use an edge-to-edge bar.
          GoalShell's existing marker reserves its visible phone tab bar.
          BUG-1948: an open modal sheet hides the page (aria-hidden) and traps focus and taps, so the notice
          steps aside until it closes instead of covering the sheet's cost lines and Send; a docked desktop
          drawer is not modal, so the card stays answerable, centred in the column beside it. */}
      <div ref={bannerRef} role="dialog" aria-label="Cookie choices" className="g-scope fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[60] mx-auto max-w-xl rounded-g-popover border border-g-control-edge bg-g-surface p-5 shadow-g-popover max-gdesk:inset-x-0 max-gdesk:bottom-0 max-gdesk:max-w-none max-gdesk:rounded-none max-gdesk:border-x-0 max-gdesk:border-b-0 max-gdesk:border-g-hairline max-gdesk:px-4 max-gdesk:pt-2 max-gdesk:pb-[max(0.5rem,env(safe-area-inset-bottom))] max-gdesk:shadow-none max-gdesk:[body:has([data-goal-bottom-bar])_&]:bottom-14 gdesk:bottom-[max(1.5rem,env(safe-area-inset-bottom))] gdesk:[body:has([data-testid=goal-drawer][data-state=open])_&]:right-[calc(var(--g-drawer-w)+0.75rem)] [[aria-hidden=true]_&]:hidden">
        <CookieWords className="text-g-body text-g-ink max-gdesk:text-g-meta" />
        <div className="mt-4 flex flex-wrap justify-end gap-2 max-gdesk:mt-2">
          <button type="button" onClick={() => save("essential")} className={CHOICE_CLASS}>{global.cookieEssential}</button>
          <button type="button" onClick={() => save("all")} className={CHOICE_CLASS}>{global.cookieAcceptAll}</button>
        </div>
      </div>
    </>
  );
}
