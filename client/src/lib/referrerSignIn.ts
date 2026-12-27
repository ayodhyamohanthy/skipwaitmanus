import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";
import { referDoorArrival, referDoorArrivalReturnTo, referDoorRequestId } from "@shared/referDoorArrival";
import { normalizeAlertDomain } from "@shared/alerts";

/** Same bound as GoalReferrer's coverage invite read (REFER-coverage-invite-goal-otp). */
const COVERAGE_INVITE_CODE = /^[A-Za-z0-9_-]{1,64}$/;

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

/** The path and query of a safe referrer page (`/referrer?...` or `/queue?...`), or null for any other path or unsafe value. */
function referrerPage(currentPath: string): { path: "/referrer" | "/queue"; query: URLSearchParams } | null {
  const safe = safeReturnTo(currentPath);
  if (safe === "/referrer-setup") return null;
  const queryAt = safe.indexOf("?");
  const path = queryAt === -1 ? safe : safe.slice(0, queryAt);
  if (path !== "/referrer" && path !== "/queue") return null;
  return { path, query: new URLSearchParams(queryAt === -1 ? "" : safe.slice(queryAt + 1)) };
}

/**
 * REFER-request-verify-return (D-1281) / REFER-queue-request-return (D-1356): the safe return target
 * for a referrer page's current path and query. A `/referrer?request=<n>` or `/queue?request=<n>`
 * with a positive safe-integer request keeps that path with only the request (base-10 digits, the
 * same rule as referDoorRequestId); anything unsafe, off-origin or without a valid request falls
 * back to the referrer setup default.
 */
export function referrerPageReturnTo(currentPath: string): string {
  const page = referrerPage(currentPath);
  if (!page) return "/referrer-setup";
  const request = referDoorRequestId(page.query.get("request"));
  return request === null ? "/referrer-setup" : `${page.path}?request=${request}`;
}

/**
 * REFER-coverage-invite-header-return (D-1340) / REFER-queue-request-return (D-1356): the safe return
 * target for a referrer shell's door links (Sign in and Refer / Give a referral). A valid `request`
 * is kept on its own page (`/referrer` or `/queue`) as referrerPageReturnTo does; otherwise a
 * coverage invite link (`company` + `invite`) keeps its normalised company and invite code through
 * the door and sign-in so verify-work-email can fulfil the invitation (D-1004). Anything unsafe or
 * off-origin falls back to the referrer setup default.
 */
export function referrerDoorReturnTo(currentPath: string): string {
  const page = referrerPage(currentPath);
  if (!page) return "/referrer-setup";
  const request = referDoorRequestId(page.query.get("request"));
  if (request !== null) return `${page.path}?request=${request}`;
  const company = normalizeAlertDomain(page.query.get("company"));
  const invite = page.query.get("invite")?.trim() ?? "";
  if (company && COVERAGE_INVITE_CODE.test(invite)) return `/referrer?company=${encodeURIComponent(company)}&invite=${encodeURIComponent(invite)}`;
  return "/referrer-setup";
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
