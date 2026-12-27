// Seed loader for company job sources (SEARCH-job-sources / D-394).
// Reads JOB_SOURCE_SEED and inserts verified sources into companyJobSources
// for matching companies that do not already have a registered source.
// Free public endpoints only (D-031, D-170, D-175, D-394).

import { and, eq } from "drizzle-orm";
import { companies, companyJobSources } from "../../drizzle/schema";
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

export type SeedReconcileResult = {
  inserted: number;
  replaced: number;
  kept: number;
  conflicts: SeededSourceConflict[];
};

export async function seedJobSourcesIfMissing(
  db: SeedJobSourcesDb,
  seed: readonly JobSourceSeed[] = JOB_SOURCE_SEED
): Promise<{ inserted: number; skipped: number }> {
  let inserted = 0;
  let skipped = 0;

  for (const item of seed) {
    try {
      const matchingCompanies = await db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.slug, item.companySlug))
        .limit(1);

      const company = matchingCompanies[0];
      if (!company) {
        skipped += 1;
        continue;
      }

      const existing = await db
        .select({ id: companyJobSources.id })
        .from(companyJobSources)
        .where(
          and(
            eq(companyJobSources.companyId, company.id),
            eq(companyJobSources.provider, item.provider),
            eq(companyJobSources.boardToken, item.boardToken)
          )
        )
        .limit(1);

      if (existing.length > 0) {
        skipped += 1;
        continue;
      }

      await db.insert(companyJobSources).values({
        companyId: company.id,
        provider: item.provider,
        boardToken: item.boardToken,
        evidenceUrl: item.evidenceUrl,
        status: "verified",
        verifiedAt: new Date(item.verifiedAt),
      });
      inserted += 1;
    } catch (error) {
      skipped += 1;
      captureServerError(error, {
        lane: "job-sources-seed",
        companySlug: item.companySlug,
        provider: item.provider,
        boardToken: item.boardToken,
      });
    }
  }

  return { inserted, skipped };
}
/**
 * The authoritative pass (JOBS-seed-authoritative): for every company the seed names, insert, keep, replace or report,
 * by the rules above. Runs once per process from the public read path, so a deploy repairs a wrong row on the next page
 * view without an admin call.
 */
export async function reconcileSeededJobSources(
  db: SeedJobSourcesDb,
  seed: readonly JobSourceSeed[] = JOB_SOURCE_SEED
): Promise<SeedReconcileResult> {
  const result: SeedReconcileResult = { inserted: 0, replaced: 0, kept: 0, conflicts: [] };

  for (const item of seed) {
    try {
      const matchingCompanies = await db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.slug, item.companySlug))
        .limit(1);
      const company = matchingCompanies[0];
      if (!company) {
        result.kept += 1;
        continue;
      }

      const rows = await db
        .select({
          id: companyJobSources.id,
          provider: companyJobSources.provider,
          boardToken: companyJobSources.boardToken,
          status: companyJobSources.status,
          lastCount: companyJobSources.lastCount,
          updatedAt: companyJobSources.updatedAt,
        })
        .from(companyJobSources)
        .where(eq(companyJobSources.companyId, company.id));

      const matches = rows.some(row => row.provider === item.provider && row.boardToken === item.boardToken);
      if (matches) {
        result.kept += 1;
        continue;
      }

      if (rows.length === 0) {
        await db.insert(companyJobSources).values({
          companyId: company.id,
          provider: item.provider,
          boardToken: item.boardToken,
          evidenceUrl: item.evidenceUrl,
          status: "verified",
          verifiedAt: new Date(item.verifiedAt),
        });
        result.inserted += 1;
        continue;
      }

      const row = rows[0];
      if ((row.lastCount ?? 0) > 0) {
        result.conflicts.push({
          companySlug: item.companySlug,
          keptProvider: row.provider,
          keptBoardToken: row.boardToken,
          seededProvider: item.provider,
          seededBoardToken: item.boardToken,
          reason: "live-and-working",
        });
        result.kept += 1;
        continue;
      }
      if (row.status === "dead" && row.updatedAt && row.updatedAt.getTime() >= Date.parse(item.verifiedAt)) {
        result.conflicts.push({
          companySlug: item.companySlug,
          keptProvider: row.provider,
          keptBoardToken: row.boardToken,
          seededProvider: item.provider,
          seededBoardToken: item.boardToken,
          reason: "dead-marker-newer",
        });
        result.kept += 1;
        continue;
      }

      await db
        .update(companyJobSources)
        .set({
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
        })
        .where(eq(companyJobSources.id, row.id));
      result.replaced += 1;
    } catch (error) {
      result.kept += 1;
      captureServerError(error, {
        lane: "job-sources-seed-reconcile",
        companySlug: item.companySlug,
        provider: item.provider,
        boardToken: item.boardToken,
      });
    }
  }

  return result;
}

