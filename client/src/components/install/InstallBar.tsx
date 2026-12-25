// MOBILE-install-everyone (D-488): every phone visitor is offered the home-screen
// save in a slim dismissible one-line bar, after the first search that shows
// results or at the start of the second visit, whichever comes first. Never on
// the first paint, over the primary commit, during sign-in/code/checkout or
// over an open dialog. Add opens the saved Android prompt or iOS Safari's
// two-step sheet; Close keeps it away for 30 days; blocked storage fails closed.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { trackClarityEvent } from "@/lib/clarity";
import { InstallSheet } from "./InstallPrompt";
import {
  afterFirstPaint,
  beginInstallVisit,
  dismissInstallBar,
  hasOpenDialog,
  installBarBlockedPath,
  isInstallBarDismissed,
  isInstalledApp,
  isIosSafari,
  isPhoneViewport,
  markInstallSearchSeen,
  promptDeferredInstall,
  readSeenInstallSearch,
  searchResultsShown,
  useDeferredInstallPrompt,
  usePageRefresh,
  usePhoneViewport,
  MOBILE_INSTALL_BAR,
} from "./installSupport";

export { MOBILE_INSTALL_BAR };

const BAR_LABEL = "Save SkipWait to your home screen";
/** SCORECARD-install-bar-copy (owner, 21 Dec 2026): the full sentence truncated to "Save SkipWait to your home scre..."
 *  at 360 beside Add and Close, and a clipped label is a defect of its own. The bar shows the short form and keeps the
 *  full sentence as its accessible name, so nothing is lost to a screen reader. */
const BAR_TEXT = "Save to home screen";
const INSTALL_ERROR = "Installation didn’t open. You can add SkipWait later from your browser’s menu.";

