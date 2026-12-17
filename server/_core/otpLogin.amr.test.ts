// D-057-session-gate (§0 item 2; red first): the work-email code login is the
// one sign-in that mints the amr claim.
// D-057 cutover step 5 (.otp-canonical): it signs the canonical account in, with the proved work alias as its credential.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ verifyCode: vi.fn(async () => true), resolveLoginIdentity: vi.fn(async () => ({ id: 7, openId: "user_personal", canonicalPersonId: 3, name: "E", role: "user", suspended: false })), getVerifiedWorkEmailAccess: vi.fn(async () => ({ workEmailDomain: "acme.com" })), saveVerifiedWorkEmail: vi.fn(), createSessionToken: vi.fn(async () => "signed-session"), getDb: vi.fn() }));
const aliasDb = (rows: Array<Record<string, unknown>>) => ({ select: () => ({ from: () => ({ where: () => ({ limit: async () => rows }) }) }) });
const workAlias = { openId: "workemail_employee@acme.com", canonicalPersonId: 3, canonicalUserId: 7, retiredAt: null, retiredEmploymentVersion: null, retirementReason: null };
vi.mock("../workEmailOtp", () => ({ workEmailOtpService: { verifyCode: mocks.verifyCode, sendCode: vi.fn(), checkCode: vi.fn(async (...args: unknown[]) => ((await mocks.verifyCode(...args)) ? { status: "ok" } : { status: "wrong" })) } }));
vi.mock("../authEvents", () => ({ recordAuthEvent: vi.fn() }));
vi.mock("../sentry", () => ({ captureServerError: vi.fn() }));
vi.mock("../db", () => ({ isWorkEmailDomain: () => true, resolveLoginIdentity: mocks.resolveLoginIdentity, getVerifiedWorkEmailAccess: mocks.getVerifiedWorkEmailAccess, saveVerifiedWorkEmail: mocks.saveVerifiedWorkEmail, getDb: mocks.getDb }));
vi.mock("./sdk", () => ({ SESSION_ACCESS_TTL_MS: 1, sdk: { createSessionToken: mocks.createSessionToken, revokeSession: vi.fn() } }));
vi.mock("./cookies", () => ({ getSessionCookieOptions: () => ({ httpOnly: true, sameSite: "lax", secure: false, path: "/" }) }));
import { registerReferrerOtpLoginRoutes } from "./otpLogin";

describe("work-email code login claim", () => {
  it("signs the canonical account in with amr work_email_otp and the work alias as its credential", async () => {
    mocks.getDb.mockResolvedValue(aliasDb([workAlias]));
    const app = express(); app.use(express.json()); registerReferrerOtpLoginRoutes(app);
    const response = await request(app).post("/api/auth/otp/verify").send({ email: "employee@acme.com", code: "123456" });
    expect(response.status).toBe(200);
    expect(mocks.createSessionToken).toHaveBeenCalledWith("user_personal", expect.objectContaining({ amr: "work_email_otp", credentialOpenId: "workemail_employee@acme.com" }));
  });
});
