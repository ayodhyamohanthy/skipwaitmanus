import { REFER_DOOR_ROUTE } from "@shared/referDoorContent";
import { referDoorArrival, referDoorArrivalReturnTo, referDoorRequestId } from "@shared/referDoorArrival";
import { normalizeAlertDomain } from "@shared/alerts";

/** Same bound as GoalVerify's INVITE_CODE (D-1362) and its coverage invite read (D-1340). */
const INVITE_CODE = /^[A-Za-z0-9_-]{1,64}$/;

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

/** The path and query of a safe referrer page (`/referrer?...` or `/queue?...`), or null for any other path or unsafe value. A hash is never part of the page. */
function referrerPage(currentPath: string): { path: "/referrer" | "/queue"; query: URLSearchParams } | null {
  const safe = safeReturnTo(currentPath);
  if (safe === "/referrer-setup") return null;
  const hashAt = safe.indexOf("#");
  const withoutHash = hashAt === -1 ? safe : safe.slice(0, hashAt);
  const queryAt = withoutHash.indexOf("?");
  const path = queryAt === -1 ? withoutHash : withoutHash.slice(0, queryAt);
  if (path !== "/referrer" && path !== "/queue") return null;
  return { path, query: new URLSearchParams(queryAt === -1 ? "" : withoutHash.slice(queryAt + 1)) };
}

/**
 * REFER-page-header-return (D-1375) / REFER-wall-link-header-return (D-1389): the referrer pages
 * whose own signed-out CTA keeps the page (`referDoorHref(page)`); the header Sign in keeps the
 * same page for them.
 */
const STANDALONE_REFERRER_PAGES: ReadonlySet<string> = new Set([
  "/referrer-home",
  "/referrer/impact",
  "/referrer/find-candidates",
  "/referrer/wall-link",
  "/verified-history",
  "/drives/new",
  "/post-opportunity",
]);

