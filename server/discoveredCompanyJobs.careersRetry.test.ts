// A timed-out worldwide lookup must not discard a careers check that finishes later.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BoardIo } from "./discoveredJobBoards";
import { cachedCareersSite, careersSiteFor, type CareersSite } from "./careersSite";
import { lookupDiscoveredCompanyJobs, resetDiscoveredJobsCache, type HeldBoard } from "./discoveredCompanyJobs";

const company = { name: "Example", domain: "example.com" };
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const careersUrl = "https://example.com/careers";
const sitemapUrl = "https://example.com/sitemap.xml";
const roles = [
  { title: "Data Analyst", url: `${careersUrl}/jobs/101-data-analyst` },
  { title: "Product Designer", url: `${careersUrl}/jobs/102-product-designer` },
];

/** Missing guessed boards and official paths answer 404; only the sitemap is slow. */
function delayedSitemapWorld() {
  const pages: Record<string, string> = {
    "https://example.com/": '<a href="/careers">Careers</a>',
    [careersUrl]: "<h1>Careers at Example</h1>",
    [sitemapUrl]: `<urlset>${roles.map(role => `<url><loc>${role.url}</loc></url>`).join("")}</urlset>`,
    ...Object.fromEntries(roles.map(role => [role.url, `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: role.title,
      datePosted: "2026-11-25",
      hiringOrganization: { name: company.name, sameAs: "https://example.com" },
      jobLocation: { address: { addressLocality: "Pune", addressCountry: "IN" } },
    })}</script>`])),
  };
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => {
      calls.push(url);
      if (url === sitemapUrl) await new Promise<void>(resolve => setTimeout(resolve, 13_000));
      const text = pages[url];
      return text === undefined
        ? { ok: false, reason: "http_error", status: 404 }
        : { ok: true, text, bytes: text.length };
    },
    json: async url => {
      calls.push(url);
      return { ok: false, reason: "http_error", status: 404 };
    },
    leverPace: async () => undefined,
  };
  const harvestReads = () => calls.filter(url => url === sitemapUrl || roles.some(role => role.url === url));
  return { io, calls, harvestReads };
}

const pending: Promise<HeldBoard | CareersSite>[] = [];

beforeEach(() => {
  resetDiscoveredJobsCache();
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(async () => {
  try {
    await vi.runAllTimersAsync();
    await Promise.all(pending);
  } finally {
    pending.length = 0;
    resetDiscoveredJobsCache();
    vi.useRealTimers();
  }
});

it("recovers on retry after the default 12-second lookup deadline without harvesting the completed careers check again", async () => {
  const { io, calls, harvestReads } = delayedSitemapWorld();
  const deps = { io, now: () => Date.now(), careersSite: true };
  expect(cachedCareersSite(company, Date.now())).toBeNull();

  let settled = false;
  // No deadline override or prewarmed careers cache: exercise both real default deadlines.
  const firstLookup = lookupDiscoveredCompanyJobs(company, deps).then(result => {
    settled = true;
    return result;
  });
  pending.push(firstLookup);
  await vi.advanceTimersByTimeAsync(11_999);
  expect(Date.now()).toBe(T0 + 11_999);
  expect(settled).toBe(false);
  expect(harvestReads()).toEqual([sitemapUrl]);

  await vi.advanceTimersByTimeAsync(1);
  expect(await firstLookup).toMatchObject({ state: "degraded", source: null, jobs: [], total: 0 });
  expect(Date.now()).toBe(T0 + 12_000);
  expect(cachedCareersSite(company, Date.now())).toBeNull();

  const readsBeforeJoin = calls.length;
  const originalCheck = careersSiteFor(company, { io, now: deps.now });
  pending.push(originalCheck);
  expect(calls.length).toBe(readsBeforeJoin);
  await vi.advanceTimersByTimeAsync(1_000);
  const site = await originalCheck;
  expect(site).toMatchObject({ state: "found", careersUrl, board: null, checkedAt: T0 });
  expect(site.schemaJobs?.map(job => [job.title, job.applyUrl])).toEqual(roles.map(role => [role.title, role.url]));
  expect(cachedCareersSite(company, Date.now())).toBe(site);
  const harvested = harvestReads();
  expect(harvested).toEqual([sitemapUrl, ...roles.map(role => role.url)]);

  // Do not reset either cache: guessed probes may repeat, but the completed harvest must not.
  const retry = await lookupDiscoveredCompanyJobs(company, deps);
  expect(retry).toMatchObject({
    state: "listed",
    source: { provider: "schema", boardUrl: careersUrl },
    total: 2,
    checkedAt: new Date(T0).toISOString(),
  });
  expect(retry.jobs.map(job => [job.title, job.applyUrl])).toEqual(roles.map(role => [role.title, role.url]));
  expect(harvestReads()).toEqual(harvested);

  const readsBeforeThirdLookup = calls.length;
  expect(await lookupDiscoveredCompanyJobs(company, deps)).toBe(retry);
  expect(calls.length).toBe(readsBeforeThirdLookup);
  expect(vi.getTimerCount()).toBe(0);
});
