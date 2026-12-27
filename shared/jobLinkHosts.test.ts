// Issue #3054 (D-562): Ashby and Lever give each job a posting page (the full description) and an
// application form one path segment below it. The catalog stores the posting page; a pasted link in
// either form, and a row still holding the form until the next hourly sync, name the same job.
import { describe, expect, it } from "vitest";
import { canonicalJobApplyUrl, isForbiddenJobLinkHost, isSuccessFactorsVendorHost, jobApplyUrlCounterpart, permittedJobBoardFromUrl, sameJobApplyUrl, smartRecruitersJobLinkFromUrl } from "./jobLinkHosts";

const ASHBY_POSTING = "https://jobs.ashbyhq.com/openai/0b7c2d5e-1f3a-4c8e-9d2b-6a1e5f4c3b2a";
const LEVER_POSTING = "https://jobs.lever.co/palantir/5d1e2f3a-4b5c-6d7e-8f90-a1b2c3d4e5f6";
const LEVER_EU_POSTING = "https://jobs.eu.lever.co/company/eu-job-1";

describe("jobApplyUrlCounterpart", () => {
  it.each([
    [ASHBY_POSTING, `${ASHBY_POSTING}/application`],
    [`${ASHBY_POSTING}/application`, ASHBY_POSTING],
    [LEVER_POSTING, `${LEVER_POSTING}/apply`],
    [`${LEVER_POSTING}/apply`, LEVER_POSTING],
    [LEVER_EU_POSTING, `${LEVER_EU_POSTING}/apply`],
    [`${LEVER_EU_POSTING}/apply`, LEVER_EU_POSTING],
  ])("maps %s to %s", (from, to) => {
    expect(jobApplyUrlCounterpart(from)).toBe(to);
  });

  it("answers in canonical form whatever spelling was pasted", () => {
    expect(jobApplyUrlCounterpart(`https://WWW.jobs.ashbyhq.com/openai/abc/application/#apply`)).toBe("https://jobs.ashbyhq.com/openai/abc");
    expect(jobApplyUrlCounterpart(`https://jobs.lever.co/palantir/abc/`)).toBe("https://jobs.lever.co/palantir/abc/apply");
  });

  it("keeps the query and the board's own capitalisation", () => {
    expect(jobApplyUrlCounterpart("https://jobs.ashbyhq.com/ElevenLabs/abc?utm_source=x")).toBe("https://jobs.ashbyhq.com/ElevenLabs/abc/application?utm_source=x");
  });

  it.each([
    "https://jobs.ashbyhq.com/openai",
    "https://jobs.ashbyhq.com/openai/abc/apply",
    "https://jobs.ashbyhq.com/openai/abc/application/extra",
    "https://jobs.lever.co/palantir",
    "https://jobs.lever.co/palantir/abc/application",
    "https://boards.greenhouse.io/acme/jobs/123",
    "https://acme.com/careers/abc/apply",
    "https://api.lever.co/v0/postings/palantir",
    "not a url",
  ])("has no counterpart for %s", value => {
    expect(jobApplyUrlCounterpart(value)).toBeNull();
  });
});

