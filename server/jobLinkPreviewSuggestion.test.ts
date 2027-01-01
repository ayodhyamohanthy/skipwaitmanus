import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerJobLinkPreviewRoutes } from "./jobLinkPreviewRoutes";
import type { JobLinkPreview } from "./jobLinkPreview";

const WORKDAY = "https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/Senior-Engineer_JR1";
const SUGGESTION = { name: "NVIDIA", domain: "nvidia.com" };

function appWith(deps: Parameters<typeof registerJobLinkPreviewRoutes>[1]) {
  const app = express();
  // The preview route rate-limits per req.ip; trust the test header so each catalog case has its own rail.
  app.set("trust proxy", true);
  registerJobLinkPreviewRoutes(app, deps);
  return app;
}

let catalogIp = 0;
const postCatalog = (app: express.Express, url: string) => {
  catalogIp += 1;
  return request(app).post("/api/job-link/preview").set("X-Forwarded-For", `203.0.113.${catalogIp}`).send({ url });
};

describe("hosted link employer suggestion (BUG-3329)", () => {
  it("offers the Workday tenant as a confirmable suggestion without reading the host", async () => {
    const resolve = vi.fn(async () => undefined);
    const preview = vi.fn();
    const suggestEmployer = vi.fn(async () => SUGGESTION);
    const response = await request(appWith({ resolveEmployerDomainFromTargetUrl: resolve, preview, suggestEmployer }))
      .post("/api/job-link/preview").send({ url: WORKDAY });
    expect(response.status).toBe(200);
    expect(preview).not.toHaveBeenCalled();
    expect(resolve).toHaveBeenCalledOnce();
    expect(suggestEmployer).toHaveBeenCalledWith(WORKDAY);
    expect(response.body).toMatchObject({
      canonicalUrl: WORKDAY, status: "unreachable", employerConfidence: "unreachable", fetched: false,
      reason: "We couldn't read this link", companySuggestion: SUGGESTION,
    });
    expect(response.body.companyDomain).toBeUndefined();
    expect(response.headers["cache-control"]).toBe("public, max-age=15");
  });

  it("keeps strict resolution first: a resolved Workday company is verified, never only suggested", async () => {
    const resolve = vi.fn(async () => "nvidia.com");
    const suggestEmployer = vi.fn(async () => SUGGESTION);
    const response = await request(appWith({ resolveEmployerDomainFromTargetUrl: resolve, suggestEmployer }))
      .post("/api/job-link/preview").send({ url: WORKDAY });
    expect(response.body).toMatchObject({ status: "fresh", employerConfidence: "verified", companyDomain: "nvidia.com", fetched: false });
    expect(response.body.companySuggestion).toBeUndefined();
    expect(suggestEmployer).not.toHaveBeenCalled();
  });

  it.each([
    "https://acme.taleo.net/careersection/2/jobdetail.ftl?job=1",
    "https://acme.bamboohr.com/careers/42",
    "https://acme.icims.com/jobs/1/job",
    "https://acme.teamtailor.com/jobs/1",
    "https://acme.keka.com/careers/jobdetails/123",
  ])("offers a confirmable suggestion for the other hosted platform %s", async url => {
    const suggestEmployer = vi.fn(async () => ({ name: "Acme", domain: "acme.com" }));
    const response = await request(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, suggestEmployer }))
      .post("/api/job-link/preview").send({ url });
    expect(response.status).toBe(200);
    expect(suggestEmployer).toHaveBeenCalledOnce();
    expect(response.body).toMatchObject({ status: "unreachable", employerConfidence: "unreachable", companySuggestion: { name: "Acme", domain: "acme.com" } });
    expect(response.body.companyDomain).toBeUndefined();
  });

  it("adds the suggestion to a permitted hosted board the resolver could not name", async () => {
    const preview = vi.fn(async (url: string): Promise<JobLinkPreview> => ({
      canonicalUrl: url, status: "unreachable", employerConfidence: "unreachable", fetched: false,
      reason: "We couldn't reach this job link.", recoveryAction: "Choose the company that posted it.",
    }));
    const suggestEmployer = vi.fn(async () => ({ name: "Unknown Co", domain: "unknownco.com" }));
    const response = await request(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, suggestEmployer }))
      .post("/api/job-link/preview").send({ url: "https://jobs.lever.co/unknownco/123" });
    expect(preview).toHaveBeenCalledOnce();
    expect(response.body).toMatchObject({ status: "unreachable", companySuggestion: { name: "Unknown Co", domain: "unknownco.com" } });
    expect(response.body.companyDomain).toBeUndefined();
  });

  it("does not suggest a company for a direct domain or an aggregator link", async () => {
    const preview = vi.fn(async (url: string): Promise<JobLinkPreview> => ({
      canonicalUrl: url, status: "unreachable", employerConfidence: "unreachable",
      reason: "We couldn't reach this job link.", recoveryAction: "Check the link and try again.",
    }));
    const suggestEmployer = vi.fn(async () => SUGGESTION);
    const direct = await request(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, suggestEmployer }))
      .post("/api/job-link/preview").send({ url: "https://careers.example.com/jobs/1" });
    expect(direct.body.companySuggestion).toBeUndefined();
    const aggregator = await request(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, suggestEmployer }))
      .post("/api/job-link/preview").send({ url: "https://www.indeed.com/viewjob?jk=123" });
    expect(aggregator.body.companySuggestion).toBeUndefined();
    expect(suggestEmployer).not.toHaveBeenCalled();
  });

  it("keeps the honest unreachable preview when the suggestion lookup fails", async () => {
    const suggestEmployer = vi.fn(async () => { throw new Error("directory unavailable"); });
    const response = await request(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, suggestEmployer }))
      .post("/api/job-link/preview").send({ url: WORKDAY });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "unreachable", employerConfidence: "unreachable", reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it." });
    expect(response.body.companySuggestion).toBeUndefined();
  });
});

