// JOBS-careers-page (owner, 22 Dec 2026): a company's own site as a catalog source. The reader is the
// discovered-jobs pipeline's own careers-site probe, so these tests prove the wiring - the host token, the
// complete list, the honest empty answer and the refusal - rather than re-proving the probe.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { resetCareersSiteCache } from "../careersSite";
import { careersPageHost, fetchCareersPageJobBoard } from "./careersPage";
import { companyJobSourceSchema } from "../../shared/jobCatalog";

type Reply = string | { status: number };
function world(pages: Record<string, Reply>) {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => {
      calls.push(url);
      const hit = pages[url];
      if (hit === undefined) return { ok: false as const, reason: "http_error" as const, status: 404 };
      if (typeof hit === "string") return { ok: true as const, text: hit, bytes: hit.length };
      return { ok: false as const, reason: "http_error" as const, status: hit.status };
    },
    json: async () => ({ ok: false as const, reason: "invalid_json" as const }),
    leverPace: vi.fn(async () => undefined),
  };
  return { io, calls };
}
const ld = (value: object) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const posting = (title: string) => ({ "@type": "JobPosting", title, datePosted: "2026-12-01", hiringOrganization: { name: "Deel", sameAs: "https://www.deel.com" }, jobLocation: { address: { addressLocality: "Remote", addressCountry: "NL" } } });

beforeEach(() => resetCareersSiteCache());

describe("the host a careers_page source reads", () => {
  it.each([
    ["www.deel.com", "deel.com"],
    ["deel.com", "deel.com"],
    ["WWW.Deel.com", "deel.com"],
    ["https://www.deel.com/careers", "deel.com"],
    ["https://www.deel.com/jobs?team=eng#top", "deel.com"],
  ])("reads %s as %s", (token, host) => {
    expect(careersPageHost(token)).toBe(host);
  });
  it.each([["not a host"], [""], ["localhost"], ["deel"], ["https://"]])("refuses %s as a token", token => {
    expect(careersPageHost(token)).toBeNull();
  });
  it("is one source whether or not the administrator types www", () => {
    expect(careersPageHost("www.deel.com")).toBe(careersPageHost("deel.com"));
  });
});

describe("reading the company's own site as a board", () => {
  it("returns the jobs on the site's own job pages", async () => {
    const { io } = world({
      "https://deel.com/careers": "<h1>Careers at Deel</h1>",
      "https://deel.com/sitemap.xml": `<urlset><url><loc>https://deel.com/careers</loc></url><url><loc>https://deel.com/careers/jobs/1-account-executive</loc></url></urlset>`,
      "https://deel.com/careers/jobs/1-account-executive": ld(posting("Account Executive")),
    });
    const read = await fetchCareersPageJobBoard({ provider: "careers_page", boardToken: "www.deel.com" }, { io });
    expect(read).toMatchObject({ ok: true, notModified: false });
    if (read.ok && !read.notModified) {
      expect(read.jobs.map(job => job.title)).toEqual(["Account Executive"]);
      expect(read.jobs[0].applyUrl).toBe("https://deel.com/careers/jobs/1-account-executive");
    }
  });
  it("refuses a token that is not a host before reading anything", async () => {
    const { io, calls } = world({});
    expect(await fetchCareersPageJobBoard({ provider: "careers_page", boardToken: "not a host" }, { io })).toEqual({ ok: false, reason: "invalid_input" });
    expect(calls).toEqual([]);
  });
  it("refuses rather than publishing an empty board it could not prove", async () => {
    // A careers page we can open but cannot read postings from is a page we did not finish reading. Answering
    // ok with [] would publish "this company has no jobs" from a partial read, which is the failure mode an
    // empty company page is made of. The reader refuses, and the admin's verify says the source is unchanged.
    const { io } = world({ "https://deel.com/careers": "<h1>No open roles right now</h1>" });
    const read = await fetchCareersPageJobBoard({ provider: "careers_page", boardToken: "deel.com" }, { io });
    expect(read).toEqual({ ok: false, reason: "http_error" });
  });
});

describe("the admin boundary that answered 400", () => {
  // The measured failure: POST /api/admin/job-sources with provider careers_page answered 400 "Invalid job
  // source" for www.deel.com, deel.com and the posting URL alike, because the catalog's provider enum had no
  // such value. This is that boundary, so the 400 cannot come back without failing here.
  it("accepts careers_page as a catalog provider", () => {
    expect(companyJobSourceSchema.safeParse({ companyId: 1, provider: "careers_page", boardToken: "www.deel.com", evidenceUrl: "https://www.deel.com/careers/", status: "unverified" }).success).toBe(true);
  });
  it("still refuses a provider nobody implements", () => {
    expect(companyJobSourceSchema.safeParse({ companyId: 1, provider: "careerspage", boardToken: "www.deel.com", evidenceUrl: "https://www.deel.com/careers/", status: "unverified" }).success).toBe(false);
  });
});
