import { describe, expect, it } from "vitest";
import { extensionJobUrlSchema, readExtensionJobUrl } from "./extensionHandoff";

const search = (url: string) => `?jobUrl=${encodeURIComponent(url)}&src=ext`;

describe("extension job URL admission", () => {
  it.each([
    "https://careers.wipro.com/jobs/42?utm_source=extension&role=engineer",
    "https://boards.greenhouse.io/stripe/jobs/42",
    "https://jobs.lever.co/stripe/42",
    "https://jobs.ashbyhq.com/stripe/42",
    "https://stripe.wd1.myworkdayjobs.com/careers/job/42",
    "https://8.8.8.8/jobs/42",
    "https://[2606:4700:4700::1111]/jobs/42",
  ])("keeps a public HTTPS posting: %s", url => {
    expect(readExtensionJobUrl(search(url))).toBe(url);
  });

  it("strips credentials and fragments before returning a link", () => {
    expect(readExtensionJobUrl(search("https://person:secret@careers.wipro.com/jobs/42?team=design#apply")))
      .toBe("https://careers.wipro.com/jobs/42?team=design");
  });

  it("uses the existing LinkedIn canonicalization without inventing query rules", () => {
    expect(readExtensionJobUrl(search("https://www.linkedin.com/jobs/view/product-designer-4446365088/?trackingId=private#apply")))
      .toBe("https://linkedin.com/jobs/view/4446365088");
  });

  it("keeps global Unicode domains and paths using URL canonicalization", () => {
    const url = "https://例え.jp/採用/42";
    expect(readExtensionJobUrl(search(url))).toBe(new URL(url).toString());
  });

  it.each([
    "", "not a link", "careers.wipro.com/jobs/42", "//careers.wipro.com/jobs/42",
    "http://careers.wipro.com/jobs/42", "javascript:alert(1)", "data:text/html,hello", "file:///jobs/42",
    "https://localhost/jobs", "https://app.localhost/jobs", "https://corp.local/jobs", "https://corp.internal/jobs",
    "https://intranet/jobs", "https://corp.test/jobs", "https://corp.onion/jobs",
    "https://127.0.0.1/jobs", "https://127.1/jobs", "https://2130706433/jobs", "https://0x7f000001/jobs",
    "https://0177.0.0.1/jobs", "https://%31%32%37.0.0.1/jobs", "https://0.0.0.0/jobs",
    "https://10.1.2.3/jobs", "https://172.16.1.2/jobs", "https://192.168.1.2/jobs", "https://169.254.169.254/jobs",
    "https://100.64.0.1/jobs", "https://198.18.0.1/jobs", "https://224.0.0.1/jobs",
    "https://[::]/jobs", "https://[::1]/jobs", "https://[fc00::1]/jobs", "https://[fe80::1]/jobs",
    "https://[::ffff:127.0.0.1]/jobs", "https://[::ffff:169.254.169.254]/jobs",
    "https://skipwait.me/ask", "https://www.skipwait.me/start", "https://api.skipwait.me/jobs", "https://SKIPWAIT.ME./jobs",
    "https://careers.wipro.com\\@localhost/jobs", "https://careers.wipro.com/\njobs",
  ])("refuses unsafe or non-web input: %s", url => {
    expect(readExtensionJobUrl(search(url))).toBeNull();
  });

  it("checks the actual host rather than a brand substring or userinfo", () => {
    expect(readExtensionJobUrl(search("https://skipwait.me@careers.wipro.com/jobs/42")))
      .toBe("https://careers.wipro.com/jobs/42");
    expect(readExtensionJobUrl(search("https://skipwait.me.careers.wipro.com/jobs/42")))
      .toBe("https://skipwait.me.careers.wipro.com/jobs/42");
  });

  it("accepts exactly 2048 characters and refuses either oversized input or oversized normalized output", () => {
    const prefix = "https://careers.wipro.com/";
    const boundary = prefix + "a".repeat(2048 - prefix.length);
    expect(readExtensionJobUrl(search(boundary))).toBe(boundary);
    expect(readExtensionJobUrl(search(`${boundary}a`))).toBeNull();
    expect(readExtensionJobUrl(search(prefix + "採".repeat(300)))).toBeNull();
  });

  it.each(["", "?src=ext", "?jobUrl=", "?jobUrl=%", "?jobUrl=https%253A%252F%252Fcareers.wipro.com%252Fjobs"])("leaves an unusable handoff empty: %s", query => {
    expect(readExtensionJobUrl(query)).toBeNull();
  });

  it("refuses duplicate jobUrl values even when each is valid", () => {
    expect(readExtensionJobUrl(`${search("https://careers.wipro.com/jobs/1")}&jobUrl=https%3A%2F%2Fcareers.wipro.com%2Fjobs%2F2`)).toBeNull();
  });

  it("exposes the same stripping contract to the extension packager", () => {
    expect(extensionJobUrlSchema.parse("https://user:pass@careers.wipro.com/jobs/42"))
      .toBe("https://careers.wipro.com/jobs/42");
  });
});