describe("catalog-listed board preview (START-catalog-preview, D-754)", () => {
  const ASHBY = "https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8";
  const LEVER = "https://jobs.lever.co/palantir/f10a06c2-0589-4b4b-8a4d-04deac23c82d";
  const GREENHOUSE = "https://job-boards.greenhouse.io/anthropic/jobs/5514560008";
  const MATCH = { companyDomain: "zapier.com", companyName: "Zapier", roleTitle: "Sr. Backend Engineer", closed: false };

  it("answers an Ashby catalog link fresh from the catalog without fetching or resolving", async () => {
    const lookupCatalogJob = vi.fn(async () => MATCH);
    const preview = vi.fn();
    const resolve = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: resolve, preview, lookupCatalogJob }), ASHBY);
    expect(response.status).toBe(200);
    expect(lookupCatalogJob).toHaveBeenCalledWith({ provider: "ashby", boardToken: "zapier", externalId: "b942f43e-6684-47f5-8caf-36af4cbfa7e8" });
    expect(preview).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      canonicalUrl: ASHBY, status: "fresh", employerConfidence: "verified",
      companyDomain: "zapier.com", companyName: "Zapier", roleTitle: "Sr. Backend Engineer",
      fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    });
    expect(response.headers["cache-control"]).toBe("public, max-age=120");
  });

  it("answers a Lever catalog link fresh from the catalog", async () => {
    const lookupCatalogJob = vi.fn(async () => ({ companyDomain: "palantir.com", companyName: "Palantir", roleTitle: "Forward Deployed Engineer", closed: false }));
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJob }), LEVER);
    expect(lookupCatalogJob).toHaveBeenCalledWith({ provider: "lever", boardToken: "palantir", externalId: "f10a06c2-0589-4b4b-8a4d-04deac23c82d" });
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      status: "fresh", employerConfidence: "verified", companyDomain: "palantir.com", companyName: "Palantir",
      roleTitle: "Forward Deployed Engineer", fetched: false, catalogListed: true,
    });
  });

  it("answers a Greenhouse catalog link fresh from the catalog and keeps the visible answer unchanged", async () => {
    const lookupCatalogJob = vi.fn(async () => ({ companyDomain: "anthropic.com", companyName: "Anthropic", roleTitle: "Research Operations, Security Labs", closed: false }));
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJob }), GREENHOUSE);
    expect(lookupCatalogJob).toHaveBeenCalledWith({ provider: "greenhouse", boardToken: "anthropic", externalId: "5514560008" });
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      status: "fresh", employerConfidence: "verified", companyDomain: "anthropic.com", companyName: "Anthropic",
      roleTitle: "Research Operations, Security Labs", fetched: false, catalogListed: true,
    });
  });

  it("reports a closed catalog job plainly and never invents a fresh status", async () => {
    const lookupCatalogJob = vi.fn(async () => ({ ...MATCH, closed: true }));
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJob }), ASHBY);
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      status: "unreachable", employerConfidence: "verified", companyDomain: "zapier.com", companyName: "Zapier",
      roleTitle: "Sr. Backend Engineer", fetched: false, catalogListed: true,
      reason: "This role is no longer listed.", recoveryAction: "Check that the job is still open, then continue.",
    });
    expect(response.headers["cache-control"]).toBe("public, max-age=15");
  });

  it("keeps today's answer when no catalog job matches", async () => {
    const lookupCatalogJob = vi.fn(async () => null);
    const preview = vi.fn(async (url: string): Promise<JobLinkPreview> => ({
      canonicalUrl: url, status: "unreachable", employerConfidence: "unreachable", fetched: false,
      reason: "We couldn't reach this job link.", recoveryAction: "Choose the company that posted it.",
    }));
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJob }), "https://jobs.lever.co/unknownco/123");
    expect(lookupCatalogJob).toHaveBeenCalledWith({ provider: "lever", boardToken: "unknownco", externalId: "123" });
    expect(preview).toHaveBeenCalledOnce();
    expect(response.body).toMatchObject({ status: "unreachable", employerConfidence: "unreachable", reason: "We couldn't reach this job link." });
  });

  it("never looks up a forbidden host in the catalog", async () => {
    const lookupCatalogJob = vi.fn();
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJob }), "https://www.indeed.com/viewjob?jk=123");
    expect(lookupCatalogJob).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({ status: "unreachable", employerConfidence: "unreachable", fetched: false, reason: "We couldn't read this link" });
  });

  it("does not look up a board root or a malformed job path", async () => {
    const lookupCatalogJob = vi.fn();
    const preview = vi.fn(async (url: string): Promise<JobLinkPreview> => ({
      canonicalUrl: url, status: "unreachable", employerConfidence: "unreachable", fetched: false,
      reason: "We couldn't reach this job link.", recoveryAction: "Choose the company that posted it.",
    }));
    for (const url of ["https://jobs.ashbyhq.com/zapier", "https://jobs.ashbyhq.com/zapier/abc/extra"]) {
      const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJob }), url);
      expect(response.status).toBe(200);
    }
    expect(lookupCatalogJob).not.toHaveBeenCalled();
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it("falls back to today's answer when the catalog lookup fails", async () => {
    const lookupCatalogJob = vi.fn(async () => { throw new Error("database unavailable"); });
    const preview = vi.fn(async (url: string): Promise<JobLinkPreview> => ({
      canonicalUrl: url, status: "fresh", employerConfidence: "verified", companyDomain: "zapier.com", companyName: "Zapier", fetched: false,
      reason: "Company identified from its verified job board. We have not checked this posting.", recoveryAction: "Check that the job is still open, then continue.",
    }));
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJob }), ASHBY);
    expect(response.status).toBe(200);
    expect(preview).toHaveBeenCalledOnce();
    expect(response.body).toMatchObject({ status: "fresh", employerConfidence: "verified", companyDomain: "zapier.com", fetched: false });
  });

  it("keeps the route rate-limited and cached", async () => {
    const lookupCatalogJob = vi.fn(async () => MATCH);
    const app = appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview: vi.fn(), lookupCatalogJob });
    const headers = { "X-Forwarded-For": "203.0.113.77" };
    for (let index = 0; index < 12; index += 1) {
      const response = await request(app).post("/api/job-link/preview").set(headers).send({ url: ASHBY });
      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("public, max-age=120");
    }
    const limited = await request(app).post("/api/job-link/preview").set(headers).send({ url: ASHBY });
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
  });
});

