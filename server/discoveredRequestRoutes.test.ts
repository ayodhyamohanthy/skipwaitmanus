import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicCompany } from "../shared/companies";
import { DiscoveredCompanyAddError } from "./discoveredCompanyAdd";
import { CoverageOpenedUpError } from "./planGates";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

const company: PublicCompany = { slug: "acme-verified", name: "Acme Corporation", initials: "AC", domains: ["acme.example"], industry: "", location: "", functions: [], blurb: "" };
const pick = { name: "Acme Corporation", domain: "acme.example" };
const unused = async (): Promise<never> => { throw new Error("Unexpected unrelated route dependency"); };

function setup(overrides: Partial<PrivateReferralRouteDeps> = {}) {
  const create = vi.fn<PrivateReferralRouteDeps["createCompanyReferralRequest"]>(async () => ({ requestId: 501, companyDomain: "acme.example", notifiedEmployees: 0, coverageStatus: "waiting_for_company_coverage" }));
  const add = vi.fn(async () => company);
  const app = express();
  app.use(express.json());
  registerPrivateReferralRoutes(app, {
    resolveIdentity: async req => req.header("x-user") ? { account: { id: 7, openId: "fictional-seeker" } } : undefined,
    dataUrlToBuffer: () => { throw new Error("Unexpected document parser"); },
    sanitizeDocumentName: () => { throw new Error("Unexpected document name"); },
    storagePut: unused, storageGetSignedUrl: unused, createReferralAttachment: unused,
    getAccessibleReferralAttachment: async (_userId, id) => id === 77 ? { id, ownerId: 7, fileName: "resume.pdf", mimeType: "application/pdf", fileSize: 20 } : undefined,
    saveVerifiedWorkEmail: unused, listCompanyReferralInbox: unused, claimCompanyReferralRequest: unused,
    extendReferredDeadlineTx: unused, stepBackFromReferral: unused, confirmReferredBySeeker: unused, lapseReferredTx: unused,
    getClaimedCompanyReferralDetail: unused, listPublicCompanyOpportunities: unused, publishCompanyOpportunity: unused,
    discoveredRequestEnabled: () => true,
    addDiscoveredCompany: add,
    createCompanyReferralRequest: create,
    ...overrides,
  });
  return { app, create, add };
}

function send(app: express.Express, extra: object = {}, signedIn = true) {
  const call = request(app).post("/api/company-referrals").set("Idempotency-Key", "worldwide-request-0001");
  if (signedIn) call.set("x-user", "7");
  return call.send({ discoveredCompany: pick, attachmentIds: [77], candidateMessage: "I built reliable tools and would like to join the engineering team.", ...extra });
}

afterEach(() => vi.restoreAllMocks());

describe("worldwide referral request boundary", () => {
  it("accepts a linkless request using only the server's admitted company and waiting expectation", async () => {
    const { app, create, add } = setup();
    const response = await send(app);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ requestId: 501, companyDomain: "acme.example", coverageStatus: "waiting_for_company_coverage" });
    expect(add).toHaveBeenCalledWith(7, pick, expect.any(String));
    expect(create).toHaveBeenCalledWith(7, expect.objectContaining({ selectedCompany: { name: company.name, domains: company.domains }, openCompanyRequest: true, expectedCoverage: "waiting_for_company_coverage", targetRoleUrl: undefined, attachmentIds: [77] }));
  });

  it("refuses the dormant path before source or creator calls", async () => {
    const { app, add, create } = setup({ discoveredRequestEnabled: () => false });
    expect((await send(app)).status).toBe(404);
    expect(add).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("requires sign-in and an owned resume before any directory addition", async () => {
    const { app, add, create } = setup();
    expect((await send(app, {}, false)).status).toBe(401);
    expect((await send(app, { attachmentIds: [88] })).status).toBe(400);
    expect((await send(app, { attachmentIds: [] })).status).toBe(400);
    expect(add).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses someone else's accessible resume rather than admitting a company", async () => {
    const { app, add, create } = setup({ getAccessibleReferralAttachment: async () => ({ id: 77, ownerId: 8, fileName: "other.pdf", mimeType: "application/pdf", fileSize: 20 }) });
    expect((await send(app)).status).toBe(400);
    expect(add).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([{ companySlug: "other" }, { catalogJobId: 4 }, { opportunityId: 5 }, { fastTrackCode: "a".repeat(24) }, { confirmedCompanyDomain: "other.example" }, { openCompanyRequest: true }])("refuses mixed or client-invented routing %j before admission", async extra => {
    const { app, add, create } = setup();
    expect((await send(app, extra)).status).toBe(400);
    expect(add).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("passes a typed source refusal and never calls the request creator", async () => {
    const { app, create } = setup({ addDiscoveredCompany: async () => { throw new DiscoveredCompanyAddError(400, "unverified_domain", "Search again and choose the official company."); } });
    const response = await send(app);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: "unverified_domain" });
    expect(create).not.toHaveBeenCalled();
  });

  it("provides a real company destination when coverage changes, without retrying a charge", async () => {
    const create = vi.fn(async () => { throw new CoverageOpenedUpError("acme.example"); });
    const { app } = setup({ createCompanyReferralRequest: create });
    const response = await send(app);
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: "company_coverage_changed", companySlug: company.slug });
    expect(create).toHaveBeenCalledTimes(1);
  });
});
