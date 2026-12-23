// D-494: the password save offer is shown after the first sign-in. "Not now" re-offers it at most once a week,
// and a returning device remembers that this email has signed in before, so the next visit is password-first.
const DECLINE_RETRY_MS = 7 * 86_400_000;
const PREFIX = "skipwait.passwordEveryone";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function storageOrNull(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

function key(kind: "declined" | "signed", plane: "seeker" | "referrer", email: string): string {
  return `${PREFIX}.${kind}.${plane}.${email.trim().toLowerCase()}`;
}

export function markPasswordOfferDeclined(email: string, plane: "seeker" | "referrer", nowMs: number, storage?: StorageLike | null): void {
  try { storageOrNull(storage)?.setItem(key("declined", plane, email), String(nowMs)); } catch { /* storage is best effort */ }
}

export function canOfferPasswordSave(email: string, plane: "seeker" | "referrer", nowMs: number, storage?: StorageLike | null): boolean {
  try {
    const raw = storageOrNull(storage)?.getItem(key("declined", plane, email));
    if (!raw) return true;
    const at = Number(raw);
    return !Number.isFinite(at) || nowMs - at >= DECLINE_RETRY_MS;
  } catch { return true; }
}

export function markFirstSignInDone(email: string, plane: "seeker" | "referrer", storage?: StorageLike | null): void {
  try { storageOrNull(storage)?.setItem(key("signed", plane, email), "1"); } catch { /* storage is best effort */ }
}

export function hasSignedInBefore(email: string, plane: "seeker" | "referrer", storage?: StorageLike | null): boolean {
  try { return Boolean(email.trim()) && storageOrNull(storage)?.getItem(key("signed", plane, email)) === "1"; } catch { return false; }
}
