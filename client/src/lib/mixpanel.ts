/**
 * D-715: Mixpanel, loaded only after the visitor chooses "Accept all" in the cookie notice.
 *
 * Rules this module keeps (owner, 19 Dec 2026):
 * - Nothing initialises before consent, and nothing from before consent is queued or replayed: an
 *   event that happened before consent is dropped, because a replayed pre-consent event is not
 *   consented. After consent, an event fired while the snippet is still loading waits for it, so
 *   a returning visitor's landing view is not lost to the CDN fetch.
 * - "Essential only" (and withdrawing consent later) opts the browser out; Mixpanel's own
 *   opt-out flag then keeps every later track call from sending. Accepting again opts back in.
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

type EventProperties = Record<string, string | number | boolean>;

let initialized = false;
let loading = false;
let optedOut = false;
let pending: Array<[string, EventProperties]> = [];

export function isMixpanelActive(): boolean {
  return initialized && !optedOut;
}

function flushPending(sdk: MixpanelGlobal): void {
  const queued = pending;
  pending = [];
  for (const [eventName, properties] of queued) {
    try {
      sdk.track(eventName, properties);
    } catch {
      /* analytics is best-effort */
    }
  }
}

/** The init options every load uses: no page view, no IP, Mixpanel's own storage, respect DNT. */
function mixpanelOptions(): Record<string, unknown> {
  return {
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
  };
}

/**
 * The snippet's global stub. Mixpanel's library reads `window.mixpanel` as the snippet's array
 * carrying `__SV` and the queued `[token, options, name]` init call; without it the library logs
 * `"mixpanel" object not initialized` and never creates the instance (found live 21 Dec 2026).
 */
function snippetStub(token: string, options: Record<string, unknown>): MixpanelGlobal {
  const stub = [] as unknown as MixpanelGlobal & { __SV: number; _i: unknown[] };
  stub.__SV = 1.2;
  stub._i = [[token, options, "mixpanel"]];
  return stub;
}

function initialise(token: string): void {
  const sdk = typeof window === "undefined" ? undefined : window.mixpanel;
  if (!sdk || typeof sdk.init !== "function") {
    loading = false;
    pending = [];
    return;
  }
  try {
    sdk.init(token, mixpanelOptions());
    initialized = true;
    loading = false;
    if (optedOut) {
      // Consent was withdrawn while the snippet loaded: never flush, and keep the browser opted out.
      pending = [];
      sdk.opt_out_tracking?.();
      return;
    }
    flushPending(sdk);
  } catch {
    loading = false;
    pending = [];
  }
}

/**
 * Load and initialise the sink. Returns true once it is active. Call this only where consent is
 * already "all": the consent gate lives in `applyAnalyticsConsent`, not here.
 */
export function initMixpanel(): boolean {
  if (initialized) {
    if (optedOut) {
      optedOut = false;
      try {
        (typeof window === "undefined" ? undefined : window.mixpanel)?.opt_in_tracking?.();
      } catch {
        /* analytics is best-effort */
      }
    }
    return true;
  }
  if (loading) return false;
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const token = mixpanelToken();
  if (!token) return false;
  optedOut = false;
  if (window.mixpanel && typeof window.mixpanel.init === "function") {
    initialise(token);
    return initialized;
  }
  loading = true;
  try {
    const options = mixpanelOptions();
    // The library reads the snippet's array stub on load; a stale stub without init is replaced.
    if (!window.mixpanel || typeof window.mixpanel.init !== "function") {
      window.mixpanel = snippetStub(token, options);
    }
    const script = document.createElement("script");
    script.src = MIXPANEL_SCRIPT_SRC;
    script.async = true;
    script.onload = () => initialise(token);
    script.onerror = () => { loading = false; pending = []; };
    document.head.appendChild(script);
  } catch {
    loading = false;
    pending = [];
    return false;
  }
  return initialized;
}

/**
 * One journey event. Dropped before consent or after withdrawal; once consent is "all" and the
 * snippet is still loading it is held and sent when the SDK is ready.
 */
export function trackMixpanel(eventName: string, properties: EventProperties = {}): void {
  if (optedOut) return;
  if (!initialized) {
    if (loading) pending.push([eventName, properties]);
    return;
  }
  const sdk = typeof window === "undefined" ? undefined : window.mixpanel;
  if (!sdk || typeof sdk.track !== "function") return;
  try {
    sdk.track(eventName, properties);
  } catch {
    /* analytics is best-effort */
  }
}

/** The visitor chose "Essential only" (or withdrew): stop sending, drop anything still waiting. */
export function optOutMixpanel(): void {
  optedOut = true;
  pending = [];
  if (typeof window === "undefined") return;
  try {
    window.mixpanel?.opt_out_tracking?.();
  } catch {
    /* analytics is best-effort */
  }
}
