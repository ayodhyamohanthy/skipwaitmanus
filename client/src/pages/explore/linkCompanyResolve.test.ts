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

  it("sends nothing when the search verified nothing", () => {
    expect(pickVerifiedDiscovered("swiggy", [])).toBeNull();
    expect(pickVerifiedDiscovered("swiggy", undefined)).toBeNull();
    expect(pickVerifiedDiscovered(null, [{ name: "Swiggy", domain: "swiggy.in" }])).toBeNull();
  });
});