describe("catalog-listed SmartRecruiters link (START-smartrecruiters-preview, D-1296)", () => {
  const SMARTRECRUITERS = "https://jobs.smartrecruiters.com/BoschGroup/744000169037209";
  const SMARTRECRUITERS_MATCH = { companyDomain: "bosch.com", companyName: "Bosch", roleTitle: "仓库主管（济南）_VM", closed: false };
  const BOSCH_FALLBACK = { status: "fresh", employerConfidence: "verified", companyDomain: "bosch.com", fetched: false, reason: "Company identified from the job link.", recoveryAction: "Continue to your resume." };

  it("answers a SmartRecruiters catalog link from the verified catalog row without fetching", async () => {
    const lookupCatalogJob = vi.fn(async () => SMARTRECRUITERS_MATCH);
    const preview = vi.fn();
    const resolve = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: resolve, preview, lookupCatalogJob }), SMARTRECRUITERS);
    expect(response.status).toBe(200);
    expect(lookupCatalogJob).toHaveBeenCalledWith({ provider: "smartrecruiters", boardToken: "BoschGroup", externalId: "744000169037209" });
    expect(preview).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      canonicalUrl: SMARTRECRUITERS, status: "fresh", employerConfidence: "verified",
      companyDomain: "bosch.com", companyName: "Bosch", roleTitle: "仓库主管（济南）_VM",
      fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    });
    expect(response.headers["cache-control"]).toBe("public, max-age=120");
  });

  it.each([
    "https://careers.smartrecruiters.com/BoschGroup/744000169037209",
    "https://jobs.smartrecruiters.com/BoschGroup/744000169037209-some-slug",
    "https://jobs.smartrecruiters.com/BoschGroup/744000169037209/some-slug",
  ])("reads the same board token and posting id from %s", async url => {
    const lookupCatalogJob = vi.fn(async () => SMARTRECRUITERS_MATCH);
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview: vi.fn(), lookupCatalogJob }), url);
    expect(response.status).toBe(200);
    expect(lookupCatalogJob).toHaveBeenCalledWith({ provider: "smartrecruiters", boardToken: "BoschGroup", externalId: "744000169037209" });
    expect(response.body).toMatchObject({ companyName: "Bosch", roleTitle: "仓库主管（济南）_VM", fetched: false, catalogListed: true });
  });

  it("reports a closed SmartRecruiters catalog job plainly", async () => {
    const lookupCatalogJob = vi.fn(async () => ({ ...SMARTRECRUITERS_MATCH, closed: true }));
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJob }), SMARTRECRUITERS);
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      status: "unreachable", employerConfidence: "verified", companyDomain: "bosch.com", companyName: "Bosch",
      roleTitle: "仓库主管（济南）_VM", fetched: false, catalogListed: true,
      reason: "This role is no longer listed.", recoveryAction: "Check that the job is still open, then continue.",
    });
    expect(response.headers["cache-control"]).toBe("public, max-age=15");
  });

  it("falls back to today's forbidden-host answer when no catalog job matches", async () => {
    const lookupCatalogJob = vi.fn(async () => null);
    const preview = vi.fn();
    const resolve = vi.fn(async () => "bosch.com");
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: resolve, preview, lookupCatalogJob }), SMARTRECRUITERS);
    expect(lookupCatalogJob).toHaveBeenCalledWith({ provider: "smartrecruiters", boardToken: "BoschGroup", externalId: "744000169037209" });
    expect(preview).not.toHaveBeenCalled();
    expect(resolve).toHaveBeenCalledOnce();
    expect(response.body).toMatchObject(BOSCH_FALLBACK);
    expect(response.body.companyName).toBeUndefined();
    expect(response.body.roleTitle).toBeUndefined();
    expect(response.body.catalogListed).toBeUndefined();
  });

  it("falls back to today's forbidden-host answer when the catalog lookup fails", async () => {
    const lookupCatalogJob = vi.fn(async () => { throw new Error("database unavailable"); });
    const preview = vi.fn();
    const resolve = vi.fn(async () => "bosch.com");
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: resolve, preview, lookupCatalogJob }), SMARTRECRUITERS);
    expect(response.status).toBe(200);
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject(BOSCH_FALLBACK);
  });

  it.each([
    "https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/Senior-Engineer_JR1",
    "https://www.linkedin.com/jobs/view/4446365088/",
    "https://www.indeed.com/viewjob?jk=123",
  ])("never looks up another forbidden host in the catalog: %s", async url => {
    const lookupCatalogJob = vi.fn();
    const preview = vi.fn();
    const resolve = vi.fn(async () => undefined);
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: resolve, preview, lookupCatalogJob, suggestEmployer: async () => undefined }), url);
    expect(response.status).toBe(200);
    expect(lookupCatalogJob).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it.each([
    "https://jobs.smartrecruiters.com/BoschGroup",
    "https://jobs.smartrecruiters.com/BoschGroup/not-a-number",
    "https://jobs.smartrecruiters.com/BoschGroup/744000169037209/extra/more",
    "https://jobs.smartrecruiters.com/?q=engineer",
  ])("never looks up a malformed SmartRecruiters path: %s", async url => {
    const lookupCatalogJob = vi.fn();
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJob, suggestEmployer: async () => undefined }), url);
    expect(response.status).toBe(200);
    expect(lookupCatalogJob).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });
});

