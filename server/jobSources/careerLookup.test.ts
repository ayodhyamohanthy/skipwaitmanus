import type { BoardIo } from "../discoveredJobBoards";
import { lookupDiscoveredCompanyJobs, resetDiscoveredJobsCache } from "../discoveredCompanyJobs";
import { beforeEach, describe, expect, it, vi } from "vitest";

function fixtureIo(world: Record<string, string | object>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => { calls.push(url); const hit = world[url]; return typeof hit === "string" ? { ok: true, text: hit, bytes: hit.length } : { ok: false, reason: "http_error", status: 404 }; },
    json: async url => { calls.push(url); const hit = world[url]; return typeof hit === "object" ? { ok: true, payload: hit, bytes: 1 } : { ok: false, reason: "http_error", status: 404 }; },
    leverPace: vi.fn(async () => undefined),
  };
  return { io, calls };
}
beforeEach(() => resetDiscoveredJobsCache());
describe("career feeds in the public lookup", () => {
  const company = { name: "Example", domain: "example.com" };
  const workableUrl = "https://apply.workable.com/api/v1/widget/accounts/example";
  const feed = { name: "Example", jobs: [{ shortcode: "one", title: "Engineer", url: "https://apply.workable.com/j/one" }] };
  it("finds a Workable board proven by its name and domain-label tenant", async () => {
    const { io } = fixtureIo({ [workableUrl]: feed });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: "listed", total: 1, source: { provider: "workable" }, jobs: [{ title: "Engineer", jobFunction: "Engineering" }] });
  });
  it("refuses a namesake on a different slug", async () => {
    const { io } = fixtureIo({ 'https://apply.workable.com/api/v1/widget/accounts/example-inc': feed });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: "none", total: 0 });
  });
  it("does not fetch a feed disallowed by that tenant's robots", async () => {
    const { io, calls } = fixtureIo({ 'https://apply.workable.com/robots.txt': 'User-agent: *\nDisallow: /', [workableUrl]: feed });
    expect((await lookupDiscoveredCompanyJobs(company, { io })).state).toBe("none");
    expect(calls).not.toContain(workableUrl);
  });
  it("retries malformed feeds rather than caching an empty answer", async () => {
    const { io, calls } = fixtureIo({ [workableUrl]: { name: "Example", jobs: null } });
    expect((await lookupDiscoveredCompanyJobs(company, { io })).state).toBe("degraded");
    const count = calls.length;
    await lookupDiscoveredCompanyJobs(company, { io });
    expect(calls.length).toBeGreaterThan(count);
  });
  it("follows an official career link to a tenant with a different name without reading forbidden APIs", async () => {
    const { io, calls } = fixtureIo({
      'https://example.com/careers': '<a href="https://example-hiring.recruitee.com">Careers</a>',
      'https://example-hiring.recruitee.com/api/offers/': { offers: [{ id: 1, title: "Engineer", careers_url: 'https://example-hiring.recruitee.com/o/one', company_name: "Example Hiring" }] },
    });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: "listed", total: 1, source: { provider: "recruitee" } });
    expect(calls.some(url => url.includes('api.recruitee.com'))).toBe(false);
  });
  it("lists official JobPosting data without fetching any embedded external URL", async () => {
    const posting = { '@type': 'JobPosting', title: 'Engineer', url: 'https://example.com/jobs/one', hiringOrganization: { name: 'Example', sameAs: 'https://example.com' } };
    const { io } = fixtureIo({ 'https://example.com/careers': `<script type="application/ld+json">${JSON.stringify(posting)}</script>` });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: "listed", source: { provider: "schema" }, jobs: [{ applyUrl: 'https://example.com/jobs/one' }] });
  });
  it("prefers a verified board with jobs over an empty speculative namesake board", async () => {
    const id = '96501a74-e7b6-469d-8c69-6fdfd1c83bc0';
    const { io } = fixtureIo({
      [workableUrl]: { name: 'Example', jobs: [] },
      'https://ats.rippling.com/api/v1/board/example/jobs': [{ uuid: id, name: 'Engineer', url: `https://ats.rippling.com/example/jobs/${id}` }],
      [`https://ats.rippling.com/api/v1/board/example/jobs/${id}`]: { uuid: id, companyName: 'Example', unlistedFromSearch: false, board: { slug: 'example' } },
    });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: 'listed', source: { provider: 'rippling' }, total: 1 });
  });

  it("uses the Rippling job detail as the board's own ownership witness", async () => {
    const id = '96501a74-e7b6-469d-8c69-6fdfd1c83bc0';
    const { io } = fixtureIo({
      'https://ats.rippling.com/api/v1/board/example/jobs': [{ uuid: id, name: 'Engineer', url: `https://ats.rippling.com/example/jobs/${id}` }],
      [`https://ats.rippling.com/api/v1/board/example/jobs/${id}`]: { uuid: id, companyName: 'Example', unlistedFromSearch: false, board: { slug: 'example', boardURL: 'https://example.com/careers' } },
    });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: 'listed', source: { provider: 'rippling' }, total: 1 });
  });
  it("rejects a Rippling detail for a different board", async () => {
    const id = '96501a74-e7b6-469d-8c69-6fdfd1c83bc0';
    const { io } = fixtureIo({
      'https://ats.rippling.com/api/v1/board/example/jobs': [{ uuid: id, name: 'Engineer', url: `https://ats.rippling.com/example/jobs/${id}` }],
      [`https://ats.rippling.com/api/v1/board/example/jobs/${id}`]: { uuid: id, companyName: 'Example', unlistedFromSearch: false, board: { slug: 'other' } },
    });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: 'degraded', jobs: [] });
  });
  it("does not fetch BambooHR while its terms forbid automated copying", async () => {
    const { io, calls } = fixtureIo({ 'https://example.com/careers': '<a href="https://example.bamboohr.com/careers">Jobs</a>' });
    await lookupDiscoveredCompanyJobs(company, { io });
    expect(calls.some(url => new URL(url).hostname.endsWith('.bamboohr.com'))).toBe(false);
  });
  it("does not label another hiring organisation's structured job as the company's", async () => {
    const posting = { '@type': 'JobPosting', title: 'Engineer', url: 'https://other.example/jobs/one', hiringOrganization: { name: 'Other', sameAs: 'https://other.example' } };
    const { io } = fixtureIo({ 'https://example.com/careers': `<script type="application/ld+json">${JSON.stringify(posting)}</script>` });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: 'none', jobs: [] });
  });
  it("recognises a custom Recruitee site only on the official company domain", async () => {
    const { io } = fixtureIo({
      'https://careers.example.com/': '<img src="https://careers.recruiteecdn.com/logo.png">',
      'https://careers.example.com/api/offers/': { offers: [{ id: 1, title: 'Engineer', careers_url: 'https://careers.example.com/o/engineer', company_name: 'Example' }] },
    });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: 'listed', source: { provider: 'recruitee' }, total: 1 });
  });

});
