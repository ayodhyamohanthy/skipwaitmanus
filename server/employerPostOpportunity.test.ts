// EMPLOYER-post-urgent-role: proof that an approved employer can post an urgent
// role from the employer portal, and that nothing else can.
//
// The gap this closes: publishing an opportunity required a personal verified
// work email (POST /api/opportunities), which an approved employer account does
// not have to hold, so an approved employer had no way to post at all. The route
// below is the employer's own path; the approved account, not a work email, is
// the authority, and the company comes from the account rather than the body.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerEmployerRoutes, type EmployerRouteDeps } from "./employerRoutes";
import { EMPLOYER_POSTING_COMPENSATION_MAX, employerPostingDomain, readEmployerPosting } from "./employerPosting";

const employerIdentity = { account: { id: 11, openId: "workos_employer", role: "user" as const }, primaryEmail: { emailAddress: "hiring@northwind.example" } };

function deps(overrides: Partial<EmployerRouteDeps> = {}): EmployerRouteDeps {
  return {
    resolveIdentity: async () => employerIdentity,
    isEmployer: async () => true,
    ensureEmployerAccount: async () => ({}),
    getEmployerAccount: async () => ({ id: 1, userId: 11, companyName: "Northwind Robotics", billingEmail: "hiring@northwind.example", credits: 0, budgetMonthlyUsdCents: 0 }),
    listAnonymizedSeekerProfiles: async () => [],
    resolveEmployerTalentRef: async () => undefined,
    spendEmployerUnlockCredit: async () => ({ ok: true }),
    getUnlockedProfile: async () => ({}),
    requestEmployerTalentIntro: async () => ({ ok: true }),
    sponsorCompanyOpportunity: async () => ({}),
    endCompanyOpportunitySponsorship: async () => ({}),
    listSponsoredCompanyOpportunities: async () => [],
    listEmployerOpportunities: async () => [],
    listPartnerModules: async () => [],
    recordPartnerImpression: async () => undefined,
    recordPartnerClick: async () => ({ recorded: true }),
    listEmployerSpendHistory: async () => [],
    publishEmployerOpportunity: async userId => ({ id: 42, companyDomain: "northwind.example", kind: "hiring_now", roleTitle: "Battery engineer", userId }),
    ...overrides,
  };
}

function app(routeDeps: EmployerRouteDeps) {
  const server = express();
  server.use(express.json());
  registerEmployerRoutes(server, routeDeps);
  return server;
}

describe("POST /api/employer/opportunities", () => {
  it("posts the role for the signed-in approved employer and answers 201 with the created row", async () => {
    const publish = vi.fn(async (userId: number) => ({ id: 42, companyDomain: "northwind.example", kind: "hiring_now", roleTitle: "Battery engineer", userId }));
    const response = await request(app(deps({ publishEmployerOpportunity: publish })))
      .post("/api/employer/opportunities")
      .send({ roleTitle: "Battery engineer", targetRoleUrl: "https://northwind.example/careers/7", location: "Pune" });
    expect(response.status).toBe(201);
    expect(response.body.opportunity).toMatchObject({ id: 42, kind: "hiring_now", roleTitle: "Battery engineer" });
    // The employer's own account is the authority: the body never names a user or a company.
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0]).toBe(11);
  });

  it("refuses an account that is not an approved employer, and posts nothing", async () => {
    const publish = vi.fn(async () => ({}));
    const response = await request(app(deps({ isEmployer: async () => false, publishEmployerOpportunity: publish })))
      .post("/api/employer/opportunities")
      .send({ roleTitle: "Battery engineer", targetRoleUrl: "https://northwind.example/careers/7" });
    expect(response.status).toBe(403);
    expect(response.body.error).toBe("Employer access is required");
    expect(publish).not.toHaveBeenCalled();
  });

  it("refuses a request with no signed-in identity", async () => {
    const publish = vi.fn(async () => ({}));
    const response = await request(app(deps({ resolveIdentity: async () => undefined, publishEmployerOpportunity: publish })))
      .post("/api/employer/opportunities")
      .send({ roleTitle: "Battery engineer", targetRoleUrl: "https://northwind.example/careers/7" });
    expect(response.status).toBe(401);
    expect(publish).not.toHaveBeenCalled();
  });

  it("shows the server's own refusal sentence instead of a generic failure", async () => {
    const publish = vi.fn(async () => { throw new Error("Add the link to the role you are hiring for"); });
    const response = await request(app(deps({ publishEmployerOpportunity: publish })))
      .post("/api/employer/opportunities")
      .send({ roleTitle: "Battery engineer" });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Add the link to the role you are hiring for");
  });

  it("says posting is unavailable rather than pretending it posted when the dependency is missing", async () => {
    const response = await request(app(deps({ publishEmployerOpportunity: undefined })))
      .post("/api/employer/opportunities")
      .send({ roleTitle: "Battery engineer", targetRoleUrl: "https://northwind.example/careers/7" });
    expect(response.status).toBe(503);
    expect(response.body.error).toMatch(/Nothing was changed/);
  });

  it("keeps the listing and sponsorship reads working beside the new post route", async () => {
    const response = await request(app(deps())).get("/api/employer/opportunities");
    expect(response.status).toBe(200);
    expect(response.body.opportunities).toEqual([]);
  });
});

