// SEARCH-careers-site-detect (D-431, D-432) step 3: read schema.org JobPosting from a company's own job
// pages, as Google for Jobs does. Only on the official domain, only where robots.txt allows, within the
// caps; a list that cannot be read in full is never shown as the full list. Fixtures only; no network.
import { describe, expect, it, vi } from "vitest";
import type { BoardIo } from "./discoveredJobBoards";
import { JOB_PAGES_MAX, jobPageCandidates, parseJobPage, readJsonLdJobs } from "./careersSiteJsonLd";

const company = { name: "Example", domain: "example.com" };
const ld = (value: object) => `<html><head><script type="application/ld+json">${JSON.stringify(value)}</script></head><body>Job</body></html>`;
const posting = (over: Record<string, unknown> = {}) => ({
  "@context": "https://schema.org", "@type": "JobPosting", title: "Backend Engineer", description: "<p>Build <b>payments</b>.</p>",
  datePosted: "2026-11-20", hiringOrganization: { "@type": "Organization", name: "Example", sameAs: "https://www.example.com" },
  jobLocation: { "@type": "Place", address: { addressLocality: "Berlin", addressCountry: "DE" } }, ...over,
});

function fixtureIo(world: Record<string, string | { fail: string; status?: number }>) {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => {
      calls.push(url);
      const hit = world[url];
      if (typeof hit === "string") return { ok: true, text: hit, bytes: hit.length };
      if (hit) return hit.fail === "http_error" ? { ok: false, reason: "http_error", status: hit.status ?? 500 } : { ok: false, reason: "network_error" };
      return { ok: false, reason: "http_error", status: 404 };
    },
    json: async () => ({ ok: false, reason: "http_error", status: 404 }),
    leverPace: vi.fn(async () => undefined),
  };
  return { io, calls };
}
const opts = { nowMs: Date.parse("2026-12-03T00:00:00Z"), deadlineAt: Number.POSITIVE_INFINITY };

describe("job pages to read", () => {
  it("keeps only individual job pages on the official domain, once each", () => {
    expect(jobPageCandidates([
      "https://example.com/careers/jobs/123-backend-engineer",
      "https://example.com/careers/jobs/123-backend-engineer#apply",
      "https://jobs.example.com/en/positions/456",
      "https://example.com/careers/benefits",
      "https://other.com/careers/jobs/789",
      "https://example.com/blog/2026/hiring",
    ], "example.com")).toEqual(["https://example.com/careers/jobs/123-backend-engineer", "https://jobs.example.com/en/positions/456"]);
  });
});

describe("parsing one job page", () => {
  const url = "https://example.com/careers/jobs/123-backend-engineer";
  it("reads the posting, using the page as its link when the posting names none", () => {
    expect(parseJobPage(ld(posting()), url, opts.nowMs, company)).toEqual([expect.objectContaining({
      externalId: url, title: "Backend Engineer", applyUrl: url, locations: ["Berlin, DE"], publishedAt: "2026-11-20T00:00:00.000Z", snippet: "Build payments.",
    })]);
  });
  it("ends a JSON-LD block at any closing script tag, attributes or whitespace included", () => {
    const html = ld(posting()).replace("</script>", "</script\n data-x>");
    expect(parseJobPage(html, url, opts.nowMs, company)).toEqual([expect.objectContaining({ title: "Backend Engineer" })]);
  });
  it("reads a posting inside @graph and a remote posting", () => {
    const html = ld({ "@context": "https://schema.org", "@graph": [{ "@type": "WebPage" }, posting({ jobLocationType: "TELECOMMUTE", url: "https://example.com/careers/jobs/123-backend-engineer?src=ld" })] });
    expect(parseJobPage(html, url, opts.nowMs, company)).toEqual([expect.objectContaining({ workMode: "remote", applyUrl: "https://example.com/careers/jobs/123-backend-engineer?src=ld" })]);
  });
  it("skips another company's posting and an expired one", () => {
    expect(parseJobPage(ld(posting({ hiringOrganization: { name: "Client Corp", sameAs: "https://client.example.net" } })), url, opts.nowMs, company)).toEqual([]);
    expect(parseJobPage(ld(posting({ validThrough: "2026-11-30T00:00:00Z" })), url, opts.nowMs, company)).toEqual([]);
  });
  it("finds nothing on a page without JobPosting data and refuses malformed data", () => {
    expect(parseJobPage("<html><body>Engineer</body></html>", url, opts.nowMs, company)).toEqual([]);
    expect(() => parseJobPage(`<script type="application/ld+json">{not json</script>`, url, opts.nowMs, company)).toThrow();
  });
});

