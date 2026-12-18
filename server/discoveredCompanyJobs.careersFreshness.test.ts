// A successful hourly careers refresh must replace the six-hour held JobPosting list.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CAREERS_SITE_ENABLED } from "../shared/careersSite";
import type { BoardIo } from "./discoveredJobBoards";
import { CAREERS_SITE_SCHEMA_REFRESH_AFTER_MS, cachedCareersSite, careersSiteFor, createCareersSiteRefresh } from "./careersSite";
import { DISCOVERED_JOBS_CACHE_TTL_MS, lookupDiscoveredCompanyJobs, resetDiscoveredJobsCache, type DiscoveredJobsDeps } from "./discoveredCompanyJobs";

const company = { name: "Example", domain: "example.com" };
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const careersUrl = "https://example.com/careers";
const sitemapUrl = "https://example.com/sitemap.xml";
const hourLater = T0 + CAREERS_SITE_SCHEMA_REFRESH_AFTER_MS;
const initialRoles = [
  { title: "Data Analyst", url: `${careersUrl}/jobs/101-data-analyst` },
  { title: "Product Designer", url: `${careersUrl}/jobs/102-product-designer` },
];
const changedRoles = [
  { ...initialRoles[0], title: "Senior Data Analyst" },
  { title: "Backend Engineer", url: `${careersUrl}/jobs/103-backend-engineer` },
];

/** Missing guessed boards answer 404; sitemap job pages are only read by the careers check. */
function careersWorld() {
  const pages: Record<string, string> = {
    "https://example.com/": '<a href="/careers">Careers</a>',
    [careersUrl]: "<h1>Careers at Example</h1>",
  };
  const calls: string[] = [];
  const jobPages = new Set<string>();
  const failedPages = new Set<string>();
  let boardToken: string | null = null;
  const publish = (roles: typeof initialRoles) => {
    for (const url of jobPages) delete pages[url];
    pages[sitemapUrl] = `<urlset>${roles.map(role => `<url><loc>${role.url}</loc></url>`).join("")}</urlset>`;
    for (const role of roles) {
      jobPages.add(role.url);
      pages[role.url] = `<script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org", "@type": "JobPosting", title: role.title,
        datePosted: "2026-11-25", hiringOrganization: { name: company.name, sameAs: "https://example.com" },
        jobLocation: { address: { addressLocality: "Pune", addressCountry: "IN" } },
      })}</script>`;
    }
  };
  publish(initialRoles);
  const io: BoardIo = {
    text: async url => {
      calls.push(url);
      if (failedPages.has(url)) return { ok: false, reason: "network_error" };
      const text = pages[url];
      return text === undefined ? { ok: false, reason: "http_error", status: 404 } : { ok: true, text, bytes: text.length };
    },
    json: async url => {
      calls.push(url);
      const api = `https://boards-api.greenhouse.io/v1/boards/${boardToken}`;
      if (boardToken && url === api) return { ok: true, payload: { name: company.name }, bytes: 1 };
      if (boardToken && url === `${api}/jobs`) return { ok: true, payload: { jobs: [{
        id: 301, title: "Platform Engineer", absolute_url: `https://job-boards.greenhouse.io/${boardToken}/jobs/301`,
        location: { name: "Pune" }, updated_at: "2026-11-25T10:00:00Z",
      }] }, bytes: 1 };
      return { ok: false, reason: "http_error", status: 404 };
    },
    leverPace: async () => undefined,
  };
  return {
    io, calls, pages, failedPages, publish,
    enableBoard: (token: string) => { boardToken = token; },
    harvestReads: () => calls.filter(url => url === sitemapUrl || jobPages.has(url)),
  };
}

const pending: Promise<void>[] = [];
const track = <T>(run: Promise<T>): Promise<T> => { pending.push(run.then(() => undefined)); return run; };
const lookup = (io: BoardIo, deps: Omit<DiscoveredJobsDeps, "io"> = {}) =>
  track(lookupDiscoveredCompanyJobs(company, { io, now: () => Date.now(), careersSite: true, ...deps }));
const refresh = (io: BoardIo) => {
  vi.setSystemTime(hourLater);
  return track(createCareersSiteRefresh({ io, enabled: () => true })({ nowMs: hourLater, windowKey: "hourly" }));
};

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

it("replaces changed and removed jobs from the hourly snapshot before the six-hour held list expires, without rereading job pages", async () => {
  const world = careersWorld();
  const first = await lookup(world.io);
  expect(first).toMatchObject({ state: "listed", source: { provider: "schema", boardUrl: careersUrl }, total: 2, checkedAt: new Date(T0).toISOString() });
  expect(first.jobs.map(job => [job.title, job.applyUrl])).toEqual(initialRoles.map(role => [role.title, role.url]));

  world.publish(changedRoles);
  expect(await refresh(world.io)).toEqual({ processed: 1, failed: 0 });
  expect(cachedCareersSite(company, Date.now())?.checkedAt).toBe(hourLater);
  const harvested = world.harvestReads();
  vi.setSystemTime(hourLater + 60_000);
  expect(Date.now() - T0).toBeLessThan(DISCOVERED_JOBS_CACHE_TTL_MS);

  const second = await lookup(world.io);
  expect(second.jobs.map(job => [job.title, job.applyUrl])).toEqual(changedRoles.map(role => [role.title, role.url]));
  expect(second).toMatchObject({ state: "listed", source: { provider: "schema", boardUrl: careersUrl }, total: 2, checkedAt: new Date(hourLater).toISOString() });
  expect(world.harvestReads()).toEqual(harvested);
  const reads = world.calls.length;
  expect(await lookup(world.io)).toBe(second);
  expect(world.calls.length).toBe(reads);
});

