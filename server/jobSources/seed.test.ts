import { describe, expect, it } from "vitest";
import { seedJobSourcesIfMissing, reconcileSeededJobSources, type SeedJobSourcesDb } from "./seed";
import { type JobSourceSeed, getJobSourceForCompany } from "../../shared/jobSourceSeed";
import { jobCatalogProviderSchema } from "../../shared/jobCatalog";
import { permittedCareerRead } from "./careerRead";
import { companies, companyJobSources } from "../../drizzle/schema";

type MockCompany = { id: number; slug: string };
type MockSource = {
  id: number;
  companyId: number;
  provider: string;
  boardToken: string;
  evidenceUrl: string;
  status: "verified" | "unverified" | "failing";
};

function createMockDb(initial: {
  companies?: MockCompany[];
  sources?: MockSource[];
}) {
  const companyRows = [...(initial.companies ?? [])];
  const sourceRows = [...(initial.sources ?? [])];
  const inserted: Array<Record<string, unknown>> = [];

  const db: any = {
    select: (_fields: unknown) => ({
      from: (table: unknown) => ({
        where: (_condition: unknown) => ({
          limit: async (_n: number) => {
            if (table === companies) {
              return companyRows;
            }
            if (table === companyJobSources) {
              return sourceRows;
            }
            return [];
          },
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: async (values: Record<string, unknown>) => {
        if (table === companyJobSources) {
          inserted.push(values);
          sourceRows.push({
            id: sourceRows.length + 1,
            companyId: values.companyId as number,
            provider: values.provider as string,
            boardToken: values.boardToken as string,
            evidenceUrl: values.evidenceUrl as string,
            status: values.status as "verified",
          });
        }
        return [{ insertId: sourceRows.length }];
      },
    }),
    inserted,
    sourceRows,
  };

  return db as SeedJobSourcesDb & { inserted: Array<Record<string, unknown>>; sourceRows: MockSource[] };
}

describe("seedJobSourcesIfMissing (SEARCH-job-sources / D-394)", () => {
  const testSeed: JobSourceSeed[] = [
    {
      companySlug: "stripe",
      provider: "greenhouse",
      boardToken: "stripe",
      evidenceUrl: "https://stripe.com/jobs",
      verifiedAt: "2026-11-24T00:00:00.000Z",
      status: "verified",
    },
    {
      companySlug: "openai",
      provider: "ashby",
      boardToken: "openai",
      evidenceUrl: "https://openai.com/careers",
      verifiedAt: "2026-11-24T00:00:00.000Z",
      status: "verified",
    },
  ];

  it("inserts verified source when company exists and no source registered", async () => {
    // stripe exists, no sources exist
    const db = createMockDb({
      companies: [{ id: 42, slug: "stripe" }],
      sources: [],
    });

    const result = await seedJobSourcesIfMissing(db, [testSeed[0]!]);
    expect(result.inserted).toBe(1);
    expect(result.skipped).toBe(0);
    expect(db.inserted).toHaveLength(1);
    expect(db.inserted[0]).toMatchObject({
      companyId: 42,
      provider: "greenhouse",
      boardToken: "stripe",
      evidenceUrl: "https://stripe.com/jobs",
      status: "verified",
    });
  });

  it("skips insertion when source already exists", async () => {
    const db = createMockDb({
      companies: [{ id: 42, slug: "stripe" }],
      sources: [
        {
          id: 1,
          companyId: 42,
          provider: "greenhouse",
          boardToken: "stripe",
          evidenceUrl: "https://stripe.com/jobs",
          status: "verified",
        },
      ],
    });

    const result = await seedJobSourcesIfMissing(db, [testSeed[0]!]);
    expect(result.inserted).toBe(0);
    expect(result.skipped).toBe(1);
    expect(db.inserted).toHaveLength(0);
  });

  it("skips when company is not found in database", async () => {
    const db = createMockDb({
      companies: [],
      sources: [],
    });

    const result = await seedJobSourcesIfMissing(db, [testSeed[0]!]);
    expect(result.inserted).toBe(0);
    expect(result.skipped).toBe(1);
    expect(db.inserted).toHaveLength(0);
  });
});

describe("JOBS-neutrinos-board source policy (D-496, D-452)", () => {
  // The official careers page (https://www.neutrinos.com/careers/) links the tenant
  // neutrinos.keka.com. Keka is not a supported provider, and its tenant robots
  // disallow the data-bearing /ats/documents path, so no seed or adapter may be
  // added. The honest answer is the official careers-page link (row 1 fallback).
  it("seeds no board for go-neutrinos while Keka is not a supported, permitted provider", () => {
    expect(getJobSourceForCompany("go-neutrinos")).toBeUndefined();
  });

  it("keeps Keka out of the catalog provider list", () => {
    expect(jobCatalogProviderSchema.safeParse("keka").success).toBe(false);
  });

  it("reads the Keka careers shell politely but refuses the robots-disallowed data document", async () => {
    const calls: string[] = [];
    const robots = "User-agent: *\nDisallow: /\nAllow: /careers\nAllow: /careers/";
    const io = {
      text: async (url: string) => {
        calls.push(url);
        if (url === "https://neutrinos.keka.com/robots.txt") return { ok: true as const, text: robots, bytes: robots.length };
        return { ok: false as const, reason: "http_error" as const, status: 404 };
      },
      json: async () => ({ ok: false as const, reason: "http_error" as const, status: 404 }),
      leverPace: async () => undefined,
    };
    const shell = await permittedCareerRead(io, "https://neutrinos.keka.com/careers/", "text");
    expect(shell.ok).toBe(false); // the 200 shell names no readable board
    expect(calls).toContain("https://neutrinos.keka.com/robots.txt");
    const refused = await permittedCareerRead(io, "https://neutrinos.keka.com/ats/documents/example.html", "text");
    expect(refused).toEqual({ ok: false, reason: "refused_host" });
    expect(calls).not.toContain("https://neutrinos.keka.com/ats/documents/example.html");
  });
});
/**
 * JOBS-seed-authoritative (owner, 27 Dec 2026): the rules that let a seed entry correct a wrong row, and the two cases
 * where it must not.
 */
function createReconcileDb(
  companyRows: Array<{ id: number; slug: string }>,
  sourceRows: Array<{
    id: number;
    companyId: number;
    provider: string;
    boardToken: string;
    status: "verified" | "unverified" | "failing" | "dead";
    lastCount: number | null;
    updatedAt: Date;
  }>
) {
  const rows = sourceRows.map(r => ({ ...r }));
  const updates: Array<{ values: Record<string, unknown> }> = [];
  const inserted: Array<Record<string, unknown>> = [];
  const listable = (value: unknown[]) => {
    const promise = Promise.resolve(value) as Promise<unknown[]> & { limit: (n: number) => Promise<unknown[]> };
    promise.limit = async () => value;
    return promise;
  };
  const db: any = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => (table === companies ? listable(companyRows) : listable(rows)),
      }),
    }),
    insert: () => ({
      values: async (values: Record<string, unknown>) => {
        inserted.push(values);
        return [{ insertId: rows.length + 1 }];
      },
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          updates.push({ values });
          return [{ affectedRows: 1 }];
        },
      }),
    }),
    updates,
    inserted,
    rows,
  };
  return db;
}

