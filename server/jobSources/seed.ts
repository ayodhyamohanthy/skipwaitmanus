// Seed loader for company job sources (SEARCH-job-sources / D-394).
// Reads JOB_SOURCE_SEED and inserts verified sources into companyJobSources
// for matching companies that do not already have a registered source.
// Free public endpoints only (D-031, D-170, D-175, D-394).

import { and, eq } from "drizzle-orm";
import { companies, companyJobSources, operationalActivityLogs } from "../../drizzle/schema";
import { JOB_SOURCE_SEED, type JobSourceSeed } from "../../shared/jobSourceSeed";
import type { getDb } from "../db";
import { captureServerError } from "../sentry";

export type SeedJobSourcesDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/**
 * JOBS-seed-authoritative (owner, 27 Dec 2026): a verified source in the repository lost to a wrong row in the database,
 * because the seed ran only when a company had no source at all. Miro is the case that surfaced it - the catalog held a
 * `miro` board that answers empty while miro.com/careers links `realtimeboardglobal`, which publishes 10 postings - and
 * correcting it needed an admin delete with a credential nobody had. A seed entry carries an evidence URL and a date by
 * construction, so for the sources it names it is the more trustworthy of the two, and it should win.
 *
 * The rules, deliberately narrow:
 *  - no source for the company: insert, as before.
 *  - a row already matches the seed's provider and board token: keep it, whatever its status.
 *  - the row is live and working (lastCount above zero) and disagrees: never overwrite. Two working boards that disagree
 *    is a conflict for a person to settle, not something to resolve by whoever runs last. Reported, not applied.
 *  - the row is dead and its marker is newer than the seed entry's verifiedAt: keep it, because the reason the board was
 *    retired may still hold and a stale seed entry must not revive it.
 *  - otherwise (a row that has never published anything, or a dead row the seed postdates): replace it in place, resetting
 *    the read state - a new board's offsets mean nothing on the old cursor.
 */
export type SeededSourceConflict = {
  companySlug: string;
  keptProvider: string;
  keptBoardToken: string;
  seededProvider: string;
  seededBoardToken: string;
  reason: "live-and-working" | "dead-marker-newer";
};

/**
 * JOBS-seed-loud (owner, 1 Jan 2027): the seed path had one way to fail loudly and several ways to fail quietly. Ten
 * entries in the serving tree produced no rows and nobody could say why, because a company lookup that missed, an
 * insert that threw and a row that was genuinely already right all came back as the same `kept += 1`. The discovery
 * door (jobsIndex.admitIndexedSource) is the shape that works: one transaction per admission, a named outcome for
 * every attempt, and an audit row, so "nothing appeared" is never the answer to "what happened".
 *
 * This file now does the same. Every entry ends in exactly one outcome below, carries the reason when it is not
 * `added`, and a write lands with its audit row in the same transaction or not at all.
 */
export type SeedItemOutcome = {
  companySlug: string;
  provider: string;
  boardToken: string;
  result: "added" | "already_present" | "replaced" | "kept" | "conflict" | "company_missing" | "failed";
  /** Why, for every result that is not "added": the conflict reason, the missing slug, or the thrown message. */
  detail?: string;
};

/** The audit action a seed write records, beside the discovery door's own (JOBS_INDEX_SOURCE_ADDED_ACTION). */
export const JOBS_SEED_SOURCE_ACTION = "jobs_seed_source";

export type SeedReconcileResult = {
  inserted: number;
  replaced: number;
  kept: number;
  conflicts: SeededSourceConflict[];
  /** Entries whose company slug has no row: named, never counted as kept. */
  missing: number;
  /** Entries whose write threw: named with the message, never counted as kept. */
  failed: number;
  /** One entry per seed item, in seed order. */
  outcomes: SeedItemOutcome[];
};