// START-workday-catalog-preview (D-1308): a Workday-hosted catalog job answers from the open catalog row
// by canonical apply URL before today's forbidden-host answer, never fetching the Workday host.
describe("Workday catalog-listed preview (START-workday-catalog-preview)", () => {
  const CISCO = "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Software-Engineer_2034829/apply";
  const MATCH = { companyDomain: "cisco.com", companyName: "Cisco", roleTitle: "Software Engineer", closed: false };

  it("answers a Workday link that matches an open catalog row fresh from the catalog, never fetching the host", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => MATCH);
    const preview = vi.fn();
    const resolve = vi.fn(async () => undefined);
    const suggestEmployer = vi.fn(async () => ({ name: "Cisco", domain: "cisco.com" }));
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: resolve, preview, suggestEmployer, lookupCatalogJobByUrl }), CISCO);
    expect(response.status).toBe(200);
    expect(lookupCatalogJobByUrl).toHaveBeenCalledWith(CISCO);
    expect(preview).not.toHaveBeenCalled();
    expect(suggestEmployer).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      canonicalUrl: CISCO, status: "fresh", employerConfidence: "verified",
      companyDomain: "cisco.com", companyName: "Cisco", roleTitle: "Software Engineer",
      fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    });
    expect(response.headers["cache-control"]).toBe("public, max-age=120");
  });

  it("answers a closed Workday catalog row with the closed message", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => ({ ...MATCH, closed: true }));
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJobByUrl }), CISCO);
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      status: "unreachable", employerConfidence: "verified", companyDomain: "cisco.com", companyName: "Cisco",
      roleTitle: "Software Engineer", fetched: false, catalogListed: true,
      reason: "This role is no longer listed.", recoveryAction: "Check that the job is still open, then continue.",
    });
    expect(response.headers["cache-control"]).toBe("public, max-age=15");
  });

  it("falls back to today's forbidden-host answer when no catalog row matches", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => null);
    const preview = vi.fn();
    const suggestEmployer = vi.fn(async () => undefined);
    const resolve = vi.fn(async () => undefined);
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: resolve, preview, suggestEmployer, lookupCatalogJobByUrl }), CISCO);
    expect(lookupCatalogJobByUrl).toHaveBeenCalledWith(CISCO);
    expect(preview).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      canonicalUrl: CISCO, status: "unreachable", employerConfidence: "unreachable", fetched: false,
      reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it.",
    });
    expect(response.body.companyDomain).toBeUndefined();
    expect(response.body.catalogListed).toBeUndefined();
  });

  it("falls back to today's forbidden-host answer when the catalog lookup fails", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => { throw new Error("database unavailable"); });
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, suggestEmployer: async () => undefined, lookupCatalogJobByUrl }), CISCO);
    expect(lookupCatalogJobByUrl).toHaveBeenCalledWith(CISCO);
    expect(preview).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "unreachable", employerConfidence: "unreachable", fetched: false, reason: "We couldn't read this link" });
    expect(response.body.companyDomain).toBeUndefined();
  });

  it("ends a slow catalog lookup at the bound and keeps today's answer", async () => {
    const lookupCatalogJobByUrl = vi.fn(() => new Promise<null>(() => {}));
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, suggestEmployer: async () => undefined, lookupCatalogJobByUrl }), CISCO);
    expect(preview).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: "unreachable", employerConfidence: "unreachable", fetched: false, reason: "We couldn't read this link" });
  }, 8000);
});

