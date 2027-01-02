import { describe, expect, it } from "vitest";
import type { PublicCompany } from "@shared/companies";
import { TARGET_ROLE_URL_ERROR } from "@shared/referralUrl";
import type { JobLinkPreview } from "./jobLinkPrefill";
import { CHECKING_JOB_LINK_HINT, companyMatches, DIRECTORY_CHUNK_SIZE, directorySummary, filterCompanies, linkHint, roleTitleFromUrl, UNLISTED_COMPANY_HINT, UNREADABLE_JOB_LINK_HINT, visibleDirectoryChunk } from "./findModel";

const company = (name: string, over: Partial<Pick<PublicCompany, "openToReferrals" | "functions" | "domains" | "industry">> = {}): PublicCompany => ({
  slug: name.toLowerCase().replace(/\s+/g, "-"),
  name,
  initials: name.slice(0, 2).toUpperCase(),
  industry: "Software",
  location: "Bengaluru",
  functions: ["Engineering", "Product"],
  blurb: "A company.",
  domains: [`${name.toLowerCase().replace(/\s+/g, "")}.com`],
  openToReferrals: true,
  ...over,
});

describe("find-a-referral directory", () => {
  const alpha = company("Alpha", { domains: ["alpha.com"] });
  const beta = company("Beta", { openToReferrals: false, functions: ["Finance"], domains: ["beta.com"] });
  const gamma = company("Gamma", { functions: ["Design"], domains: ["gamma.com"] });

  it("matches the search across name, industry and functions, case-insensitively", () => {
    expect(companyMatches(alpha, { query: "alp", fn: null })).toBe(true);
    expect(companyMatches(alpha, { query: "software", fn: null })).toBe(true);
    expect(companyMatches(gamma, { query: "design", fn: null })).toBe(true);
    expect(companyMatches(alpha, { query: "finance", fn: null })).toBe(false);
  });

  it("filters by one job function, alphabetically with no availability grouping (D-176)", () => {
    const filter = { query: "", fn: null } as const;
    expect(filterCompanies([beta, alpha, gamma], filter).map(item => item.name)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(filterCompanies([beta, alpha, gamma], { ...filter, fn: "Finance" }).map(item => item.name)).toEqual(["Beta"]);
  });

  it("sorts alphabetically only - availability never reorders the directory (D-176)", () => {
    const closedEarly = company("Aardvark", { openToReferrals: false, domains: ["aardvark.com"] });
    const openLate = company("Zephyr", { domains: ["zephyr.com"] });
    expect(filterCompanies([closedEarly, openLate, beta, alpha], { query: "", fn: null }).map(item => item.name)).toEqual(["Aardvark", "Alpha", "Beta", "Zephyr"]);
  });

  it("counts the companies shown, with no availability count (D-176)", () => {
    expect(directorySummary([alpha, beta, gamma])).toEqual({ total: 3 });
    expect(directorySummary([])).toEqual({ total: 0 });
  });

  it("chunks the directory 24 rows at a time without changing order", () => {
    const listed = Array.from({ length: 60 }, (_, index) => company(`Company ${String(index + 1).padStart(2, "0")}`));
    expect(DIRECTORY_CHUNK_SIZE).toBe(24);
    expect(visibleDirectoryChunk(listed, DIRECTORY_CHUNK_SIZE).map(item => item.name)).toEqual(listed.slice(0, 24).map(item => item.name));
    expect(visibleDirectoryChunk(listed, DIRECTORY_CHUNK_SIZE * 2)).toHaveLength(48);
    expect(visibleDirectoryChunk(listed, 200)).toEqual(listed);
    expect(visibleDirectoryChunk([alpha, beta, gamma], DIRECTORY_CHUNK_SIZE)).toEqual([alpha, beta, gamma]);
    expect(visibleDirectoryChunk([], DIRECTORY_CHUNK_SIZE)).toEqual([]);
  });
});

describe("job-link hint", () => {
  const acme = company("Acme", { domains: ["acme.com"] });

  it("says nothing for an empty field, and holds an unfinished link until touched", () => {
    expect(linkHint("", acme, false)).toBeNull();
    expect(linkHint("not a url", acme, false)).toBeNull();
    expect(linkHint("not a url", acme, true)).toEqual({ tone: "error", text: TARGET_ROLE_URL_ERROR });
  });

  it("passes a link on the company's own careers site", () => {
    expect(linkHint("https://careers.acme.com/jobs/1", acme, false)).toEqual({ tone: "pass", text: "Matches Acme’s careers site" });
  });

  // D-9675 (ASK-jobs-list-known-employer): a jobs-list link on the company's own domain is not a posting match.
  it("does not call a jobs-list link on the company's own domain a match (D-9675)", () => {
    const jobsList = { canonicalUrl: "https://stripe.com/jobs", status: "fresh" as const, employerConfidence: "ambiguous" as const, fetched: true, reason: "This link is a jobs list, not one job posting." };
    const stripe = company("Stripe", { domains: ["stripe.com"] });
    expect(linkHint("https://stripe.com/jobs", stripe, true, jobsList)).toBeNull();
    expect(linkHint("https://stripe.com/jobs", stripe, true, null)).toEqual({ tone: "pass", text: "Matches Stripe’s careers site" });
  });

  it("refuses a link from a different employer", () => {
    expect(linkHint("https://other.com/jobs/1", acme, false)).toEqual({ tone: "error", text: "This link isn’t from Acme. Paste a job link from Acme’s own careers page." });
  });

  it("asks for the employer instead of promising a sendable match when none is selected", () => {
    expect(linkHint("https://jobs.ashbyhq.com/openai/1", null, false)).toEqual({
      tone: "muted",
      text: UNLISTED_COMPANY_HINT,
    });
  });

  // D-781: a host we never fetch cannot be matched to a company by selecting one,
  // so the field says so and offers the two things that do work.
  it.each([
    "https://www.linkedin.com/jobs/view/1234567890/",
    "https://www.indeed.com/viewjob?jk=abc123",
    "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/R-123",
  ])("says honestly that an unreadable link cannot be matched to a company: %s", url => {
    const hint = linkHint(url, null, false);
    expect(hint).toEqual({ tone: "error", text: UNREADABLE_JOB_LINK_HINT });
    expect(hint?.text).toContain("We don’t read links from this job board");
    expect(hint?.text).toContain("careers-page link");
    // SCORECARD-ask-unlisted: the door it names has to be one that exists for a company we do not hold.
    expect(hint?.text).toContain("search the company’s name on Find");
    expect(hint?.text).not.toContain("Select the company listed on the job");
  });

  it("keeps the muted company selection for a company-domain or permitted-board link with no company", () => {
    for (const url of [
      "https://careers.acme.com/jobs/1",
      "https://boards.greenhouse.io/wipro/jobs/42",
      "https://jobs.lever.co/wipro/abc",
    ]) {
      expect(linkHint(url, null, false)).toEqual({
        tone: "muted",
        text: UNLISTED_COMPANY_HINT,
      });
    }
  });

  // D-17100 (ASK-link-checking-hint): while the preview or directory lookup is pending the field says
  // "Checking the link…" (the words /start already shows), never the unlisted-company sentence that
  // tells the seeker to leave /ask; the unlisted sentence returns once the lookup has settled.
  it("shows Checking the link… while the company lookup is pending, and the unlisted sentence only once it settles (D-17100)", () => {
    expect(CHECKING_JOB_LINK_HINT).toBe("Checking the link…");
    expect(linkHint("https://boards.greenhouse.io/acme/jobs/1", null, false, null, true)).toEqual({ tone: "muted", text: CHECKING_JOB_LINK_HINT });
    expect(linkHint("https://boards.greenhouse.io/acme/jobs/1", null, false, null, true)?.text).not.toBe(UNLISTED_COMPANY_HINT);
    expect(linkHint("https://boards.greenhouse.io/acme/jobs/1", null, false, null, false)).toEqual({ tone: "muted", text: UNLISTED_COMPANY_HINT });
    expect(linkHint("https://boards.greenhouse.io/acme/jobs/1", null, false)).toEqual({ tone: "muted", text: UNLISTED_COMPANY_HINT });
  });

  it("keeps the unreadable-host error, a company-known match and an empty link unchanged while pending (D-17100)", () => {
    expect(linkHint("https://www.linkedin.com/jobs/view/1234567890/", null, false, null, true)).toEqual({ tone: "error", text: UNREADABLE_JOB_LINK_HINT });
    expect(linkHint("https://careers.acme.com/jobs/1", acme, false, null, true)).toEqual({ tone: "pass", text: "Matches Acme’s careers site" });
    expect(linkHint("", null, false, null, true)).toBeNull();
    expect(linkHint("not a url", null, false, null, true)).toBeNull();
  });

  it.each([
    ["OpenAI", "an OpenAI"],
    ["Meta", "a Meta"],
  ])("says a hosted link must be checked as %s before sending", (name, describedCompany) => {
    const selected = company(name, { domains: [`${name.toLowerCase()}.com`] });
    expect(linkHint("https://jobs.ashbyhq.com/board/1", selected, false)).toEqual({
      tone: "muted",
      text: `We’ll check whether this job link belongs to ${describedCompany} role before creating your request.`,
    });
  });

  it("uses the plural possessive for a name that ends in s", () => {
    expect(linkHint("https://careers.tcs.com/jobs/1", company("TCS", { domains: ["tcs.com"] }), false)).toEqual({ tone: "pass", text: "Matches TCS’ careers site" });
  });
});

describe("role title from the job link", () => {
  it("humanizes a readable careers slug", () => {
    expect(roleTitleFromUrl("https://careers.kestrelpay.com/careers/senior-backend-engineer-payments")).toBe("Senior Backend Engineer Payments");
    expect(roleTitleFromUrl("https://acme.com/jobs/product-designer-12345")).toBe("Product Designer");
  });

  it("skips the generic path words around the slug", () => {
    expect(roleTitleFromUrl("https://acme.com/jobs/view/staff-data-engineer/apply")).toBe("Staff Data Engineer");
  });

  it("returns nothing rather than inventing a title from a job id", () => {
    expect(roleTitleFromUrl("https://www.linkedin.com/jobs/view/4446365088")).toBeNull();
    expect(roleTitleFromUrl("not a url")).toBeNull();
    expect(roleTitleFromUrl("")).toBeNull();
  });

  it("treats Ashby and Lever UUIDs and opaque long hex ids as job ids, never role titles", () => {
    expect(roleTitleFromUrl("https://jobs.ashbyhq.com/aiprise/4994f7fc-b974-420f-9823-32d6c493f5c2")).toBeNull();
    expect(roleTitleFromUrl("https://jobs.lever.co/mindtickle/af7eca69-e4cf-4eda-a17e-430d44af5be0")).toBeNull();
    expect(roleTitleFromUrl("https://jobs.ashbyhq.com/openai/9a625bed-2432-43c2-a31e-05e862633819")).toBeNull();
    expect(roleTitleFromUrl("https://acme.com/jobs/9a625bed243243c2a31e05e862633819")).toBeNull();
  });
});

// ASK-own-job-page-link (owner, 2 Jan 2027): a pasted SkipWait job page link is not "not from <company>".
// Its employer comes from the catalog posting the preview names, so the field keeps quiet and the posting
// line speaks; on a company door the mismatch line is what blocks Send.
describe("the field verdict for a SkipWait job page link (ASK-own-job-page-link)", () => {
  const relling = company("Relling", { domains: ["relling.co"] });
  const ownJobPage = "https://skipwait.me/jobs/986749-la-account-executive-shipbuilding-maritime";
  const preview: JobLinkPreview = {
    canonicalUrl: ownJobPage, status: "fresh", employerConfidence: "verified", companyDomain: "relling.co",
    companyName: "Relling", roleTitle: "(LA) Account Executive, Shipbuilding & Maritime",
    fetched: false, catalogListed: true, reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
  };

  it("adds no second verdict to the posting line", () => {
    expect(linkHint(ownJobPage, relling, true, preview)).toBeNull();
  });

  it("keeps the error for a foreign careers link on the same company", () => {
    expect(linkHint("https://careers.otherco.com/jobs/1", relling, true, null)).toEqual({
      tone: "error", text: "This link isn’t from Relling. Paste a job link from Relling’s own careers page.",
    });
  });
});
