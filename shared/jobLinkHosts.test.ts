// Issue #3054 (D-562): Ashby and Lever give each job a posting page (the full description) and an
// application form one path segment below it. The catalog stores the posting page; a pasted link in
// either form, and a row still holding the form until the next hourly sync, name the same job.
import { describe, expect, it } from "vitest";
import { canonicalJobApplyUrl, jobApplyUrlCounterpart, sameJobApplyUrl } from "./jobLinkHosts";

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
