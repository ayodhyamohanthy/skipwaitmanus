import { beforeEach, describe, expect, it } from "vitest";
import { boardBelongsTo, lookupDiscoveredCompanyJobs, resetDiscoveredJobsCache } from "../discoveredCompanyJobs";
import type { BoardIo } from "../discoveredJobBoards";
import { robotsAllows } from "./careerRobots";

const company = { name: "Example", domain: "example.com" };
const posting = (id: string) => `<script type="application/ld+json">${JSON.stringify({
  "@type": "JobPosting", title: `Engineer ${id}`, url: `https://example.com/jobs/${id}`,
  hiringOrganization: { name: "Example", sameAs: "https://example.com" },
})}</script>`;
function fixtureIo(pages: Record<string, string>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  return { calls, io: {
    text: async url => {
      calls.push(url);
      const text = pages[url];
      return text === undefined ? { ok: false, reason: "http_error", status: 404 } : { ok: true, text, bytes: text.length };
    },
    json: async url => { calls.push(url); return { ok: false, reason: "http_error", status: 404 }; },
    leverPace: async () => undefined,
  } };
}
beforeEach(() => resetDiscoveredJobsCache());

describe("structured careers completeness", () => {
  it("finishes linked careers pages before caching the complete board", async () => {
    const { io, calls } = fixtureIo({
      "https://example.com/careers": `${posting("one")}<a href="/jobs/two">Second role</a>`,
      "https://example.com/jobs/two": posting("two"),
    });
    const answer = await lookupDiscoveredCompanyJobs(company, { io });
    expect(answer).toMatchObject({ state: "listed", total: 2 });
    expect(answer.jobs.map(job => job.applyUrl).sort()).toEqual(["https://example.com/jobs/one", "https://example.com/jobs/two"]);
    const count = calls.length;
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toEqual(answer);
    expect(calls).toHaveLength(count);
  });
  it("does not cache a partial board when a linked job cannot be parsed", async () => {
    const { io, calls } = fixtureIo({
      "https://example.com/careers": `${posting("one")}<a href="/jobs/two">Jobs</a>`,
      "https://example.com/jobs/two": '<script type="application/ld+json">{broken}</script>',
    });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: "degraded", jobs: [] });
    const count = calls.length;
    await lookupDiscoveredCompanyJobs(company, { io });
    expect(calls.length).toBeGreaterThan(count);
  });
  it("reports degradation rather than caching a traversal truncated at the page limit", async () => {
    const pages = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`https://example.com/jobs/${i}`, posting(String(i))]));
    const links = Object.keys(pages).map(url => `<a href="${url}">Role</a>`).join("");
    const { io } = fixtureIo({ "https://example.com/careers": posting("first") + links, ...pages });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: "degraded", jobs: [] });
  });
});

describe("source crawl delay", () => {
  it("applies fractional or indented delays in the matching group", () => {
    expect(robotsAllows("User-agent: *\nAllow: /\n  Crawl-delay: 2.5", "/jobs")).toBe(false);
    expect(robotsAllows("User-agent: *\nAllow: /\nCrawl-delay: 0.5", "/jobs")).toBe(true);
  });
  it("ignores delays for other crawlers and preserves delay-only group boundaries", () => {
    expect(robotsAllows("User-agent: *\nAllow: /\nUser-agent: other\nCrawl-delay: 30", "/jobs")).toBe(true);
    expect(robotsAllows("User-agent: *\nCrawl-delay: 0.5\nUser-agent: other\nDisallow: /", "/jobs")).toBe(true);
  });
  it("matches only this crawler's product token, not incidental User-agent substrings", () => {
    expect(robotsAllows("User-agent: *\nAllow: /\nUser-agent: catalog\nDisallow: /", "/jobs")).toBe(true);
    expect(robotsAllows("User-agent: *\nDisallow: /\nUser-agent: catalog\nAllow: /", "/jobs")).toBe(false);
    expect(robotsAllows("User-agent: *\nAllow: /\nUser-agent: wait\nDisallow: /", "/jobs")).toBe(true);
    expect(robotsAllows("User-agent: SkipWait.Me\nDisallow: /private", "/private/jobs")).toBe(false);
    expect(robotsAllows("User-agent: SkipWait\nDisallow: /private", "/private/jobs")).toBe(false);
    expect(robotsAllows("User-agent: SkipWait.Me\nDisallow: /private", "/jobs")).toBe(true);
  });
});

describe("registrable company ownership", () => {
  it.each([
    ["example.k12.ca.us", "attacker.k12.ca.us"],
    ["example.github.io", "attacker.github.io"],
    ["1.1.8.8", "8.8.8.8"],
  ])("never accepts %s based on an unrelated %s website", (domain, host) => {
    expect(boardBelongsTo({ website: `https://${host}`, jobHosts: [] }, "other", { name: "Example", domain })).toBe(false);
  });
});