// START-catalog-preview (D-754): the preview looks a permitted board job up in the catalog by
// provider + board token + external id, so the parser must carry the job id for Ashby, Lever and
// Greenhouse without guessing one for a board root or a malformed path.
describe("permittedJobBoardFromUrl job identity", () => {
  it("reads the Ashby board token and job id from a posting page or its application form", () => {
    expect(permittedJobBoardFromUrl("https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8")).toMatchObject({
      provider: "ashby", boardToken: "zapier", isJobUrl: true, externalId: "b942f43e-6684-47f5-8caf-36af4cbfa7e8",
    });
    expect(permittedJobBoardFromUrl("https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8/application")).toMatchObject({
      provider: "ashby", boardToken: "zapier", isJobUrl: true, externalId: "b942f43e-6684-47f5-8caf-36af4cbfa7e8",
    });
    expect(permittedJobBoardFromUrl("https://jobs.ashbyhq.com/zapier")).toMatchObject({ provider: "ashby", boardToken: "zapier", isJobUrl: false });
    expect(permittedJobBoardFromUrl("https://jobs.ashbyhq.com/zapier")).not.toHaveProperty("externalId");
  });

  it("reads the Lever board token and job id from a posting page or its apply form", () => {
    expect(permittedJobBoardFromUrl("https://jobs.lever.co/palantir/f10a06c2-0589-4b4b-8a4d-04deac23c82d")).toMatchObject({
      provider: "lever", boardToken: "palantir", isJobUrl: true, externalId: "f10a06c2-0589-4b4b-8a4d-04deac23c82d",
    });
    expect(permittedJobBoardFromUrl("https://jobs.lever.co/palantir/f10a06c2-0589-4b4b-8a4d-04deac23c82d/apply")).toMatchObject({
      provider: "lever", boardToken: "palantir", isJobUrl: true, externalId: "f10a06c2-0589-4b4b-8a4d-04deac23c82d",
    });
    expect(permittedJobBoardFromUrl("https://jobs.eu.lever.co/palantir/abc/apply")).toMatchObject({
      provider: "lever", boardToken: "palantir", isJobUrl: true, externalId: "abc",
    });
    expect(permittedJobBoardFromUrl("https://jobs.lever.co/palantir")).not.toHaveProperty("externalId");
  });

  it("reads the Greenhouse job id from a job page or embed application form", () => {
    expect(permittedJobBoardFromUrl("https://job-boards.greenhouse.io/anthropic/jobs/5514560008")).toMatchObject({
      provider: "greenhouse", boardToken: "anthropic", isJobUrl: true, externalId: "5514560008",
    });
    expect(permittedJobBoardFromUrl("https://boards.greenhouse.io/embed/job_app?for=acme&token=5512345")).toMatchObject({
      provider: "greenhouse", boardToken: "acme", isJobUrl: true, externalId: "5512345",
    });
    expect(permittedJobBoardFromUrl("https://job-boards.greenhouse.io/anthropic")).not.toHaveProperty("externalId");
    expect(permittedJobBoardFromUrl("https://boards.greenhouse.io/embed/job_app?for=acme")).not.toHaveProperty("externalId");
  });

  it("does not invent a job id for other boards or malformed paths", () => {
    expect(permittedJobBoardFromUrl("https://apply.workable.com/acme/j/ABC123")).not.toHaveProperty("externalId");
    expect(permittedJobBoardFromUrl("https://jobs.ashbyhq.com/zapier/b942f43e/extra")).not.toHaveProperty("externalId");
    expect(permittedJobBoardFromUrl("https://jobs.lever.co/palantir/abc/extra")).not.toHaveProperty("externalId");
    expect(permittedJobBoardFromUrl("https://job-boards.greenhouse.io/anthropic/jobs/5514560008/extra")).not.toHaveProperty("externalId");
  });
});