describe("readEmployerPosting", () => {
  it("trims the role and the link and keeps the optional facts", () => {
    expect(readEmployerPosting({ roleTitle: "  Battery engineer ", targetRoleUrl: " https://northwind.example/careers/7 ", location: " Pune ", compensation: " ₹18–24 LPA " }))
      .toEqual({ ok: true, value: { roleTitle: "Battery engineer", targetRoleUrl: "https://northwind.example/careers/7", location: "Pune", compensation: "₹18–24 LPA" } });
  });

  it("treats blank optional facts as absent rather than as empty strings", () => {
    const parsed = readEmployerPosting({ roleTitle: "Battery engineer", targetRoleUrl: "https://northwind.example/careers/7", location: "   ", compensation: "" });
    expect(parsed).toEqual({ ok: true, value: { roleTitle: "Battery engineer", targetRoleUrl: "https://northwind.example/careers/7", location: null, compensation: null } });
  });

  it.each([
    [{ targetRoleUrl: "https://northwind.example/careers/7" }, "Add the role you are hiring for"],
    [{ roleTitle: "   ", targetRoleUrl: "https://northwind.example/careers/7" }, "Add the role you are hiring for"],
    [{ roleTitle: "Battery engineer" }, "Add the link to the role you are hiring for"],
    [{ roleTitle: "Battery engineer", targetRoleUrl: "  " }, "Add the link to the role you are hiring for"],
  ])("refuses %j with its own sentence", (body, error) => {
    expect(readEmployerPosting(body)).toEqual({ ok: false, error });
  });

  it("refuses a role title or a pay line past its limit", () => {
    expect(readEmployerPosting({ roleTitle: "x".repeat(181), targetRoleUrl: "https://northwind.example/careers/7" })).toEqual({ ok: false, error: "Keep the role title under 180 characters" });
    expect(readEmployerPosting({ roleTitle: "Battery engineer", targetRoleUrl: "https://northwind.example/careers/7", compensation: "x".repeat(EMPLOYER_POSTING_COMPENSATION_MAX + 1) })).toEqual({ ok: false, error: "Keep the pay line under 80 characters" });
  });
});

describe("employerPostingDomain", () => {
  it("uses the directory company the employer account resolves to", () => {
    expect(employerPostingDomain({ companyName: "Northwind Robotics", billingEmail: "hiring@northwind.example" }, { domains: ["northwind.example", "northwind.co.uk"] }))
      .toEqual({ ok: true, domain: "northwind.example" });
  });

  it("accepts a domain-shaped company name when the directory has no match", () => {
    expect(employerPostingDomain({ companyName: "northwind.example", billingEmail: "founder@gmail.com" }, null)).toEqual({ ok: true, domain: "northwind.example" });
  });

  it("refuses an account that cannot name a company domain, and says what to do", () => {
    const result = employerPostingDomain({ companyName: "Northwind Robotics", billingEmail: "founder@gmail.com" }, null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/not linked to a company domain/);
  });
});
