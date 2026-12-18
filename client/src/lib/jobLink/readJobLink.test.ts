// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readExtensionJobUrl } from "@shared/extensionHandoff";
import { brandOf, matchPlatform } from "./platforms";
import { JOB_LINK_INPUT_MAX, JOB_LINK_MAX, isDeliberateLink, readJobLink, siteDomainOf, type ReadyJobLink } from "./readJobLink";

/** The reading of a link the test expects to be usable. */
function ready(input: string): ReadyJobLink {
  const reading = readJobLink(input);
  if (reading.state !== "ready") throw new Error(`expected a ready link for ${input}, got ${JSON.stringify(reading)}`);
  return reading;
}

describe("LANDING-link-first: a job link is read from its address alone (D-508)", () => {
  it("reads a job board link and points it at the one posting", () => {
    const viewed = ready("https://www.linkedin.com/jobs/view/senior-designer-at-acme-4012345678/?utm_source=share&trk=abc");
    expect(viewed.url).toBe("https://linkedin.com/jobs/view/4012345678");
    expect(viewed.source).toEqual({ kind: "board", platform: "LinkedIn" });
    expect(viewed.specific).toBe(true);
    // A list page with one job open beside it carries the job only in its query.
    expect(ready("https://in.linkedin.com/jobs/collections/recommended/?currentJobId=4012345678&start=25").url).toBe("https://linkedin.com/jobs/view/4012345678");
    expect(ready("https://www.indeed.co.uk/jobs?q=designer&l=London&vjk=4f0a1b2c3d").url).toBe("https://indeed.co.uk/viewjob?jk=4f0a1b2c3d");
    expect(ready("https://uk.indeed.com/viewjob?jk=4f0a1b2c3d").source).toEqual({ kind: "board", platform: "Indeed" });
    expect(ready("https://www.glassdoor.co.in/job-listing/designer-acme-JV_IC123.htm").source).toEqual({ kind: "board", platform: "Glassdoor" });
  });

  it("reads a company's own careers site and names the site, never a logo", () => {
    const link = ready("careers.google.com/jobs/results/123456-software-engineer/");
    expect(link.url).toBe("https://careers.google.com/jobs/results/123456-software-engineer/");
    expect(link.host).toBe("careers.google.com");
    expect(link.source).toEqual({ kind: "company-site", domain: "google.com" });
    expect(link.specific).toBe(true);
    expect(ready("https://jobs.acme.co.uk/vacancies/4411").source).toEqual({ kind: "company-site", domain: "acme.co.uk" });
    expect(ready("https://www.amazon.jobs/en/jobs/2581234/sde").source).toEqual({ kind: "company-site", domain: "amazon.jobs" });
  });

  it("reads a shared applicant system and takes the employer's handle from the address", () => {
    expect(ready("https://boards.greenhouse.io/stripe/jobs/5512345?gh_src=ab12").source).toEqual({ kind: "hosted", platform: "Greenhouse", handle: "stripe" });
    expect(ready("https://boards.greenhouse.io/embed/job_app?for=acme&token=5512345").source).toEqual({ kind: "hosted", platform: "Greenhouse", handle: "acme" });
    expect(ready("https://jobs.lever.co/acme/0f1e2d3c-4b5a-6978-8695-a4b3c2d1e0f9").source).toEqual({ kind: "hosted", platform: "Lever", handle: "acme" });
    expect(ready("https://acme.wd5.myworkdayjobs.com/en-US/External/job/London/Designer_R-1234").source).toEqual({ kind: "hosted", platform: "Workday", handle: "acme" });
    // "acme.keka.com" is Acme's job, never Keka's (D-012).
    expect(ready("acme.keka.com/careers/jobdetails/12345").source).toEqual({ kind: "hosted", platform: "Keka", handle: "acme" });
    // The vendor's own bare domain is that company's page, not a hosted employer.
    expect(ready("https://keka.com/careers/product-designer").source).toEqual({ kind: "company-site", domain: "keka.com" });
  });

  it("lifts a link out of the words around it", () => {
    expect(ready("Apply here: https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4a4a-9b9b-123456789abc. Thanks!").url).toBe("https://jobs.ashbyhq.com/acme/1b2c3d4e-0000-4a4a-9b9b-123456789abc");
    expect(ready("<https://careers.acme.com/jobs/77>").url).toBe("https://careers.acme.com/jobs/77");
    expect(ready("see www.acme.com/careers/roles/designer-77 for the role").url).toBe("https://acme.com/careers/roles/designer-77");
  });

  it("keeps a 300-character link whole, up to the request form's 2,048", () => {
    const long = `https://careers.acme.com/jobs/${"senior-product-designer-".repeat(9)}req-99812?location=${"bengaluru-".repeat(4)}india`;
    expect(long.length).toBeGreaterThanOrEqual(300);
    expect(ready(long).url).toBe(long);
    const atLimit = `https://careers.acme.com/jobs/${"a".repeat(JOB_LINK_MAX - "https://careers.acme.com/jobs/".length)}`;
    expect(atLimit).toHaveLength(JOB_LINK_MAX);
    expect(ready(atLimit).url).toBe(atLimit);
    expect(readJobLink(`${atLimit}a`)).toEqual({ state: "refused", reason: "too-long" });
    expect(readJobLink(`https://careers.acme.com/jobs/${"a".repeat(JOB_LINK_INPUT_MAX)}`)).toEqual({ state: "refused", reason: "too-long" });
  });

  it("hands over a tidy https link: no tracker, no credentials, no fragment", () => {
    expect(ready("http://user:secret@Careers.Acme.com/jobs/77?utm_source=news&gclid=1&team=design#apply").url).toBe("https://careers.acme.com/jobs/77?team=design");
  });

  it("hands over only what the request form admits, byte for byte", () => {
    const links = [
      "https://www.linkedin.com/jobs/view/4012345678",
      "careers.google.com/jobs/results/123456-software-engineer/",
      "https://boards.greenhouse.io/stripe/jobs/5512345?gh_src=ab12",
      "https://acme.com:8443/jobs/77",
      "https://wellfound.com/jobs/3971835-account-executive?ref=x",
      "https://jobs.acme.co.uk/vacancies/4411?team=a%20b&x=1",
    ];
    for (const input of links) {
      const { url } = ready(input);
      // `/ask?jobUrl=` reads its one parameter through the same rule; it must give back the same link.
      expect(readExtensionJobUrl(`?${new URLSearchParams({ jobUrl: url }).toString()}`), input).toBe(url);
    }
  });

  it("says when an address is a careers page or a list rather than one job", () => {
    expect(ready("https://stripe.com/jobs").specific).toBe(false);
    expect(ready("https://boards.greenhouse.io/stripe").specific).toBe(false);
    expect(ready("https://www.linkedin.com/company/acme/jobs/").specific).toBe(false);
    expect(ready("https://stripe.com/jobs/listing/designer/5512345").specific).toBe(true);
    expect(ready("https://careers.acme.com/search?jobId=99").specific).toBe(true);
  });

  it("refuses a link it must not hand over, and says which kind", () => {
    expect(readJobLink("https://skipwait.me/explore/stripe")).toEqual({ state: "refused", reason: "own-site" });
    expect(readJobLink("www.skipwait.me/ask")).toEqual({ state: "refused", reason: "own-site" });
    expect(readJobLink("https://lnkd.in/gAbCdEf")).toEqual({ state: "refused", reason: "short-link" });
    expect(readJobLink("bit.ly/3xYzAbC")).toEqual({ state: "refused", reason: "short-link" });
    expect(readJobLink("http://192.168.1.20/jobs/7")).toEqual({ state: "refused", reason: "not-public" });
    expect(readJobLink("https://localhost/jobs/7")).toEqual({ state: "refused", reason: "not-public" });
    expect(readJobLink("https://intranet.local/jobs/7")).toEqual({ state: "refused", reason: "not-public" });
  });

  it("treats plain words as words, never as a broken link", () => {
    expect(readJobLink("")).toEqual({ state: "empty" });
    expect(readJobLink("   ")).toEqual({ state: "empty" });
    for (const words of ["product designer", "ui/ux", "3.5", "c++ developer", "senior engineer, payments", "mailto:jobs@acme.com", "javascript:alert(1)"]) {
      expect(readJobLink(words), words).toEqual({ state: "not-a-link", text: words });
    }
  });

  it("knows a link a person meant as one from a bare company name", () => {
    expect(isDeliberateLink("stripe.com")).toBe(false);
    expect(isDeliberateLink("stripe.com/jobs")).toBe(true);
    expect(isDeliberateLink("https://stripe.com")).toBe(true);
    expect(isDeliberateLink("product designer")).toBe(false);
  });
});

