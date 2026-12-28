/**
 * D-715: the four journey events the owner asked for, each carrying the experiment and channel
 * that the landing URL named, plus the source and device class. No identifier, no email, no free
 * text, no token: every property is one of the closed labels in `shared/journeyDimensions.ts`.
 *
 * The campaign labels are remembered for the visit in sessionStorage (a label, not a person), so
 * a visitor who lands on `?utm_campaign=referral-guide&utm_source=organic` and then reaches
 * /sign-in keeps the same experiment and channel without a cookie or a query string on the link.
 */
import { classifyDevice, classifySource, isBotUserAgent, readCampaign, NO_LABEL, type JourneyDimensions } from "@shared/journeyDimensions";
import { trackMixpanel } from "./mixpanel";

export const JOURNEY_EVENTS = {
  landingView: "landing_view",
  signupStart: "signup_start",
  signupComplete: "signup_complete",
  firstQualifiedAction: "first_qualified_action",
} as const;

/** The closed labels a completed seeker sign-in can carry; never a referrer method. */
export const SIGNUP_COMPLETE_METHODS = ["code", "link", "password", "social", "google", "passkey"] as const;
export type SignupCompleteMethod = (typeof SIGNUP_COMPLETE_METHODS)[number];

const CAMPAIGN_KEY = "skipwait:journey-campaign";

/**
 * Remember the closed experiment/channel labels the landing URL names, so a later sign-in carries them
 * without a consent gate (D-1245, D-1535). `search` defaults to the current URL's query when a window
 * exists; with no window it is safe and answers none/none.
 */
export function rememberJourneyCampaign(search?: string): { experiment: string; channel: string } {
  if (typeof window === "undefined") return { experiment: NO_LABEL, channel: NO_LABEL };
  const fromUrl = readCampaign(search ?? window.location.search);
  try {
    const stored = window.sessionStorage.getItem(CAMPAIGN_KEY);
    const parsed = stored ? JSON.parse(stored) as { experiment?: unknown; channel?: unknown } : null;
    const remembered = {
      experiment: typeof parsed?.experiment === "string" ? parsed.experiment : NO_LABEL,
      channel: typeof parsed?.channel === "string" ? parsed.channel : NO_LABEL,
    };
    // A URL that names an experiment wins and replaces the remembered one; a bare URL keeps it.
    const next = fromUrl.experiment !== NO_LABEL || fromUrl.channel !== NO_LABEL ? fromUrl : remembered;
    window.sessionStorage.setItem(CAMPAIGN_KEY, JSON.stringify(next));
    return next;
  } catch {
    return fromUrl;
  }
}

/** The dimensions every journey event carries. Safe to call before consent: it only reads labels. */
export function journeyDimensions(): JourneyDimensions {
  if (typeof window === "undefined") {
    return { source: "unknown", device: "unknown", experiment: NO_LABEL, channel: NO_LABEL };
  }
  const campaign = rememberJourneyCampaign();
  return {
    source: classifySource(document.referrer, window.location.host),
    device: classifyDevice(navigator.userAgent),
    experiment: campaign.experiment,
    channel: campaign.channel,
  };
}

/** Obvious crawlers and link-preview fetches are dropped before counting, never sent as a visit. */
function sendJourneyEvent(eventName: string, properties: Record<string, string | number | boolean>): void {
  if (typeof navigator !== "undefined" && isBotUserAgent(navigator.userAgent)) return;
  trackMixpanel(eventName, properties);
}

/**
 * The route prefixes a journey event may name. A closed list on purpose: a single-use link puts a token in
 * the path, and a token must never reach an analytics property. Anything not under one of these is
 * reported as "/other" rather than echoed back.
 */
const ROUTE_PREFIXES = [
  "/jobs", "/explore", "/pricing", "/plans", "/refer", "/sign-in", "/requests",
  // These three carry a token or a code in the path. Naming the prefix is safe precisely because only the
  // prefix is ever returned; the segment after it never reaches a property.
  "/fast", "/share-card", "/r",
] as const;

/** The pathname, stripped of its query and reduced to an allow-listed prefix. Never a token, never an id. */
export function normalizeRoute(route: string): string {
  const path = (route.split(/[?#]/)[0] ?? "").trim();
  if (path === "" || path === "/") return "/";
  const match = ROUTE_PREFIXES.find(prefix => path === prefix || path.startsWith(`${prefix}/`));
  return match ?? "/other";
}

/** A visitor opened a page. Called at consent and on every later route change, never on a bare mount. */
export function trackLandingView(route: string = "/"): void {
  sendJourneyEvent(JOURNEY_EVENTS.landingView, { ...journeyDimensions(), route: normalizeRoute(route) });
}

/** The sign-up screen opened for a signed-out seeker: the start of registration, not a completion. */
export function trackSignupStart(): void {
  sendJourneyEvent(JOURNEY_EVENTS.signupStart, { ...journeyDimensions() });
}

/**
 * A seeker sign-in completed, exactly once per completed method. `method` is one of the closed
 * labels in SIGNUP_COMPLETE_METHODS. Mixpanel's own distinct id is what separates a first-time
 * browser from a returning one; this event never carries an account id or an email.
 */
export function trackSignupComplete(method: SignupCompleteMethod): void {
  sendJourneyEvent(JOURNEY_EVENTS.signupComplete, { ...journeyDimensions(), method });
}

/**
 * The seeker's first request that the product delivered to a verified employee. Fired at the
 * moment the request is accepted by the server; `coverage` says what the send response knew
 * (visible, not_yet, unknown), because coverage can be decided after the send.
 */
export function trackFirstQualifiedAction(coverage: "visible" | "not_yet" | "unknown" = "unknown"): void {
  sendJourneyEvent(JOURNEY_EVENTS.firstQualifiedAction, { ...journeyDimensions(), coverage });
}
