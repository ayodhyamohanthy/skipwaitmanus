import { ONE_TAP_PAY_SIGNIN } from "@/lib/oneTap";
import { safeSignInReturnTo } from "@shared/authReturnTo";

/** Where a seeker lands after sign-in when no page asked for anywhere else. */
export const SEEKER_DEFAULT_RETURN_TO = "/explore";
const PASSKEY_MANAGEMENT = "/sign-in?passkeys=manage";

/**
 * The page a seeker returns to after signing in (D-095 one-tap: keep what they were doing).
 * Any same-site, non-auth, non-API page that asked for the sign-in gets the seeker back, so a
 * half-written request on /ask or /explore/:slug?open=1 is restored instead of dropped. Two
 * exceptions: the purchase page /premium is honoured only once its one-tap slice is QA'd
 * (VITE_ONE_TAP_PAY_SIGNIN), and passkey management, itself a sign-in page, is honoured exactly.
 */
export function seekerSignInReturnTo(requested: string | null | undefined, origin: string, oneTapPay: boolean = ONE_TAP_PAY_SIGNIN): string {
  if (requested === PASSKEY_MANAGEMENT) return PASSKEY_MANAGEMENT;
  const safe = safeSignInReturnTo(requested, origin);
  if (!safe) return SEEKER_DEFAULT_RETURN_TO;
  const path = new URL(safe, origin).pathname.toLowerCase().replace(/\/+$/, "");
  if (!oneTapPay && (path === "/premium" || path.startsWith("/premium/"))) return SEEKER_DEFAULT_RETURN_TO;
  return safe;
}
