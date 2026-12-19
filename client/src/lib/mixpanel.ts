/**
 * D-631: Mixpanel, loaded only after the visitor chooses "Accept all" in the cookie notice.
 *
 * Rules this module keeps (owner, 19 Dec 2026):
 * - Nothing initialises before consent, and nothing is queued for replay afterwards: an event that
 *   happened before consent is dropped, because a replayed pre-consent event is not consented.
 * - "Essential only" (and withdrawing consent later) opts the browser out; Mixpanel's own
 *   opt-out flag then keeps every later track call from sending.
 * - No email, token, free text or person id is ever passed in. The only identity is the one
 *   Mixpanel assigns itself.
 *
 * The snippet is loaded from Mixpanel's CDN rather than bundled, so the browser fetches it only
 * after consent; `functions/_middleware.ts` allows exactly its two hosts in the CSP.
 */
import { mixpanelToken } from "./mixpanelConfig";

interface MixpanelGlobal {
  init: (token: string, options?: Record<string, unknown>) => void;
  track: (event: string, properties?: Record<string, unknown>) => void;
  opt_out_tracking?: () => void;
  opt_in_tracking?: () => void;
}

declare global {
  interface Window {
    mixpanel?: MixpanelGlobal;
  }
}

export const MIXPANEL_SCRIPT_SRC = "https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js";

let initialized = false;
let loading = false;

export function isMixpanelActive(): boolean {
  return initialized;
}

function initialise(token: string): void {
  const sdk = typeof window === "undefined" ? undefined : window.mixpanel;
  if (!sdk || typeof sdk.init !== "function") return;
  try {
    sdk.init(token, {
      // No automatic page view: the four journey events are explicit, and a page view of a
      // single-use link would carry a token in its URL.
      track_pageview: false,
      // Mixpanel's own storage. This is the identity Mixpanel assigns; we send none of ours.
      persistence: "localStorage",
      // No IP address from the browser; the project must not need it for the journey shape.
      ip: false,
      api_host: "https://api-js.mixpanel.com",
      // Respect Do Not Track. A visitor who asked not to be tracked is not tracked.
      ignore_dnt: false,
      loaded: () => {
        initialized = true;
        loading = false;
      },
    });
    initialized = true;
    loading = false;
  } catch {
    loading = false;
  }
}

/**
 * Load and initialise the sink. Returns true once it is active. Call this only where consent is
 * already "all": the consent gate lives in `applyAnalyticsConsent`, not here.
 */
export function initMixpanel(): boolean {
  if (initialized || loading) return initialized;
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const token = mixpanelToken();
  if (!token) return false;
  if (window.mixpanel && typeof window.mixpanel.init === "function") {
    initialise(token);
    return initialized;
  }
  loading = true;
  try {
    const script = document.createElement("script");
    script.src = MIXPANEL_SCRIPT_SRC;
    script.async = true;
    script.onload = () => initialise(token);
    script.onerror = () => { loading = false; };
    document.head.appendChild(script);
  } catch {
    loading = false;
    return false;
  }
  return initialized;
}

/** One journey event. No-op until the sink is active, so consent gates every event. */
export function trackMixpanel(eventName: string, properties: Record<string, string | number | boolean> = {}): void {
  if (!initialized) return;
  const sdk = typeof window === "undefined" ? undefined : window.mixpanel;
  if (!sdk || typeof sdk.track !== "function") return;
  try {
    sdk.track(eventName, properties);
  } catch {
    /* analytics is best-effort */
  }
}

/** The visitor chose "Essential only" (or withdrew): stop sending, keep the module inert. */
export function optOutMixpanel(): void {
  if (typeof window === "undefined") return;
  try {
    window.mixpanel?.opt_out_tracking?.();
  } catch {
    /* analytics is best-effort */
  }
}
