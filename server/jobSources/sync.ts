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
// without a database; the transaction boundary lives in catalogSyncStore.ts.

import { JOB_CATALOG_ENABLED } from "../../shared/jobCatalog";
import { assignJobLevel } from "../../shared/jobLevel";
import { classifyJobFunction } from "../../shared/jobFunctionClassifier";
import { captureServerError } from "../sentry";
import type { JobRunContext, JobRunOutput } from "../scheduledJobRunner";
import { fetchJobBoard, type NormalizedCatalogJob } from "./greenhouse";
import { createDrizzleCatalogSyncStore, JOB_CATALOG_SYNC_BUDGET_MS } from "./catalogSyncStore";

export {
  createDrizzleCatalogSyncStore, dueOldestFirst, statusAfterSuccessfulFetch,
  JOB_CATALOG_REFRESH_MS, JOB_CATALOG_FAILING_RETRY_MS, JOB_CATALOG_SYNC_BUDGET_MS,
  JOB_CATALOG_SYNC_BATCH, SYNCABLE_SOURCE_STATUSES,
} from "./catalogSyncStore";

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

export type CatalogFetchPublication =
  | { notModified: true }
  | { notModified: false; jobs: CatalogJobUpsert[]; etag: string | null };

export type CatalogFetchOutcome =
  | { applied: true; closed: number; count: number }
  | { applied: false; closed: 0; count: 0 };

export type CatalogSyncStore = {
  /** Due boards, oldest first (see JOB_CATALOG_REFRESH_MS). */
  loadSources(now?: Date): Promise<CatalogSourceRow[]>;
  /** Lock and compare the pre-fetch source, then publish the complete response atomically. */
  applyFetch(expected: CatalogSourceRow, publication: CatalogFetchPublication, now: Date): Promise<CatalogFetchOutcome>;
  /** A late failed read must not degrade a newer publication or changed source. */
  markFetchFailed(source: CatalogSourceRow, now?: Date): Promise<void>;
};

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
  fetchImpl?: NonNullable<Parameters<typeof fetchJobBoard>[1]>["fetchImpl"]
): Promise<{ ok: boolean; closed: number; count: number }> {
  const expected = { ...source };
  if (source.lastFetchedAt) expected.lastFetchedAt = new Date(source.lastFetchedAt);
  // HTTP and normalization happen before opening the store transaction.
  const result = await fetchJobBoard({ provider: expected.provider, boardToken: expected.boardToken, evidenceUrl: expected.evidenceUrl ?? undefined, etag: expected.etag }, { fetchImpl });
  if (!result.ok) {
    await store.markFetchFailed(expected, now);
    return { ok: false, closed: 0, count: 0 };
  }
  const publication: CatalogFetchPublication = result.notModified
    ? { notModified: true }
    : { notModified: false, jobs: result.jobs.map(job => toUpsert(expected, job)), etag: result.etag };
  const outcome = await store.applyFetch(expected, publication, now);
  // Superseded responses persisted nothing, including their downloaded count.
  return { ok: outcome.applied, closed: outcome.closed, count: outcome.count };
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
