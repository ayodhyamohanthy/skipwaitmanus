import { describe, expect, it } from "vitest";
import { probeBoard, type BoardIo } from "./discoveredJobBoards";

function pageIo(pages: Record<string, string>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    async json(url) {
      calls.push(url);
      return { ok: false, reason: "http_error", status: 503 };
    },
    async text(url) {
      calls.push(url);
      if (url.endsWith("/robots.txt")) {
        const robots = "User-agent: *\nAllow: /\n";
        return { ok: true, text: robots, bytes: robots.length };
      }
      const text = pages[url];
      return text === undefined ? { ok: false, reason: "http_error", status: 404 } : { ok: true, text, bytes: text.length };
    },
    leverPace: async () => undefined,
  };
  return { io, calls };
}

describe("board proof second route: the public board page (D-609)", () => {
  it("probes a Greenhouse board from its public page when the board API fails", async () => {
    const jobPosts = { count: 1, page: 1, total: 1, total_pages: 1, data: [{
      id: 5183044008, title: "Engineer", internal_job_id: 1, updated_at: "2026-12-18T15:33:22-05:00",
      requisition_id: "", location: "Remote in the US", absolute_url: "https://job-boards.greenhouse.io/acme/jobs/5183044008",
      published_at: "2026-04-09T20:28:23-04:00", department: { name: "Engineering", id: 1, path: [] }, is_featured: false,
    }] };
    const html = `<title>Jobs at Acme</title><script>window.__remixContext = ${JSON.stringify({ state: { loaderData: { "routes/$url_token": { jobPosts } } } })};</script>`;
    const { io } = pageIo({ "https://job-boards.greenhouse.io/acme": html });
    const result = await probeBoard(io, { provider: "greenhouse", token: "acme" });
    expect(result).toMatchObject({
      status: "found", provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/acme",
      evidence: { name: "Acme", jobHosts: ["job-boards.greenhouse.io"] },
      jobs: [{ externalId: "5183044008", title: "Engineer", locations: ["US"], workMode: "remote" }],
    });
  });

  it("probes an Ashby board from its public page data when the posting API fails", async () => {
    const html = `<script>window.__appData = ${JSON.stringify({
      organization: { name: "Acme", publicWebsite: "https://acme.com", hostedJobsPageSlug: "acme" },
      jobBoard: { teams: [], jobPostings: [{ id: "ashby-1", title: "Engineer", locationName: "London, UK", workplaceType: "Hybrid", employmentType: "FullTime", secondaryLocations: [] }] },
    })};</script>`;
    const { io } = pageIo({ "https://jobs.ashbyhq.com/acme": html });
    const result = await probeBoard(io, { provider: "ashby", token: "acme" });
    expect(result).toMatchObject({
      status: "found", provider: "ashby", boardUrl: "https://jobs.ashbyhq.com/acme",
      evidence: { name: "Acme", website: "https://acme.com", jobHosts: ["jobs.ashbyhq.com"] },
      jobs: [{ externalId: "ashby-1", title: "Engineer", locations: ["London, UK"], workMode: "hybrid" }],
    });
  });

  it("probes a Lever board from its public page when the postings API fails", async () => {
    const html = `<title>Acme</title><a href="https://acme.com">Acme Home Page</a>
      <div class="posting" data-qa-posting-id="lever-1"><a class="posting-title" href="https://jobs.lever.co/acme/lever-1"><h5 data-qa="posting-name">Engineer</h5>
      <div class="posting-categories"><span class="small-category-label workplaceTypes">Remote</span><span class="small-category-label commitment">Full-time</span><span class="small-category-label location">Berlin</span></div></a></div>`;
    const { io } = pageIo({ "https://jobs.lever.co/acme": html });
    const result = await probeBoard(io, { provider: "lever", token: "acme" });
    expect(result).toMatchObject({
      status: "found", provider: "lever", boardUrl: "https://jobs.lever.co/acme",
      evidence: { name: "Acme", website: "https://acme.com", jobHosts: ["jobs.lever.co"] },
      jobs: [{ externalId: "lever-1", title: "Engineer", locations: ["Berlin"], workMode: "remote" }],
    });
  });
});
