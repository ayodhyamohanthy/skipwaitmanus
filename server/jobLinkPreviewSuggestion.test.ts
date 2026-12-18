import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerJobLinkPreviewRoutes } from "./jobLinkPreviewRoutes";
import type { JobLinkPreview } from "./jobLinkPreview";

const WORKDAY = "https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/Senior-Engineer_JR1";
const SUGGESTION = { name: "NVIDIA", domain: "nvidia.com" };

function appWith(deps: Parameters<typeof registerJobLinkPreviewRoutes>[1]) {
  const app = express();
  registerJobLinkPreviewRoutes(app, deps);
  return app;
}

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
