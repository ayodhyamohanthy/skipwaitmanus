// PERF-phone-budget-2500-next, BUG-5898: the signed-in hint cookie the early prefetch script
// (client/public/sw-prefetch.js) reads. It holds only "1" and never authenticates anything — the
// server still enforces the session on every read. It is set on HTML responses when the session
// cookie is present and cleared when it is gone.
//
// Both HTML paths apply this one rule: the Express server (server/_core/staticAssets.ts) and the
// Cloudflare Pages middleware (functions/_middleware.ts). Production HTML pages are served by
// Pages, so a rule that runs only on Express never reaches a visitor: without the hint cookie the
// first-visit /inbox prefetch stays on the slow serial path (BUG-5898, 12929 ms on slow 4G).
import { COOKIE_NAME } from "./const";

export const SIGNED_IN_HINT_COOKIE = "sw_signed_in";
const HINT_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

export type SignedInHintAction = { kind: "set" } | { kind: "clear" } | null;

/** One cookie's value from a Cookie request header, or null when absent or blank. */
function cookieValue(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      return value || null;
    }
  }
  return null;
}

/** What an HTML response must do to the hint cookie for this request's Cookie header. */
export function signedInHintAction(cookieHeader: string | null | undefined): SignedInHintAction {
  if (cookieValue(cookieHeader, COOKIE_NAME)) return { kind: "set" };
  return cookieValue(cookieHeader, SIGNED_IN_HINT_COOKIE) ? { kind: "clear" } : null;
}

/** The Set-Cookie value for a set or clear action; readable by document.cookie (never HttpOnly). */
export function signedInHintSetCookie(action: SignedInHintAction, secure: boolean): string | null {
  if (!action) return null;
  const value = action.kind === "set" ? `${SIGNED_IN_HINT_COOKIE}=1; Max-Age=${HINT_MAX_AGE_SECONDS}` : `${SIGNED_IN_HINT_COOKIE}=; Max-Age=0`;
  return `${value}; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`;
}