// START-smartrecruiters-preview (D-1296): the preview answers a catalog-held SmartRecruiters link
// from the verified catalog row by board token + numeric posting id; the host stays forbidden and
// is never fetched.
describe("smartRecruitersJobLinkFromUrl", () => {
  it("reads the board token and numeric posting id from jobs and careers hosts", () => {
    expect(smartRecruitersJobLinkFromUrl("https://jobs.smartrecruiters.com/BoschGroup/744000169037209")).toEqual({
      provider: "smartrecruiters", boardToken: "BoschGroup", externalId: "744000169037209",
    });
    expect(smartRecruitersJobLinkFromUrl("https://careers.smartrecruiters.com/BoschGroup/744000169037209")).toEqual({
      provider: "smartrecruiters", boardToken: "BoschGroup", externalId: "744000169037209",
    });
  });

  it("ignores an optional trailing slug, query and fragment after the numeric id", () => {
    expect(smartRecruitersJobLinkFromUrl("https://jobs.smartrecruiters.com/BoschGroup/744000169037209-some-slug")).toMatchObject({
      provider: "smartrecruiters", boardToken: "BoschGroup", externalId: "744000169037209",
    });
    expect(smartRecruitersJobLinkFromUrl("https://jobs.smartrecruiters.com/BoschGroup/744000169037209/some-slug?oga=true#apply")).toMatchObject({
      provider: "smartrecruiters", boardToken: "BoschGroup", externalId: "744000169037209",
    });
  });

  it.each([
    "https://jobs.smartrecruiters.com/BoschGroup",
    "https://jobs.smartrecruiters.com/BoschGroup/not-a-number",
    "https://jobs.smartrecruiters.com/BoschGroup/744000169037209/extra/more",
    "https://careers.smartrecruiters.com/744000169037209",
    "https://www.smartrecruiters.com/BoschGroup/744000169037209",
    "https://jobs.smartrecruiters.com/?q=engineer",
    "https://nvidia.wd5.myworkdayjobs.com/en-US/acme/job/1",
    "https://www.linkedin.com/jobs/view/4446365088/",
    "https://www.indeed.com/viewjob?jk=123",
    "not a url",
  ])("returns null for %s", value => {
    expect(smartRecruitersJobLinkFromUrl(value)).toBeNull();
  });

  it("keeps the SmartRecruiters host forbidden and out of the permitted board parser", () => {
    expect(isForbiddenJobLinkHost("jobs.smartrecruiters.com")).toBe(true);
    expect(isForbiddenJobLinkHost("careers.smartrecruiters.com")).toBe(true);
    expect(permittedJobBoardFromUrl("https://jobs.smartrecruiters.com/BoschGroup/744000169037209")).toBeNull();
  });
});

describe("sameJobApplyUrl", () => {
  it("matches a posting page with its own application form, both ways", () => {
    expect(sameJobApplyUrl(ASHBY_POSTING, `${ASHBY_POSTING}/application`)).toBe(true);
    expect(sameJobApplyUrl(`${LEVER_POSTING}/apply`, LEVER_POSTING)).toBe(true);
  });

  it("matches equal canonical links and nothing else", () => {
    expect(sameJobApplyUrl("https://www.boards.greenhouse.io/acme/jobs/123/", "https://boards.greenhouse.io/acme/jobs/123")).toBe(true);
    expect(sameJobApplyUrl(ASHBY_POSTING, "https://jobs.ashbyhq.com/openai/another-job/application")).toBe(false);
    expect(sameJobApplyUrl(`${LEVER_POSTING}/apply`, "https://jobs.ashbyhq.com/palantir/5d1e2f3a-4b5c-6d7e-8f90-a1b2c3d4e5f6")).toBe(false);
    expect(sameJobApplyUrl("not a url", "not a url")).toBe(false);
  });

  it("leaves the canonical form of every link unchanged", () => {
    expect(canonicalJobApplyUrl(`${ASHBY_POSTING}/application`)).toBe(`${ASHBY_POSTING}/application`);
  });
});

// START-successfactors-catalog-preview (D-1328): the vendor-host suffixes SuccessFactors career pages use
// are a shared predicate so the preview route can consult the catalog by URL for them and never fetch one.
describe("isSuccessFactorsVendorHost", () => {
  it.each([
    "deloitte.jobs.hr.cloud.sapsf.com",
    "acme.successfactors.com",
    "acme.successfactors.eu",
    "acme.sapsf.eu",
    "sapsf.com",
  ])("recognises %s as a SuccessFactors vendor host", host => {
    expect(isSuccessFactorsVendorHost(host)).toBe(true);
  });

  it.each([
    "southasiacareers.deloitte.com",
    "successfactors.com.evil.example",
    "careers.example.com",
    "sapsf.com.evil.example",
    "",
  ])("does not treat %s as a SuccessFactors vendor host", host => {
    expect(isSuccessFactorsVendorHost(host)).toBe(false);
  });
});
