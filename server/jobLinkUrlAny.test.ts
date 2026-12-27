import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { AdminCompany } from "../shared/companies";
import { canonicalJobApplyUrl, forbiddenJobHostEmployerToken, isForbiddenJobLinkHost, permittedJobBoardFromUrl } from "../shared/jobLinkHosts";
import { registerJobLinkPreviewRoutes } from "./jobLinkPreviewRoutes";
import { runUniversalSearch, type CatalogJobRow, type DirectorySnapshot, type JobPostingRead, type UniversalSearchDeps } from "./search";

const company = (over: Partial<AdminCompany> & Pick<AdminCompany, "id" | "slug" | "name">): AdminCompany => ({
  initials: over.name.slice(0, 2).toUpperCase(), industry: "Technology", location: "Global", functions: ["Engineering"],
  blurb: "A company.", domains: [`${over.slug}.com`], openToReferrals: false, status: "listed", sortOrder: 0,
  primaryDomain: `${over.slug}.com`, updatedAt: "2026-11-01T00:00:00.000Z", ...over,
});
const acme = company({ id: 1, slug: "acme", name: "Acme", domains: ["acme.com"] });
const openai = company({ id: 2, slug: "openai", name: "OpenAI", domains: ["openai.com"] });
const snapshot = (companies: AdminCompany[] = [acme, openai]): DirectorySnapshot => ({ companies, presentIds: new Set([acme.id]) });

const postingJob = (applyUrl: string, title = "Software Engineer") => ({
  externalId: "1", title, rawLocation: "Remote", locations: ["Remote"], workMode: "remote" as const,
  department: null, applyUrl, snippet: "", publishedAt: null,
});
const read = (over: Partial<JobPostingRead> = {}): JobPostingRead => ({
  job: postingJob("https://boards.greenhouse.io/acme/jobs/123"), companyName: "Acme", companyDomain: "acme.com",
  canonicalUrl: "https://boards.greenhouse.io/acme/jobs/123", ...over,
});
const catalogJob = (over: Partial<CatalogJobRow> = {}): CatalogJobRow => ({
  id: 7, companyId: acme.id, companySlug: "acme", companyName: "Acme", title: "Product Designer",
  locations: ["Bengaluru"], applyUrl: "https://boards.greenhouse.io/acme/jobs/123",
  publishedAt: "2026-11-20T00:00:00.000Z", level: 5, closedAt: null, ...over,
});
function deps(over: Partial<UniversalSearchDeps> = {}): UniversalSearchDeps {
  return {
    loadDirectory: async () => snapshot(),
    discover: async () => ({ companies: [], degraded: false }),
    preview: vi.fn(async () => { throw new Error("preview must not be called"); }),
    searchJobs: async () => [],
    catalogEnabled: () => true,
    ...over,
  };
}

describe("JOBS-url-any host classification", () => {
  it("separates permitted readers from forbidden hosts and own domains", () => {
    expect(permittedJobBoardFromUrl("https://jobs.ashbyhq.com/openai/7200090e-a3fe-49f4-8e02-f2df58d46d1a")).toMatchObject({ provider: "ashby", boardToken: "openai", boardUrl: "https://jobs.ashbyhq.com/openai", isJobUrl: true });
    expect(permittedJobBoardFromUrl("https://jobs.ashbyhq.com/openai")).toMatchObject({ isJobUrl: false });
    expect(permittedJobBoardFromUrl("https://job-boards.greenhouse.io/acme/jobs/123")).toMatchObject({ provider: "greenhouse", boardToken: "acme", isJobUrl: true });
    expect(permittedJobBoardFromUrl("https://jobs.eu.lever.co/palantir/abc/apply")).toMatchObject({ provider: "lever", isJobUrl: true });
    expect(isForbiddenJobLinkHost("www.linkedin.com")).toBe(true);
    expect(isForbiddenJobLinkHost("acme.wd5.myworkdayjobs.com")).toBe(true);
    expect(isForbiddenJobLinkHost("jobs.smartrecruiters.com")).toBe(true);
    expect(isForbiddenJobLinkHost("jobs.ashbyhq.com")).toBe(false);
    expect(isForbiddenJobLinkHost("careers.acme.com")).toBe(false);
  });

  it("reads an unambiguous forbidden-host handle from the link text only", () => {
    expect(forbiddenJobHostEmployerToken("https://acme.wd5.myworkdayjobs.com/en-US/acme/job/1")).toBe("acme");
    expect(forbiddenJobHostEmployerToken("https://jobs.smartrecruiters.com/Acme/123")).toBe("Acme");
    expect(forbiddenJobHostEmployerToken("https://www.linkedin.com/jobs/view/4446365088/")).toBeNull();
    expect(forbiddenJobHostEmployerToken("https://www.indeed.com/viewjob?jk=123")).toBeNull();
    expect(forbiddenJobHostEmployerToken("https://careers.acme.com/jobs/1")).toBeNull();
  });

  it("canonicalizes only spelling differences of one apply URL", () => {
    expect(canonicalJobApplyUrl("https://www.acme.com/careers/123/?utm=1#top")).toBe("https://acme.com/careers/123?utm=1");
    expect(canonicalJobApplyUrl("https://www.linkedin.com/jobs/view/4446365088/?trackingId=x#details")).toBe("https://linkedin.com/jobs/view/4446365088");
  });
});

