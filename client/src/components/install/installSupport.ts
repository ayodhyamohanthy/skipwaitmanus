// MOBILE-install-everyone (D-488): shared phone/iOS/installed checks, one
// captured beforeinstallprompt event, and the bar's on-device memory (30-day
// dismissal, the second visit, the first search with results). Every read and
// write of that memory fails closed: when it cannot be remembered, the bar is
// never shown or repeated.
import { useEffect, useRef, useState } from "react";

/** The bar's own switch. False is the rollback; it leaves the after-success sheet unchanged. */
export const MOBILE_INSTALL_BAR = true;

export const INSTALL_OFFERED_KEY = "skipwait-install-offered-v1";
export const INSTALL_BAR_DISMISSED_KEY = "skipwait-install-bar-dismissed-v1";
export const INSTALL_SEARCH_SEEN_KEY = "skipwait-install-search-seen-v1";
export const INSTALL_VISITS_KEY = "skipwait-install-visits-v1";
export const INSTALL_VISIT_SESSION_KEY = "skipwait-install-visit-v1";
export const INSTALL_BAR_DISMISS_MS = 30 * 24 * 60 * 60 * 1000;

import {
  attachInstallCapture, isInstallEvent, isInstalledApp, isPhoneViewport, peekDeferredInstallPrompt,
  promptDeferredInstall, subscribeInstallPrompt, type InstallEvent,
} from "./installCapture";
export {
  attachInstallCapture, isInstallEvent, isInstalledApp, isPhoneViewport, peekDeferredInstallPrompt,
  promptDeferredInstall, subscribeInstallPrompt, type InstallEvent,
};

/** True from the goal UI's 641px breakpoint up, like useIsDesktop, and when matchMedia is absent. */
export function usePhoneViewport(): boolean {
  const [phone, setPhone] = useState(() => isPhoneViewport());
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") { setPhone(false); return undefined; }
    const query = window.matchMedia("(max-width: 640px)");
    const sync = () => setPhone(query.matches === true);
    sync();
    query.addEventListener?.("change", sync);
    return () => query.removeEventListener?.("change", sync);
  }, []);
  return phone;
}

function isIosDevice(): boolean {
  return typeof navigator !== "undefined" && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
}

/** iOS Safari is the only browser that gets the two-step Share / Add to Home Screen sheet. */
export function isIosSafari(): boolean {
  return typeof navigator !== "undefined" && isIosDevice() && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(navigator.userAgent);
}

export function useDeferredInstallPrompt(enabled = true): InstallEvent | null {
  const [event, setEvent] = useState<InstallEvent | null>(() => (enabled ? peekDeferredInstallPrompt() : null));
  useEffect(() => {
    if (!enabled) { setEvent(null); return undefined; }
    const update = () => setEvent(peekDeferredInstallPrompt());
    // Refs #5167: subscribe before the read, so a beforeinstallprompt that fires during mount is not missed.
    const unsubscribe = subscribeInstallPrompt(update);
    update();
    return unsubscribe;
  }, [enabled]);
  return enabled ? event : null;
}

/** True while the bar was closed on this browser in the last 30 days. Storage errors fail closed. */
export function isInstallBarDismissed(now = Date.now()): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(INSTALL_BAR_DISMISSED_KEY);
    const at = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(at) && at > 0 && now - at < INSTALL_BAR_DISMISS_MS;
  } catch {
    return true;
  }
}

