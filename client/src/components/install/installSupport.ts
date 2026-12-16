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

export interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function isInstallEvent(event: Event): event is InstallEvent {
  return "prompt" in event && typeof (event as InstallEvent).prompt === "function" && "userChoice" in event && (event as InstallEvent).userChoice instanceof Promise;
}

export function isInstalledApp(): boolean {
  return typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches === true || ("standalone" in navigator && (navigator as Navigator & { standalone?: boolean }).standalone === true));
}

export function isPhoneViewport(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 640px)").matches === true;
}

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

// One captured beforeinstallprompt event shared by the bar, the after-success
// sheet and the phone menu. The browser fires it once; whoever prompted clears
// it, so one tap opens the browser's prompt at most once.
let deferredPrompt: InstallEvent | null = null;
const installListeners = new Set<() => void>();
let attached = false;

function emitInstallChange(): void {
  for (const listener of Array.from(installListeners)) listener();
}

function beforeInstallPrompt(event: Event): void {
  if (!isPhoneViewport() || isInstalledApp() || !isInstallEvent(event)) return;
  event.preventDefault();
  deferredPrompt = event;
  emitInstallChange();
}

function appInstalledEvent(): void {
  deferredPrompt = null;
  emitInstallChange();
}

function attachInstallCapture(): void {
  if (attached || typeof window === "undefined") return;
  attached = true;
  window.addEventListener("beforeinstallprompt", beforeInstallPrompt);
  window.addEventListener("appinstalled", appInstalledEvent);
}

function detachInstallCapture(): void {
  if (!attached || typeof window === "undefined") return;
  attached = false;
  window.removeEventListener("beforeinstallprompt", beforeInstallPrompt);
  window.removeEventListener("appinstalled", appInstalledEvent);
  deferredPrompt = null;
}

export function subscribeInstallPrompt(listener: () => void): () => void {
  attachInstallCapture();
  installListeners.add(listener);
  return () => {
    installListeners.delete(listener);
    if (installListeners.size === 0) detachInstallCapture();
  };
}

export function peekDeferredInstallPrompt(): InstallEvent | null {
  return deferredPrompt;
}

/** Prompts the saved Android event once; clears it before awaiting so a double tap cannot re-use it. */
export async function promptDeferredInstall(): Promise<{ ok: boolean; outcome?: "accepted" | "dismissed" }> {
  const event = deferredPrompt;
  if (!event) return { ok: false };
  deferredPrompt = null;
  emitInstallChange();
  try {
    await event.prompt();
    const choice = await event.userChoice;
    return { ok: true, outcome: choice.outcome };
  } catch {
    return { ok: false };
  }
}

export function useDeferredInstallPrompt(enabled = true): InstallEvent | null {
  const [event, setEvent] = useState<InstallEvent | null>(() => (enabled ? peekDeferredInstallPrompt() : null));
  useEffect(() => {
    if (!enabled) { setEvent(null); return undefined; }
    const update = () => setEvent(peekDeferredInstallPrompt());
    update();
    return subscribeInstallPrompt(update);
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
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search companies"]');
    const typed = (input?.value ?? query).trim();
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

/** Test seam: clear the captured event and listeners between mounts that never shared a window. */
export function resetInstallCaptureForTests(): void {
  deferredPrompt = null;
  installListeners.clear();
  detachInstallCapture();
}

/** Keeps an eye on browser events that can change the bar's gate without a DOM mutation. */
export function usePageRefresh(refresh: () => void, enabled = true): void {
  const current = useRef(refresh);
  current.current = refresh;
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    const run = () => current.current();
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
    };
  }, [enabled]);
}