describe("JOBS-url-any link answer", () => {
  it("1. answers an exact catalog match on the canonical apply URL with that job", async () => {
    const preview = vi.fn();
    const readJobPosting = vi.fn();
    const findCatalogJobByUrl = vi.fn(async () => catalogJob());
    const result = await runUniversalSearch("https://www.boards.greenhouse.io/acme/jobs/123/#section", deps({ findCatalogJobByUrl, preview, readJobPosting }) as UniversalSearchDeps);
    expect(findCatalogJobByUrl).toHaveBeenCalledWith("https://boards.greenhouse.io/acme/jobs/123");
    expect(result.kind).toBe("job-link");
    expect(result.jobLink).toBeNull();
    expect(result.jobs).toEqual([expect.objectContaining({ id: 7, title: "Product Designer", companySlug: "acme", applyUrl: "https://boards.greenhouse.io/acme/jobs/123" })]);
    expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
    expect(preview).not.toHaveBeenCalled();
    expect(readJobPosting).not.toHaveBeenCalled();
  });

  it("2. reads one permitted board job not in the catalog and queues its board for admission", async () => {
    const url = "https://jobs.ashbyhq.com/openai/7200090e-a3fe-49f4-8e02-f2df58d46d1a";
    const preview = vi.fn();
    const queueJobBoard = vi.fn(async () => undefined);
    const readJobPosting = vi.fn(async (): Promise<JobPostingRead> => read({ job: postingJob(url), companyName: "OpenAI", companyDomain: "openai.com", canonicalUrl: url }));
    const result = await runUniversalSearch(url, deps({ readJobPosting, queueJobBoard, preview }) as UniversalSearchDeps);
    expect(readJobPosting).toHaveBeenCalledWith(url);
    expect(queueJobBoard).toHaveBeenCalledWith("https://jobs.ashbyhq.com/openai");
    expect(preview).not.toHaveBeenCalled();
    expect(result.jobLink).toEqual({
      url, companySlug: "openai", companyName: "OpenAI", roleTitle: "Software Engineer",
      employerConfidence: "verified", status: "fresh",
    });
    expect(result.jobs).toEqual([]);
    expect(result.companies.map(hit => hit.slug)).toEqual(["openai"]);
  });

  it("3. answers a page on the company's own domain carrying a JobPosting with that job", async () => {
    const url = "https://careers.acme.com/jobs/42";
    const readJobPosting = vi.fn(async (): Promise<JobPostingRead> => read({
      job: postingJob(url, "Product Designer"), canonicalUrl: url,
    }));
    const result = await runUniversalSearch(url, deps({ readJobPosting }) as UniversalSearchDeps);
    expect(result.jobLink).toEqual({
      url, companySlug: "acme", companyName: "Acme", roleTitle: "Product Designer",
      employerConfidence: "direct-domain", status: "fresh",
    });
    expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
    expect(result.jobs).toEqual([]);
  });

  it.each([
    "https://acme.wd5.myworkdayjobs.com/en-US/acme/job/1",
    "https://jobs.smartrecruiters.com/Acme/123",
  ])("4. resolves a forbidden host's company from its link text and never fetches or reads it: %s", async url => {
    const preview = vi.fn();
    const readJobPosting = vi.fn();
    const result = await runUniversalSearch(url, deps({ preview, readJobPosting }) as UniversalSearchDeps);
    expect(preview).not.toHaveBeenCalled();
    expect(readJobPosting).not.toHaveBeenCalled();
    expect(result.kind).toBe("job-link");
    expect(result.jobLink).toBeNull();
    expect(result.jobs).toEqual([]);
    expect(result.companies.map(hit => hit.slug)).toEqual(["acme"]);
  });

  it("4. leaves an ambiguous or company-less forbidden link unresolved without fetching it", async () => {
    const preview = vi.fn();
    const readJobPosting = vi.fn();
    const result = await runUniversalSearch("https://www.linkedin.com/jobs/view/4446365089/", deps({ preview, readJobPosting }) as UniversalSearchDeps);
    expect(preview).not.toHaveBeenCalled();
    expect(readJobPosting).not.toHaveBeenCalled();
    expect(result.companies).toEqual([]);
    expect(result.jobs).toEqual([]);
    expect(result.jobLink).toBeNull();
  });

  it("5. answers an unreadable ordinary page with nothing and no fetch of a forbidden host", async () => {
    const preview = vi.fn();
    const readJobPosting = vi.fn(async () => undefined);
    const result = await runUniversalSearch("https://unknownco.com/jobs/9", deps({ preview, readJobPosting }) as UniversalSearchDeps);
    expect(preview).not.toHaveBeenCalled();
    expect(result.companies).toEqual([]);
    expect(result.jobs).toEqual([]);
    expect(result.jobLink).toBeNull();
    expect(result.kind).toBe("job-link");
  });
});