export type SeedJobSourcesResult = {
  inserted: number;
  skipped: number;
  missing: number;
  failed: number;
  outcomes: SeedItemOutcome[];
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function recordSeedWrite(
  tx: Parameters<Parameters<SeedJobSourcesDb["transaction"]>[0]>[0],
  item: JobSourceSeed, result: "added" | "replaced", sourceId: number,
): Promise<void> {
  await tx.insert(operationalActivityLogs).values({
    actorUserId: null,
    action: JOBS_SEED_SOURCE_ACTION,
    outcome: "success",
    resourceType: "company_job_source",
    resourceId: String(sourceId),
    metadata: JSON.stringify({ companySlug: item.companySlug, provider: item.provider, boardToken: item.boardToken, result }),
  });
}

/** Reads the seed and inserts a verified source for every company named that has none. One transaction per entry. */
export async function seedJobSourcesIfMissing(
  db: SeedJobSourcesDb,
  seed: readonly JobSourceSeed[] = JOB_SOURCE_SEED
): Promise<SeedJobSourcesResult> {
  const outcomes: SeedItemOutcome[] = [];
  const identity = (item: JobSourceSeed) => ({ companySlug: item.companySlug, provider: item.provider, boardToken: item.boardToken });

  for (const item of seed) {
    try {
      const outcome = await db.transaction(async tx => {
        const [company] = await tx.select({ id: companies.id }).from(companies).where(eq(companies.slug, item.companySlug)).limit(1);
        if (!company) return { result: "company_missing" as const, detail: `no company row with slug ${item.companySlug}` };

        const existing = await tx.select({ id: companyJobSources.id }).from(companyJobSources)
          .where(and(
            eq(companyJobSources.companyId, company.id),
            eq(companyJobSources.provider, item.provider),
            eq(companyJobSources.boardToken, item.boardToken),
          )).limit(1);
        if (existing.length > 0) return { result: "already_present" as const, detail: `source ${existing[0]!.id} already holds this board` };

        const [written] = await tx.insert(companyJobSources).values({
          companyId: company.id,
          provider: item.provider,
          boardToken: item.boardToken,
          evidenceUrl: item.evidenceUrl,
          status: "verified",
          verifiedAt: new Date(item.verifiedAt),
        });
        await recordSeedWrite(tx, item, "added", Number(written?.insertId ?? 0));
        return { result: "added" as const };
      });
      outcomes.push({ ...identity(item), ...outcome });
    } catch (error) {
      outcomes.push({ ...identity(item), result: "failed", detail: messageOf(error) });
      captureServerError(error, { lane: "job-sources-seed", ...identity(item) });
    }
  }

  const count = (result: SeedItemOutcome["result"]) => outcomes.filter(outcome => outcome.result === result).length;
  return {
    inserted: count("added"),
    skipped: outcomes.length - count("added"),
    missing: count("company_missing"),
    failed: count("failed"),
    outcomes,
  };
}

/**
 * The authoritative pass (JOBS-seed-authoritative): for every company the seed names, insert, keep, replace or report,
 * by the rules above. Runs once per process from the public read path, so a deploy repairs a wrong row on the next page
 * view without an admin call. JOBS-seed-loud: every entry now ends in a named outcome, and the reasons a row did not
 * appear - a missing company, a thrown write - are counted and reported rather than folded into `kept`.
 */
export async function reconcileSeededJobSources(
  db: SeedJobSourcesDb,
  seed: readonly JobSourceSeed[] = JOB_SOURCE_SEED
): Promise<SeedReconcileResult> {
  const outcomes: SeedItemOutcome[] = [];
  const conflicts: SeededSourceConflict[] = [];
  const identity = (item: JobSourceSeed) => ({ companySlug: item.companySlug, provider: item.provider, boardToken: item.boardToken });

  for (const item of seed) {
    try {
      const outcome = await db.transaction(async tx => {
        const [company] = await tx.select({ id: companies.id }).from(companies).where(eq(companies.slug, item.companySlug)).limit(1);
        if (!company) return { result: "company_missing" as const, detail: `no company row with slug ${item.companySlug}` };

        const rows = await tx.select({
          id: companyJobSources.id,
          provider: companyJobSources.provider,
          boardToken: companyJobSources.boardToken,
          status: companyJobSources.status,
          lastCount: companyJobSources.lastCount,
          updatedAt: companyJobSources.updatedAt,
        }).from(companyJobSources).where(eq(companyJobSources.companyId, company.id));

        if (rows.some(row => row.provider === item.provider && row.boardToken === item.boardToken)) {
          return { result: "already_present" as const, detail: "the seed's own board is already the row" };
        }

        if (rows.length === 0) {
          const [written] = await tx.insert(companyJobSources).values({
            companyId: company.id,
            provider: item.provider,
            boardToken: item.boardToken,
            evidenceUrl: item.evidenceUrl,
            status: "verified",
            verifiedAt: new Date(item.verifiedAt),
          });
          await recordSeedWrite(tx, item, "added", Number(written?.insertId ?? 0));
          return { result: "added" as const };
        }

        const row = rows[0]!;
        if ((row.lastCount ?? 0) > 0) {
          return { result: "conflict" as const, detail: "live-and-working", kept: row };
        }
        if (row.status === "dead" && row.updatedAt && row.updatedAt.getTime() >= Date.parse(item.verifiedAt)) {
          return { result: "conflict" as const, detail: "dead-marker-newer", kept: row };
        }

        await tx.update(companyJobSources).set({
          provider: item.provider,
          boardToken: item.boardToken,
          evidenceUrl: item.evidenceUrl,
          status: "verified",
          verifiedAt: new Date(item.verifiedAt),
          lastFetchedAt: null,
          lastCount: null,
          etag: null,
          lastFailure: null,
          updatedAt: new Date(),
        }).where(eq(companyJobSources.id, row.id));
        await recordSeedWrite(tx, item, "replaced", row.id);
        return { result: "replaced" as const };
      });

      if (outcome.result === "conflict" && "kept" in outcome && outcome.kept) {
        const kept = outcome.kept;
        conflicts.push({
          companySlug: item.companySlug,
          keptProvider: kept.provider, keptBoardToken: kept.boardToken,
          seededProvider: item.provider, seededBoardToken: item.boardToken,
          reason: outcome.detail === "dead-marker-newer" ? "dead-marker-newer" : "live-and-working",
        });
        outcomes.push({ ...identity(item), result: "conflict", detail: outcome.detail });
        continue;
      }
      outcomes.push({ ...identity(item), result: outcome.result, ...(("detail" in outcome && outcome.detail) ? { detail: outcome.detail } : {}) });
    } catch (error) {
      outcomes.push({ ...identity(item), result: "failed", detail: messageOf(error) });
      captureServerError(error, { lane: "job-sources-seed-reconcile", ...identity(item) });
    }
  }

  const count = (result: SeedItemOutcome["result"]) => outcomes.filter(outcome => outcome.result === result).length;
  return {
    inserted: count("added"),
    replaced: count("replaced"),
    kept: count("already_present"),
    conflicts,
    missing: count("company_missing"),
    failed: count("failed"),
    outcomes,
  };
}
