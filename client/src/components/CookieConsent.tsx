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
const BAR_CHOICE_CLASS = "inline-flex items-center justify-center rounded-g-control border border-g-ink text-g-meta text-g-ink whitespace-nowrap min-h-[44px] px-3 select-none";

function CookieWords({ className }: { className: string }) {
  // I18N-es-pt-landing: locale landings render the banner in the locale's copy; everywhere else the context default is the English singleton, byte-identical.
  const { global } = useLandingContent();
  return <p className={className}><strong>{global.cookieStrong}</strong> {global.cookieBody} <Link href="/privacy" className="underline">Privacy</Link></p>;
}

/**
 * Cookie consent banner for the public launch page (first visit). Essential
 * cookies keep sign-in working; optional analytics stay off unless the visitor
 * accepts all. The choice is stored on-device only. `variant="bar"` is the
 * phone landing's slim in-flow bar (layout only).
 */
export default function CookieConsent({ variant = "card" }: { variant?: "card" | "bar" } = {}) {
  const { global } = useLandingContent();
  const [visible, setVisible] = useState(() => readCookieConsent() === null);
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const [bannerHeight, setBannerHeight] = useState(0);

  useEffect(() => { applyAnalyticsConsent(readCookieConsent()); }, []);

  // Only the visible fixed card needs a spacer; the phone bar already occupies
  // flow. Watch this card's ancestors, not their subtrees, for modal/CSS hiding.
  useLayoutEffect(() => {
    if (!visible || variant !== "card") { setBannerHeight(0); return; }
    const node = bannerRef.current;
    if (!node) return;
    const ancestors: HTMLElement[] = [];
    for (let element: HTMLElement | null = node; element; element = element.parentElement) ancestors.push(element);
    let active = true;
    const measure = () => {
      if (!active) return;
      const hidden = ancestors.some(element => {
        if (element.hidden || element.getAttribute("aria-hidden") === "true") return true;
        const style = window.getComputedStyle(element);
        return style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse";
      });
      const rect = hidden ? null : node.getBoundingClientRect();
      const height = rect && rect.width > 0 && rect.height > 0 ? rect.height + 24 : 0;
      setBannerHeight(previous => previous === height ? previous : height);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(node);
    const visibilityObserver = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(measure);
    ancestors.forEach(element => visibilityObserver?.observe(element, {
      attributes: true, attributeFilter: ["class", "style", "hidden", "aria-hidden"],
    }));
    window.addEventListener("resize", measure);
    return () => {
      active = false;
      observer?.disconnect();
      visibilityObserver?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [visible, variant]);

  if (!visible) return null;

  const save = (choice: CookieConsentChoice) => {
    saveCookieConsent(choice);
    setVisible(false);
  };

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
      <div ref={bannerRef} data-cookie-consent-card="" role="dialog" aria-label="Cookie choices" className="g-scope fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[60] mx-auto max-w-xl rounded-g-popover border border-g-control-edge bg-g-surface p-5 shadow-g-popover max-gdesk:inset-x-0 max-gdesk:bottom-0 max-gdesk:max-w-none max-gdesk:rounded-none max-gdesk:border-x-0 max-gdesk:border-b-0 max-gdesk:border-g-hairline max-gdesk:px-4 max-gdesk:pt-2 max-gdesk:pb-[max(0.5rem,env(safe-area-inset-bottom))] max-gdesk:shadow-none max-gdesk:[body:has([data-goal-bottom-bar])_&]:bottom-14 gdesk:bottom-[max(1.5rem,env(safe-area-inset-bottom))] gdesk:[body:has([data-testid=goal-drawer][data-state=open])_&]:right-[calc(var(--g-drawer-w)+0.75rem)] [[aria-hidden=true]_&]:hidden">
        <CookieWords className="text-g-body text-g-ink max-gdesk:text-g-meta" />
        <div className="mt-4 flex flex-wrap justify-end gap-2 max-gdesk:mt-2">
          <button type="button" onClick={() => save("essential")} className={CHOICE_CLASS}>{global.cookieEssential}</button>
          <button type="button" onClick={() => save("all")} className={CHOICE_CLASS}>{global.cookieAcceptAll}</button>
        </div>
      </div>
    </>
  );
}
