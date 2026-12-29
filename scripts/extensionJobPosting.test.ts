// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://boards.greenhouse.io/stripe/jobs/42"}
import { beforeEach, describe, expect, it } from "vitest";
import { readJobPostingInPage } from "../extension/jobPosting";

function page(url: string, head = "", body = "") {
  window.history.replaceState({}, "", url);
  document.head.innerHTML = head;
  document.body.innerHTML = body;
}

const jsonLd = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

describe("reading a posting out of the page", () => {
  it("reads a schema.org JobPosting record", () => {
    page(
      "/stripe/jobs/42",
      jsonLd({
        "@context": "https://schema.org",
        "@type": "JobPosting",
        title: "Senior Product Designer",
        hiringOrganization: { "@type": "Organization", name: "Stripe" },
        jobLocation: { "@type": "Place", address: { addressLocality: "Bengaluru", addressRegion: "Karnataka", addressCountry: "IN" } },
        url: "https://boards.greenhouse.io/stripe/jobs/42",
      }),
    );
    expect(readJobPostingInPage()).toEqual({
      isJobPosting: true,
      title: "Senior Product Designer",
      company: "Stripe",
      location: "Bengaluru, Karnataka, IN",
      canonical: "https://boards.greenhouse.io/stripe/jobs/42",
      roles: [],
      roleCount: 0,
    });
  });

  it("finds a posting nested in @graph or an array, which is how many publishers ship it", () => {
    page(
      "/stripe/jobs/42",
      jsonLd({ "@graph": [{ "@type": "Organization", name: "Stripe" }, { "@type": ["JobPosting"], title: "Staff Engineer", hiringOrganization: { name: "Stripe" } }] }),
    );
    const read = readJobPostingInPage();
    expect(read.isJobPosting).toBe(true);
    expect(read.title).toBe("Staff Engineer");
    expect(read.company).toBe("Stripe");
  });

  it("keeps the page's own canonical address", () => {
    page("/stripe/jobs/42", `<link rel="canonical" href="https://boards.greenhouse.io/stripe/jobs/42?gh_src=x">`);
    expect(readJobPostingInPage().canonical).toBe("https://boards.greenhouse.io/stripe/jobs/42?gh_src=x");
  });

  it("survives a malformed structured-data block and still reads the page", () => {
    page("/stripe/jobs/42", `<script type="application/ld+json">{ not json </script><meta property="og:title" content="Senior Product Designer">`, `<h1>Senior Product Designer</h1>`);
    const read = readJobPostingInPage();
    expect(read.isJobPosting).toBe(true);
    expect(read.title).toBe("Senior Product Designer");
  });

  it("reads a posting from its address and heading when there is no structured data", () => {
    page("/stripe/jobs/42", `<meta property="og:title" content="Senior Product Designer"><meta property="og:site_name" content="Stripe">`);
    const read = readJobPostingInPage();
    expect(read).toMatchObject({ isJobPosting: true, title: "Senior Product Designer", company: "Stripe" });
  });
});

describe("refusing to call a list a posting", () => {
  it("says a jobs list is not a posting even with apply links on it", () => {
    page("/stripe", "", `<h1>Open roles</h1><a href="/stripe/jobs/1">Apply</a><a href="/stripe/jobs/2">Apply now</a>`);
    expect(readJobPostingInPage().isJobPosting).toBe(false);
  });

  it("says a board root is not a posting and a role under it is", () => {
    page("/stripe", "", `<h1>Stripe</h1>`);
    expect(readJobPostingInPage().isJobPosting).toBe(false);
    page("/stripe/42", "", `<h1>Senior Product Designer</h1>`);
    expect(readJobPostingInPage().isJobPosting).toBe(true);
  });

  it("reads a bare /jobs page as a list", () => {
    page("/jobs", "", `<h1>Jobs</h1>`);
    expect(readJobPostingInPage().isJobPosting).toBe(false);
  });

  it("still trusts a job id in the query, which a real posting URL uses", () => {
    page("/jobs?gh_jid=8237447003", "", `<h1>Data Engineer</h1>`);
    expect(readJobPostingInPage().isJobPosting).toBe(true);
  });
});

describe("reading the roles off a page that holds many", () => {
  it("lists the roles the page links to, in page order, without duplicates or generic links", () => {
    page(
      "/jobs",
      "",
      `<h1>Open roles</h1>
       <a href="/jobs/101">Senior Product Designer</a>
       <a href="/jobs/102">Staff Engineer, Battery</a>
       <a href="/jobs/101">Senior Product Designer</a>
       <a href="/jobs/102">Apply now</a>
       <a href="/jobs">See all jobs</a>
       <a href="/about">About us</a>
       <a href="https://elsewhere.example/jobs/9">Somewhere else</a>`,
    );
    const read = readJobPostingInPage();
    expect(read.roles.map(role => role.title)).toEqual(["Senior Product Designer", "Staff Engineer, Battery"]);
    expect(read.roleCount).toBe(2);
    expect(read.isJobPosting).toBe(false);
  });

  it("caps what it shows at six but counts them all", () => {
    const links = Array.from({ length: 9 }, (_, index) => `<a href="/jobs/${100 + index}">Role number ${index + 1}</a>`).join("");
    page("/jobs", "", `<h1>Open roles</h1>${links}`);
    const read = readJobPostingInPage();
    expect(read.roles).toHaveLength(6);
    expect(read.roleCount).toBe(9);
  });

  it("finds no roles on a page with nothing to pick", () => {
    page("/jobs", "", `<h1>Open roles</h1><p>No open roles right now.</p>`);
    const read = readJobPostingInPage();
    expect(read.roles).toEqual([]);
    expect(read.roleCount).toBe(0);
  });
});
