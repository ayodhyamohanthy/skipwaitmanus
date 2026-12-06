// Catalog refresh (D-174-job-catalog, packet section 5.5). Upserts a
// successful full fetch on (sourceId, externalId): a job missing from it gets
// closedAt. A failed fetch changes no job and marks a verified source
// failing; an unverified source stays unverified (a 404 board never reads as
// "0 jobs"). While JOB_CATALOG_ENABLED is false the job does nothing (D-097).
//
// SEARCH-jobs-index (D-432 (3), D-452 (8)) adds verified boards every day, and every proven board is re-read
// hourly so a closed job leaves search on the next read. The job runs hourly and reads boards that are due
// (never fetched, or last fetched 50 minutes ago; a failing board 20 hours after its failure), oldest first,
// within a two-minute budget, so boards left over are read first in the next run. The board's evidence URL
// travels with it, so a Lever board on jobs.eu.lever.co is read from the EU API.
//
// The store operations are injectable so the refresh semantics are testable
// without a database; the drizzle wiring lives at the bottom of the file.

import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { JOB_CATALOG_ENABLED } from "../../shared/jobCatalog";
import { assignJobLevel } from "../../shared/jobLevel";
import { classifyJobFunction } from "../../shared/jobFunctionClassifier";
import { catalogJobs, companyJobSources } from "../../drizzle/schema";
import { getDb } from "../db";
import { captureServerError } from "../sentry";
import type { JobRunContext, JobRunOutput } from "../scheduledJobRunner";
import { fetchJobBoard, type NormalizedCatalogJob } from "./greenhouse";
import { seedJobSourcesIfMissing } from "./seed";
import { parseJobSourceEtag } from "./fetch";

export type CatalogSourceRow = {
  id: number;
  companyId: number;
  provider: string;
  boardToken: string;
  status: "verified" | "unverified" | "failing";
  /** The board page that proved the source; names the Lever region (jobs.eu.lever.co). */
  evidenceUrl?: string | null;
  lastFetchedAt?: Date | null;
  etag?: string | null;
  lastCount?: number | null;
};

/** A verified board is due again this long after its last fetch, so every hourly run reads it (D-452 (8)). */
export const JOB_CATALOG_REFRESH_MS = 50 * 60_000;
/** A failing board waits this long after its failure before it is read again, so a broken board is not hammered. */
export const JOB_CATALOG_FAILING_RETRY_MS = 20 * 60 * 60_000;
/** One hourly run starts no new board after this long, so it never delays the jobs after it. */
export const JOB_CATALOG_SYNC_BUDGET_MS = 2 * 60_000;
/** Due boards one run loads, oldest first. */
export const JOB_CATALOG_SYNC_BATCH = 500;

export type CatalogJobUpsert = {
  companyId: number;
  sourceId: number;
  externalId: string;
  title: string;
  rawLocation: string | null;
  locations: string[];
  workMode: "onsite" | "hybrid" | "remote" | "unknown";
  department: string | null;
  jobFunction: string | null;
  level: number;
  applyUrl: string;
  snippet: string;
  publishedAt: string | null;
};

export type CatalogSyncStore = {
  /** Due boards, oldest first (see JOB_CATALOG_REFRESH_MS). */
  loadSources(now?: Date): Promise<CatalogSourceRow[]>;
  upsertJobs(jobs: CatalogJobUpsert[], now: Date): Promise<void>;
  closeMissing(sourceId: number, seenExternalIds: string[], now: Date): Promise<number>;
  markFetchOk(source: CatalogSourceRow, count: number | null, now: Date, etag?: string | null): Promise<void>;
  markFetchFailed(source: CatalogSourceRow, now?: Date): Promise<void>;
};

/** A board that failed once is retried by the daily batch until it answers
 *  again; an unverified one waits for a human (review F3). */
export const SYNCABLE_SOURCE_STATUSES = ["verified", "failing"] as const;