export function dismissInstallBar(now = Date.now()): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(INSTALL_BAR_DISMISSED_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/** Counts this browser session as a visit once; a later session is the second visit. */
export function beginInstallVisit(): { returning: boolean; storageOk: boolean } {
  if (typeof window === "undefined") return { returning: false, storageOk: false };
  try {
    const local = window.localStorage;
    const session = window.sessionStorage;
    const seenThisSession = session.getItem(INSTALL_VISIT_SESSION_KEY) === "1";
    const raw = local.getItem(INSTALL_VISITS_KEY);
    const parsed = raw === null ? 0 : Number(raw);
    let visits = Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
    if (!seenThisSession) {
      visits += 1;
      local.setItem(INSTALL_VISITS_KEY, String(visits));
      session.setItem(INSTALL_VISIT_SESSION_KEY, "1");
    }
    if (visits < 1) return { returning: false, storageOk: false };
    return { returning: visits >= 2, storageOk: true };
  } catch {
    return { returning: false, storageOk: false };
  }
}

/** True once a previous search showed results on this browser. A blocked read reports not seen; writes fail closed. */
export function readSeenInstallSearch(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(INSTALL_SEARCH_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function markInstallSearchSeen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(INSTALL_SEARCH_SEEN_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

const BLOCKED_BAR_PATH = /^\/(?:sign-in|reviewer-sign-in|verify|onboarding|reset-password|forgot-password|refer|referrer-setup|plans|pricing|premium|billing|wallet|checkout|employer\/billing)(?:\/|$)/i;

/** Sign-in, code entry and checkout surfaces never carry the bar. */
export function installBarBlockedPath(pathname: string): boolean {
  return BLOCKED_BAR_PATH.test(pathname);
}

export function hasOpenDialog(): boolean {
  return typeof document !== "undefined" && document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

/**
 * The visitor's first search that shows results: the universal search answers with a
 * job or posting on /explore or /jobs, the /explore directory shows matching rows for a
 * typed query, or /jobs lists rows for a submitted query.
 */
export function searchResultsShown(): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") return false;
  const universal = document.querySelector('[data-testid="universal-search-results"]');
  if (universal && (universal.querySelector('[data-testid="universal-search-job-link"]') || universal.querySelector("ul li"))) return true;
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const query = (params.get("q") ?? params.get("query") ?? "").trim();
  if (path === "/explore") {
    // SCORECARD-install-bar-first-search (owner, 25 Dec 2026): this asked for `input[aria-label="Search companies"]`,
    // and no live component renders that field - /explore's search box is `aria-label="Job title, company or job link"`
    // (Explore.tsx:513 and :705). So on the one page the bar exists for, a first-time visitor who searched could never
    // trip the gate, and the bar only ever appeared through the returning-visit path: every first-time visitor who
    // searched once and did not come back never saw it. The signal is now the field that is actually on the page, plus
    // the result row that proves the search produced something.
    const goal = document.querySelector<HTMLInputElement>(
      '[data-testid="goal-search-input"] input, input[aria-label="Job title, company or job link"]',
    );
    const directory = document.querySelector<HTMLInputElement>('input[aria-label="Search companies"]');
    const typed = (goal?.value ?? "").trim() || (directory?.value ?? query).trim();
    if (typed && document.querySelector('[data-testid^="goal-company-"]')) return true;
  }
  if (path === "/jobs" && query && (document.querySelector('ul[aria-label="Job results"] li') || document.querySelector('[data-testid="goal-list-row"]'))) return true;
  return false;
}

/** Runs after two painted frames (or the next tick where frames are unavailable), never on the first paint. */
export function afterFirstPaint(callback: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  let cancelled = false;
  const run = () => { if (!cancelled) callback(); };
  if (typeof window.requestAnimationFrame === "function") {
    let second = 0;
    const first = window.requestAnimationFrame(() => { second = window.requestAnimationFrame(run); });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame?.(first);
      if (second) window.cancelAnimationFrame?.(second);
    };
  }
  const timer = window.setTimeout(run, 0);
  return () => { cancelled = true; window.clearTimeout(timer); };
}

/**
 * Keeps an eye on browser events that can change the bar's gate without a DOM mutation.
 *
 * The refresh runs on the next task, once per burst of events, never inside the event that triggered it
 * (ASK-link-typed-words, D-1230). The `input` and `change` listeners are on the document's capture phase, so they
 * run before React handles the same keystroke. A state update scheduled there is flushed in the microtask between
 * the two listeners, together with any start-up render still waiting, which re-renders a controlled field with its
 * old value: the typed text is set back to "" and React's onChange never fires (the /ask job link on CI run
 * 51621649779). Deferring also keeps the layout read in `measure` off every keystroke.
 */
export function usePageRefresh(refresh: () => void, enabled = true): void {
  const current = useRef(refresh);
  current.current = refresh;
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      if (pending !== null) return;
      pending = setTimeout(() => {
        pending = null;
        current.current();
      }, 0);
    };
    const events = ["resize", "scroll", "popstate", "hashchange", "pushState", "replaceState", "online", "offline"] as const;
    for (const name of events) window.addEventListener(name, run, name === "scroll" ? { passive: true } : undefined);
    document.addEventListener("input", run, true);
    document.addEventListener("change", run, true);
    document.addEventListener("submit", run, true);
    const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(run);
    observer?.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["role", "aria-hidden", "hidden"] });
    return () => {
      for (const name of events) window.removeEventListener(name, run);
      document.removeEventListener("input", run, true);
      document.removeEventListener("change", run, true);
      document.removeEventListener("submit", run, true);
      observer?.disconnect();
      if (pending !== null) clearTimeout(pending);
      pending = null;
    };
  }, [enabled]);
}
