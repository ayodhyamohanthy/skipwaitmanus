import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

// P0-email-code-server (D-491): the in-portal work-email code counts the visitor's own address, and a limit on the
// check is answered as a limit, never as a wrong code.
describe("in-portal work-email code per real visitor (P0-email-code-server)", () => {
  const build = (verifyWorkEmailOtp: PrivateReferralRouteDeps["verifyWorkEmailOtp"]) => {
    const sendWorkEmailOtp = vi.fn(async () => ({ sent: true, reason: "sent" }));
    const issueWorkEmailEnrollmentReceipt = vi.fn(async ({ userId }: { userId: number }) => ({ receipt: `receipt-${userId}`, expiresAt: new Date(Date.now() + 60_000) }));
    const activity: Array<{ action: string; outcome: string; metadata?: Record<string, unknown> }> = [];
    const app = express(); app.set("trust proxy", true); app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 1, openId: "one" }, emailAddresses: [] }),
      getBlockedReferralRequestIds: async () => new Set<number>(),
      sendWorkEmailOtp, verifyWorkEmailOtp, issueWorkEmailEnrollmentReceipt,
      recordActivity: async (entry: { action: string; outcome: string; metadata?: Record<string, unknown> }) => { activity.push(entry); },
    } as unknown as PrivateReferralRouteDeps);
    return { app, sendWorkEmailOtp, issueWorkEmailEnrollmentReceipt, activity };
  };

  it("sends and checks with the visitor's own address", async () => {
    const verify = vi.fn(async () => ({ status: "ok" as const }));
    const w = build(verify);
    expect((await request(w.app).post("/api/work-email/otp/send").set("X-Forwarded-For", "198.51.100.21").send({ email: "employee@acme.com" })).status).toBe(200);
    expect(w.sendWorkEmailOtp).toHaveBeenCalledWith({ email: "employee@acme.com", ip: "198.51.100.21" });
    const res = await request(w.app).post("/api/work-email/otp/verify").set("X-Forwarded-For", "198.51.100.22").send({ email: "employee@acme.com", code: "123456" });
    expect(verify).toHaveBeenCalledWith({ email: "employee@acme.com", code: "123456", ip: "198.51.100.22" });
    expect(res.body).toMatchObject({ verified: true, receipt: "receipt-1" });
  });

  it("answers a rate-limited check with 429 and its wait, issues no receipt and records the limit", async () => {
    const w = build(vi.fn(async () => ({ status: "rate_limited" as const, retryAfterSeconds: 77 })));
    const res = await request(w.app).post("/api/work-email/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("77");
    expect(res.body).toEqual({ error: "Too many tries. Wait 77 seconds, then enter the code again.", retryAfterSeconds: 77 });
    expect(w.issueWorkEmailEnrollmentReceipt).not.toHaveBeenCalled();
    expect(w.activity).toEqual([expect.objectContaining({ action: "work_email.otp_verified", outcome: "denied", metadata: { domain: "acme.com", reason: "rate_limited" } })]);
  });

  it("answers a lock with 429 and the time it ends", async () => {
    const lockedUntil = new Date(Date.now() + 600_000);
    const w = build(vi.fn(async () => ({ status: "locked" as const, retryAfterSeconds: 600, lockedUntil })));
    const res = await request(w.app).post("/api/work-email/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: "Too many tries. Try again later.", retryAfterSeconds: 600, lockedUntil: lockedUntil.toISOString() });
  });

  it("still takes a yes/no answer: false is a wrong code", async () => {
    const w = build(vi.fn(async () => false));
    const res = await request(w.app).post("/api/work-email/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(res.status).toBe(400);
    expect(w.issueWorkEmailEnrollmentReceipt).not.toHaveBeenCalled();
  });
});