export function statusAfterSuccessfulFetch(status: CatalogSourceRow["status"]): CatalogSourceRow["status"] {
  return status === "failing" ? "verified" : status;
}

export function toUpsert(source: CatalogSourceRow, job: NormalizedCatalogJob): CatalogJobUpsert {
  const level = assignJobLevel({ title: job.title, description: job.snippet, url: job.applyUrl });
  return {
    companyId: source.companyId,
    sourceId: source.id,
    externalId: job.externalId,
    title: job.title,
    rawLocation: job.rawLocation,
    locations: job.locations,
    workMode: job.workMode,
    department: job.department,
    jobFunction: classifyJobFunction(`${job.title} ${job.department ?? ""}`),
    level: level.level,
    applyUrl: job.applyUrl,
    snippet: job.snippet,
    publishedAt: job.publishedAt,
  };
}

export async function syncOneSource(
  source: CatalogSourceRow,
  store: CatalogSyncStore,
  now: Date,
  fetchImpl?: Parameters<typeof fetchJobBoard>[1] extends { fetchImpl?: infer F } ? F : never
): Promise<{ ok: boolean; closed: number; count: number }> {
  const result = await fetchJobBoard({ provider: source.provider, boardToken: source.boardToken, evidenceUrl: source.evidenceUrl ?? undefined, etag: source.etag }, { fetchImpl });
  if (!result.ok) {
    await store.markFetchFailed(source, now);
    return { ok: false, closed: 0, count: 0 };
  }
  if (result.notModified) {
    // Revalidation is not a new job sighting: never upsert, close or touch lastSeenAt.
    await store.markFetchOk(source, source.lastCount ?? null, now, result.etag);
    return { ok: true, closed: 0, count: source.lastCount ?? 0 };
  }
  const upserts = result.jobs.map((job) => toUpsert(source, job));
  await store.upsertJobs(upserts, now);
  const closed = await store.closeMissing(source.id, upserts.map((j) => j.externalId), now);
  await store.markFetchOk(source, upserts.length, now, result.etag);
  return { ok: true, closed, count: upserts.length };
}

export function createJobCatalogSync(
  store?: CatalogSyncStore,
  enabled: () => boolean = () => JOB_CATALOG_ENABLED,
  deps: { budgetMs?: number; clock?: () => number } = {}
) {
  const budgetMs = deps.budgetMs ?? JOB_CATALOG_SYNC_BUDGET_MS;
  const clock = deps.clock ?? Date.now;
  return async (context: JobRunContext): Promise<JobRunOutput> => {
    if (!enabled()) return { processed: 0, failed: 0, skipped: "flag_off" };
    const resolved = store ?? (await createDrizzleCatalogSyncStore());
    const now = new Date(context.nowMs);
    const sources = await resolved.loadSources(now);
    const started = clock();
    let processed = 0;
    let failed = 0;
    for (const source of sources) {
      // Boards left over are still due, oldest first, in the next hourly run.
      if (clock() - started >= budgetMs) break;
      try {
        const outcome = await syncOneSource(source, resolved, now);
        processed += 1;
        if (!outcome.ok) failed += 1;
      } catch (error) {
        failed += 1;
        captureServerError(error, { lane: "job-catalog-sync", sourceId: source.id, provider: source.provider });
      }
    }
    return { processed, failed };
  };
}

