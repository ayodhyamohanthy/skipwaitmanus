import { signInPagePath } from "@shared/authReturnTo";

/**
 * SHELL-public-header-signin-return (D-1369): a static public page's header Sign in returns to
 * the page the seeker was reading. Built on the one shared sign-in URL generator with the
 * production origin, so unsafe values, the auth pages and the documented exclusions (/ and
 * /pricing) keep today's bare /sign-in link.
 */
const STATIC_ORIGIN = "https://skipwait.me";

export function staticSignInHref(path: string): string {
  return signInPagePath(path, STATIC_ORIGIN);
}
