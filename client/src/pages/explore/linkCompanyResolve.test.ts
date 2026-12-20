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
  const url = "https://jobs.smartrecruiters.com/swiggy/6000000001399697";

  it("takes the verified candidate whose name matches the link", () => {
    expect(pickVerifiedDiscovered("swiggy", [{ name: "Swiggy", domain: "swiggy.in" }, { name: "Swiggy Instamart", domain: "instamart.in" }], url))
      .toEqual({ name: "Swiggy", domain: "swiggy.in" });
  });

  it("refuses a candidate on a job board, and refuses a name that does not match", () => {
    expect(pickVerifiedDiscovered("swiggy", [{ name: "Swiggy", domain: "smartrecruiters.com" }], url)).toBeNull();
    expect(pickVerifiedDiscovered("swiggy", [{ name: "Zomato", domain: "zomato.com" }], url)).toBeNull();
  });

  it("sends nothing when the search verified nothing", () => {
    expect(pickVerifiedDiscovered("swiggy", [], url)).toBeNull();
    expect(pickVerifiedDiscovered("swiggy", undefined, url)).toBeNull();
    expect(pickVerifiedDiscovered(null, [{ name: "Swiggy", domain: "swiggy.in" }], url)).toBeNull();
  });
});
