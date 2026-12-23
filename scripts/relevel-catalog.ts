/**
 * One-off, reviewed re-level of open catalogJobs after the job-level classifier
 * changes (FIRSTVISIT-job-levels). Dry-run by default: computes every open row's
 * level with `catalogJobLevel`, the same function the catalog sync
 * (server/jobSources/sync.ts) uses, and prints the before/after level
 * distribution while changing nothing. Re-runs are no-ops once levels match.
 *
 * A full board read writes a changed level through the sync, but an unchanged
 * board answers 304 and skips job writes, so stored rows keep the old level
 * until their board changes. This script recomputes the shared classifier over
 * the stored title, snippet and applyUrl in place. It changes only
 * catalogJobs.level and updatedAt; askCosts and referralRequests are never
 * touched, so a request's quoted level stays the charged level (PR #2383).
 *
 * Usage (against the target database):
 *   DATABASE_URL='mysql://...' pnpm tsx scripts/relevel-catalog.ts            # dry run
 *   DATABASE_URL='mysql://...' pnpm tsx scripts/relevel-catalog.ts --apply    # write
 *   Options: --batch <1-2000> (default 500), --max <rows> (default 1000000)
 */
import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { catalogJobs } from "../drizzle/schema";
import { catalogJobLevel, type JobLevel } from "../shared/jobLevel";

export type RelevelRow = { id: number; title: string; snippet: string; applyUrl: string; level: number };
export type RelevelChange = RelevelRow & { nextLevel: JobLevel };
export type LevelDistribution = Record<string, number>;
export type RelevelBatchPlan = {
  changes: RelevelChange[];
  before: LevelDistribution;
  after: LevelDistribution;
  transitions: Record<string, number>;
};
export type RelevelReport = {
  mode: "dry-run" | "apply";
  examined: number;
  changed: number;
  updated: number;
  before: LevelDistribution;
  after: LevelDistribution;
  transitions: Record<string, number>;
  samples: Array<{ id: number; title: string; from: number; to: number }>;
};
export type RelevelStore = {
  selectBatch: (afterId: number, limit: number) => Promise<RelevelRow[]>;
  /** Writes the changed rows; returns how many actually changed (guarded by the old level). */
  updateLevels: (changes: readonly RelevelChange[], now: Date) => Promise<number>;
};
export type RelevelOptions = { apply: boolean; batchSize?: number; maxRows?: number; now?: Date };

