// Durable run records for scheduled jobs (table jobRuns, migration 0078).
//
// The unique (jobName, windowKey) key is the single-flight lock: the first
// runner to insert a window's row owns it, every other runner sees a duplicate.
// A failed row, or a running row whose lease expired, can be taken over by a
// compare-and-set on its attempt number, so two runners can never both win.
// Completion only lands while the completing runner still owns the row. All
// times are JS times passed as parameters, never DB NOW() (invariant 5).
import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { jobRuns } from "../drizzle/schema";
import { JOB_RUN_ERROR_MAX } from "../shared/scheduledJobs";
import { getDb } from "./db";
import { isDuplicateEntryError, redactReconcileLogText } from "./schemaReconcile";

export type JobRunRecord = typeof jobRuns.$inferSelect;

/** A running row whose lease expired before any runner recorded its outcome (OPS-run-record-honest). */
export type AbandonedJobRun = {
  id: number;
  jobName: string;
  windowKey: string;
  attempt: number;
  processedCount: number;
  failedCount: number;
  leaseOwner: string;
  leaseExpiresAt: Date;
};

export type JobRunClaim = {
  jobName: string;
  windowKey: string;
  leaseOwner: string;
  startedAt: Date;
  leaseExpiresAt: Date;
};

export type JobRunCompletion = {
  jobName: string;
  windowKey: string;
  leaseOwner: string;
  status: "succeeded" | "failed";
  finishedAt: Date;
  processedCount: number;
  failedCount: number;
  error: string | null;
};

export type JobRunRenewal = {
  jobName: string;
  windowKey: string;
  leaseOwner: string;
  leaseExpiresAt: Date;
  processedCount: number;
};

export interface JobRunStore {
  /** Inserts the window's row as running at attempt 1, or reports that the window already has a row. */
  insertRunning(claim: JobRunClaim): Promise<"inserted" | "duplicate">;
  find(jobName: string, windowKey: string): Promise<JobRunRecord | undefined>;
  /** Takes over a failed or lease-expired row only if it is still at `fromAttempt`. */
  takeOver(id: number, fromAttempt: number, claim: JobRunClaim): Promise<boolean>;
  /** Records the outcome only while `leaseOwner` still holds the running row. */
  complete(completion: JobRunCompletion): Promise<boolean>;
  /**
   * Extends the lease and records progress in the same write, only while `leaseOwner` still holds the running row
   * (JOBS-lease-heartbeat, 1 Jan 2027). The caller decides whether the run has earned it: this method renews whatever
   * it is asked to renew, and the runner only asks when the processed count has advanced since the last renewal.
   * One statement, because the two facts are one fact - how far the run has got - and separate writes would let them
   * disagree about it.
   */
  renew?(renewal: JobRunRenewal): Promise<boolean>;
  /** The most recently started run of a job, optionally only a successful one. */
  latest(jobName: string, status?: "succeeded"): Promise<JobRunRecord | undefined>;
  /**
   * For each named job, when its most recently started successful run finished (its start when no finish is
   * recorded); a job that never succeeded is absent. One statement for every job (SENTRY-dec3), so the public
   * health probe holds one pool connection instead of one per job.
   */
  latestSucceededByName?(jobNames: readonly string[]): Promise<Map<string, Date>>;
  /**
   * Settles every running row whose lease expired before `now` as failed by compare-and-set, returning only the
   * rows this call changed. A run whose process died otherwise stays running forever and is invisible to the
   * daily ops job_exhausted finding.
   */
  abandonExpired?(now: Date): Promise<AbandonedJobRun[]>;
}

export class JobRunStoreUnavailableError extends Error {
  constructor() {
    super("Scheduled jobs need the database");
    this.name = "JobRunStoreUnavailableError";
  }
}

// drizzle's MySQL driver reads TIMESTAMP columns as UTC "YYYY-MM-DD HH:MM:SS[.fff]" strings (its typeCast); a raw
// execute keeps that, so parse them the way drizzle's timestamp column does. A Date (another driver) passes through.
const utcTimestamp = z.union([
  z.date(),
  z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/).transform(value => new Date(`${value.replace(" ", "T")}Z`)),
]);
const latestSucceededRowsSchema = z.array(z.object({ jobName: z.string(), startedAt: utcTimestamp, finishedAt: utcTimestamp.nullable() }));

async function requireDb() {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  return db;
}

