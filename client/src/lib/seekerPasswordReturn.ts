import { safeSignInReturnTo, signInPagePath } from "@shared/authReturnTo";

/**
 * AUTH-seeker-password-reset-return (D-1354): where the seeker's password-recovery links go.
 * The sign-in page already knows the destination a seeker asked for (seekerSignInReturnTo); these
 * helpers carry that same safe same-origin destination through Forgot password?, the reset email and
 * the reset page's sign-in links. A missing destination, the default /explore and every unsafe value
 * leave today's bare /forgot-password and /sign-in links, so a seeker with no destination sees no change.
 */
const SEEKER_DEFAULT_RETURN_TO = "/explore";
const FALLBACK_ORIGIN = "https://skipwait.me";

function originOf(origin?: string): string {
  return origin ?? (typeof window === "undefined" ? FALLBACK_ORIGIN : window.location.origin);
}

/** The safe seeker destination to carry, or undefined when the bare link stands. */
export function seekerPasswordReturnTo(returnTo?: string | null, origin?: string): string | undefined {
  const safe = safeSignInReturnTo(returnTo, originOf(origin));
  return safe && safe !== SEEKER_DEFAULT_RETURN_TO ? safe : undefined;
}

/** Where a seeker's "Forgot password?" link goes: carries a safe destination, else today's bare path. */
export function seekerForgotPasswordHref(returnTo?: string | null, origin?: string): string {
  const safe = seekerPasswordReturnTo(returnTo, origin);
  return safe ? `/forgot-password?${new URLSearchParams({ returnTo: safe })}` : "/forgot-password";
}

/** Where a seeker's "Back to sign in" / "Go to sign in" link goes: carries a safe destination, else today's bare path. */
export function seekerSignInHref(returnTo?: string | null, origin?: string): string {
  const safe = seekerPasswordReturnTo(returnTo, origin);
  return safe ? signInPagePath(safe, originOf(origin)) : "/sign-in";
}