describe("reading every job page within the caps", () => {
  const pages = ["https://example.com/careers/jobs/1-backend", "https://example.com/careers/jobs/2-frontend"];
  it("returns the complete list when every page was read", async () => {
    const { io } = fixtureIo({ [pages[0]]: ld(posting()), [pages[1]]: ld(posting({ title: "Frontend Engineer" })) });
    const harvest = await readJsonLdJobs(io, pages, company, opts);
    expect(harvest).toMatchObject({ status: "complete", pages: 2 });
    expect(harvest.status === "complete" && harvest.jobs.map(job => job.title)).toEqual(["Backend Engineer", "Frontend Engineer"]);
  });
  it("counts a closed (404) job page as gone, not as a failure", async () => {
    const { io } = fixtureIo({ [pages[0]]: ld(posting()) });
    expect(await readJsonLdJobs(io, pages, company, opts)).toMatchObject({ status: "complete", jobs: [{ title: "Backend Engineer" }] });
  });
  it("reads nothing where robots.txt disallows the job pages", async () => {
    const { io, calls } = fixtureIo({ "https://example.com/robots.txt": "User-agent: *\nDisallow: /careers/jobs/", [pages[0]]: ld(posting()) });
    expect(await readJsonLdJobs(io, pages, company, opts)).toMatchObject({ status: "incomplete", reason: "robots" });
    expect(calls).not.toContain(pages[0]);
  });
  it("never reads a page off the official domain", async () => {
    const { io, calls } = fixtureIo({});
    expect(await readJsonLdJobs(io, ["https://other.com/careers/jobs/1-x"], company, opts)).toEqual({ status: "none" });
    expect(calls).toEqual([]);
  });
  it("reads none of a list longer than the cap rather than show part of it", async () => {
    const many = Array.from({ length: JOB_PAGES_MAX + 1 }, (_, n) => `https://example.com/careers/jobs/${n}-role`);
    const { io, calls } = fixtureIo({});
    expect(await readJsonLdJobs(io, many, company, opts)).toEqual({ status: "too_many", pages: JOB_PAGES_MAX + 1 });
    expect(calls).toEqual([]);
  });
  it("answers incomplete on a failed page or a passed deadline", async () => {
    const { io } = fixtureIo({ [pages[0]]: ld(posting()), [pages[1]]: { fail: "network_error" } });
    expect(await readJsonLdJobs(io, pages, company, opts)).toMatchObject({ status: "incomplete", reason: "network_error" });
    const late = fixtureIo({ [pages[0]]: ld(posting()) });
    expect(await readJsonLdJobs(late.io, pages, company, { ...opts, deadlineAt: 0 })).toMatchObject({ status: "incomplete", reason: "deadline" });
    expect(late.calls).toEqual([]);
  });
  it("answers incomplete when a job page's data is malformed", async () => {
    const { io } = fixtureIo({ [pages[0]]: `<script type="application/ld+json">{oops</script>`, [pages[1]]: ld(posting()) });
    expect(await readJsonLdJobs(io, pages, company, opts)).toMatchObject({ status: "incomplete", reason: "invalid_page" });
  });
});

describe("structured employment type and posted salary (JOBS-search-scale, section 4.4)", () => {
  const url = "https://example.com/careers/jobs/123-backend-engineer";
  it("fills employment type and base salary from the posting's own structured fields", () => {
    const [job] = parseJobPage(ld(posting({
      employmentType: ["FULL_TIME"],
      baseSalary: { "@type": "MonetaryAmount", currency: "EUR", value: { "@type": "QuantitativeValue", minValue: 50000, maxValue: 70000, unitText: "YEAR" } },
    })), url, opts.nowMs, company);
    expect(job).toMatchObject({ employmentType: "full_time", salaryMin: 50000, salaryMax: 70000, salaryCurrency: "EUR", salaryPeriod: "year" });
  });
  it("leaves absent or unrecognised structured fields null", () => {
    const [plain] = parseJobPage(ld(posting()), url, opts.nowMs, company);
    expect(plain).not.toHaveProperty("employmentType");
    expect(plain).not.toHaveProperty("salaryMin");
    const [unrecognised] = parseJobPage(ld(posting({ employmentType: "Seasonal", baseSalary: { currency: "EUR" } })), url, opts.nowMs, company);
    expect(unrecognised).not.toHaveProperty("employmentType");
    expect(unrecognised).not.toHaveProperty("salaryMin");
  });
});
