// REACH-invite-backend (D-450 (5), D-532): the private invitation-arrival store.
//
// One arrival per canonical person (the first invitation completion wins), one coverage marker per invitation
// channel, and the aggregate-only read the strict admin report uses. Recording runs inside the caller's
// invitation-completion transaction so the arrival, its channel coverage and the completion commit together; the
// fail-soft wrapper keeps a telemetry failure from breaking enrollment or an invite claim and reports only a
// closed code. No email, hash, query, token, IP or invitation reference is stored or logged here.
import { sql, type SQL } from "drizzle-orm";
import type { MySqlRawQueryResult } from "drizzle-orm/mysql2";
import { z } from "zod";
import { REACH_TELEMETRY_ENABLED } from "../shared/reach";
import {
  reachInviteArrivalEventSchema, reachInviteChannelSchema, reachInviteUtcDaySchema,
  reachInviteUtcTimestampSchema, type ReachInviteArrivalEvent, type ReachInviteChannel,
} from "../shared/reachInvites";
import { isDuplicateKeyError } from "./dbErrors";
import { reachInviteArrivalEventFor } from "./reachInvites";
import type { ReachDb } from "./reachStore";
import { captureServerError } from "./sentry";
import { resolveCanonicalPersonIdTx } from "./supplyReward";

export type ReachInviteTx = Parameters<Parameters<ReachDb["transaction"]>[0]>[0];
export type ReachInviteWriteTx = Pick<ReachInviteTx, "execute">;
export type ReachInvitePersonTx = Pick<ReachInviteTx, "select" | "insert" | "update">;

export type ReachInviteStoreFailureCode =
  | "reach_invite_store_unavailable" | "reach_invite_store_read_failed"
  | "reach_invite_store_corrupt" | "reach_invite_store_write_failed";

/** A closed failure code: safe to capture, never the driver error, SQL or a value. */
export class ReachInviteStoreError extends Error {
  constructor(readonly code: ReachInviteStoreFailureCode) { super(code); this.name = "ReachInviteStoreError"; }
}

export type ReachInviteRecordFailureCode = "reach_invite_person_unavailable" | "reach_invite_store_write_failed" | "reach_invite_unexpected";
export type ReachInviteRecordOutcome = "recorded" | "replayed" | "skipped";

export type ReachInviteCoverageRow = { channel: ReachInviteChannel; coveredFrom: string | null };
export type ReachInviteCountRow = { channel: ReachInviteChannel; count: number };
export type ReachInviteWeekRows = { coverage: ReachInviteCoverageRow[]; counts: ReachInviteCountRow[] };
export type ReachInviteReadWindow = { weekStart: string; weekEndExclusive: string };

export type ReachInviteStore = {
  /** Reads coverage and distinct canonical-person arrival counts for the half-open UTC week in one snapshot. */
  readWeek(window: ReachInviteReadWindow): Promise<ReachInviteWeekRows>;
};

