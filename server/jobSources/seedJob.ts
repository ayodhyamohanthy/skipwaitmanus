// JOBS-seed-runs (3 Jan 2027, owner): the seeder had no caller in production.
//
// seedJobSourcesIfMissing is idempotent and names an outcome per entry, but the only production path that reached it
// was the catalog sweep's loadSources - and the sweep is the one thing that was not happening, so the nine reviewed
// boards were never inserted and never failed: nothing inserted them. Telemetry had zero seed events in seven days and
// Sentry had zero captures in fourteen, which is what a seeder that never runs looks like.
//
// So the seed gets its own scheduled job: a window of six hours (four runs a day at most, and the run store refuses a
// repeat inside the window), one log line per run naming every entry that is not already present, and the same
// idempotent insert the sweep uses. A row that exists is reported as already_present and writes nothing.
import type { JobRunContext, JobRunOutput } from "../scheduledJobRunner";
import { captureServerError } from "../sentry";
import { seedJobSourcesIfMissing, type SeedJobSourcesDb } from "./seed";
import type { JobSourceSeed } from "../../shared/jobSourceSeed";

export const JOB_SOURCE_SEED_LANE = "job-sources-seed";

export function createJobSourceSeedJob(deps: {
  getDb?: () => Promise<SeedJobSourcesDb | null | undefined>;
  seed?: readonly JobSourceSeed[];
  log?: (line: string) => void;
} = {}) {
  const log = deps.log ?? ((line: string) => console.log(line));
  const getDb = deps.getDb ?? (async () => (await import("../db")).getJobDb() as unknown as SeedJobSourcesDb | null);
  return async (_context?: JobRunContext): Promise<JobRunOutput> => {
    let db: SeedJobSourcesDb | null | undefined;
    try {
      db = await getDb();
    } catch (error) {
      captureServerError(error, { lane: JOB_SOURCE_SEED_LANE });
      return { processed: 0, failed: 1, firstError: error };
    }
    if (!db) {
      const error = new Error("database unavailable");
      captureServerError(error, { lane: JOB_SOURCE_SEED_LANE });
      return { processed: 0, failed: 1, firstError: error };
    }
    const result = await seedJobSourcesIfMissing(db, deps.seed);
    const summary = `[${JOB_SOURCE_SEED_LANE}] added=${result.inserted} present=${result.skipped - result.missing - result.failed} missing=${result.missing} failed=${result.failed} of ${result.outcomes.length}`;
    log(summary);
    // One line per entry that is not already present, so the run that inserts a row says which row it inserted and the
    // run that cannot says why. An already_present entry is silence: on a healthy day every entry is one.
    for (const outcome of result.outcomes) {
      if (outcome.result === "already_present") continue;
      log(`[${JOB_SOURCE_SEED_LANE}] ${outcome.companySlug} ${outcome.provider} ${outcome.boardToken}: ${outcome.result}${outcome.detail ? ` (${outcome.detail})` : ""}`);
    }
    return { processed: result.inserted, failed: result.failed, ...(result.failed > 0 ? { itemFailures: result.failed } : {}), notes: [summary] };
  };
}
