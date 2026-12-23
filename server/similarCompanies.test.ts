import express from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyDomainRecord, CompanyRecord, CompanyDirectorySource } from "./companyDirectorySource";
import { registerSimilarCompaniesRoutes, type SimilarCompaniesRouteOptions, type SimilarCompaniesStore, type SimilarCompanyJobCandidate } from "./similarCompanies";
import type { ReferrerCandidate } from "./referrerAvailability";
import { SIMILAR_SOURCE_MAX_AGE_MS } from "../shared/similarCompanies";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const targetSlug = "target-company";

function companyRecord(id: number, slug: string, overrides: Partial<CompanyRecord> = {}): CompanyRecord {
  return {
    id,
    slug,
    name: `Company ${id}`,
    initials: `C${id}`,
    industry: "Software",
    location: "Remote",
    functions: JSON.stringify(["Product"]),
    blurb: "Directory company",
    status: "listed",
    sortOrder: id,
    updatedAt: new Date(NOW),
    ...overrides,
  };
}

function profile(slug: string, userId: number, overrides: Partial<ReferrerCandidate> = {}): ReferrerCandidate {
  return {
    userId,
    accountType: "referrer",
    workEmailDomain: `${slug}.example`,
    workEmailVerifiedAt: new Date(NOW),
    paused: false,
    referralCapacity: 3,
    userSuspended: false,
    personSuspended: false,
    ...overrides,
  };
}

function companyDomain(slug: string): string {
  return `${slug}.example`;
}

function sourceFor(
  records: readonly CompanyRecord[],
  referrers: readonly ReferrerCandidate[] = [],
  allocated: ReadonlyMap<number, number> = new Map(),
): CompanyDirectorySource {
  const domains: CompanyDomainRecord[] = records.map(record => ({ companyId: record.id, domain: companyDomain(record.slug), isPrimary: true }));
  return {
    loadCompanies: async () => [...records],
    loadDomains: async () => domains,
    loadReferrerCandidates: async requested => referrers.filter(referrer => requested.includes(referrer.workEmailDomain ?? "")),
    loadAllocatedSlotCounts: async userIds => {
      const counts = new Map<number, number>();
      for (const userId of userIds) {
        const count = allocated.get(userId);
        if (count !== undefined) counts.set(userId, count);
      }
      return counts;
    },
  };
}

function catalogJob(companyId: number, id: number, overrides: Partial<SimilarCompanyJobCandidate> = {}): SimilarCompanyJobCandidate {
  return {
    id,
    companyId,
    sourceId: companyId * 10,
    sourceCompanyId: companyId,
    title: "Senior Product Designer",
    locations: ["Remote"],
    applyUrl: `https://careers.example/jobs/${id}`,
    closedAt: null,
    sourceStatus: "verified",
    sourceProvider: "greenhouse",
    sourceFetchedAt: new Date(NOW),
    ...overrides,
  };
}

function memoryStore(rows: readonly SimilarCompanyJobCandidate[], ignoreCompany = false): { store: SimilarCompaniesStore; queriedCompanies: number[] } {
  const queriedCompanies: number[] = [];
  return {
    queriedCompanies,
    store: {
      async loadJobsPage(input) {
        queriedCompanies.push(input.companyId);
        return rows.filter(row => (ignoreCompany || row.companyId === input.companyId)
          && (input.afterId === null || row.id > input.afterId))
          .sort((a, b) => a.id - b.id)
          .slice(0, input.limit);
      },
    },
  };
}

async function withRoute(options: SimilarCompaniesRouteOptions | undefined, run: (get: (path: string) => Promise<Response>) => Promise<void>): Promise<void> {
  const app = express();
  if (options) registerSimilarCompaniesRoutes(app, options);
  else registerSimilarCompaniesRoutes(app);
  const { promise: listening, resolve: ready } = Promise.withResolvers<void>();
  const server = app.listen(0, ready);
  await listening;
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("HTTP test server did not bind");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    await run(path => fetch(`${base}${path}`));
  } finally {
    const { promise, resolve } = Promise.withResolvers<void>();
    server.close(() => resolve());
    await promise;
  }
}