/** "2026-12-01T12:00:00.000Z" -> "2026-12-01 12:00:00.000", the DATETIME(3) literal, with no driver timezone conversion. */
const sqlTime = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 23)}`;

/** The DATETIME(3) string the driver returns, back to the exact UTC ISO form; anything else is corrupt. */
function isoFromSql(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?$/.exec(value);
  const iso = match ? `${match[1]}T${match[2]}.${(match[3] ?? "").padEnd(3, "0").slice(0, 3)}Z` : "";
  const parsed = reachInviteUtcTimestampSchema.safeParse(iso);
  if (!parsed.success) throw new ReachInviteStoreError("reach_invite_store_corrupt");
  return parsed.data;
}

/** COUNT results arrive as CAST(... AS CHAR): checked before any JS number exists, never clamped. */
function safeCount(value: string): number {
  if (!/^\d{1,16}$/.test(value)) throw new ReachInviteStoreError("reach_invite_store_corrupt");
  const count = Number(value);
  if (!Number.isSafeInteger(count)) throw new ReachInviteStoreError("reach_invite_store_corrupt");
  return count;
}

const coverageRowSchema = z.object({ channel: z.string(), coveredFrom: z.string().nullable() });
const countRowSchema = z.object({ channel: z.string(), count: z.string() });

function rowsOf<T extends z.ZodType>(result: MySqlRawQueryResult, row: T): Array<z.infer<T>> {
  const parsed = z.array(row).safeParse(result[0]);
  if (!parsed.success) throw new ReachInviteStoreError("reach_invite_store_corrupt");
  return parsed.data;
}

function parseCoverageRow(row: z.infer<typeof coverageRowSchema>): ReachInviteCoverageRow {
  const channel = reachInviteChannelSchema.safeParse(row.channel);
  if (!channel.success) throw new ReachInviteStoreError("reach_invite_store_corrupt");
  return { channel: channel.data, coveredFrom: row.coveredFrom === null ? null : isoFromSql(row.coveredFrom) };
}

function parseCountRow(row: z.infer<typeof countRowSchema>): ReachInviteCountRow {
  const channel = reachInviteChannelSchema.safeParse(row.channel);
  if (!channel.success) throw new ReachInviteStoreError("reach_invite_store_corrupt");
  return { channel: channel.data, count: safeCount(row.count) };
}

function uniqueByChannel<T extends { channel: ReachInviteChannel }>(rows: T[]): T[] {
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.channel)) throw new ReachInviteStoreError("reach_invite_store_corrupt");
    seen.add(row.channel);
  }
  return rows;
}

/** InnoDB deadlock (1213) rolled back the whole enclosing transaction; it must propagate, never be swallowed. */
function errnoOf(error: unknown): number | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let level = 0; level < 5 && current && typeof current === "object" && !seen.has(current); level += 1) {
    seen.add(current);
    const typed = current as { errno?: unknown; cause?: unknown };
    if (typeof typed.errno === "number") return typed.errno;
    current = typed.cause;
  }
  return undefined;
}

/**
 * Writes one canonical-person arrival and its channel's coverage start inside the caller's transaction. The
 * coverage marker keeps the earliest start and a duplicate canonical person is a neutral replay: first arrival
 * wins, and the coverage upsert still commits so a second channel is attributable from this completion onward.
 */
export async function recordReachInviteArrivalTx(tx: ReachInviteWriteTx, event: ReachInviteArrivalEvent): Promise<"recorded" | "replayed"> {
  const parsed = reachInviteArrivalEventSchema.safeParse(event);
  if (!parsed.success) throw new ReachInviteStoreError("reach_invite_store_write_failed");
  const value = parsed.data;
  const arrived = sqlTime(value.arrivedAt);
  try {
    await tx.execute(sql`INSERT INTO \`reachInviteChannelCoverage\` (\`channel\`, \`coveredFrom\`)
      VALUES (${value.channel}, ${arrived})
      ON DUPLICATE KEY UPDATE \`coveredFrom\` = COALESCE(\`coveredFrom\`, ${arrived})`);
  } catch (error) {
    if (errnoOf(error) === 1213) throw error;
    throw new ReachInviteStoreError("reach_invite_store_write_failed");
  }
  try {
    await tx.execute(sql`INSERT INTO \`reachInviteArrivals\` (\`canonicalPersonId\`, \`channel\`, \`role\`, \`roleEvidence\`, \`arrivedAt\`)
      VALUES (${value.canonicalPersonId}, ${value.channel}, ${value.role}, ${value.roleEvidence}, ${arrived})`);
    return "recorded";
  } catch (error) {
    if (isDuplicateKeyError(error)) return "replayed";
    if (errnoOf(error) === 1213) throw error;
    throw new ReachInviteStoreError("reach_invite_store_write_failed");
  }
}

export type ReachInviteRecordDeps = {
  enabled?: () => boolean;
  resolveCanonicalPerson?: (tx: ReachInvitePersonTx, joinerUserId: number, now: Date) => Promise<number>;
  record?: (tx: ReachInviteWriteTx, event: ReachInviteArrivalEvent) => Promise<"recorded" | "replayed">;
  capture?: (code: ReachInviteRecordFailureCode) => void;
};

class ReachInviteRecordFailure extends Error {
  constructor(readonly code: ReachInviteRecordFailureCode) { super(code); this.name = "ReachInviteRecordFailure"; }
}

/**
 * Records the arrival of a completing invitation at its canonical person with the application clock at that
 * moment (never a reward, claim or verification date). While REACH_TELEMETRY_ENABLED is false nothing is read or
 * written. The recording runs in a savepoint so an ordinary telemetry failure rolls back only itself, reports a
 * closed code and never breaks the enclosing invitation completion; a deadlock or connection failure propagates so
 * the enclosing transaction fails and retries truthfully instead of reporting a completion that rolled back.
 */
