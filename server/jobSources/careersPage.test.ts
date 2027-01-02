// JOBS-careers-page (owner, 22 Dec 2026): a company's own site as a catalog source. The reader is the
// discovered-jobs pipeline's own careers-site probe, so these tests prove the wiring - the host token, the
// complete list, the honest empty answer and the refusal - rather than re-proving the probe.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { resetCareersSiteCache } from "../careersSite";
import { careersPageHost, fetchCareersPageJobBoard } from "./careersPage";
import { companyJobSourceSchema } from "../../shared/jobCatalog";
import { REFUSED_CAREER_HOSTS, refusedCareerHost } from "./sourceAdmission";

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
    expect(read).toMatchObject({ ok: false, reason: "http_error" });
    // D-1111: the refusal carries the reader's own sentence, because "http_error" alone told an administrator
    // nothing about a page that opened fine and listed no postings.
    if (read.ok) return;
    expect(read.detail).toContain("https://deel.com/careers");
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

// JOBS-careers-page-detail (owner, 22 Dec 2026): "http_error" was the whole story an administrator got for a real
// careers page. The detector's own sentence now travels with the refusal.
describe("a careers_page refusal carries the reader's own line", () => {
  it("says the sitemap listed no job pages rather than just http_error", async () => {
    const io = {
      text: async (url: string) => {
        if (url.endsWith("/robots.txt")) return { ok: true, text: "Sitemap: https://example.com/sitemap.xml", bytes: 40 };
        if (url.endsWith("/sitemap.xml")) return { ok: true, text: "<urlset><url><loc>https://example.com/careers</loc></url></urlset>", bytes: 90 };
        if (url.endsWith("/careers")) return { ok: true, text: "<html><body><h1>Careers</h1></body></html>", bytes: 50 };
        return { ok: false, reason: "http_error", status: 404 };
      },
      json: async () => ({ ok: false, reason: "http_error", status: 404 }),
    } as never;
    const read = await fetchCareersPageJobBoard({ provider: "careers_page", boardToken: "example.com" }, { io });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.reason).toBe("http_error");
    expect(read.detail).toContain("the sitemap lists no job pages");
  });
});

// JOBS-per-org-deadline (owner, 24 Dec 2026): a per-org read takes minutes, so it carries its own named deadline
// (PER_ORG_SITEMAP_DEADLINE_MS, ten minutes) and refuses past it rather than publishing a partial board.
describe("a per-org read that passes its deadline is refused, not truncated", () => {
  it("names the pages it reached and the deadline it applied", async () => {
    const io = {
      text: async (url: string) => {
        if (url.endsWith("/deel/sitemap.xml")) {
          const locs = Array.from({ length: 4 }, (_, index) => `<url><loc>https://jobs.deel.com/deel/job-details/${index}/overview</loc></url>`).join("");
          return { ok: true, text: `<urlset>${locs}</urlset>`, bytes: 400 };
        }
        return { ok: false, reason: "http_error", status: 404 };
      },
      json: async () => ({ ok: false, reason: "http_error", status: 404 }),
    } as never;
    // A zero deadline is the deterministic case: the read may not start a single page.
    const read = await fetchCareersPageJobBoard({ provider: "careers_page", boardToken: "jobs.deel.com" }, { io, perOrgDeadlineMs: 0 });
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.reason).toBe("http_error");
    expect(read.detail).toContain("lists 4 job pages");
    expect(read.detail).toContain("0-minute per-org deadline");
    expect(read.detail).toContain("a partial list is not published");
  });
});

// JOBS-careers-page-provider (D-1211, 24 Dec 2026): HCLTech's and Wipro's own terms forbid automated reading or copying of
// their sites, and SAP's posting pages answer a bot challenge to our client. A careers_page source naming any of them is
// refused before any request, robots.txt included, with the reason the administrator needs; nothing else changes.
describe("hosts whose own terms or bot protection rule out reading them", () => {
  it.each([
    ["careers.hcltech.com", "hcltech.com", "terms"],
    ["www.hcltech.com", "hcltech.com", "terms"],
    ["hcltech.com", "hcltech.com", "terms"],
    ["https://careers.hcltech.com/search/?q=&startrow=0", "hcltech.com", "terms"],
    ["careers.wipro.com", "wipro.com", "terms"],
    ["wipro.com", "wipro.com", "terms"],
    ["jobs.sap.com", "jobs.sap.com", "bot_challenge"],
  ] as const)("refuses %s without a single request (%s, %s)", async (token, entry, kind) => {
    const { io, calls } = world({
      "https://careers.hcltech.com/robots.txt": "User-agent: *\nDisallow: /services/",
      "https://careers.hcltech.com/sitemap.xml": "<urlset><url><loc>https://careers.hcltech.com/job/Developer/1333636355/</loc></url></urlset>",
      "https://jobs.sap.com/robots.txt": "User-agent: *\nAllow: /",
    });
    const result = await fetchCareersPageJobBoard({ provider: "careers_page", boardToken: token }, { io });
    expect(result).toMatchObject({ ok: false, reason: "refused_host" });
    expect(result.ok === false && "detail" in result ? result.detail : "").toContain(entry);
    expect(refusedCareerHost(careersPageHost(token) ?? "")).toMatchObject({ host: entry, kind });
    expect(calls).toEqual([]);
  });

  it.each(["deel.com", "jobs.deel.com", "nothcltech.com", "hcltech.com.example.org", "careers.sap.com", "sap.com", "wipro.co"])(
    "does not refuse %s, which is not on the list or only resembles an entry", host => {
      expect(refusedCareerHost(host)).toBeNull();
    });

  it("names the evidence for every entry, so the refusal can be checked and withdrawn when it changes", () => {
    for (const entry of REFUSED_CAREER_HOSTS) {
      expect(entry.evidenceUrl).toMatch(/^https:\/\//);
      // Repaired, not loosened (2 Jan 2027): this pinned the year 2026, which was the year the assertion was written
      // rather than the invariant it meant - every refusal carries the date it was really measured on. It now requires
      // an ISO date, one that exists in the calendar, and one that is not in the future, which is stricter than before
      // and cannot be satisfied by inventing a date.
      expect(entry.measured).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const measuredAt = Date.parse(`${entry.measured}T00:00:00.000Z`);
      expect(Number.isNaN(measuredAt)).toBe(false);
      expect(new Date(measuredAt).toISOString().slice(0, 10)).toBe(entry.measured);
      expect(measuredAt).toBeLessThanOrEqual(Date.now());
      expect(entry.reason.length).toBeGreaterThan(40);
    }
    // The set is asserted exactly on purpose: a refusal list that grows should fail here loudly rather than drift.
    // myworkdaysite.com joined it on 29 Dec 2026 - Workday's site-builder hostname, the same vendor under a second
    // domain, found on Snap's posting record while nothing reads it. api.recruitee.com joined it on 2 Jan 2027 - it
    // answers Disallow: / to every agent, and the recruitee reader uses the per-tenant host instead. See
    // JOBS-terms-withdrawal and JOBS-crawl-delay in sourceAdmission.ts.
    expect(REFUSED_CAREER_HOSTS.map(entry => entry.host).sort()).toEqual(["api.recruitee.com", "hcltech.com", "jobs.sap.com", "myworkdaysite.com", "wipro.com"]);
  });
});
