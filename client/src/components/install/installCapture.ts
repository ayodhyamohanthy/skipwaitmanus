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

/** Attach the one capture listener; idempotent, so main.tsx can call it at boot and hooks can re-use it. */
export function attachInstallCapture(): void {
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
