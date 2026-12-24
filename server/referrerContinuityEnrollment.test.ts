// D-057-referrer-continuity.enrollment-cutover (packet step 4): the existing in-portal work-email
// enrollment endpoint keeps today's behavior while the employment-change switch is off; once on, a
// managed referrer cannot change employer or leave a gap through the older path, while rechecking
// the same current employer stays the existing authorized operation.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

type Gate = { managed: boolean; currentCompanyDomain: string | null } | undefined;

function setup(options: {
  enabled: boolean;
  gate?: Gate;
  verifiedPersonalEmail?: boolean;
  completeError?: string;
}) {
  const app = express();
  app.use(express.json());
  const complete = vi.fn(async ({ email }: { email: string }) => {
    if (options.completeError) throw new Error(options.completeError);
    return { workEmailDomain: email.split("@")[1] ?? "", reward: { rewarded: false }, replayed: false };
  });
  const saveVerified = vi.fn(async (_userId: number, email: string) => {
    if (options.completeError) throw new Error(options.completeError);
    return { workEmailDomain: email.split("@")[1] ?? "" };
  });
  const readGate = vi.fn(async () => options.gate);
  const notify = vi.fn(async () => {});
  const record = vi.fn(async () => {});
  registerPrivateReferralRoutes(app, {
    getBlockedReferralRequestIds: async () => new Set<number>(),
    resolveIdentity: async req => req.header("x-test-user") ? {
      account: { id: Number(req.header("x-test-user")), openId: "workos-test" },
      ...(options.verifiedPersonalEmail
        ? { emailAddresses: [{ emailAddress: "person@gmail.com", verification: { status: "verified" } }] }
        : {}),
    } : undefined,
    completeWorkEmailOtpEnrollment: complete,
    saveVerifiedWorkEmail: saveVerified,
    notifySeekerAlertsForCompany: notify,
    recordActivity: record,
    employmentChangeEnabled: () => options.enabled,
    readEmploymentChangeGate: readGate,
  } as unknown as PrivateReferralRouteDeps);
  return { app, complete, saveVerified, readGate, notify, record };
}

const MANAGED_ACME: Gate = { managed: true, currentCompanyDomain: "acme.com" };
const MANAGED_GAP: Gate = { managed: true, currentCompanyDomain: null };
const LEGACY: Gate = { managed: false, currentCompanyDomain: null };

const post = (app: express.Express, email: string, extra: Record<string, unknown> = {}) =>
  request(app).post("/api/company-referrals/verify-work-email").set("x-test-user", "7").send({ email, receipt: "receipt-7", ...extra });

describe("in-portal enrollment cutover (D-057 step 4)", () => {
  it("keeps today's behavior while the employment-change switch is off, even for a moved managed referrer", async () => {
    const { app, complete, readGate } = setup({ enabled: false, gate: MANAGED_ACME });
    const response = await post(app, "employee@beta.com");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ verified: true, workEmailDomain: "beta.com" });
    expect(complete).toHaveBeenCalledWith({ receipt: "receipt-7", email: "employee@beta.com", userId: 7, inviteCode: undefined });
    expect(readGate).not.toHaveBeenCalled();
  });

  it("refuses a managed referrer's move to a new company through the old endpoint and performs no writes", async () => {
    const { app, complete, saveVerified, readGate, notify, record } = setup({ enabled: true, gate: MANAGED_ACME });
    const response = await post(app, "employee@beta.com");
    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: "Your work email is already linked to your current company. To change your company, use the work email change option in Settings.",
      code: "employment_change_required",
    });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(readGate).toHaveBeenCalledWith(7);
    expect(complete).not.toHaveBeenCalled();
    expect(saveVerified).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalledWith(expect.objectContaining({ action: "work_email.enrolled" }));
  });

  it("refuses a managed referrer in a gap from enrolling through the old endpoint", async () => {
    const { app, complete, readGate } = setup({ enabled: true, gate: MANAGED_GAP });
    const response = await post(app, "employee@beta.com");
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("employment_change_required");
    expect(readGate).toHaveBeenCalledWith(7);
    expect(complete).not.toHaveBeenCalled();
  });

  it("still lets a managed referrer recheck the same current employer through the existing flow", async () => {
    const { app, complete, readGate } = setup({ enabled: true, gate: MANAGED_ACME });
    const response = await post(app, "employee@acme.com");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ verified: true, workEmailDomain: "acme.com" });
    expect(readGate).toHaveBeenCalledWith(7);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("keeps first-time and legacy enrollment behavior when the person has no managed employment", async () => {
    const { app, complete } = setup({ enabled: true, gate: LEGACY });
    const response = await post(app, "employee@beta.com");
    expect(response.status).toBe(200);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("fails closed with 503 when the employment gate cannot read current employment", async () => {
    const { app, complete, readGate } = setup({ enabled: true, gate: undefined });
    const response = await post(app, "employee@beta.com");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "Work-email verification is unavailable right now" });
    expect(readGate).toHaveBeenCalledWith(7);
    expect(complete).not.toHaveBeenCalled();
  });

  it("leaves the personal-email validation refusal intact rather than reporting an employment change", async () => {
    const { app, saveVerified, readGate } = setup({
      enabled: true, gate: MANAGED_ACME, verifiedPersonalEmail: true, completeError: "Use a verified company email, not a personal email domain",
    });
    const response = await post(app, "person@gmail.com");
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/personal email domain/i);
    expect(readGate).not.toHaveBeenCalled();
    expect(saveVerified).toHaveBeenCalledTimes(1);
  });
});