function enabledOptions(source: CompanyDirectorySource, store: SimilarCompaniesStore): SimilarCompaniesRouteOptions {
  return { enabled: true, source: async () => source, store, now: () => NOW };
}

beforeEach(() => vi.mocked(captureServerError).mockClear());

describe("GET /api/companies/:slug/similar", () => {
  it("matches every title token case- and diacritic-insensitively and uses location aliases without substring confusion", async () => {
    const records = [companyRecord(1, targetSlug), companyRecord(2, "candidate")];
    const rows = [
      catalogJob(2, 10, { title: "Senior Café Designer", locations: ["Austin, TX"] }),
      catalogJob(2, 11, { title: "Senior CAFÉ Designer", locations: ["Austin, TX, US"] }),
      catalogJob(2, 12, { title: "Product Designer", locations: ["San Francisco, CA"] }),
    ];
    const { store } = memoryStore(rows);
    await withRoute(enabledOptions(sourceFor(records, [profile("candidate", 2)]), store), async get => {
      const us = await get(`/api/companies/${targetSlug}/similar?q=${encodeURIComponent("CAFÉ designer")}&loc=US`);
      expect(us.status).toBe(200);
      expect(us.headers.get("cache-control")).toBe("no-store");
      expect(await us.json()).toMatchObject({ companies: [{ slug: "candidate", jobs: [{ id: 11 }] }] });

      const sf = await get(`/api/companies/${targetSlug}/similar?q=designer&loc=SF`);
      expect(sf.status).toBe(200);
      expect(await sf.json()).toMatchObject({ companies: [{ jobs: [{ id: 12 }] }] });

      const noTitle = await get(`/api/companies/${targetSlug}/similar?loc=Austin`);
      expect(noTitle.status).toBe(200);
      expect(await noTitle.json()).toMatchObject({ companies: [{ jobs: [{ id: 10 }, { id: 11 }] }] });
    });
  });

  it("keeps deterministic directory order and returns no more than three companies or three matching jobs each", async () => {
    const records = [companyRecord(1, targetSlug), ...[2, 3, 4, 5].map(id => companyRecord(id, `candidate-${id}`))];
    const referrers = [2, 3, 4, 5].map(id => profile(`candidate-${id}`, id));
    const rows = [2, 3, 4, 5].flatMap(companyId => [1, 2, 3, 4].map(number => catalogJob(companyId, companyId * 100 + number)));
    const { store } = memoryStore(rows);
    await withRoute(enabledOptions(sourceFor(records, referrers), store), async get => {
      const first = await get(`/api/companies/${targetSlug}/similar`);
      const firstBody = await first.json();
      const second = await get(`/api/companies/${targetSlug}/similar`);
      expect(second.status).toBe(200);
      expect(await second.json()).toEqual(firstBody);
      expect(firstBody).toMatchObject({ companies: [
        { slug: "candidate-2", jobs: [{ id: 201 }, { id: 202 }, { id: 203 }] },
        { slug: "candidate-3", jobs: [{ id: 301 }, { id: 302 }, { id: 303 }] },
        { slug: "candidate-4", jobs: [{ id: 401 }, { id: 402 }, { id: 403 }] },
      ] });
      expect(first.headers.get("cache-control")).toBe("no-store");
    });
  });

  it("continues past unrelated, hidden, unavailable and no-matching-role candidates to later eligible companies", async () => {
    const records = [
      companyRecord(1, targetSlug),
      companyRecord(2, "hidden", { status: "hidden" }),
      companyRecord(3, "industry", { industry: "Healthcare" }),
      companyRecord(4, "function", { functions: JSON.stringify(["Engineering"]) }),
      companyRecord(5, "empty-industry", { industry: " " }),
      companyRecord(6, "full"),
      companyRecord(7, "paused"),
      companyRecord(8, "suspended"),
      companyRecord(9, "no-match"),
      companyRecord(10, "eligible"),
    ];
    const referrers = [
      profile("industry", 3), profile("function", 4), profile("empty-industry", 5),
      profile("full", 6, { referralCapacity: 1 }), profile("paused", 7, { paused: true }),
      profile("suspended", 8, { userSuspended: true }), profile("no-match", 9), profile("eligible", 10),
    ];
    const allocations = new Map([[6, 1]]);
    const { store, queriedCompanies } = memoryStore([catalogJob(9, 901), catalogJob(10, 1001, { title: "Kernel Engineer" })]);
    await withRoute(enabledOptions(sourceFor(records, referrers, allocations), store), async get => {
      const response = await get(`/api/companies/${targetSlug}/similar?q=kernel`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ companies: [{ slug: "eligible", jobs: [{ id: 1001 }] }] });
      expect(queriedCompanies).toEqual([9, 10]);
    });
  });

  it("uses joined presence rather than capacity for the target, while suspended profiles do not count as present", async () => {
    const records = [companyRecord(1, targetSlug), companyRecord(2, "candidate")];
    for (const joined of [profile(targetSlug, 1, { paused: true }), profile(targetSlug, 1, { referralCapacity: 1 })]) {
      const allocations = joined.paused ? new Map<number, number>() : new Map([[1, 1]]);
      const { store, queriedCompanies } = memoryStore([catalogJob(2, 201)]);
      await withRoute(enabledOptions(sourceFor(records, [joined, profile("candidate", 2)], allocations), store), async get => {
        const response = await get(`/api/companies/${targetSlug}/similar`);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ companies: [] });
        expect(queriedCompanies).toEqual([]);
      });
    }

    const { store } = memoryStore([catalogJob(2, 201)]);
    await withRoute(enabledOptions(sourceFor(records, [
      profile(targetSlug, 1, { userSuspended: true }), profile("candidate", 2),
    ]), store), async get => {
      const response = await get(`/api/companies/${targetSlug}/similar`);
      expect(await response.json()).toMatchObject({ companies: [{ slug: "candidate" }] });
    });
  });

  it("enforces source/company identity, verified provider, open state and inclusive freshness bounds at the service boundary", async () => {
    const records = [companyRecord(1, targetSlug), companyRecord(2, "candidate")];
    const oldest = new Date(NOW - SIMILAR_SOURCE_MAX_AGE_MS);
    const rows = [
      catalogJob(2, 1, { sourceFetchedAt: oldest }),
      catalogJob(2, 2, { sourceFetchedAt: new Date(NOW) }),
      catalogJob(2, 3, { sourceFetchedAt: new Date(NOW - SIMILAR_SOURCE_MAX_AGE_MS - 1) }),
      catalogJob(2, 4, { sourceFetchedAt: new Date(NOW + 1) }),
      catalogJob(2, 5, { closedAt: new Date(NOW) }),
      catalogJob(2, 6, { sourceStatus: "unverified" }),
      catalogJob(2, 7, { sourceCompanyId: 3 }),
      catalogJob(2, 8, { sourceProvider: "demo" }),
      catalogJob(3, 9, { sourceCompanyId: 2 }),
      catalogJob(2, 10),
    ];
    const { store } = memoryStore(rows, true);
    await withRoute(enabledOptions(sourceFor(records, [profile("candidate", 2)]), store), async get => {
      const response = await get(`/api/companies/${targetSlug}/similar`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ companies: [{
        slug: "candidate",
        name: "Company 2",
        jobs: [
          { id: 1, title: "Senior Product Designer", locations: ["Remote"], applyUrl: "https://careers.example/jobs/1" },
          { id: 2, title: "Senior Product Designer", locations: ["Remote"], applyUrl: "https://careers.example/jobs/2" },
          { id: 10, title: "Senior Product Designer", locations: ["Remote"], applyUrl: "https://careers.example/jobs/10" },
        ],
        syncedAt: oldest.toISOString(),
      }] });
    });
  });

  it("answers 404 while dark before validation or reads, and never caches a dark response", async () => {
    const source = vi.fn(async () => { throw new Error("must not read"); });
    await withRoute({ enabled: false, source, now: () => NOW }, async get => {
      const response = await get("/api/companies/INVALID/similar?unexpected=yes");
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "Not found" });
      expect(source).not.toHaveBeenCalled();
    });

  });

  it("follows the shipped switch by default (D-538: on), answering an honest empty list when nothing qualifies", async () => {
    const records = [companyRecord(1, targetSlug), companyRecord(2, "uncovered")];
    const { store } = memoryStore([catalogJob(2, 20)]);
    // No `enabled` option: the route reads MEANWHILE_ENABLED. Rollback is `enabled: false` above.
    await withRoute({ source: async () => sourceFor(records), store, now: () => NOW }, async get => {
      const response = await get(`/api/companies/${targetSlug}/similar`);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ companies: [] });
    });
  });

  it("never invents a company, job or count: every suggestion is a covered directory company with its own stored jobs", async () => {
    const records = [
      companyRecord(1, targetSlug),
      companyRecord(2, "covered"),
      companyRecord(3, "uncovered"),
      companyRecord(4, "covered-no-jobs"),
    ];
    const referrers = [profile("covered", 2), profile("covered-no-jobs", 4)];
    const { store } = memoryStore([catalogJob(2, 21), catalogJob(3, 31)]);
    await withRoute(enabledOptions(sourceFor(records, referrers), store), async get => {
      const response = await get(`/api/companies/${targetSlug}/similar`);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toEqual({ companies: [{
        slug: "covered",
        name: "Company 2",
        jobs: [{ id: 21, title: "Senior Product Designer", locations: ["Remote"], applyUrl: "https://careers.example/jobs/21" }],
        syncedAt: new Date(NOW).toISOString(),
      }] });
      expect(JSON.stringify(body)).not.toMatch(/count|referrer|employee|email|userId/i);
    });
  });

  it("rejects strict-query violations and hides unknown or hidden companies without caching", async () => {
    const records = [companyRecord(1, targetSlug), companyRecord(2, "hidden", { status: "hidden" })];
    const source = vi.fn(async () => sourceFor(records));
    await withRoute({ enabled: true, source, store: memoryStore([]).store, now: () => NOW }, async get => {
      const invalid = await get(`/api/companies/${targetSlug}/similar?other=1`);
      expect(invalid.status).toBe(400);
      expect(invalid.headers.get("cache-control")).toBe("no-store");
      expect(source).not.toHaveBeenCalled();

      const tooLong = await get(`/api/companies/${targetSlug}/similar?q=${"x".repeat(201)}`);
      expect(tooLong.status).toBe(400);
      expect(tooLong.headers.get("cache-control")).toBe("no-store");
      expect(source).not.toHaveBeenCalled();

      const unknown = await get("/api/companies/missing/similar");
      expect(unknown.status).toBe(404);
      expect(unknown.headers.get("cache-control")).toBe("no-store");
      const hidden = await get("/api/companies/hidden/similar");
      expect(hidden.status).toBe(404);
      expect(hidden.headers.get("cache-control")).toBe("no-store");
    });
  });

  it("returns a generic uncached 503 and captures only a fixed scrubbed exception", async () => {
    await withRoute({
      enabled: true,
      source: async () => { throw new Error("SELECT * FROM profiles WHERE email='private@example.test'"); },
      store: memoryStore([]).store,
      now: () => NOW,
    }, async get => {
      const response = await get(`/api/companies/${targetSlug}/similar?q=private@example.test`);
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "Similar companies are unavailable right now" });
      expect(vi.mocked(captureServerError).mock.calls.at(0)?.[0]).toMatchObject({ message: "Similar-company route failed" });
      expect(vi.mocked(captureServerError).mock.calls.at(0)?.[1]).toEqual({ route: "/api/companies/:slug/similar" });
    });
  });

  it("applies the existing public-route per-client rate limit and keeps throttled replies uncached", async () => {
    const records = [companyRecord(1, targetSlug)];
    await withRoute(enabledOptions(sourceFor(records), memoryStore([]).store), async get => {
      let last: Response | undefined;
      for (let request = 0; request < 61; request += 1) last = await get(`/api/companies/${targetSlug}/similar`);
      expect(last?.status).toBe(429);
      expect(last?.headers.get("cache-control")).toBe("no-store");
      expect(last?.headers.get("retry-after")).toBe("60");
    });
  });
});
