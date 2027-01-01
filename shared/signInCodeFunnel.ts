// D-490 A3 (AUDIT-referrer-code-help): the contract for how far people get through the sign-in code
// step, counted from the existing auth events so admin flow health can show it. Counts only: no
// address, code, link or identity is ever part of it.
import { z } from "zod";

/** The auth events that already record every code send and verify (server/authEvents.ts). */
export const SIGN_IN_CODE_ACTIONS = ["auth.work_email_code_sent", "auth.work_email_code_verified", "auth.seeker_email_code"] as const;
/** A code stays live for 10 minutes (CODE_TTL_MS in server/workEmailOtp.ts); a send inside that window is a resend. */
export const SIGN_IN_CODE_LIFETIME_MS = 10 * 60 * 1000;
/** The flow-health read looks back this many days, matching the 1,000-row activity read. */
export const DEFAULT_CODE_FUNNEL_DAYS = 30;

export const signInCodeFunnelSchema = z.object({
  windowDays: z.number().int().positive(),
  sent: z.number().int().nonnegative(),
  /** Sends to a recipient that already had a live code (10 minutes). */
  resent: z.number().int().nonnegative(),
  verified: z.number().int().nonnegative(),
  /** Distinct recipients (keyed by the event's hashed email, plane included). */
  peopleSent: z.number().int().nonnegative(),
  peopleFinished: z.number().int().nonnegative(),
  /** Share of people who sent a code who then verified one; null when nobody was sent a code. */
  completionPct: z.number().int().min(0).max(100).nullable(),
});
export type SignInCodeFunnel = z.infer<typeof signInCodeFunnelSchema>;

export type SignInCodeRow = {
  action: string;
  outcome: string;
  metadata: string | null;
  createdAt: Date | string;
  /** D-4000000000 / ADMIN-signin-code-account-scope: the event's actor and joined account scope (role and suspension flags only; counts only, never an address). */
  actorUserId?: number | null;
  role?: string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  /** D-9000000000000000 / ADMIN-ops-signin-operator-email-scope: read only to compute the boolean operator-domain account exclusion; it never leaves the module or any response. */
  email?: string | null;
};