function rectsIntersect(a: DOMRect, b: DOMRect): boolean {
  return a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function InstallBar({ enabled = MOBILE_INSTALL_BAR }: { enabled?: boolean }) {
  const deferred = useDeferredInstallPrompt(enabled);
  const phone = usePhoneViewport();
  const [visit] = useState(() => (enabled && typeof window !== "undefined" ? beginInstallVisit() : { returning: false, storageOk: false }));
  const [storageOk, setStorageOk] = useState(visit.storageOk);
  const [searchSeen, setSearchSeen] = useState(() => visit.storageOk && readSeenInstallSearch());
  const [dismissed, setDismissed] = useState(() => (enabled && typeof window !== "undefined" ? isInstallBarDismissed() : true));
  const [installed, setInstalled] = useState(() => (typeof window !== "undefined" && isInstalledApp()));
  const [painted, setPainted] = useState(false);
  const [answered, setAnswered] = useState(false);
  const [blockedPath, setBlockedPath] = useState(() => (typeof window === "undefined" || installBarBlockedPath(window.location.pathname)));
  const [dialogOpen, setDialogOpen] = useState(() => (typeof document !== "undefined" && hasOpenDialog()));
  const [commitClear, setCommitClear] = useState(true);
  const [sheet, setSheet] = useState<{ mode: "android" | "ios"; error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const announced = useRef(false);
  const searchSeenRef = useRef(searchSeen);
  searchSeenRef.current = searchSeen;
  const storageOkRef = useRef(storageOk);
  storageOkRef.current = storageOk;

  const mode: "android" | "ios" | null = isIosSafari() ? "ios" : deferred ? "android" : null;

  // Never on the first paint: wait for two painted frames before the bar may show.
  useEffect(() => {
    if (!enabled) return undefined;
    return afterFirstPaint(() => setPainted(true));
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const onInstalled = () => {
      setInstalled(true);
      if (isPhoneViewport()) trackClarityEvent("install_bar_installed");
    };
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, [enabled]);

  const measure = useCallback(() => {
    const node = boxRef.current;
    if (!node || typeof document === "undefined") return;
    const barRect = node.getBoundingClientRect();
    if (barRect.width === 0 && barRect.height === 0) return;
    const commits = Array.from(document.querySelectorAll<HTMLElement>('[data-g-primary="true"]'));
    const overlaps = commits.some(element => rectsIntersect(barRect, element.getBoundingClientRect()));
    setCommitClear(current => (current === !overlaps ? current : !overlaps));
  }, []);

  const refresh = useCallback(() => {
    if (typeof window === "undefined") return;
    // TEMP-DIAG (remove before merge): count the gate's evaluations and what it saw.
    const diag = ((window as unknown as { __barDiag?: { runs: number; seen: boolean[] } }).__barDiag ??= { runs: 0, seen: [] });
    diag.runs += 1;
    diag.seen.push(searchResultsShown());
    const nextBlocked = installBarBlockedPath(window.location.pathname);
    setBlockedPath(current => (current === nextBlocked ? current : nextBlocked));
    const nextDialog = hasOpenDialog();
    setDialogOpen(current => (current === nextDialog ? current : nextDialog));
    if (storageOkRef.current && !searchSeenRef.current && searchResultsShown()) {
      if (markInstallSearchSeen()) {
        searchSeenRef.current = true;
        setSearchSeen(true);
      } else {
        storageOkRef.current = false;
        setStorageOk(false);
      }
    }
    measure();
  }, [measure]);

  const currentRefresh = useRef<() => void>(() => undefined);
  currentRefresh.current = refresh;
  usePageRefresh(refresh, enabled);
  useEffect(() => { if (enabled) refresh(); }, [enabled, refresh]);
  // SCORECARD-install-bar-first-search-settle (owner, 25 Dec 2026): the first-search state can reach the page without
  // an event or a mutation this component sees - a controlled field's value is a property, not an attribute, and a page
  // can arrive at its final state in the same commit that mounts the bar. Measured on CI: the failing run and the
  // passing run had identical DOM (query in the field, result row present) and differed only in whether
  // `install-search-seen` was ever written, so the gate depended on one refresh happening to land. Four bounded
  // re-checks over the first second decide it instead, which makes the signal deterministic rather than lucky.
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    const timers = [0, 120, 400, 900].map(delay => window.setTimeout(() => currentRefresh.current(), delay));
    return () => { for (const timer of timers) window.clearTimeout(timer); };
  }, [enabled]);
  // Measures the fixed bar against any visible primary commit before paint, so it is never painted over one.
  useLayoutEffect(() => { measure(); });

  const closeBar = useCallback(() => {
    dismissInstallBar();
    setDismissed(true);
    setAnswered(true);
    trackClarityEvent("install_bar_closed");
  }, []);

  const eligible = enabled && storageOk && painted && phone && !installed && !dismissed && !answered && !blockedPath && !dialogOpen && mode !== null && (visit.returning || searchSeen);
  const showing = eligible && commitClear;

  // Attached in the same commit that paints the bar, so Escape closes it from the first frame it is visible.
  useLayoutEffect(() => {
    if (!showing) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeBar(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showing, closeBar]);

  useEffect(() => {
    if (!showing || announced.current) return;
    announced.current = true;
    trackClarityEvent("install_bar_shown");
  }, [showing]);

  // SCORECARD-install-bar-space (owner, 21 Dec 2026): the bar is fixed, so it used to sit on top of the page's own
  // content and, on a page with a bottom bar, on top of that too. While it is showing the page reserves its height
  // (plus the bottom bar's, plus the safe area) so nothing is ever covered, and the reservation is removed the
  // moment the bar closes.
  useLayoutEffect(() => {
    if (typeof document === "undefined") return undefined;
    if (!showing) return undefined;
    const body = document.body;
    const previous = body.style.paddingBottom;
    const bottomBar = document.querySelector("[data-goal-bottom-bar]");
    const bottomBarHeight = bottomBar ? Math.round(bottomBar.getBoundingClientRect().height) : 0;
    body.style.paddingBottom = `calc(2.75rem + ${bottomBarHeight}px + env(safe-area-inset-bottom, 0px))`;
    return () => { body.style.paddingBottom = previous; };
  }, [showing]);

  // SCORECARD-install-bar-nav (owner, 21 Dec 2026): the bar covered the bottom navigation's tab labels at 390 and 360.
  // The class rule that lifts it above the bar depends on `:has()`, so on any browser without it the bar fell to the
  // very bottom and sat on the tabs. This measures the bottom bar that is actually on the page and sets the offset
  // inline, which every browser honours and which cannot drift from the bar's real height.
  useLayoutEffect(() => {
    if (typeof document === "undefined" || !showing) return undefined;
    const node = boxRef.current;
    if (!node) return undefined;
    // Measure the bar's TOP, not its height (owner, 21 Dec 2026). The bar's bottom edge must equal the bottom
    // navigation's top edge at every width. Deriving it from the height alone was right at 360 and 390 by
    // coincidence and wrong at 320, where the tab bar is 56 tall but the bar landed at the viewport bottom and
    // covered the tabs: the height rule also dropped the offset whenever the bar's bottom was not already flush
    // with the viewport, which is exactly the case a shorter screen produces.
    const apply = () => {
      const bottomBar = document.querySelector<HTMLElement>("[data-goal-bottom-bar]");
      const rect = bottomBar?.getBoundingClientRect();
      const offset = rect && rect.height > 0 ? Math.max(0, Math.round(window.innerHeight - rect.top)) : 0;
      node.style.bottom = offset > 0 ? `calc(${offset}px + env(safe-area-inset-bottom, 0px))` : "env(safe-area-inset-bottom, 0px)";
    };
    apply();
    // The navigation can mount after the bar on a cold load, so re-measure once the frame has painted and
    // whenever the navigation changes size.
    const frame = window.requestAnimationFrame(apply);
    const bottomBar = document.querySelector<HTMLElement>("[data-goal-bottom-bar]");
    const observer = typeof ResizeObserver === "function" && bottomBar ? new ResizeObserver(apply) : null;
    if (observer && bottomBar) observer.observe(bottomBar);
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", apply);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", apply);
    };
  }, [showing]);

  const add = async () => {
    if (!mode || busy) return;
    trackClarityEvent("install_bar_add_tapped");
    setAnswered(true);
    if (mode === "ios") {
      setSheet({ mode: "ios", error: "" });
      return;
    }
    setBusy(true);
    const result = await promptDeferredInstall();
    setBusy(false);
    if (!result.ok) setSheet({ mode: "android", error: INSTALL_ERROR });
  };

  return (
    <>
      {eligible ? (
        <div
          ref={boxRef}
          data-install-bar-anchor=""
          className={cn(
            "g-scope gdesk:hidden pointer-events-none fixed inset-x-0 z-30 h-11 bottom-[env(safe-area-inset-bottom,0px)] [body:has([data-goal-bottom-bar])_&]:bottom-[calc(var(--g-bottombar-h)+env(safe-area-inset-bottom,0px))]",
            !commitClear && "invisible",
          )}
        >
          {showing ? (
            <section aria-label={BAR_LABEL} data-testid="install-bar" className="pointer-events-auto flex h-11 items-center gap-2 border-t border-g-hairline bg-g-surface pl-3 pr-1 motion-safe:animate-g-fade-in motion-reduce:animate-none">
              <p className="min-w-0 flex-1 truncate text-g-label text-g-ink">{BAR_TEXT}</p>
              <button
                type="button"
                aria-label="Add to home screen"
                onClick={() => { void add(); }}
                className="g-hit inline-flex h-8 shrink-0 items-center justify-center rounded-g-control border border-g-ink bg-g-surface px-3 text-g-label font-medium text-g-ink whitespace-nowrap select-none transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover"
              >
                Add
              </button>
              <button
                type="button"
                aria-label="Close"
                onClick={closeBar}
                className="g-hit inline-flex size-11 shrink-0 items-center justify-center rounded-g-control text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover hover:text-g-ink"
              >
                <X aria-hidden="true" className="size-5" strokeWidth={1.75} />
              </button>
            </section>
          ) : null}
        </div>
      ) : null}
      {sheet ? (
        <InstallSheet
          mode={sheet.mode}
          busy={busy}
          error={sheet.error}
          onInstall={sheet.mode === "android" ? () => { void add(); } : undefined}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  );
}