/** Never-fetched boards first, then the longest since their last fetch (MySQL orders the same; kept for any reader). */
export function dueOldestFirst<T extends { id: number; lastFetchedAt?: Date | null }>(rows: T[]): T[] {
  const at = (row: T) => (row.lastFetchedAt ? row.lastFetchedAt.getTime() : Number.NEGATIVE_INFINITY);
  return [...rows].sort((a, b) => at(a) - at(b) || a.id - b.id);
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
      const rows = await db
        .select({
          id: companyJobSources.id,
          companyId: companyJobSources.companyId,
          provider: companyJobSources.provider,
          boardToken: companyJobSources.boardToken,
          status: companyJobSources.status,
          evidenceUrl: companyJobSources.evidenceUrl,
          lastFetchedAt: companyJobSources.lastFetchedAt,
          etag: companyJobSources.etag,
          lastCount: companyJobSources.lastCount,
          updatedAt: companyJobSources.updatedAt,
        })
        // Verified boards plus ones that failed once, so a single timeout is
        // not permanent; an unverified source still waits for a human (a 404
        // board never reads as "0 jobs"). Only due boards: never fetched, or
        // last fetched 50 min ago; a failing board waits 20 h after its failure.
        .from(companyJobSources)
        .where(and(
          inArray(companyJobSources.status, [...SYNCABLE_SOURCE_STATUSES]),
          or(isNull(companyJobSources.lastFetchedAt), lt(companyJobSources.lastFetchedAt, dueBefore)),
          or(eq(companyJobSources.status, "verified"), lt(companyJobSources.updatedAt, failingDueBefore)),
        ))
        .orderBy(sql`${companyJobSources.lastFetchedAt} IS NULL DESC`, asc(companyJobSources.lastFetchedAt), asc(companyJobSources.id))
        .limit(JOB_CATALOG_SYNC_BATCH);
      return dueOldestFirst(rows).map(({ updatedAt: _updatedAt, ...row }) => row);
    },
    async upsertJobs(jobs, now) {
      for (const job of jobs) {
        await db
          .insert(catalogJobs)
          .values({
            ...job,
            locations: JSON.stringify(job.locations),
            publishedAt: job.publishedAt ? new Date(job.publishedAt) : null,
            level: job.level,
            lastSeenAt: now,
          })
          .onDuplicateKeyUpdate({
            set: {
              title: job.title,
              rawLocation: job.rawLocation,
              locations: JSON.stringify(job.locations),
              workMode: job.workMode,
              department: job.department,
              jobFunction: job.jobFunction,
              level: job.level,
              applyUrl: job.applyUrl,
              snippet: job.snippet,
              publishedAt: job.publishedAt ? new Date(job.publishedAt) : null,
              lastSeenAt: now,
              closedAt: null,
            },
          });
      }
    },
    async closeMissing(sourceId, seenExternalIds, now) {
      const open = await db
        .select({ id: catalogJobs.id, externalId: catalogJobs.externalId })
        .from(catalogJobs)
        .where(and(eq(catalogJobs.sourceId, sourceId), isNull(catalogJobs.closedAt)));
      const seen = new Set(seenExternalIds);
      const toClose = open.filter((row) => !seen.has(row.externalId)).map((row) => row.id);
      for (const id of toClose) {
        await db.update(catalogJobs).set({ closedAt: now }).where(eq(catalogJobs.id, id));
      }
      return toClose.length;
    },
    async markFetchOk(source, count, now, etag = null) {
      await db
        .update(companyJobSources)
        .set({ lastFetchedAt: now, lastCount: count, etag: parseJobSourceEtag(etag) })
        .where(eq(companyJobSources.id, source.id));
      // Restore a source that failed once, but never promote an unverified
      // one (review F3).
      const restored = statusAfterSuccessfulFetch(source.status);
      if (restored !== source.status) {
        await db
          .update(companyJobSources)
          .set({ status: restored })
          .where(and(eq(companyJobSources.id, source.id), eq(companyJobSources.status, source.status)));
      }
    },
    async markFetchFailed(source, now = new Date()) {
      // A failed fetch changes no job. A verified source degrades to failing;
      // an unverified one stays unverified so a 404 board never reads as
      // "0 jobs". The failure time (updatedAt) makes a failing board wait a
      // refresh interval before it is tried again.
      if (source.status === "verified" || source.status === "failing") {
        await db
          .update(companyJobSources)
          .set({ status: "failing", updatedAt: now })
          .where(and(eq(companyJobSources.id, source.id), inArray(companyJobSources.status, ["verified", "failing"])));
      }
    },
  };
}
