import { canAttemptDeviceAutoPrompt, type DeviceAutoPromptAttemptInput, type DevicePromptVisitState } from "@shared/deviceAutoPrompt";

/** No identity, provider or credential-presence data belongs in either value. */
export const DEVICE_PROMPT_VISIT_KEY = "skipwait-device-prompt-visit-v1";
export const DEVICE_PROMPT_DISMISSAL_KEY = "skipwait-device-prompt-dismissed-v1";
export type DevicePromptStorageLike = Pick<Storage, "getItem" | "setItem">;
export interface DevicePromptStorageOptions {
  sessionStorage?: DevicePromptStorageLike | null;
  localStorage?: DevicePromptStorageLike | null;
}
export type DevicePromptReservationInput = Omit<DeviceAutoPromptAttemptInput, "state">;
export type DevicePromptDismissalSource = "user" | "programmatic";
export interface DevicePromptStorage {
  read(now?: number): DevicePromptVisitState;
  reserveAttempt(input: DevicePromptReservationInput): boolean;
  recordDismissal(source: DevicePromptDismissalSource, now?: number): boolean;
}

function browserStorage(name: "sessionStorage" | "localStorage"): DevicePromptStorageLike | null {
  if (typeof window === "undefined") return null;
  try { return window[name]; } catch { return null; }
}
const validTimestamp = (value: number) => Number.isSafeInteger(value) && value >= 0;

/**
 * A visit is the tab's sessionStorage lifetime, including navigation and reload.
 * Create at runtime, not module scope: browser storage getters can throw, including during SSR.
 * Only call a provider after reserveAttempt returns true. Never undo a reservation on cancellation.
 */
export function createDevicePromptStorage(options: DevicePromptStorageOptions = {}): DevicePromptStorage {
  const session = options.sessionStorage === undefined ? browserStorage("sessionStorage") : options.sessionStorage;
  const local = options.localStorage === undefined ? browserStorage("localStorage") : options.localStorage;
  let quiet = !session || !local;
  const stayQuiet = (): DevicePromptVisitState => { quiet = true; return { status: "quiet" }; };

  function read(now = Date.now()): DevicePromptVisitState {
    if (quiet || !session || !local || !validTimestamp(now)) return stayQuiet();
    try {
      const visit = session.getItem(DEVICE_PROMPT_VISIT_KEY);
      if (visit !== null && visit !== "1") return stayQuiet();
      const dismissal = local.getItem(DEVICE_PROMPT_DISMISSAL_KEY);
      if (dismissal === null) return { status: "ready", visitUsed: visit === "1", dismissedAt: null };
      if (!/^(0|[1-9]\d{0,15})$/.test(dismissal)) return stayQuiet();
      const dismissedAt = Number(dismissal);
      if (!validTimestamp(dismissedAt) || dismissedAt > now) return stayQuiet();
      return { status: "ready", visitUsed: visit === "1", dismissedAt };
    } catch { return stayQuiet(); }
  }

  function reserveAttempt(input: DevicePromptReservationInput): boolean {
    if (!canAttemptDeviceAutoPrompt({ ...input, state: read(input.now) }) || !session) return false;
    try {
      // Synchronous storage write precedes all provider work, across coordinator instances.
      session.setItem(DEVICE_PROMPT_VISIT_KEY, "1");
      if (session.getItem(DEVICE_PROMPT_VISIT_KEY) !== "1") { stayQuiet(); return false; }
      return true;
    } catch { stayQuiet(); return false; }
  }

  function recordDismissal(source: DevicePromptDismissalSource, now = Date.now()): boolean {
    // Navigation, abort(), unsupported mediation and provider failures are not user dismissals.
    if (source !== "user") return false;
    if (quiet || !session || !local || !validTimestamp(now)) { stayQuiet(); return false; }
    try {
      session.setItem(DEVICE_PROMPT_VISIT_KEY, "1");
      local.setItem(DEVICE_PROMPT_DISMISSAL_KEY, String(now));
      if (session.getItem(DEVICE_PROMPT_VISIT_KEY) !== "1" || local.getItem(DEVICE_PROMPT_DISMISSAL_KEY) !== String(now)) {
        stayQuiet(); return false;
      }
      return true;
    } catch { stayQuiet(); return false; }
  }

  return { read, reserveAttempt, recordDismissal };
}