describe("reconcileSeededJobSources (JOBS-seed-authoritative)", () => {
  const seed: JobSourceSeed[] = [
    {
      companySlug: "miro",
      provider: "greenhouse",
      boardToken: "realtimeboardglobal",
      evidenceUrl: "https://miro.com/careers/",
      verifiedAt: "2026-12-27T07:00:00.000Z",
      status: "verified",
    },
  ];
  const company = [{ id: 257, slug: "miro" }];

  it("inserts when the company has no source at all", async () => {
    const db = createReconcileDb(company, []);
    const result = await reconcileSeededJobSources(db, seed);
    expect(result.inserted).toBe(1);
    expect(db.inserted[0]).toMatchObject({ provider: "greenhouse", boardToken: "realtimeboardglobal" });
  });

  it("keeps a row that already matches the seed", async () => {
    const db = createReconcileDb(company, [
      { id: 9, companyId: 257, provider: "greenhouse", boardToken: "realtimeboardglobal", status: "verified", lastCount: 10, updatedAt: new Date("2026-12-27T06:00:00Z") },
    ]);
    const result = await reconcileSeededJobSources(db, seed);
    expect(result).toMatchObject({ inserted: 0, replaced: 0, kept: 1 });
    expect(result.conflicts).toHaveLength(0);
  });

  it("replaces a row that has never published anything", async () => {
    const db = createReconcileDb(company, [
      { id: 9, companyId: 257, provider: "greenhouse", boardToken: "miro", status: "verified", lastCount: null, updatedAt: new Date("2026-12-01T00:00:00Z") },
    ]);
    const result = await reconcileSeededJobSources(db, seed);
    expect(result.replaced).toBe(1);
    expect(db.updates).toHaveLength(1);
  });

  it("never overwrites a live and working row, and reports the conflict", async () => {
    const db = createReconcileDb(company, [
      { id: 9, companyId: 257, provider: "greenhouse", boardToken: "miro", status: "verified", lastCount: 42, updatedAt: new Date("2026-12-01T00:00:00Z") },
    ]);
    const result = await reconcileSeededJobSources(db, seed);
    expect(result.replaced).toBe(0);
    expect(result.conflicts[0]).toMatchObject({ reason: "live-and-working", keptBoardToken: "miro" });
    expect(db.updates).toHaveLength(0);
  });

  it("does not revive a dead row whose marker is newer than the seed entry", async () => {
    const db = createReconcileDb(company, [
      { id: 9, companyId: 257, provider: "greenhouse", boardToken: "miro", status: "dead", lastCount: 0, updatedAt: new Date("2026-12-28T00:00:00Z") },
    ]);
    const result = await reconcileSeededJobSources(db, seed);
    expect(result.replaced).toBe(0);
    expect(result.conflicts[0]).toMatchObject({ reason: "dead-marker-newer" });
  });

  it("replaces a dead row the seed entry postdates", async () => {
    const db = createReconcileDb(company, [
      { id: 9, companyId: 257, provider: "greenhouse", boardToken: "miro", status: "dead", lastCount: 0, updatedAt: new Date("2026-12-20T00:00:00Z") },
    ]);
    const result = await reconcileSeededJobSources(db, seed);
    expect(result.replaced).toBe(1);
  });
});
