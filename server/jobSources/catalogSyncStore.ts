import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { getDb } from "../db";
import { captureServerError } from "../sentry";
import { parseJobSourceEtag } from "./fetch";
import { seedJobSourcesIfMissing } from "./seed";
import type { CatalogJobUpsert, CatalogSourceRow, CatalogSyncStore } from "./sync";

/** Every hourly run reads boards last fetched at least 50 minutes ago (D-452 (8)). */
export const JOB_CATALOG_REFRESH_MS = 50 * 60_000;
/** A broken board waits 20 hours after its failure before another attempt. */
export const JOB_CATALOG_FAILING_RETRY_MS = 20 * 60 * 60_000;
export const JOB_CATALOG_SYNC_BUDGET_MS = 2 * 60_000;
export const JOB_CATALOG_SYNC_BATCH = 500;
export const SYNCABLE_SOURCE_STATUSES = ["verified", "failing"] as const;

export function statusAfterSuccessfulFetch(status: CatalogSourceRow["status"]): CatalogSourceRow["status"] {
  return status === "failing" ? "verified" : status;
}

/** Never-fetched boards first, then the longest since their last fetch. */
export function dueOldestFirst<T extends { id: number; lastFetchedAt?: Date | null }>(rows: T[]): T[] {
  const at = (row: T) => row.lastFetchedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  return [...rows].sort((a, b) => at(a) - at(b) || a.id - b.id);
}

// Compare opaque tags in JavaScript: the database's text collation must never
// make different bytes equal. Timestamps alone (MySQL seconds) are no generation
// fence; the complete jobs + validator publication must still be one transaction.
function matchesSnapshot(locked: CatalogSourceRow, expected: CatalogSourceRow): boolean {
  return locked.id === expected.id && locked.companyId === expected.companyId
    && locked.provider === expected.provider && locked.boardToken === expected.boardToken
    && (locked.evidenceUrl ?? null) === (expected.evidenceUrl ?? null)
    && locked.status === expected.status
    && (locked.etag ?? null) === (expected.etag ?? null)
    && (locked.lastCount ?? null) === (expected.lastCount ?? null)
    && (locked.lastFetchedAt?.getTime() ?? null) === (expected.lastFetchedAt?.getTime() ?? null);
}

type CatalogDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type CatalogTx = Parameters<Parameters<CatalogDb["transaction"]>[0]>[0];

async function lockSource(tx: CatalogTx, expected: CatalogSourceRow): Promise<CatalogSourceRow | null> {
  const [locked] = await tx.select().from(companyJobSources)
    .where(eq(companyJobSources.id, expected.id)).limit(1).for("update");
  return locked && matchesSnapshot(locked, expected) ? locked : null;
}

async function upsertJobs(tx: CatalogTx, jobs: CatalogJobUpsert[], now: Date): Promise<void> {
  for (const job of jobs) {
    const fields = {
      title: job.title, rawLocation: job.rawLocation, locations: JSON.stringify(job.locations),
      workMode: job.workMode, department: job.department, jobFunction: job.jobFunction,
      level: job.level, applyUrl: job.applyUrl, snippet: job.snippet,
      publishedAt: job.publishedAt ? new Date(job.publishedAt) : null,
      lastSeenAt: now, updatedAt: now, closedAt: null,
    };
    await tx.insert(catalogJobs)
      .values({ ...job, ...fields, createdAt: now, firstSeenAt: now })
      .onDuplicateKeyUpdate({ set: fields });
  }
}

async function closeMissing(tx: CatalogTx, sourceId: number, jobs: CatalogJobUpsert[], now: Date): Promise<number> {
  const open = await tx.select({ id: catalogJobs.id, externalId: catalogJobs.externalId })
    .from(catalogJobs).where(and(eq(catalogJobs.sourceId, sourceId), isNull(catalogJobs.closedAt)));
  const seen = new Set(jobs.map(job => job.externalId));
  const toClose = open.filter(row => !seen.has(row.externalId));
  for (const row of toClose) {
    await tx.update(catalogJobs).set({ closedAt: now, updatedAt: now })
      .where(and(eq(catalogJobs.id, row.id), eq(catalogJobs.sourceId, sourceId)));
  }
  return toClose.length;
}

export async function createDrizzleCatalogSyncStore(): Promise<CatalogSyncStore> {
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  return {
    async loadSources(now = new Date()) {
      try {
        await seedJobSourcesIfMissing(db);
      } catch (error) {
        captureServerError(error, { lane: "job-catalog-seed" });
      }
      const dueBefore = new Date(now.getTime() - JOB_CATALOG_REFRESH_MS);
      const failingDueBefore = new Date(now.getTime() - JOB_CATALOG_FAILING_RETRY_MS);
      const rows = await db.select({
        id: companyJobSources.id, companyId: companyJobSources.companyId,
        provider: companyJobSources.provider, boardToken: companyJobSources.boardToken,
        status: companyJobSources.status, evidenceUrl: companyJobSources.evidenceUrl,
        lastFetchedAt: companyJobSources.lastFetchedAt, etag: companyJobSources.etag,
        lastCount: companyJobSources.lastCount,
      }).from(companyJobSources).where(and(
        inArray(companyJobSources.status, [...SYNCABLE_SOURCE_STATUSES]),
        or(isNull(companyJobSources.lastFetchedAt), lt(companyJobSources.lastFetchedAt, dueBefore)),
        or(eq(companyJobSources.status, "verified"), lt(companyJobSources.updatedAt, failingDueBefore)),
      )).orderBy(sql`${companyJobSources.lastFetchedAt} IS NULL DESC`, asc(companyJobSources.lastFetchedAt), asc(companyJobSources.id))
        .limit(JOB_CATALOG_SYNC_BATCH);
      return dueOldestFirst(rows);
    },
    async applyFetch(expected, publication, now) {
      return db.transaction(async tx => {
        const locked = await lockSource(tx, expected);
        if (!locked) return { applied: false, closed: 0, count: 0 };
        let closed = 0;
        if (!publication.notModified) {
          await upsertJobs(tx, publication.jobs, now);
          closed = await closeMissing(tx, locked.id, publication.jobs, now);
        }
        // 304 is metadata only: retain the exact sent tag and stored count.
        const count = publication.notModified ? locked.lastCount ?? null : publication.jobs.length;
        const etag = publication.notModified ? locked.etag ?? null : parseJobSourceEtag(publication.etag);
        await tx.update(companyJobSources).set({
          lastFetchedAt: now, lastCount: count, etag, updatedAt: now,
          status: statusAfterSuccessfulFetch(locked.status),
        }).where(eq(companyJobSources.id, locked.id));
        return { applied: true, closed, count: count ?? 0 };
      });
    },
    async markFetchFailed(expected, now = new Date()) {
      await db.transaction(async tx => {
        const locked = await lockSource(tx, expected);
        if (!locked || locked.status === "unverified") return;
        // Failure never changes successful freshness, jobs, count or validator.
        await tx.update(companyJobSources).set({ status: "failing", updatedAt: now })
          .where(eq(companyJobSources.id, locked.id));
      });
    },
  };
}
