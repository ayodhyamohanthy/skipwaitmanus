import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { OtpLockedError } from "../otpPolicy";
import type { OtpVerifyResult } from "../workEmailOtp";
import { answerCodeLimit, checkSignInCode, tooManyTriesWait } from "./otpCheckAnswer";

// P0-email-code-server (D-491 (3)): one answer for a code check refused by a limit or a lock, on every sign-in plane.
describe("the answer for a refused code check", () => {
  const answer = (result: OtpVerifyResult) => { const a = express(); a.get("/", (_req, res) => { if (!answerCodeLimit(res, result)) res.json({ answered: false }); }); return request(a).get("/"); };

  it("says how long to wait in plain words", () => {
    expect(tooManyTriesWait(42)).toBe("Too many tries. Wait 42 seconds, then enter the code again.");
    expect(tooManyTriesWait(1)).toBe("Too many tries. Wait 1 second, then enter the code again.");
  });

  it("answers a limit and a lock with 429 and Retry-After, and leaves ok and wrong to the route", async () => {
    const limited = await answer({ status: "rate_limited", retryAfterSeconds: 42 });
    expect(limited.status).toBe(429); expect(limited.headers["retry-after"]).toBe("42");
    expect(limited.body).toEqual({ error: tooManyTriesWait(42), retryAfterSeconds: 42 });
    const lockedUntil = new Date("2026-12-10T12:00:00.000Z");
    const locked = await answer({ status: "locked", retryAfterSeconds: 600, lockedUntil });
    expect(locked.status).toBe(429); expect(locked.headers["retry-after"]).toBe("600");
    expect(locked.body).toEqual({ error: "Too many tries. Try again later.", retryAfterSeconds: 600, lockedUntil: lockedUntil.toISOString() });
    expect((await answer({ status: "ok" })).body).toEqual({ answered: false });
    expect((await answer({ status: "wrong" })).body).toEqual({ answered: false });
  });

  it("maps a yes/no service and its thrown lock to the typed result", async () => {
    expect(await checkSignInCode({ verifyCode: async () => true }, "a@acme.com", "123456", {})).toEqual({ status: "ok" });
    expect(await checkSignInCode({ verifyCode: async () => false }, "a@acme.com", "123456", {})).toEqual({ status: "wrong" });
    const lockedUntil = new Date("2026-12-10T12:00:00.000Z");
    expect(await checkSignInCode({ verifyCode: async () => { throw new OtpLockedError(lockedUntil, 600); } }, "a@acme.com", "123456", {})).toEqual({ status: "locked", retryAfterSeconds: 600, lockedUntil });
    await expect(checkSignInCode({ verifyCode: async () => { throw new Error("db down"); } }, "a@acme.com", "123456", {})).rejects.toThrow("db down");
  });

  it("prefers the typed check when the service has one", async () => {
    const result = await checkSignInCode({ checkCode: async () => ({ status: "rate_limited", retryAfterSeconds: 9 }), verifyCode: async () => true }, "a@acme.com", "123456", {});
    expect(result).toEqual({ status: "rate_limited", retryAfterSeconds: 9 });
  });
});
