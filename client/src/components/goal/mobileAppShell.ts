// MOBILE-app-shell (D-435 (1)): what makes the goal shell feel like an app on a
// phone, behind MOBILE_APP_SHELL. Tabs switch in place (the React Query cache,
// and so every loaded list, survives), each tab keeps its scroll position, a
// detail screen gets a back arrow, and a pull at the top re-reads the screen.
// It reads window.location and moves with history.pushState, which wouter's
// browser router listens to, so the shell needs no router hooks of its own.
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { backTargetFor, mobileAppShellEnabled } from "@shared/mobileApp";
import { usePullToRefresh, type PullState } from "@/hooks/usePullToRefresh";

const scrollByPath = new Map<string, number>();
let navigatedInApp = false;

// THROWAWAY DEBUG (lane 9, never merges): the map and the flag are module-scoped, so a read from
// outside needs a seam. Read-only getters; nothing here changes behaviour.
if (typeof window !== "undefined") {
  (window as unknown as { __shell?: unknown }).__shell = {
    map: () => [...scrollByPath.entries()],
    navigatedInApp: () => navigatedInApp,
    restores: () => ((window as unknown as { __debug?: { restores?: unknown[] } }).__debug?.restores ?? []),
  };
}

/** Test seam: forget remembered scroll positions and in-app history. */
export function resetMobileAppShellMemoryForTests(): void {
  scrollByPath.clear();
  navigatedInApp = false;
}

function matches(query: string): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

/** Tab and back moves cross-fade where the browser supports it; never for reduced motion. */
function withViewTransition(run: () => void): void {
  const doc = typeof document === "undefined" ? null : (document as Document & { startViewTransition?: (update: () => void) => unknown });
  if (doc && typeof doc.startViewTransition === "function" && !matches("(prefers-reduced-motion: reduce)")) {
    doc.startViewTransition(() => flushSync(run));
    return;
  }
  run();
}

const plainClick = (event: MouseEvent<HTMLAnchorElement>) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

const PULL_LABEL: Record<PullState, string | null> = {
  idle: null,
  pulling: "Pull to refresh",
  ready: "Release to refresh",
  refreshing: "Refreshing…",
};

export function useMobileAppShell() {
  const enabled = mobileAppShellEnabled();
  const location = typeof window === "undefined" ? "/" : window.location.pathname;
  const search = typeof window === "undefined" ? "" : window.location.search.replace(/^\?/, "");
  const navigate = (href: string) => window.history.pushState(null, "", href);
  const queryClient = useContext(QueryClientContext);

  // Arriving on a tab by an in-app move: back to where this tab was, or its top. Instant, never
  // the page's smooth scroll: a tab switch happens 100+ times a day, so it must not glide.
  useEffect(() => {
    if (!enabled || !navigatedInApp) return;
    const dbg = ((window as unknown as { __debug?: Record<string, unknown> }).__debug ??= {});
    const restore = {
      location,
      mapValue: scrollByPath.get(location) ?? null,
      mapKeys: [...scrollByPath.entries()],
      navigatedInApp,
      scrollYAtEffect: window.scrollY,
      scrollHeightAtEffect: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      scrollYAfterCall: 0 as number,
      scrollYNextFrame: 0 as number,
      scrollHeightNextFrame: 0 as number,
    };
    window.scrollTo({ top: scrollByPath.get(location) ?? 0, left: 0, behavior: "instant" });
    restore.scrollYAfterCall = window.scrollY;
    requestAnimationFrame(() => {
      restore.scrollYNextFrame = window.scrollY;
      restore.scrollHeightNextFrame = document.documentElement.scrollHeight;
      console.log("[scroll-debug] restore", JSON.stringify(restore));
    });
    ((dbg.restores ??= []) as unknown[]).push(restore);
  }, [enabled, location]);

  const phone = !matches("(min-width: 641px)");
  // Only screens whose data comes through React Query can be re-read by a pull; on
  // the others (the Queue loads its own way) the pull does nothing rather than
  // claim a refresh that never happens.
  const pull = usePullToRefresh({
    enabled: enabled && phone,
    canRefresh: () => (queryClient?.getQueryCache().findAll({ type: "active" }).length ?? 0) > 0,
    onRefresh: () => queryClient?.refetchQueries({ type: "active" }),
  });

  const go = (href: string) => {
    scrollByPath.set(location, window.scrollY);
    navigatedInApp = true;
    withViewTransition(() => navigate(href));
  };

  const backHref = enabled ? backTargetFor(search ? `${location}?${search}` : location) : null;

  return {
    enabled,
    backHref,
    pullLabel: enabled ? PULL_LABEL[pull.state] : null,
    onTabClick(event: MouseEvent<HTMLAnchorElement>, href: string) {
      if (!enabled || !plainClick(event)) return;
      event.preventDefault();
      if (href !== location) go(href);
    },
    onBackClick(event: MouseEvent<HTMLAnchorElement>) {
      if (!enabled || !backHref || !plainClick(event)) return;
      event.preventDefault();
      // Came here inside the app: the real back keeps the list's search and place.
      if (navigatedInApp && window.history.length > 1) withViewTransition(() => window.history.back());
      else go(backHref);
    },
  };
}

const PHONE_QUERY = "(max-width: 640px)";

/** True on a phone-width screen while MOBILE_APP_SHELL is on; follows rotation and resizing. */
export function usePhoneAppShell(): boolean {
  const enabled = mobileAppShellEnabled();
  const [phone, setPhone] = useState(() => enabled && matches(PHONE_QUERY));
  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof window.matchMedia !== "function") { setPhone(false); return; }
    const query = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [enabled]);
  return phone;
}