describe("job link helpers", () => {
  it("drops a site's section label, and nothing more", () => {
    expect(siteDomainOf("careers.google.com")).toBe("google.com");
    expect(siteDomainOf("www.careers.acme.io")).toBe("acme.io");
    expect(siteDomainOf("about.gitlab.com")).toBe("about.gitlab.com");
    expect(siteDomainOf("jobs.co.uk")).toBe("jobs.co.uk");
    expect(siteDomainOf("stripe.com")).toBe("stripe.com");
  });

  it("finds a known name only where it is the registered name", () => {
    expect(brandOf("www.glassdoor.co.in", ["glassdoor"])).toBe("glassdoor");
    expect(brandOf("in.linkedin.com", ["linkedin"])).toBe("linkedin");
    expect(brandOf("linkedin.acme.com", ["linkedin"])).toBeNull();
    expect(brandOf("notlinkedin.com", ["linkedin"])).toBeNull();
    expect(brandOf("indeed.careers.acme.co.uk", ["indeed"])).toBeNull();
  });

  it("never mistakes a look-alike host for a shared service", () => {
    const url = new URL("https://greenhouse.io.evil.example/stripe/jobs/1");
    expect(matchPlatform(url, url.hostname)).toBeNull();
    const lever = new URL("https://jobs.lever.co/acme/1");
    expect(matchPlatform(lever, lever.hostname)?.platform.name).toBe("Lever");
  });
});
