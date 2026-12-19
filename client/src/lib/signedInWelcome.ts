// SHELL-who-signed-in (D-493): a per-tab, best-effort mark of the signed-in userId that has already
// seen the first-landing welcome line. It holds only that numeric-looking userId string: no email,
// token, server write or new table. sessionStorage has no real auth-session id, so this is a
// presentation hint only, never authentication or exact session detection.
export const SIGNED_IN_WELCOME_KEY = "skipwait_signed_in_welcome_v1";

export type WelcomeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): WelcomeStorage | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
}

function resolveStorage(storage: WelcomeStorage | null | undefined): WelcomeStorage | null {
  return storage === undefined ? browserStorage() : storage;
}

/** The userId already welcomed in this tab, or null when none is recorded or storage is unreadable. */
export function welcomedUserId(storage?: WelcomeStorage | null): string | null {
  const target = resolveStorage(storage);
  if (!target) return null;
  try {
    const value = target.getItem(SIGNED_IN_WELCOME_KEY);
    return value && value.trim() ? value : null;
  } catch { return null; }
}

/**
 * True only for a known userId that differs from the one already welcomed in this tab.
 * Missing or blocked storage answers false, so a broken store never repeats the line on every visit.
 */
export function shouldShowSignedInWelcome(userId: string | null | undefined, storage?: WelcomeStorage | null): boolean {
  if (!userId) return false;
  const target = resolveStorage(storage);
  if (!target) return false;
  try { return target.getItem(SIGNED_IN_WELCOME_KEY) !== userId; } catch { return false; }
}

/** Records the welcomed userId in this tab; returns whether the write succeeded. */
export function markSignedInWelcomeShown(userId: string, storage?: WelcomeStorage | null): boolean {
  const target = resolveStorage(storage);
  if (!target || !userId) return false;
  try { target.setItem(SIGNED_IN_WELCOME_KEY, userId); return true; } catch { return false; }
}

/** Clears the per-tab mark after a successful sign-out, before redirect. */
export function resetSignedInWelcome(storage?: WelcomeStorage | null): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try { target.removeItem(SIGNED_IN_WELCOME_KEY); } catch { /* blocked storage: nothing to reset */ }
}