// START-successfactors-catalog-preview (D-1328): a SuccessFactors-hosted link that matches an open catalog row
// by canonical apply URL answers from that row before the page fetch; a link outside the catalog keeps today's
// answer (a fetched company-host preview or the forbidden-host refusal), and a vendor host is never fetched.
describe("SuccessFactors catalog-listed preview (START-successfactors-catalog-preview)", () => {
  const DELOITTE = "https://southasiacareers.deloitte.com/job/Kolkata-Manager-SAP-VC-Kolkata-SAP-DSA-Metals%2C-Mining-and-Industrial/62681344/";
  const DELOITTE_MATCH = {
    companyDomain: "deloitte.com",
    companyName: "Deloitte",
    roleTitle: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial",
    closed: false,
  };
  const DELOITTE_FALLBACK = {
    canonicalUrl: DELOITTE, status: "fresh", employerConfidence: "direct-domain", companyDomain: "deloitte.com",
    fetched: true, reason: "Company identified from the job link.", recoveryAction: "Continue to your resume.",
  };
  const VENDOR = "https://deloitte.jobs.hr.cloud.sapsf.com/job/Kolkata-Manager-SAP-VC/62681344/";

  it("answers a Deloitte SuccessFactors catalog link fresh from the catalog, never fetching the page", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => DELOITTE_MATCH);
    const preview = vi.fn();
    const resolve = vi.fn(async () => "deloitte.com");
    const suggestEmployer = vi.fn(async () => undefined);
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: resolve, preview, suggestEmployer, lookupCatalogJobByUrl }), DELOITTE);
    expect(response.status).toBe(200);
    expect(lookupCatalogJobByUrl).toHaveBeenCalledWith(DELOITTE);
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      canonicalUrl: DELOITTE, status: "fresh", employerConfidence: "verified",
      companyDomain: "deloitte.com", companyName: "Deloitte",
      roleTitle: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial",
      fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    });
    expect(response.headers["cache-control"]).toBe("public, max-age=120");
  });

  it("answers a closed SuccessFactors catalog row with the closed message", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => ({ ...DELOITTE_MATCH, closed: true }));
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJobByUrl }), DELOITTE);
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      status: "unreachable", employerConfidence: "verified", companyDomain: "deloitte.com", companyName: "Deloitte",
      roleTitle: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial",
      fetched: false, catalogListed: true,
      reason: "This role is no longer listed.", recoveryAction: "Check that the job is still open, then continue.",
    });
    expect(response.headers["cache-control"]).toBe("public, max-age=15");
  });

  it("falls through to today's fetched answer for a Deloitte link not in the catalog", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => null);
    const preview = vi.fn(async () => DELOITTE_FALLBACK);
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => "deloitte.com", preview, lookupCatalogJobByUrl }), DELOITTE);
    expect(lookupCatalogJobByUrl).toHaveBeenCalledWith(DELOITTE);
    expect(preview).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject(DELOITTE_FALLBACK);
    expect(response.body.catalogListed).toBeUndefined();
  });

  it("falls through to today's fetched answer when the catalog lookup fails", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => { throw new Error("database unavailable"); });
    const preview = vi.fn(async () => DELOITTE_FALLBACK);
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => "deloitte.com", preview, lookupCatalogJobByUrl }), DELOITTE);
    expect(lookupCatalogJobByUrl).toHaveBeenCalledWith(DELOITTE);
    expect(preview).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject(DELOITTE_FALLBACK);
  });

  it("answers a SuccessFactors vendor link that matches the catalog without fetching it", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => DELOITTE_MATCH);
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, lookupCatalogJobByUrl }), VENDOR);
    expect(lookupCatalogJobByUrl).toHaveBeenCalledWith(VENDOR);
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      canonicalUrl: VENDOR, status: "fresh", employerConfidence: "verified",
      companyDomain: "deloitte.com", companyName: "Deloitte",
      roleTitle: "Manager | SAP VC | Kolkata | SAP | DSA Metals, Mining and Industrial",
      fetched: false, catalogListed: true,
    });
  });

  it("keeps the forbidden-host refusal for a SuccessFactors vendor link outside the catalog and never fetches it", async () => {
    const lookupCatalogJobByUrl = vi.fn(async () => null);
    const preview = vi.fn();
    const response = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview, suggestEmployer: async () => undefined, lookupCatalogJobByUrl }), VENDOR);
    expect(lookupCatalogJobByUrl).toHaveBeenCalledWith(VENDOR);
    expect(preview).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      canonicalUrl: VENDOR, status: "unreachable", employerConfidence: "unreachable", fetched: false,
      reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it.",
    });
    expect(response.body.catalogListed).toBeUndefined();
  });

  it("keeps the D-754 and D-1308 answers for Greenhouse and Workday catalog links", async () => {
    const greenhouse = "https://job-boards.greenhouse.io/stripe/jobs/8509491";
    const lookupCatalogJob = vi.fn(async () => ({ companyDomain: "stripe.com", companyName: "Stripe", roleTitle: "Legal AI & Technology Partner", closed: false }));
    const lookupCatalogJobByUrl = vi.fn();
    const board = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview: vi.fn(), lookupCatalogJob, lookupCatalogJobByUrl }), greenhouse);
    expect(lookupCatalogJob).toHaveBeenCalledWith({ provider: "greenhouse", boardToken: "stripe", externalId: "8509491" });
    expect(lookupCatalogJobByUrl).not.toHaveBeenCalled();
    expect(board.body).toMatchObject({ companyName: "Stripe", roleTitle: "Legal AI & Technology Partner", catalogListed: true, fetched: false });
    const workday = "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Armenia/Software-Engineer_2034829/apply";
    const workdayMatch = { companyDomain: "cisco.com", companyName: "Cisco", roleTitle: "Software Engineer", closed: false };
    const byUrl = vi.fn(async () => workdayMatch);
    const workdayAnswer = await postCatalog(appWith({ resolveEmployerDomainFromTargetUrl: async () => undefined, preview: vi.fn(), lookupCatalogJobByUrl: byUrl }), workday);
    expect(byUrl).toHaveBeenCalledWith(workday);
    expect(workdayAnswer.body).toMatchObject({ companyName: "Cisco", roleTitle: "Software Engineer", catalogListed: true, fetched: false });
  });
});