const LEVELS: readonly JobLevel[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const RELEVEL_WRITE_CHUNK = 500;

export function emptyDistribution(): LevelDistribution {
  return Object.fromEntries(LEVELS.map(level => [String(level), 0]));
}

/** What one batch of stored catalog rows would change. No I/O. */
export function planCatalogLevels(rows: readonly RelevelRow[]): RelevelBatchPlan {
  const before = emptyDistribution();
  const after = emptyDistribution();
  const changes: RelevelChange[] = [];
  const transitions: Record<string, number> = {};
  for (const row of rows) {
    const nextLevel = catalogJobLevel(row);
    before[String(row.level)] = (before[String(row.level)] ?? 0) + 1;
    after[String(nextLevel)] = (after[String(nextLevel)] ?? 0) + 1;
    if (nextLevel !== row.level) {
      changes.push({ ...row, nextLevel });
      const key = `${row.level}->${nextLevel}`;
      transitions[key] = (transitions[key] ?? 0) + 1;
    }
  }
  return { changes, before, after, transitions };
}

export async function runCatalogRelevel(store: RelevelStore, options: RelevelOptions): Promise<RelevelReport> {
  const batchSize = Math.min(Math.max(Math.trunc(options.batchSize ?? 500), 1), 2000);
  const maxRows = Math.max(Math.trunc(options.maxRows ?? 1_000_000), 0);
  const now = options.now ?? new Date();
  const report: RelevelReport = {
    mode: options.apply ? "apply" : "dry-run",
    examined: 0,
    changed: 0,
    updated: 0,
    before: emptyDistribution(),
    after: emptyDistribution(),
    transitions: {},
    samples: [],
  };
  let afterId = 0;
  while (report.examined < maxRows) {
    const rows = await store.selectBatch(afterId, Math.min(batchSize, maxRows - report.examined));
    if (rows.length === 0) break;
    const plan = planCatalogLevels(rows);
    report.examined += rows.length;
    afterId = Math.max(...rows.map(row => row.id));
    for (const level of LEVELS) {
      const key = String(level);
      report.before[key] += plan.before[key] ?? 0;
      report.after[key] += plan.after[key] ?? 0;
    }
    for (const [key, count] of Object.entries(plan.transitions)) report.transitions[key] = (report.transitions[key] ?? 0) + count;
    report.changed += plan.changes.length;
    for (const change of plan.changes) {
      if (report.samples.length >= 20) break;
      report.samples.push({ id: change.id, title: change.title, from: change.level, to: change.nextLevel });
    }
    if (options.apply && plan.changes.length > 0) report.updated += await store.updateLevels(plan.changes, now);
  }
  return report;
}

export function parseRelevelArgs(argv: readonly string[]): { apply: boolean; batchSize: number; maxRows: number } {
  const options = { apply: false, batchSize: 500, maxRows: 1_000_000 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") { options.apply = true; continue; }
    if (arg === "--batch" || arg === "--max") {
      const value = Number(argv[i + 1]);
      if (!Number.isInteger(value) || value < 1) throw new Error(`${arg} needs a positive whole number`);
      if (arg === "--batch") options.batchSize = Math.min(value, 2000);
      else options.maxRows = value;
      i += 1;
      continue;
    }
    throw new Error(`Unknown option ${arg}. Use --apply, --batch <n>, --max <n>.`);
  }
  return options;
}

type RelevelDb = MySql2Database<Record<string, unknown>>;

/** Open catalog rows after `afterId`, oldest first. */
export function selectRelevelBatch(db: RelevelDb, afterId: number, limit: number) {
  return db.select({
    id: catalogJobs.id, title: catalogJobs.title, snippet: catalogJobs.snippet, applyUrl: catalogJobs.applyUrl, level: catalogJobs.level,
  }).from(catalogJobs).where(and(isNull(catalogJobs.closedAt), gt(catalogJobs.id, afterId)))
    .orderBy(asc(catalogJobs.id)).limit(limit);
}

/**
 * Guards each write on the old level and an open row, so a concurrent sync
 * publication is never overwritten with a level computed from a stale row.
 */
export function updateRelevelGroup(db: RelevelDb, ids: readonly number[], from: number, to: number, now: Date) {
  return db.update(catalogJobs).set({ level: to, updatedAt: now })
    .where(and(inArray(catalogJobs.id, [...ids]), eq(catalogJobs.level, from), isNull(catalogJobs.closedAt)));
}

export function drizzleRelevelStore(db: RelevelDb): RelevelStore {
  return {
    selectBatch: (afterId, limit) => selectRelevelBatch(db, afterId, limit),
    updateLevels: async (changes, now) => {
      const groups = new Map<string, { from: number; to: number; ids: number[] }>();
      for (const change of changes) {
        const key = `${change.level}->${change.nextLevel}`;
        const group = groups.get(key) ?? { from: change.level, to: change.nextLevel, ids: [] };
        group.ids.push(change.id);
        groups.set(key, group);
      }
      let updated = 0;
      for (const group of Array.from(groups.values())) {
        for (let start = 0; start < group.ids.length; start += RELEVEL_WRITE_CHUNK) {
          const ids = group.ids.slice(start, start + RELEVEL_WRITE_CHUNK);
          const result = await updateRelevelGroup(db, ids, group.from, group.to, now);
          updated += Number(result[0]?.affectedRows ?? 0);
        }
      }
      return updated;
    },
  };
}

async function main() {
  const options = parseRelevelArgs(process.argv.slice(2));
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const { getDb } = await import("../server/db");
  const db = await getDb();
  if (!db) throw new Error("Could not connect to the database");
  const report = await runCatalogRelevel(drizzleRelevelStore(db), options);
  console.log(JSON.stringify(report, null, 2));
  if (report.mode === "dry-run") console.log("Dry run: nothing was written. Re-run with --apply to write.");
  process.exit(0);
}

if (process.argv[1]?.endsWith("relevel-catalog.ts")) {
  main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
}
