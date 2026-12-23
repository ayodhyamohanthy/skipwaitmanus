// NO-SHOW-ban (D-1131): the hourly job that lifts a provisional suspension nobody reviewed.
// A person is suspended while a report is checked, and the check is due in 48 hours; if it does
// not happen, the hold lapses at 7 days rather than lasting forever because an admin queue was
// busy. The job is idempotent: it restores accounts whose hold time has passed and does nothing
// otherwise, so a repeated tick cannot double-restore or re-suspend anyone.
import { lapseUnreviewedHolds } from "./noShowService";
import { createNoShowStore } from "./noShowStore";
import type { JobRunOutput } from "./scheduledJobRunner";

export function createNoShowLapseJob(
  run: typeof lapseUnreviewedHolds = lapseUnreviewedHolds,
  storeFactory: typeof createNoShowStore = createNoShowStore,
): () => Promise<JobRunOutput> {
  return async () => {
    try {
      const store = await storeFactory();
      const result = await run({ store });
      return { processed: result.restored, failed: 0 };
    } catch (error) {
      return { processed: 0, failed: 1, firstError: error instanceof Error ? error : new Error("no-show hold lapse failed") };
    }
  };
}
