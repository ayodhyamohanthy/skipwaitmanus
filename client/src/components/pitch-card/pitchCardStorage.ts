// PITCH-card (D-556): device storage for the seeker's pitch cards. The card never
// leaves the device; a missing or full store is reported so the screen can say so.
import { PITCH_CARD_STORAGE_KEY, parsePitchCardStore, serializePitchCardStore, type PitchCard } from "@shared/pitchCard";

type Store = Pick<Storage, "getItem" | "setItem">;

function deviceStore(): Store | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

export function readPitchCards(store: Store | null = deviceStore()): PitchCard[] {
  if (!store) return [];
  try { return parsePitchCardStore(store.getItem(PITCH_CARD_STORAGE_KEY)); } catch { return []; }
}

/** Saves the whole strict store; returns false when this browser has no usable storage or refuses the write. */
export function writePitchCards(cards: readonly PitchCard[], store: Store | null = deviceStore()): boolean {
  if (!store) return false;
  try {
    store.setItem(PITCH_CARD_STORAGE_KEY, serializePitchCardStore(cards));
    return true;
  } catch {
    return false;
  }
}
