// MOBILE-device-native (D-435 (3), packet docs/plans/MOBILE-app-experience.md):
// the phone's own features, each behind MOBILE_DEVICE_NATIVE and each with a
// working fallback. Nothing here reads the clipboard, vibrates or opens a share
// sheet unless the person just tapped the control that asks for it. No feature
// stores or sends what it reads; the Contacts API is deliberately not used.
import { useSyncExternalStore } from "react";

/**
 * On since MOBILE-device-native-release (D-538), together with the manifest's
 * share_target. Rollback: set false and remove share_target from the manifest.
 */
export const MOBILE_DEVICE_NATIVE = true;

let testOverride: boolean | null = null;
/** Test seam: production reads the constant above. */
export function setDeviceNativeForTests(value: boolean | null): void { testOverride = value; }
export function deviceNativeEnabled(): boolean { return testOverride ?? MOBILE_DEVICE_NATIVE; }

const PHONE_QUERY = "(max-width: 640px)";

function phoneMedia(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  try { return window.matchMedia(PHONE_QUERY); } catch { return null; }
}

function phoneDeviceNativeEnabled(): boolean {
  return deviceNativeEnabled() && (phoneMedia()?.matches ?? false);
}

function subscribePhone(onChange: () => void): () => void {
  if (!deviceNativeEnabled()) return () => {};
  const media = phoneMedia();
  media?.addEventListener?.("change", onChange);
  return () => media?.removeEventListener?.("change", onChange);
}

/** Phone controls follow media changes; native helpers also re-check at the tap. */
export function usePhoneDeviceNative(): boolean {
  return useSyncExternalStore(subscribePhone, phoneDeviceNativeEnabled, () => false);
}

/**
 * The manifest entry that puts SkipWait in Android's share sheet once installed.
 * `client/public/manifest.webmanifest` carries it exactly while the switch is on
 * (pinned by deviceNative.test.ts), so switching off removes both together.
 */
export const SHARE_TARGET_MANIFEST_ENTRY = Object.freeze({
  action: "/share-target",
  method: "GET",
  params: Object.freeze({ title: "title", text: "text", url: "url" }),
});

export type ShareOutcome = "shared" | "copied" | "cancelled" | "failed";
export type SharePayload = { title: string; text?: string; url: string };

type DeviceNavigator = Navigator & {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
  vibrate?: (pattern: number) => boolean;
};

function deviceNavigator(): DeviceNavigator | null {
  return typeof navigator === "undefined" ? null : (navigator as DeviceNavigator);
}

function errorName(error: unknown): string {
  return error instanceof DOMException || error instanceof Error ? error.name : "";
}

async function copyText(text: string): Promise<boolean> {
  const clipboard = deviceNavigator()?.clipboard;
  if (!clipboard || typeof clipboard.writeText !== "function") return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** True when a tap would open the phone's share sheet rather than copy. */
export function canNativeShare(payload?: SharePayload): boolean {
  if (!phoneDeviceNativeEnabled()) return false;
  const nav = deviceNavigator();
  if (!nav || typeof nav.share !== "function") return false;
  if (payload && typeof nav.canShare === "function") {
    try { return nav.canShare(payload); } catch { return false; }
  }
  return true;
}

/**
 * Share a link the way the phone does it, or copy it. A dismissed sheet is a
 * cancel (nothing copied, nothing shown as an error); a sheet that fails falls
 * back to copying; "failed" means neither worked, so the caller shows the link
 * for the person to copy by hand.
 */
export async function shareLink(payload: SharePayload): Promise<ShareOutcome> {
  const share = canNativeShare(payload) ? deviceNavigator()?.share : undefined;
  if (share) {
    try {
      await share.call(navigator, payload);
      return "shared";
    } catch (error) {
      if (errorName(error) === "AbortError") return "cancelled";
    }
  }
  return (await copyText(payload.url)) ? "copied" : "failed";
}

/** The one-tap Paste control is offered only where the browser can read the clipboard on a tap. */
export function canPasteFromClipboard(): boolean {
  if (!phoneDeviceNativeEnabled()) return false;
  const clipboard = deviceNavigator()?.clipboard;
  return Boolean(clipboard && typeof clipboard.readText === "function");
}

/** Reads the clipboard once, only when the person tapped Paste. Null when refused or unavailable. */
export async function readClipboardText(): Promise<string | null> {
  const clipboard = canPasteFromClipboard() ? deviceNavigator()?.clipboard : undefined;
  if (!clipboard) return null;
  try {
    const text = await clipboard.readText();
    const trimmed = text.trim();
    return trimmed ? trimmed : null;
  } catch {
    return null;
  }
}

/** A 10 ms tick on the one commit of a screen (Android; iOS has no vibrate and ignores it). */
export function hapticTick(): void {
  if (!phoneDeviceNativeEnabled()) return;
  const nav = deviceNavigator();
  if (!nav || typeof nav.vibrate !== "function") return;
  try { nav.vibrate(10); } catch { /* a blocked vibrate never breaks the commit */ }
}

const MAX_SHARED_LINK = 2048;
const WEB_LINK = /https?:\/\/[^\s<>"']+/i;

function webLink(candidate: string | null): string | null {
  if (!candidate) return null;
  const match = candidate.trim().match(WEB_LINK)?.[0]?.replace(/[).,;:!?]+$/, "");
  if (!match || match.length > MAX_SHARED_LINK) return null;
  try {
    const url = new URL(match);
    return url.protocol === "http:" || url.protocol === "https:" ? match : null;
  } catch {
    return null;
  }
}

/**
 * The job link from an Android share (GET /share-target?title=&text=&url=). Apps put
 * the link in `url` or inside `text` ("… https://… via LinkedIn"); anything
 * that is not one http(s) link of reasonable length is refused.
 */
export function extractSharedJobLink(params: URLSearchParams): string | null {
  return webLink(params.get("url")) ?? webLink(params.get("text")) ?? webLink(params.get("title"));
}