/** One of the standalone referrer pages with its query and hash dropped, or null for any other path or unsafe value. */
function standaloneReferrerPage(currentPath: string): string | null {
  const safe = safeReturnTo(currentPath, "");
  if (!safe) return null;
  const cut = safe.search(/[?#]/);
  const path = cut === -1 ? safe : safe.slice(0, cut);
  return STANDALONE_REFERRER_PAGES.has(path) ? path : null;
}

/** The query of a safe `/verify?...` path, or null for any other path or unsafe value. */
function verifyPageQuery(currentPath: string): URLSearchParams | null {
  const safe = safeReturnTo(currentPath, "");
  if (!safe) return null;
  const queryAt = safe.indexOf("?");
  const path = queryAt === -1 ? safe : safe.slice(0, queryAt);
  if (path !== "/verify") return null;
  return new URLSearchParams(queryAt === -1 ? "" : safe.slice(queryAt + 1));
}

/** A `/referrer?request=<n>` or `/queue?request=<n>` request target (base-10 positive safe integer), or null. */
function referrerRequestReturnTo(currentPath: string): string | null {
  const page = referrerPage(currentPath);
  if (!page) return null;
  const request = referDoorRequestId(page.query.get("request"));
  return request === null ? null : `${page.path}?request=${request}`;
}

/**
 * REFER-verify-invite-header-return (D-1362): the safe target for a `/verify` link, keeping at least
 * one valid part in fixed order: `invite` (GoalVerify's INVITE_CODE), `company` (normalised by
 * normalizeAlertDomain), and `returnTo` only when it is a request target (`/referrer?request=<n>`
 * or `/queue?request=<n>`). Unknown or invalid parts are dropped; null means fall back to the
 * referrer setup default.
 */
function verifyReturnTo(currentPath: string): string | null {
  const query = verifyPageQuery(currentPath);
  if (!query) return null;
  const parts: string[] = [];
  const invite = query.get("invite")?.trim() ?? "";
  if (INVITE_CODE.test(invite)) parts.push(`invite=${encodeURIComponent(invite)}`);
  const company = normalizeAlertDomain(query.get("company"));
  if (company) parts.push(`company=${encodeURIComponent(company)}`);
  const rawReturnTo = query.get("returnTo");
  const requestReturnTo = rawReturnTo ? referrerRequestReturnTo(rawReturnTo) : null;
  if (requestReturnTo) parts.push(`returnTo=${encodeURIComponent(requestReturnTo)}`);
  return parts.length ? `/verify?${parts.join("&")}` : null;
}

/**
 * REFER-invite-mode-shell-entry (D-1391): a `/invite?mode=invite` referrer-network invitation page keeps
 * its exact target through the door (unknown query parameters dropped); `/invite` with no query (the
 * seeker demand panel), any other mode and unsafe values return null for the setup fallback.
 */
function inviteReturnTo(currentPath: string): string | null {
  const safe = safeReturnTo(currentPath, "");
  if (!safe) return null;
  const queryAt = safe.indexOf("?");
  const path = queryAt === -1 ? safe : safe.slice(0, queryAt);
  if (path !== "/invite") return null;
  const query = new URLSearchParams(queryAt === -1 ? "" : safe.slice(queryAt + 1));
  return query.get("mode") === "invite" ? "/invite?mode=invite" : null;
}

/**
 * REFER-request-verify-return (D-1281) / REFER-queue-request-return (D-1356) /
 * REFER-page-header-return (D-1375) / REFER-wall-link-header-return (D-1389): the safe return
 * target for a referrer page's current path and query. A `/referrer?request=<n>` or
 * `/queue?request=<n>` with a positive safe-integer request keeps that path with only the request
 * (base-10 digits, the same rule as referDoorRequestId). A standalone referrer page
 * (`/referrer-home`, `/referrer/impact`, `/referrer/find-candidates`, `/referrer/wall-link`,
 * `/verified-history`, `/drives/new`, `/post-opportunity`) or bare `/queue` (no `request`
 * parameter) keeps its path with query and hash dropped. Anything unsafe, off-origin, invalid-request
 * or without a kept target falls back to the referrer setup default.
 */
export function referrerPageReturnTo(currentPath: string): string {
  const page = referrerPage(currentPath);
  if (!page) return standaloneReferrerPage(currentPath) ?? "/referrer-setup";
  const request = referDoorRequestId(page.query.get("request"));
  if (request !== null) return `${page.path}?request=${request}`;
  if (page.path === "/queue" && !page.query.has("request")) return "/queue";
  return "/referrer-setup";
}

/**
 * REFER-coverage-invite-header-return (D-1340) / REFER-queue-request-return (D-1356) /
 * REFER-verify-invite-header-return (D-1362) / REFER-page-header-return (D-1375) /
 * REFER-wall-link-header-return (D-1389) / REFER-invite-mode-shell-entry (D-1391): the safe return
 * target for a referrer shell's door links (Sign in and Refer / Give a referral). A valid `request`
 * is kept on its own page (`/referrer` or `/queue`) as referrerPageReturnTo does; a `/verify` link
 * keeps its validated invite, company and request returnTo; a standalone referrer page (including
 * `/referrer/wall-link`, or bare `/queue` with no `request` parameter) keeps its path with query
 * and hash dropped; an invite-mode page (`/invite?mode=invite`) keeps its target; otherwise a
 * coverage invite link (`company` + `invite`) keeps its normalised company and invite code through
 * the door and sign-in so verify-work-email can fulfil the invitation (D-1004), and a company-only
 * colleague invite link (`/referrer?company=<domain>`, no invite code) keeps its normalised company
 * (REFER-colleague-invite-header-return, D-2201). Anything unsafe or off-origin falls back to the
 * referrer setup default.
 */
export function referrerDoorReturnTo(currentPath: string): string {
  const verify = verifyReturnTo(currentPath);
  if (verify) return verify;
  const request = referrerRequestReturnTo(currentPath);
  if (request) return request;
  const inviteMode = inviteReturnTo(currentPath);
  if (inviteMode) return inviteMode;
  const page = referrerPage(currentPath);
  if (!page) return standaloneReferrerPage(currentPath) ?? "/referrer-setup";
  if (page.path === "/queue") return page.query.has("request") ? "/referrer-setup" : "/queue";
  const company = normalizeAlertDomain(page.query.get("company"));
  const invite = page.query.get("invite")?.trim() ?? "";
  if (company && INVITE_CODE.test(invite)) return `/referrer?company=${encodeURIComponent(company)}&invite=${encodeURIComponent(invite)}`;
  if (company) return `/referrer?company=${encodeURIComponent(company)}`;
  return "/referrer-setup";
}

/**
 * REFER-shared-pages-give-referral-return (D-2800000): the shared `/inbox` and `/conversation/<n>`
 * pages whose shell give-referral link keeps the page through the door, the same target the page's
 * own work-email link carries. `/inbox` drops its query and hash; a `/conversation/<n>` with a positive
 * safe-integer id (`referDoorRequestId`'s acceptance) keeps `from=inbox` only when it is exactly inbox
 * (D-716/D-853) and drops every other query parameter and the hash. Any other path (including
 * `/requests`) or unsafe value returns null, so seeker routes keep the bare `/refer` (D-1340).
 */
export function sharedPageReferrerReturnTo(currentPath: string): string | null {
  const safe = safeReturnTo(currentPath, "");
  if (!safe) return null;
  const hashAt = safe.indexOf("#");
  const withoutHash = hashAt === -1 ? safe : safe.slice(0, hashAt);
  const queryAt = withoutHash.indexOf("?");
  const path = queryAt === -1 ? withoutHash : withoutHash.slice(0, queryAt);
  if (path === "/inbox") return "/inbox";
  if (!path.startsWith("/conversation/")) return null;
  const request = referDoorRequestId(path.slice("/conversation/".length));
  if (request === null) return null;
  const query = new URLSearchParams(queryAt === -1 ? "" : withoutHash.slice(queryAt + 1));
  return query.get("from") === "inbox" ? `/conversation/${request}?from=inbox` : `/conversation/${request}`;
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

/**
 * REFER-invite-mode-shell-entry (D-1391): the location-aware referrer-surface predicate for the shells.
 * `/invite` stays a shared path for its seeker request panel (mode=request, the default), but invite mode
 * (`/invite?mode=invite`) is the referrer-network "Invite someone inside." page; every other route answers
 * exactly as isReferrerSurfacePath(path) does.
 */
export function isReferrerSurfaceLocation(path: string, search: string): boolean {
  if (isReferrerSurfacePath(path)) return true;
  if (path !== "/invite") return false;
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  return params.get("mode") === "invite";
}
