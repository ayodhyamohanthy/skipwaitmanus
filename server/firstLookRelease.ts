// Scheduled job "first-look-release": the poster's 24-hour head start no
// longer waits for anyone to read.
//
// D-022/D-220: an ask written from a post goes to the poster alone for 24 hours.
// When that window lapses without a decision, this job finds the lapsed asks
// (pending, unclaimed, with an expired first look) in bounded oldest-first
// batches and hands each to releaseFirstLookForRequest, which re-checks every
// precondition under the ask's row lock, clears the first-look fields and
// notifies the rest of the company in-app exactly once per colleague. A
// repeated sweep, a concurrent claim or a decision can never release twice.
// Anything left over is picked up by the next window.
import { and, asc, eq, gt, isNotNull, isNull, lte, type SQL } from "drizzle-orm";
import { referralRequests } from "../drizzle/schema";
import { ASK_NO_EXPIRY_ENABLED } from "../shared/askNoExpiry";
import { ASK_TTL_MS } from "../shared/referral";
import { getDb, releaseFirstLookForRequest } from "./db";
import { JobRunStoreUnavailableError } from "./jobRunStore";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const FIRST_LOOK_RELEASE_BATCH = 200;

export type LapsedFirstLook = { id: number };

/**
 * D-517 (4): a request written through a post with rules stays with that post's
 * poster and is never released to colleagues. The request stores the rules
 * version the seeker answered; the post stores its rules version. Either mark
 * makes the request poster-only, so the sweep skips it.
 */
export function isRulesRequest(askRulesVersion?: string | null): boolean {
  return typeof askRulesVersion === "string" && askRulesVersion.trim().length > 0;
}

export type FirstLookReleaseDeps = {
  listLapsed: (now: Date, limit: number) => Promise<LapsedFirstLook[]>;
  release: (requestId: number, nowMs: number) => Promise<{ released: boolean }>;
};

/**
 * D-174: the shelf-life bound only keeps this sweep off asks the expiry job owns. With the ask clocks
 * off nothing owns them, so an old ask's lapsed first look still releases — otherwise it would stay
 * with a poster who never answered and never reach the rest of the company (D-220).
 */
export function firstLookShelfLifeCondition(now: Date, noExpiry: boolean = ASK_NO_EXPIRY_ENABLED): SQL[] {
  return noExpiry ? [] : [gt(referralRequests.createdAt, new Date(now.getTime() - ASK_TTL_MS))];
}

export async function listLapsedFirstLooks(now: Date, limit: number): Promise<LapsedFirstLook[]> {
  const db = await getDb();
  if (!db) throw new JobRunStoreUnavailableError();
  // Only asks still inside their own 7-day shelf life: older ones belong to
  // the ask-expiry sweep and must not notify anyone as "new".
  return db.select({ id: referralRequests.id })
    .from(referralRequests)
    .where(and(
      eq(referralRequests.status, "pending"),
      isNull(referralRequests.referrerId),
      isNotNull(referralRequests.firstLookReferrerId),
      lte(referralRequests.firstLookUntil, now),
      // D-517 (4): a request that answered a post's rules stays with the poster and is never released to colleagues.
      isNull(referralRequests.askRulesVersion),
      ...firstLookShelfLifeCondition(now),
    ))
    .orderBy(asc(referralRequests.firstLookUntil), asc(referralRequests.id))
    .limit(limit);
}

export function createFirstLookRelease(deps: FirstLookReleaseDeps = { listLapsed: listLapsedFirstLooks, release: releaseFirstLookForRequest }) {
  return async ({ nowMs }: JobRunContext): Promise<JobRunOutput> => {
    const lapsed = await deps.listLapsed(new Date(nowMs), FIRST_LOOK_RELEASE_BATCH);
    const output: JobRunOutput = { processed: 0, failed: 0 };
    for (const ask of lapsed) {
      try {
        if ((await deps.release(ask.id, nowMs)).released) output.processed += 1;
      } catch (error) {
        output.failed += 1;
        if (output.firstError === undefined) output.firstError = error;
      }
    }
    return output;
  };
}