describe("JOBS-url-any preview route", () => {
  it("never calls the preview for a forbidden host and resolves an unambiguous Workday company", async () => {
    const preview = vi.fn();
    const resolve = vi.fn(async () => "acme.com");
    const app = express();
    registerJobLinkPreviewRoutes(app, { resolveEmployerDomainFromTargetUrl: resolve, preview });
    const response = await request(app).post("/api/job-link/preview").send({ url: "https://acme.wd5.myworkdayjobs.com/en-US/acme/job/1" });
    expect(response.status).toBe(200);
    expect(preview).not.toHaveBeenCalled();
    expect(resolve).toHaveBeenCalledOnce();
    expect(response.body).toMatchObject({ canonicalUrl: "https://acme.wd5.myworkdayjobs.com/en-US/acme/job/1", companyDomain: "acme.com", fetched: false, status: "fresh" });
  });

  it("answers an unresolvable forbidden link honestly without any request", async () => {
    const preview = vi.fn();
    const resolve = vi.fn(async () => "acme.com");
    const app = express();
    registerJobLinkPreviewRoutes(app, { resolveEmployerDomainFromTargetUrl: resolve, preview });
    const response = await request(app).post("/api/job-link/preview").send({ url: "https://www.indeed.com/viewjob?jk=123" });
    expect(response.status).toBe(200);
    expect(preview).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({ status: "unreachable", employerConfidence: "unreachable", fetched: false, reason: "We couldn't read this link" });
  });

  // START-workday-catalog-preview (D-1308): only Workday-hosted links consult the catalog by apply URL;
  // LinkedIn, Indeed and every other forbidden host keep today's answer and never call the lookup.
  it.each([
    "https://www.linkedin.com/jobs/view/1234567890/",
    "https://www.indeed.com/viewjob?jk=123",
  ])("never calls the Workday catalog lookup or the page preview for %s", async url => {
    const preview = vi.fn();
    const lookupCatalogJobByUrl = vi.fn(async () => ({ companyDomain: "cisco.com", companyName: "Cisco", roleTitle: "Software Engineer", closed: false }));
    const app = express();
    registerJobLinkPreviewRoutes(app, { resolveEmployerDomainFromTargetUrl: async () => undefined, preview, suggestEmployer: async () => undefined, lookupCatalogJobByUrl });
    const response = await request(app).post("/api/job-link/preview").send({ url });
    expect(response.status).toBe(200);
    expect(lookupCatalogJobByUrl).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({ status: "unreachable", employerConfidence: "unreachable", fetched: false, reason: "We couldn't read this link" });
    expect(response.body.companyDomain).toBeUndefined();
  });

  it("calls only the catalog lookup for a Workday link with no catalog match and never the page preview", async () => {
    const preview = vi.fn();
    const lookupCatalogJobByUrl = vi.fn(async () => null);
    const app = express();
    registerJobLinkPreviewRoutes(app, { resolveEmployerDomainFromTargetUrl: async () => undefined, preview, suggestEmployer: async () => undefined, lookupCatalogJobByUrl });
    const url = "https://acme.wd5.myworkdayjobs.com/en-US/acme/job/1";
    const response = await request(app).post("/api/job-link/preview").send({ url });
    expect(response.status).toBe(200);
    expect(lookupCatalogJobByUrl).toHaveBeenCalledWith(url);
    expect(preview).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({ status: "unreachable", employerConfidence: "unreachable", fetched: false, reason: "We couldn't read this link" });
    expect(response.body.companyDomain).toBeUndefined();
  });
});