export function createMysqlJobRunStore(): JobRunStore {
  return {
    async insertRunning(claim) {
      const db = await requireDb();
      try {
        await db.insert(jobRuns).values({ ...claim, status: "running", attempt: 1, processedCount: 0, failedCount: 0 });
        return "inserted";
      } catch (error) {
        if (isDuplicateEntryError(error)) return "duplicate";
        throw error;
      }
    },
    async find(jobName, windowKey) {
      const db = await requireDb();
      return (await db.select().from(jobRuns).where(and(eq(jobRuns.jobName, jobName), eq(jobRuns.windowKey, windowKey))).limit(1))[0];
    },
    async takeOver(id, fromAttempt, claim) {
      const db = await requireDb();
      const [result] = await db.update(jobRuns)
        .set({ status: "running", attempt: fromAttempt + 1, leaseOwner: claim.leaseOwner, startedAt: claim.startedAt, leaseExpiresAt: claim.leaseExpiresAt, finishedAt: null, processedCount: 0, failedCount: 0, error: null })
        .where(and(
          eq(jobRuns.id, id),
          eq(jobRuns.jobName, claim.jobName),
          eq(jobRuns.windowKey, claim.windowKey),
          eq(jobRuns.attempt, fromAttempt),
          or(eq(jobRuns.status, "failed"), and(eq(jobRuns.status, "running"), lt(jobRuns.leaseExpiresAt, claim.startedAt))),
        ));
      return result.affectedRows === 1;
    },
    async renew(renewal) {
      const db = await requireDb();
      const [result] = await db.update(jobRuns)
        .set({ leaseExpiresAt: renewal.leaseExpiresAt, processedCount: renewal.processedCount })
        .where(and(
          eq(jobRuns.jobName, renewal.jobName),
          eq(jobRuns.windowKey, renewal.windowKey),
          eq(jobRuns.leaseOwner, renewal.leaseOwner),
          eq(jobRuns.status, "running"),
        ));
      return result.affectedRows === 1;
    },
    async complete(completion) {
      const db = await requireDb();
      const [result] = await db.update(jobRuns)
        .set({ status: completion.status, finishedAt: completion.finishedAt, processedCount: completion.processedCount, failedCount: completion.failedCount, error: completion.error })
        .where(and(eq(jobRuns.jobName, completion.jobName), eq(jobRuns.windowKey, completion.windowKey), eq(jobRuns.leaseOwner, completion.leaseOwner), eq(jobRuns.status, "running")));
      return result.affectedRows === 1;
    },
    async abandonExpired(now) {
      const db = await requireDb();
      const stale = await db.select({
        id: jobRuns.id, jobName: jobRuns.jobName, windowKey: jobRuns.windowKey, attempt: jobRuns.attempt,
        processedCount: jobRuns.processedCount, failedCount: jobRuns.failedCount, leaseOwner: jobRuns.leaseOwner, leaseExpiresAt: jobRuns.leaseExpiresAt,
      }).from(jobRuns).where(and(eq(jobRuns.status, "running"), lt(jobRuns.leaseExpiresAt, now)));
      const abandoned: AbandonedJobRun[] = [];
      for (const row of stale) {
        const error = redactReconcileLogText(`abandoned: lease expired at ${row.leaseExpiresAt.toISOString()} before the run recorded an outcome`).slice(0, JOB_RUN_ERROR_MAX);
        const [result] = await db.update(jobRuns)
          .set({ status: "failed", finishedAt: now, error })
          .where(and(eq(jobRuns.id, row.id), eq(jobRuns.status, "running"), lt(jobRuns.leaseExpiresAt, now)));
        if (result.affectedRows === 1) abandoned.push(row);
      }
      return abandoned;
    },
    async latest(jobName, status) {
      const db = await requireDb();
      const where = status ? and(eq(jobRuns.jobName, jobName), eq(jobRuns.status, status)) : eq(jobRuns.jobName, jobName);
      return (await db.select().from(jobRuns).where(where).orderBy(desc(jobRuns.startedAt), desc(jobRuns.id)).limit(1))[0];
    },
    async latestSucceededByName(jobNames) {
      const result = new Map<string, Date>();
      if (jobNames.length === 0) return result;
      const db = await requireDb();
      // Each branch is the same index-ordered LIMIT 1 read as latest(name, "succeeded"), joined flat with UNION ALL
      // ("(a) union all (b) union all (c)"; drizzle's own unionAll nests the parentheses) and sent as one statement.
      const branches = jobNames.map(jobName => sql`(${db.select({ jobName: jobRuns.jobName, startedAt: jobRuns.startedAt, finishedAt: jobRuns.finishedAt })
        .from(jobRuns).where(and(eq(jobRuns.jobName, jobName), eq(jobRuns.status, "succeeded")))
        .orderBy(desc(jobRuns.startedAt), desc(jobRuns.id)).limit(1).getSQL()})`);
      const [rows] = await db.execute(sql.join(branches, sql` union all `));
      for (const row of latestSucceededRowsSchema.parse(rows)) result.set(row.jobName, row.finishedAt ?? row.startedAt);
      return result;
    },
  };
}
