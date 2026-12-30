import { z } from "zod";
import { readApiJson } from "@/lib/apiResponse";
import { SUPPLY_REWARD_RULES } from "@shared/supplyReward";

/** Work-email verification on the live endpoints: send a code, check it for an
 * enrollment receipt, then redeem that receipt so the referrer badge is real. */

export type TokenSource = () => Promise<string | null>;

const UNAVAILABLE = "Work-email verification is unavailable right now";
export const NETWORK_MESSAGE = "We couldn't reach skipwait.me. Check your connection and try again.";

const errorPayload = z.object({ error: z.string().optional(), retryAfterSeconds: z.number().optional() });
const sentPayload = z.object({ sent: z.literal(true) });
const verifiedPayload = z.object({ verified: z.literal(true), receipt: z.string().min(1) });
const enrolledPayload = z.object({
  verified: z.literal(true),
  workEmailDomain: z.string().nullish(),
  reward: z.object({ rewarded: z.boolean(), tokenCount: z.number().optional(), reason: z.string().optional() }).optional(),
});

/** D-055/D-064: the server-confirmed join-from-invite line; skipwait.me never pays referrers. */
export const JOINED_FROM_INVITE_MESSAGE = "You joined from an invite. The person who invited you gets one referral after their next referral request reaches a referrer. skipwait.me never pays referrers.";

/** D-473/D-064: under the live v2 supply reward the invitee's first decision unlocks the inviter's extra referral requests. */
export const JOINED_FROM_INVITE_PENDING_MESSAGE = `You joined from an invite. Your first decision on a referral request unlocks ${SUPPLY_REWARD_RULES.requestsPerCompany} extra referral requests for the person who invited you. skipwait.me never pays referrers.`;

/** status 0 = the request never got a response (offline, DNS, aborted). */
export class VerifyRequestError extends Error {
  readonly status: number;
  /** The server's Retry-After wait in seconds on a 429, when it named one. */
  readonly retryAfterSeconds?: number;
  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.name = "VerifyRequestError";
    this.status = status;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function post(path: string, body: Record<string, string>, getToken: TokenSource, fallback: string): Promise<Record<string, unknown>> {
  const token = await getToken();
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new VerifyRequestError(NETWORK_MESSAGE, 0);
  }
  const payload = await readApiJson<Record<string, unknown>>(response, fallback).catch((reason: unknown) => {
    throw new VerifyRequestError(reason instanceof Error ? reason.message : fallback, response.ok ? 502 : response.status);
  });
  if (!response.ok) {
    const parsed = errorPayload.safeParse(payload);
    const retry = parsed.success ? parsed.data.retryAfterSeconds ?? 0 : 0;
    const message = parsed.success && parsed.data.error ? parsed.data.error : fallback + (retry > 0 ? ` Try again in ${Math.ceil(retry / 60)} minutes.` : "");
    throw new VerifyRequestError(message, response.status, retry > 0 ? Math.ceil(retry) : undefined);
  }
  return payload;
}

export async function sendWorkEmailCode(email: string, getToken: TokenSource): Promise<void> {
  const payload = await post("/api/work-email/otp/send", { email }, getToken, UNAVAILABLE);
  if (!sentPayload.safeParse(payload).success) throw new VerifyRequestError("We could not send the verification code", 502);
}

/** Resolves the single-use enrollment receipt the server issues for a correct code. */
export async function checkWorkEmailCode(email: string, code: string, getToken: TokenSource): Promise<string> {
  const payload = await post("/api/work-email/otp/verify", { email, code }, getToken, UNAVAILABLE);
  const parsed = verifiedPayload.safeParse(payload);
  if (!parsed.success) throw new VerifyRequestError("We could not verify the code", 502);
  return parsed.data.receipt;
}

/** Redeems the receipt; only this call puts the verified company on the profile. D-064: a coverage invite code rides the same body once. */
export async function enrollWorkEmail(email: string, receipt: string, getToken: TokenSource, inviteCode?: string): Promise<{ rewarded: boolean; pendingFirstDecision: boolean }> {
  const body: Record<string, string> = { email, receipt };
  if (inviteCode) body.inviteCode = inviteCode;
  const payload = await post("/api/company-referrals/verify-work-email", body, getToken, "We could not confirm this work email");
  const parsed = enrolledPayload.safeParse(payload);
  if (!parsed.success) throw new VerifyRequestError("We could not confirm this work email", 502);
  return { rewarded: parsed.data.reward?.rewarded === true, pendingFirstDecision: parsed.data.reward?.reason === "pending_first_decision" };
}
