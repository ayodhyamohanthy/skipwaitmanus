// PERF-phone-budget-2500 (issue 2239): the beforeinstallprompt capture lives in this tiny module
// so main.tsx can attach it at boot without pulling the install UI into the entry bundle. The
// browser fires the event once; whoever prompts clears it, so one tap opens the prompt at most once.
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

let deferredPrompt: InstallEvent | null = null;
const installListeners = new Set<() => void>();
let attached = false;
let heldForPage = false;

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

function listen(): void {
  if (attached || typeof window === "undefined") return;
  attached = true;
  window.addEventListener("beforeinstallprompt", beforeInstallPrompt);
  window.addEventListener("appinstalled", appInstalledEvent);
}

/**
 * The boot capture (main.tsx): it holds the browser's event for the page's life. Refs #5167: every page renders its
 * own shell, so a route change remounts the More menu's install item before the lazy install UI has subscribed; if
 * that last unsubscribe closed the capture, the browser's one beforeinstallprompt was thrown away and no sheet, bar
 * or menu item could install the app on that page. Idempotent, and hooks re-use the same listener.
 */
export function attachInstallCapture(): void {
  heldForPage = true;
  listen();
}

function detachInstallCapture(): void {
  if (!attached || typeof window === "undefined") return;
  attached = false;
  window.removeEventListener("beforeinstallprompt", beforeInstallPrompt);
  window.removeEventListener("appinstalled", appInstalledEvent);
  deferredPrompt = null;
}

/** Drops the capture and any held event. A page never needs this; tests do, since they have no page to end. */
export function resetInstallCapture(): void {
  heldForPage = false;
  installListeners.clear();
  detachInstallCapture();
}

export function subscribeInstallPrompt(listener: () => void): () => void {
  listen();
  installListeners.add(listener);
  return () => {
    installListeners.delete(listener);
    // Only a capture the subscribers opened closes with them; the boot capture stays for the page (Refs #5167).
    if (installListeners.size === 0 && !heldForPage) detachInstallCapture();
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
