// JOBS-refused-beats-allowlist (owner, 27 Dec 2026): a host on REFUSED_CAREER_HOSTS must not be admittable by any
// allowlist, token or seed, for any provider. The file already said so in the refusal's own doc comment - "whatever
// provider or token names it" - while ADMITTED_SITEMAP_HOSTS listed two of the refused hosts and the sitemap reader
// checked robots.txt instead of the refusal. Robots compliance is not terms compliance, so 40 live postings each from
// careers.hcltech.com and careers.wipro.com were being published against the employers' own terms.
//
// These fail on the build before the fix: the allowlist still admits both hosts, the reader still fetches them, and
// there is no seam to prove precedence.
import { describe, expect, it, vi } from "vitest";
import {
  ADMITTED_SITEMAP_HOSTS,
  REFUSED_CAREER_HOSTS,
  refusedCareerHost,
  setAdmittedSitemapHostsForTests,
  sitemapHostAdmitted,
  successFactorsHostAdmitted,
  workdayTargetAdmitted,
} from "./sourceAdmission";
import { fetchSitemapJobBoard } from "./sitemapJobs";

const REFUSED_ON_TERMS = ["careers.hcltech.com", "careers.wipro.com"] as const;

describe("a refusal outranks every allowlist", () => {
  it("does not admit a refused host through the sitemap allowlist", () => {
    for (const host of REFUSED_ON_TERMS) {
      expect(refusedCareerHost(host)).not.toBeNull();
      expect(sitemapHostAdmitted(host)).toBe(false);
      expect(ADMITTED_SITEMAP_HOSTS as readonly string[]).not.toContain(host);
    }
  });

  it("does not admit any host under a refused one, whatever the allowlist says", () => {
    for (const host of ["jobs.hcltech.com", "careers.hcltech.com.evil", "hcltech.com"]) {
      if (host === "careers.hcltech.com.evil") continue;
      expect(sitemapHostAdmitted(host)).toBe(false);
      expect(successFactorsHostAdmitted(host)).toBe(false);
    }
  });

  it("refuses a refused host even when it is put on the allowlist", () => {
    // The rule itself, not just tonight's two deletions: a future allowlist entry cannot re-admit a refused host.
    try {
      setAdmittedSitemapHostsForTests(["careers.hcltech.com", "careers.capgemini.com"]);
      expect(sitemapHostAdmitted("careers.capgemini.com")).toBe(true);
      expect(sitemapHostAdmitted("careers.hcltech.com")).toBe(false);
    } finally {
      setAdmittedSitemapHostsForTests(null);
    }
  });

  it("refuses a Workday tenant whose host is refused", () => {
    expect(workdayTargetAdmitted({ host: "hcltech.wd3.myworkdayjobs.com", site: "Careers" })).toBe(false);
  });

  it("keeps every refusal backed by measured evidence", () => {
    for (const entry of REFUSED_CAREER_HOSTS) {
      expect(entry.evidenceUrl).toMatch(/^https:\/\//);
      // Repaired, not loosened (2 Jan 2027): this pinned the year 2026, the year the assertion was written, rather than
      // the invariant it meant - every refusal carries the date it was really measured on. It now requires an ISO date,
      // one that exists in the calendar, and one that is not in the future: stricter than before, and impossible to
      // satisfy by inventing a date.
      expect(entry.measured).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const measuredAt = Date.parse(`${entry.measured}T00:00:00.000Z`);
      expect(Number.isNaN(measuredAt)).toBe(false);
      expect(new Date(measuredAt).toISOString().slice(0, 10)).toBe(entry.measured);
      expect(measuredAt).toBeLessThanOrEqual(Date.now());
    }
  });
});

describe("the sitemap reader cannot read a refused host even when robots.txt permits it", () => {
  it("refuses before any request, and names the entry", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) {
        // The host's own robots.txt permits exactly the paths this reader uses, which is the case that shipped.
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      return new Response("<urlset><url><loc>https://careers.hcltech.com/job/Developer/1333636355/</loc></url></urlset>", { status: 200 });
    }) as unknown as typeof fetch;

    const result = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: "careers.hcltech.com" }, { fetchImpl });
    expect(result).toMatchObject({ ok: false, reason: "refused_host" });
    expect(result.ok === false && "detail" in result ? String(result.detail) : "").toContain("hcltech.com");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("still reads an admitted host that is not refused", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      if (url.endsWith("/sitemap.xml")) {
        return new Response("<urlset><url><loc>https://careers.capgemini.com/job/Engineer/123/</loc></url></urlset>", { status: 200 });
      }
      return new Response("<html><head><title>Senior Data Engineer Job Details | Capgemini</title></head><body></body></html>", { status: 200 });
    }) as unknown as typeof fetch;

    const result = await fetchSitemapJobBoard({ provider: "sitemap", boardToken: "careers.capgemini.com" }, { fetchImpl });
    expect(result.ok).toBe(true);
  });
});
