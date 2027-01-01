import { safeAuthReturnTo } from "./authReturnTo";

/** D-510: released by AUTH-device-auto-prompt-release under D-538; no environment override. Rollback: set false. */
export const DEVICE_AUTO_PROMPT_ENABLED = true;
export const DEVICE_AUTO_PROMPT_QUIET_MS = 14 * 86_400_000;

export type DevicePromptIntent = "seeker" | "referrer";
export type DevicePromptSurface = DevicePromptIntent | "quiet";
export interface DevicePromptSurfaceInput {
  pathname: string;
  search?: string;
  /** Live local role, including a captured email-link plane r after fragment removal. */
  activeIntent?: DevicePromptIntent | null;
  /** Includes open drawers and saved request work; this policy never reads drafts. */
  requestInProgress?: boolean;
  origin?: string;
}
export type DevicePromptVisitState =
  | { status: "ready"; visitUsed: boolean; dismissedAt: number | null }
  | { status: "quiet" };
export interface DeviceAutoPromptAttemptInput {
  enabled?: boolean;
  authLoaded: boolean;
  signedIn: boolean;
  surface: DevicePromptSurface;
  state: DevicePromptVisitState;
  now: number;
}

const REFERRER_ROOTS = [
  "/refer", "/referrer", "/referrer-home", "/referrer-setup", "/verify", "/queue",
  "/post-opportunity", "/email-review", "/drives/new", "/verified-history",
];
const QUIET_ROOTS = [
  "/ask", "/request", "/start", "/r", "/fast", "/share-target",
  "/admin", "/admin-review", "/reviewer", "/reviewer-sign-in", "/forgot", "/forgot-password",
  "/reset", "/reset-password", "/manage", "/api", "/auth", "/inbox", "/conversation", "/thread",
];
const DEFAULT_ORIGIN = "https://skipwait.me";
const atRoot = (path: string, roots: readonly string[]) => roots.some(root => path === root || path.startsWith(`${root}/`));

function normalizedPath(pathname: string, origin: string): string | null {
  if (!pathname.startsWith("/") || /[?#]/.test(pathname)) return null;
  const safe = safeAuthReturnTo(pathname, origin);
  if (!safe) return null;
  try {
    const decoded = decodeURIComponent(new URL(safe, origin).pathname).toLowerCase();
    // Reject double encoding and encoded path/query separators rather than guess intent.
    if (/[%?#]/.test(decoded)) return null;
    return safeAuthReturnTo(decoded, origin) ?? null;
  } catch { return null; }
}

function classifyLocation(pathname: string, search: string, origin: string, depth: number): DevicePromptSurface {
  const path = normalizedPath(pathname, origin);
  if (!path || atRoot(path, QUIET_ROOTS)) return "quiet";
  // Physical referrer doors cannot become a personal-account audience through query/local state.
  if (atRoot(path, REFERRER_ROOTS)) return "referrer";
  if (search.length > 8192 || (search !== "" && !search.startsWith("?"))) return "quiet";
  const params = new URLSearchParams(search);
  const intents = params.getAll("intent");
  if (intents.length > 1 || (intents.length === 1 && intents[0] !== "seeker" && intents[0] !== "referrer")) return "quiet";
  const destinations = params.getAll("returnTo");
  if (destinations.length > 1) return "quiet";
  let destinationSurface: DevicePromptSurface = "seeker";
  if (destinations.length === 1) {
    if (depth >= 3) return "quiet";
    const safe = safeAuthReturnTo(destinations[0], origin);
    if (!safe) return "quiet";
    try {
      const destination = new URL(safe, origin);
      destinationSurface = classifyLocation(destination.pathname, destination.search, origin, depth + 1);
    } catch { return "quiet"; }
  }
  if (destinationSurface === "quiet") return "quiet";
  return intents[0] === "referrer" || destinationSurface === "referrer" ? "referrer" : "seeker";
}

/**
 * ONE-TAP-narrow-phone (23 Dec 2026): Google's One Tap prompt is a fixed-size 240px iframe the page cannot
 * place, so on a narrow phone it lands on top of the hero input and the create-account link. Measured on
 * production 64f62f284 at 320x780 and 360x780: the iframe spanned y 540-780 over an input at 575 and a CTA
 * at 631. It did not appear at 390 or wider, where it sits clear of both. So the prompt is asked for only
 * where it fits; the sign-in path itself is unchanged and still offered at every width by /sign-in.
 */
export const ONE_TAP_MIN_VIEWPORT_WIDTH = 390;

export function oneTapFitsViewport(width: number): boolean {
  return Number.isFinite(width) && width >= ONE_TAP_MIN_VIEWPORT_WIDTH;
}

/** Audience only: device support proves neither a saved passkey nor provider eligibility. */
export function classifyDevicePromptSurface(input: DevicePromptSurfaceInput): DevicePromptSurface {
  if (input.requestInProgress) return "quiet";
  const surface = classifyLocation(input.pathname, input.search ?? "", input.origin ?? DEFAULT_ORIGIN, 0);
  if (surface === "quiet" || surface === "referrer") return surface;
  return input.activeIntent === "referrer" ? "referrer" : "seeker";
}

/** The caller must synchronously reserve the visit before starting a provider. */
export function canAttemptDeviceAutoPrompt(input: DeviceAutoPromptAttemptInput): boolean {
  const { enabled = DEVICE_AUTO_PROMPT_ENABLED, authLoaded, signedIn, surface, state, now } = input;
  if (!enabled || authLoaded !== true || signedIn !== false || (surface !== "seeker" && surface !== "referrer")) return false;
  if (state.status !== "ready" || state.visitUsed !== false || !Number.isSafeInteger(now) || now < 0) return false;
  if (state.dismissedAt === null) return true;
  return Number.isSafeInteger(state.dismissedAt) && state.dismissedAt >= 0
    && now >= state.dismissedAt && now - state.dismissedAt >= DEVICE_AUTO_PROMPT_QUIET_MS;
}
