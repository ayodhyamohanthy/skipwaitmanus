// SCORECARD-ask-unlisted: the pure half of "resolve an unmatched link through the worldwide search".
import { describe, expect, it } from "vitest";
import { companyQueryFromLink, pickVerifiedDiscovered } from "./linkCompanyResolve";

describe("what company a pasted link implies", () => {
  it("reads the employer from a job board's path", () => {
    expect(companyQueryFromLink("https://jobs.smartrecruiters.com/swiggy/6000000001399697")).toBe("swiggy");
    expect(companyQueryFromLink("https://boards.greenhouse.io/wipro/jobs/42")).toBe("wipro");
    expect(companyQueryFromLink("https://jobs.lever.co/razorpay/abc-123")).toBe("razorpay");
  });

  it("reads the employer from the company's own careers host", () => {
    expect(companyQueryFromLink("https://careers.swiggy.in/explore-jobs")).toBe("swiggy");
    expect(companyQueryFromLink("https://www.zomato.com/careers/1")).toBe("zomato");
  });

  it("says nothing rather than guessing when the link carries no name", () => {
    expect(companyQueryFromLink("https://jobs.smartrecruiters.com/6000000001399697")).toBeNull();
    expect(companyQueryFromLink("not a link")).toBeNull();
  });
});

describe("which worldwide answer may be sent", () => {
  it("takes the verified candidate whose name matches the link", () => {
    expect(pickVerifiedDiscovered("swiggy", [{ name: "Swiggy", domain: "swiggy.in" }, { name: "Swiggy Instamart", domain: "instamart.in" }]))
      .toEqual({ name: "Swiggy", domain: "swiggy.in" });
  });

  it("accepts the candidate whose domain is the link's own host, the most certain match there is", () => {
    // A link on the company's own site (swiggy.com/careers/...) used to be skipped by mistake.
    expect(pickVerifiedDiscovered("swiggy", [{ name: "Swiggy", domain: "swiggy.com" }])).toEqual({ name: "Swiggy", domain: "swiggy.com" });
  });

  it("refuses a candidate on a job board, and refuses a name that does not match", () => {
    expect(pickVerifiedDiscovered("swiggy", [{ name: "Swiggy", domain: "smartrecruiters.com" }])).toBeNull();
    expect(pickVerifiedDiscovered("swiggy", [{ name: "Zomato", domain: "zomato.com" }])).toBeNull();
  });

  it("refuses a candidate whose verified domain is not the link's own site", () => {
    // A link on careers.acme.example asked for "acme"; the search offered a different company whose name
    // also starts with acme. Taking it set a company the pasted link did not belong to, and the send then
    // failed the link/company check and silently did nothing.
    expect(pickVerifiedDiscovered("acme", [{ name: "ACME", domain: "acmetreni.it" }], "https://careers.acme.example/jobs/1")).toBeNull();
  });

  it("accepts the candidate whose verified domain is the link's own site", () => {
    expect(pickVerifiedDiscovered("swiggy", [{ name: "Swiggy", domain: "swiggy.in" }], "https://careers.swiggy.in/explore-jobs"))
      .toEqual({ name: "Swiggy", domain: "swiggy.in" });
  });

  it("keeps the name-only rule for a job-board link, whose host says nothing about the employer", () => {
    expect(pickVerifiedDiscovered("wipro", [{ name: "Wipro", domain: "wipro.com" }], "https://boards.greenhouse.io/wipro/jobs/42"))
      .toEqual({ name: "Wipro", domain: "wipro.com" });
  });

  it("sends nothing when the search verified nothing", () => {
    expect(pickVerifiedDiscovered("swiggy", [])).toBeNull();
    expect(pickVerifiedDiscovered("swiggy", undefined)).toBeNull();
    expect(pickVerifiedDiscovered(null, [{ name: "Swiggy", domain: "swiggy.in" }])).toBeNull();
  });
});

// ASK-own-job-page-link (owner, 2 Jan 2027): the site's own host is not an employer.
describe("a SkipWait job page link (ASK-own-job-page-link)", () => {
  it("implies no company: the address names a catalog posting, not the employer", () => {
    expect(companyQueryFromLink("https://skipwait.me/jobs/986749-la-account-executive-shipbuilding-maritime")).toBeNull();
    expect(companyQueryFromLink("https://www.skipwait.me/jobs/986749")).toBeNull();
  });

  it("never accepts skipwait.me as the verified employer behind a link", () => {
    expect(pickVerifiedDiscovered("skipwait", [{ name: "skipwait.me", domain: "skipwait.me" }])).toBeNull();
    expect(pickVerifiedDiscovered("skipwait", [{ name: "skipwait.me", domain: "skipwait.me" }, { name: "Relling", domain: "relling.co" }])).toBeNull();
  });
});
