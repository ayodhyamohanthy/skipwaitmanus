import { describe, expect, it } from "vitest";
import { jobLinkFitsCompany } from "./referralUrl";

describe("Personio hosted-company precheck", () => {
  it.each(["de", "com"])("admits a Personio %s tenant for server resolution", suffix => {
    expect(jobLinkFitsCompany(`https://unknown.jobs.personio.${suffix}/job/1`, ["openai.com"])).toBe(true);
  });

  it.each([
    "https://unknown.jobs.personio.com.evil.test/job/1",
    "https://notjobs.personio.com/job/1",
    "https://personio.com/careers",
  ])("does not mistake a vendor or lookalike host for a tenant: %s", url => {
    expect(jobLinkFitsCompany(url, ["openai.com"])).toBe(false);
  });
});
