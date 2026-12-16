// BUG-1989: a device-local mark that someone signed in on this browser. It holds no personal data, only "1",
// and it never authenticates anything: the server session stays the only source of truth. The prerendered
// landing reads it before the app loads, so a signed-out phone sees the working landing at once while a
// signed-in device keeps waiting for the app and is never shown the landing first (D-414 rule 2).
export const SIGNED_IN_HINT_KEY = "sw-signed-in";

type HintStorage = Pick<Storage, "setItem" | "removeItem">;

function deviceStorage(): HintStorage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

/** Records whether someone is signed in on this device; blocked storage is ignored (the landing then waits). */
export function writeSignedInHint(signedIn: boolean, storage: HintStorage | null = deviceStorage()): void {
  if (!storage) return;
  try {
    if (signedIn) storage.setItem(SIGNED_IN_HINT_KEY, "1");
    else storage.removeItem(SIGNED_IN_HINT_KEY);
  } catch { /* Storage full or blocked: the landing keeps its slower, safe order. */ }
}

/** True when the prerendered landing was already shown before the app mounted (set by its inline script). */
export function landingShownBeforeMount(): boolean {
  return typeof window !== "undefined" && (window as Window & { __swLandingEarly?: boolean }).__swLandingEarly === true;
}
