import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";
import { referDoorArrival, referDoorArrivalReturnTo, referDoorRequestId } from "@shared/referDoorArrival";

/**
 * Where a signed-out REFERRER goes to sign in. FOUNDER-LOCKED (Oct 16 2026): referrer sign-in
 * is work-email OTP verification ONLY - never personal email, never social logins. Job seekers
 * keep the full sign-in (personal email + social). Every referrer-facing "Sign in" must use this
 * href, never SignInButton / openSignIn (those open the full job-seeker AuthKit sign-in).
 */
export function referrerSignInHref(returnTo = "/referrer-setup"): string {
  return `/sign-in?${new URLSearchParams({ intent: "referrer", returnTo: safeReturnTo(returnTo) })}`;
}

/**
 * REFER-password-reset-return: where a referrer's "Forgot password?" link goes. It always carries the
 * referrer intent and keeps a safe same-origin destination (for example /referrer?request=<id>); the
 * default /referrer-setup is omitted so a form with no destination renders today's plain forgot link.
 */
export function referrerForgotPasswordHref(returnTo?: string | null): string {
  const safe = safeReturnTo(returnTo);
  const params = new URLSearchParams({ intent: "referrer" });
  if (safe !== "/referrer-setup") params.set("returnTo", safe);
  return `/forgot-password?${params}`;
}

/**
 * Where a signed-out referrer entry goes first (D-508 (5), D-511 (1), D-973): the door asks the
 * employer-policy question and shows the five rules before the work-email sign-in. The safe
 * same-origin return target survives the door and the sign-in.
 */
export function referDoorHref(returnTo = "/referrer-setup"): string {
  return `${REFER_DOOR_ROUTE}?${new URLSearchParams({ returnTo: safeReturnTo(returnTo) })}`;
}

/** Same-origin paths only ("/x"), never "//host" or a scheme. */
export function safeReturnTo(value: string | null | undefined, fallback = "/referrer-setup"): string {
  return value && /^\/(?!\/)[^\s\\]*$/.test(value) ? value : fallback;
}

/**
 * REFER-door-arrival-return (D-1269): the destination a door link carries into sign-in.
 * A valid arrival request (company + positive safe-integer request) wins over an explicit
 * returnTo, because the link's subject is the request; otherwise a safe same-origin returnTo;
 * otherwise the referrer setup default. safeReturnTo stays the guard against unsafe targets.
 */
export function referDoorSignInReturnTo(search: string): string {
  const arrivalDestination = referDoorArrivalReturnTo(referDoorArrival(search));
  if (arrivalDestination) return arrivalDestination;
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  return safeReturnTo(params.get("returnTo"));
}

/**
 * REFER-request-verify-return (D-1281) / REFER-queue-request-return (D-1356): the safe return target
 * for a referrer page's current path and query. A `/referrer?request=<n>` or `/queue?request=<n>`
 * with a positive safe-integer request is kept (base-10 digits, the same rule as referDoorRequestId;
 * only the request parameter is kept); anything unsafe, off-origin or without a valid request falls
 * back to the referrer setup default.
 */
export function referrerPageReturnTo(currentPath: string): string {
  const safe = safeReturnTo(currentPath);
  if (safe === "/referrer-setup") return safe;
  const queryAt = safe.indexOf("?");
  const path = queryAt === -1 ? safe : safe.slice(0, queryAt);
  if (path !== "/referrer" && path !== "/queue") return "/referrer-setup";
  const request = referDoorRequestId(new URLSearchParams(queryAt === -1 ? "" : safe.slice(queryAt + 1)).get("request"));
  if (request === null) return "/referrer-setup";
  return `${path}?request=${request}`;
}

/**
 * Paths that are referrer surfaces (D-030, D-055, D-222, D-467, D-947): the shell's signed-out
 * Sign in opens the work-email sign-in, and the seeker allowance pill and early-bird claim offer
 * stay hidden. `/drive/:slug` (a public drive page for seekers too) and `/invite` (a seeker
 * request mode beside the referrer invite mode) stay shared surfaces.
 */
export function isReferrerSurfacePath(path: string): boolean {
  return /^\/(?:queue|referrer(?:\/|-|$)|verify(?:\/|$)|post-opportunity(?:\/|$)|drives\/new(?:\/|$)|verified-history(?:\/|$))/.test(path);
}