it("rediscovers normally when a successful refresh no longer has a schema job list", async () => {
  const world = careersWorld();
  expect((await lookup(world.io)).state).toBe("listed");
  world.publish([]);
  expect(await refresh(world.io)).toEqual({ processed: 1, failed: 0 });
  expect(cachedCareersSite(company, Date.now())).toMatchObject({ state: "found", schemaJobs: null, checkedAt: hourLater });
  const harvested = world.harvestReads();
  const reads = world.calls.length;

  const second = await lookup(world.io);
  expect(second).toMatchObject({ state: "none", source: null, jobs: [], total: 0 });
  expect(world.calls.length).toBeGreaterThan(reads);
  expect(world.harvestReads()).toEqual(harvested);
  const readsAfterDiscovery = world.calls.length;
  expect(await lookup(world.io)).toBe(second);
  expect(world.calls.length).toBe(readsAfterDiscovery);
});

it("rediscovers the officially linked board when the refreshed source changes from schema jobs", async () => {
  const world = careersWorld();
  expect((await lookup(world.io)).source?.provider).toBe("schema");
  world.enableBoard("example-hiring");
  world.pages[careersUrl] = '<a href="https://job-boards.greenhouse.io/example-hiring">Open roles</a>';
  expect(await refresh(world.io)).toEqual({ processed: 1, failed: 0 });
  expect(cachedCareersSite(company, Date.now())).toMatchObject({ board: { provider: "greenhouse", slug: "example-hiring" }, schemaJobs: null });
  const harvested = world.harvestReads();

  const second = await lookup(world.io);
  expect(second).toMatchObject({ state: "listed", source: { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/example-hiring" }, total: 1 });
  expect(second.jobs.map(job => job.title)).toEqual(["Platform Engineer"]);
  expect(world.harvestReads()).toEqual(harvested);
});

it("keeps the last valid held list and timestamp when the hourly refresh is degraded", async () => {
  const world = careersWorld();
  const first = await lookup(world.io);
  const originalSite = cachedCareersSite(company, Date.now());
  world.failedPages.add(initialRoles[0].url);
  expect(await refresh(world.io)).toEqual({ processed: 0, failed: 1 });
  expect(cachedCareersSite(company, Date.now())).toBe(originalSite);
  const reads = world.calls.length;

  expect(await lookup(world.io)).toBe(first);
  expect(first.checkedAt).toBe(new Date(T0).toISOString());
  expect(world.calls.length).toBe(reads);
});

it("keeps the actual newer source timestamp when the lookup clock trails it and reuses the reconstructed cache", async () => {
  const world = careersWorld();
  await lookup(world.io);
  world.publish(changedRoles);
  expect(await refresh(world.io)).toEqual({ processed: 1, failed: 0 });
  const harvested = world.harvestReads();
  const deps = { now: () => hourLater - 1_000 };

  const second = await lookup(world.io, deps);
  expect(second.checkedAt).toBe(new Date(hourLater).toISOString());
  expect(second.jobs.map(job => job.title)).toEqual(changedRoles.map(role => role.title));
  expect(world.harvestReads()).toEqual(harvested);
  const reads = world.calls.length;
  expect(await lookup(world.io, deps)).toBe(second);
  expect(world.calls.length).toBe(reads);
});

it("leaves held answers and reads unchanged with the careers check off; the default switch is on since SEARCH-careers-site-release and false is the rollback", async () => {
  expect(CAREERS_SITE_ENABLED).toBe(true);
  const world = careersWorld();
  const first = await lookup(world.io);
  world.publish(changedRoles);
  expect(await refresh(world.io)).toEqual({ processed: 1, failed: 0 });
  const reads = world.calls.length;

  expect(await lookup(world.io, { careersSite: false })).toBe(first);
  expect(await track(lookupDiscoveredCompanyJobs(company, { io: world.io, now: () => Date.now(), careersSite: false }))).toBe(first);
  expect(world.calls.length).toBe(reads);
});

it("leaves a regular board cache hit unchanged when the careers snapshot becomes newer", async () => {
  const world = careersWorld();
  world.enableBoard("example");
  const first = await lookup(world.io, { careersSite: false });
  expect(first.source?.provider).toBe("greenhouse");
  await track(careersSiteFor(company, { io: world.io, now: () => Date.now() }));
  world.publish(changedRoles);
  expect(await refresh(world.io)).toEqual({ processed: 1, failed: 0 });
  expect(cachedCareersSite(company, Date.now())?.checkedAt).toBe(hourLater);
  const reads = world.calls.length;

  expect(await lookup(world.io)).toBe(first);
  expect(first.checkedAt).toBe(new Date(T0).toISOString());
  expect(world.calls.length).toBe(reads);
});