export async function recordReachInviteArrivalSafely(
  tx: ReachInviteTx,
  input: { joinerUserId: number; channel: ReachInviteChannel; now: Date },
  deps: ReachInviteRecordDeps = {},
): Promise<ReachInviteRecordOutcome> {
  const enabled = deps.enabled ?? (() => REACH_TELEMETRY_ENABLED);
  if (!enabled()) return "skipped";
  const capture = deps.capture ?? ((code: ReachInviteRecordFailureCode) => captureServerError(new Error(code), { area: "reach_invite_recording", code }));
  try {
    return await tx.transaction(async nested => {
      let canonicalPersonId: number;
      try {
        const resolve = deps.resolveCanonicalPerson ?? ((personTx: ReachInvitePersonTx, userId: number, now: Date) => resolveCanonicalPersonIdTx(personTx, userId, now));
        canonicalPersonId = await resolve(nested, input.joinerUserId, input.now);
        if (!Number.isInteger(canonicalPersonId) || canonicalPersonId <= 0) throw new Error("reach_invite_person_invalid");
      } catch (error) {
        if (errnoOf(error) === 1213) throw error;
        throw new ReachInviteRecordFailure("reach_invite_person_unavailable");
      }
      let event: ReachInviteArrivalEvent;
      try {
        event = reachInviteArrivalEventFor({ canonicalPersonId, channel: reachInviteChannelSchema.parse(input.channel), now: input.now });
      } catch {
        throw new ReachInviteRecordFailure("reach_invite_unexpected");
      }
      try {
        return await (deps.record ?? recordReachInviteArrivalTx)(nested, event);
      } catch (error) {
        if (errnoOf(error) === 1213) throw error;
        throw new ReachInviteRecordFailure(error instanceof ReachInviteStoreError && error.code === "reach_invite_store_write_failed"
          ? "reach_invite_store_write_failed" : "reach_invite_unexpected");
      }
    });
  } catch (error) {
    if (error instanceof ReachInviteRecordFailure) {
      capture(error.code);
      return "skipped";
    }
    throw error;
  }
}

export function createReachInviteStore(db: ReachDb): ReachInviteStore {
  return {
    async readWeek(window) {
      const startIso = `${window.weekStart}T00:00:00.000Z`;
      const day = reachInviteUtcDaySchema.safeParse(window.weekStart);
      const end = reachInviteUtcTimestampSchema.safeParse(window.weekEndExclusive);
      if (!day.success || !end.success || Date.parse(end.data) < Date.parse(startIso)) {
        throw new ReachInviteStoreError("reach_invite_store_read_failed");
      }
      const startSql = sqlTime(startIso);
      const endSql = sqlTime(end.data);
      try {
        return await db.transaction(async tx => {
          const coverage = rowsOf(await tx.execute(sql`SELECT \`channel\`, CAST(\`coveredFrom\` AS CHAR) AS \`coveredFrom\`
            FROM \`reachInviteChannelCoverage\` ORDER BY \`channel\``), coverageRowSchema);
          const counts = rowsOf(await tx.execute(sql`SELECT \`channel\`, CAST(COUNT(*) AS CHAR) AS \`count\`
            FROM \`reachInviteArrivals\` WHERE \`arrivedAt\` >= ${startSql} AND \`arrivedAt\` < ${endSql}
            GROUP BY \`channel\` ORDER BY \`channel\``), countRowSchema);
          return {
            coverage: uniqueByChannel(coverage.map(parseCoverageRow)),
            counts: uniqueByChannel(counts.map(parseCountRow)),
          };
        }, { isolationLevel: "repeatable read", withConsistentSnapshot: true });
      } catch (error) {
        if (error instanceof ReachInviteStoreError) throw error;
        throw new ReachInviteStoreError("reach_invite_store_read_failed");
      }
    },
  };
}

/** The production store, or undefined when no database is configured (never an in-memory stand-in). */
export async function defaultReachInviteStore(): Promise<ReachInviteStore | undefined> {
  const { getDb } = await import("./db");
  const db = await getDb();
  return db ? createReachInviteStore(db) : undefined;
}
