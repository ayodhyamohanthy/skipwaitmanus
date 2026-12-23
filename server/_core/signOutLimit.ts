// Sign-out allowance per client address (60 a minute, in process), shared by both sign-out routes
// (/api/auth/workos/logout and the referrer's /api/auth/otp/logout). Mobile carriers put many people
// behind one address, so it is generous; it only bounds how fast one network can drive session,
// step-up and WorkOS revocations. Spent before any session or provider work (D-437, D-491 (2)).
const SIGN_OUT_WINDOW_MS = 60_000;
const SIGN_OUT_MAX_PER_WINDOW = 60;
const SIGN_OUT_PRUNE_AT = 10_000;
const signOutCalls = new Map<string, { count: number; windowStart: number }>();

/** The refusal both routes send with 429 once a network has used its minute's allowance. */
export const SIGN_OUT_RATE_LIMITED = { error: "Too many sign-out attempts from this network. Wait a minute and try again.", code: "sign_out_rate_limited" } as const;

/** Counts one sign-out for this address; false once its allowance for the current minute is spent. */
export function allowSignOut(ip: string, nowMs = Date.now()): boolean {
  if (signOutCalls.size >= SIGN_OUT_PRUNE_AT) {
    for (const [key, entry] of Array.from(signOutCalls)) if (nowMs - entry.windowStart > SIGN_OUT_WINDOW_MS) signOutCalls.delete(key);
  }
  const current = signOutCalls.get(ip);
  if (!current || nowMs - current.windowStart > SIGN_OUT_WINDOW_MS) {
    signOutCalls.set(ip, { count: 1, windowStart: nowMs });
    return true;
  }
  if (current.count >= SIGN_OUT_MAX_PER_WINDOW) return false;
  current.count += 1;
  return true;
}
