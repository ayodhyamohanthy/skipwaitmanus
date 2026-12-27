// SEO-remote-jobposting (owner, 26 Dec 2026): a 100% remote posting is not a posting with an unknown location, it
// is one whose location is "anywhere the employer may hire". Google Search Central, JobPosting structured data,
// fetched 26 Dec 2026: "For jobs in which the employee may or must work remotely 100% of the time, you must use
// jobLocationType"; "At least one country is required". The country is the posting's own: the Ashby reader keeps the
// board's stated address country in `locations` instead of collapsing it to "Remote", and the page emits the D-871
// block (TELECOMMUTE plus applicantLocationRequirements) for it. A remote posting whose locations resolve to no
// country still emits nothing, because a country we cannot source is a claim we cannot support; an onsite posting's
// block is the block it had before this change, byte for byte.
import { describe, expect, it } from "vitest";
import { jobPageJsonLd } from "../functions/jobs/[id]";
import { jobsResultsJobSchema, type JobsResultsJob } from "../shared/jobsResults";

const job = (overrides: Record<string, unknown> = {}): JobsResultsJob => jobsResultsJobSchema.parse({
  id: 91, companySlug: "acme", companyName: "Acme", title: "Senior Software Engineer",
  locations: ["Bengaluru"], workMode: "onsite", department: "Engineering", jobFunction: "Engineering",
  level: 4, applyUrl: "https://careers.example.test/jobs/91", snippet: "Build reliable systems.",
  publishedAt: "2026-12-10T08:00:00.000Z", referrerPresence: "none", employmentType: "full_time",
  ...overrides,
});

describe("jobPageJsonLd: a 100% remote posting and the employer's own country", () => {
  it("emits TELECOMMUTE with the stated country for a remote posting whose locations resolve", () => {
    const posting = jobPageJsonLd(job({ locations: ["United States"], workMode: "remote" }));
    expect(posting).not.toBeNull();
    expect(posting?.jobLocationType).toBe("TELECOMMUTE");
    expect(posting?.applicantLocationRequirements).toEqual([{ "@type": "Country", name: "United States" }]);
    // The resolved-location block is D-871's and is unchanged by this row (scripts/jobPageFunction.test.ts pins it).
    expect(posting?.jobLocation).toEqual([
      { "@type": "Place", address: { "@type": "PostalAddress", addressCountry: "US" } },
    ]);
    // The page gains the date fields it could not carry without a block.
    expect(posting?.datePosted).toBe("2026-12-10");
  });

  it("keeps the state the board names next to its country, and names the country in the requirements", () => {
    const posting = jobPageJsonLd(job({ locations: ["Ontario, Canada"], workMode: "remote" }));
    expect(posting?.applicantLocationRequirements).toEqual([{ "@type": "Country", name: "Canada" }]);
    expect(posting?.jobLocation).toEqual([
      { "@type": "Place", address: { "@type": "PostalAddress", addressRegion: "ON", addressCountry: "CA" } },
    ]);
  });

  it("emits no JobPosting block and no TELECOMMUTE claim when no country resolves", () => {
    expect(jobPageJsonLd(job({ locations: ["Remote"], workMode: "remote" }))).toBeNull();
    expect(jobPageJsonLd(job({ locations: [], workMode: "remote" }))).toBeNull();
  });

  it("leaves an onsite posting's block unchanged, byte for byte", () => {
    expect(jobPageJsonLd(job())).toEqual({
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: "Senior Software Engineer",
      url: "https://skipwait.me/jobs/91-senior-software-engineer",
      identifier: { "@type": "PropertyValue", name: "skipwait.me", value: "91" },
      hiringOrganization: { "@type": "Organization", name: "Acme", url: "https://skipwait.me/explore/acme" },
      description: "Build reliable systems. Read the full description on Acme’s careers site.",
      directApply: false,
      jobLocation: [
        { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: "Bengaluru", addressCountry: "IN" } },
      ],
      datePosted: "2026-12-10",
      employmentType: "FULL_TIME",
    });
  });
});

// JOBS-workday-work-mode (#5730): a mode nobody stated is not a located role. A JobPosting block carrying
// jobLocation and no jobLocationType tells Google the job is onsite at that place; an unknown mode emits no block.
describe("jobPageJsonLd: an unstated work mode never claims a located role", () => {
  it("emits no JobPosting block for an unknown mode even when its location resolves to a country", () => {
    expect(jobPageJsonLd(job({ locations: ["Bengaluru"], workMode: "unknown" }))).toBeNull();
    expect(jobPageJsonLd(job({ locations: ["Selangor, Malaysia"], workMode: "unknown" }))).toBeNull();
    expect(jobPageJsonLd(job({ locations: ["United States"], workMode: "unknown" }))).toBeNull();
  });

  it("keeps the located block for hybrid and onsite roles and TELECOMMUTE for remote", () => {
    for (const mode of ["onsite", "hybrid"] as const) {
      const posting = jobPageJsonLd(job({ locations: ["Bengaluru"], workMode: mode }));
      expect(posting?.jobLocation).toEqual([
        { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: "Bengaluru", addressCountry: "IN" } },
      ]);
      expect(posting?.jobLocationType).toBeUndefined();
    }
    expect(jobPageJsonLd(job({ locations: ["United States"], workMode: "remote" }))?.jobLocationType).toBe("TELECOMMUTE");
  });
});
