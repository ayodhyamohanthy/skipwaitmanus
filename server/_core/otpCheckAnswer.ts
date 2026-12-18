import type { Response } from "express";
import { OtpLockedError } from "../otpPolicy";
import type { OtpVerifyResult } from "../workEmailOtp";

/**
 * P0-email-code-server (D-491 (3)): one answer for a sign-in code check that was refused by a limit or a lock, so the
 * seeker code, the referrer work-email login and the in-portal work-email code all say the same thing.
 */
export function tooManyTriesWait(seconds: number): string {
  return `Too many tries. Wait ${seconds} ${seconds === 1 ? "second" : "seconds"}, then enter the code again.`;
}

type CodeChecker = {
  checkCode?: (email: string, code: string, context: { ip?: string; seeker?: boolean }) => Promise<OtpVerifyResult>;
  verifyCode: (email: string, code: string, context: { ip?: string; seeker?: boolean }) => Promise<boolean>;
};

/** The typed check when the service has one; a yes/no service (tests, older wiring) maps to ok/wrong, a thrown lock to locked. */
export async function checkSignInCode(service: CodeChecker, email: string, code: string, context: { ip?: string; seeker?: boolean }): Promise<OtpVerifyResult> {
  try {
    if (service.checkCode) return await service.checkCode(email, code, context);
    return (await service.verifyCode(email, code, context)) ? { status: "ok" } : { status: "wrong" };
  } catch (error) {
    if (error instanceof OtpLockedError) return { status: "locked", retryAfterSeconds: error.retryAfterSeconds, lockedUntil: error.lockedUntil };
    throw error;
  }
}

/** Answers 429 with Retry-After for a rate-limited or locked check and returns true; returns false for ok or wrong. */
export function answerCodeLimit(res: Response, result: OtpVerifyResult): boolean {
  if (result.status === "rate_limited") {
    res.set("Retry-After", String(result.retryAfterSeconds));
    res.status(429).json({ error: tooManyTriesWait(result.retryAfterSeconds), retryAfterSeconds: result.retryAfterSeconds });
    return true;
  }
  if (result.status === "locked") {
    res.set("Retry-After", String(result.retryAfterSeconds));
    res.status(429).json({ error: "Too many tries. Try again later.", retryAfterSeconds: result.retryAfterSeconds, lockedUntil: result.lockedUntil.toISOString() });
    return true;
  }
  return false;
}
