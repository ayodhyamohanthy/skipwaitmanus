// Durable public evidence only. Callers still re-prove source ownership/liveness
// and current directory visibility; a cache hit is NEVER publication authority.
import { eq, getTableColumns, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { companySeoSnapshots as table } from "../drizzle/schema";
import { normalizeCompanySeoDomain } from "../shared/companySeo";
import { parseCompanySeoSnapshot, serializeCompanySeoSnapshot,
  type CompanySeoSnapshotInput, type CompanySeoSnapshotPayload } from "./companySeoSnapshot";
import type { getDb } from "./db";

const MAX = BigInt("18446744073709551615");
const tokenSchema = z.string().regex(/^(0|[1-9][0-9]{0,19})$/).refine(value => BigInt(value) <= MAX);
const domainSchema = z.string().refine(value => normalizeCompanySeoDomain(value) === value);
const timeSchema = z.number().int().min(Date.parse("1000-01-01T00:00:00.000Z")).max(Date.parse("9999-12-31T23:59:59.999Z"));
const companyIdSchema = z.number().int().positive().max(2147483647).nullable();
const metadataSchema = z.strictObject({ domain: domainSchema, generation: tokenSchema.refine(value => value !== "0"), companyId: companyIdSchema, nowMs: timeSchema });
type Model = typeof table.$inferSelect;
/** SQL selection overrides BOTH BIGINT fields with CAST AS CHAR before mysql2
 * can round them. Broaden payload at the read boundary to require validation. */
export type CompanySeoStoreRow = Omit<Model, "refreshGeneration" | "generation" | "payload"> & {
  refreshGeneration: string; generation: string | null; payload: object | string | null;
};
type PublicationWrite = {
  companyId: number | null; schemaVersion: 1; generation: bigint; payload: CompanySeoSnapshotPayload; digest: string;
  checkedAt: Date; expiresAt: Date; generatedAt: Date; contentLastmod: Date | null; updatedAt: Date;
};
/**
 * JOBS-refused-snapshot (owner, 28 Dec 2026): a copy a refusal has overtaken keeps no publication at all. The row goes
 * back to the shape it had before anything was gathered, so no reader, feed or later publisher can pick up the rows the
 * refusal exists to stop - the withdrawal is the row losing its copy, not the copy being annotated.
 */
type WithdrawalWrite = {
  companyId: null; generation: null; payload: null; digest: null; checkedAt: null; expiresAt: null; generatedAt: null;
  contentLastmod: null; refreshGeneration: bigint; updatedAt: Date;
};
type RowWrite = { refreshGeneration: bigint; updatedAt: Date } | PublicationWrite | WithdrawalWrite;
export interface CompanySeoRowAdapter {
  /** createAt != null inserts an all-publication-null row if absent. The row
   * lock, callback writes and commit/rollback MUST be one database transaction. */
  withLockedRow<T>(domain: string, createAt: Date | null,
    action: (row: CompanySeoStoreRow | undefined, write: (update: RowWrite) => Promise<void>) => Promise<T>): Promise<T>;
  read(domain: string): Promise<CompanySeoStoreRow | undefined>;
  scan(afterDomain: string | null, limit: number): Promise<CompanySeoStoreRow[]>;
  scanRefreshDue?(before: Date, limit: number): Promise<CompanySeoStoreRow[]>;
}
export interface CompanySeoStoredSnapshot {
  domain: string; companyId: number | null; generation: string; refreshGeneration: string;
  payload: CompanySeoSnapshotPayload; contentLastmod: string | null;
}
/**
 * COMPANY-seo-stale-copy (owner, 27 Dec 2026): an expired row still carries its snapshot. It used to be dropped here,
 * which left the caller unable to tell "we have never seen this company" from "we described it an hour ago", so the
 * second case went on to the source and answered 503 for a page we held. The caller decides what to do with it.
 */
export type CompanySeoRead = { status: "missing" | "corrupt" } | { status: "expired"; snapshot: CompanySeoStoredSnapshot }
  | { status: "reserved"; refreshGeneration: string } | { status: "current"; snapshot: CompanySeoStoredSnapshot };
export interface CompanySeoStore {
  reserveRefresh(domain: string, nowMs: number): Promise<string>;
  readByDomain(domain: string, nowMs: number): Promise<CompanySeoRead>;
  upsertSuccessful(input: { domain: string; generation: string; companyId: number | null; payload: CompanySeoSnapshotInput; nowMs: number }): Promise<"published" | "replay" | "stale" | "conflict">;
  /**
   * JOBS-refused-snapshot (owner, 28 Dec 2026): remove a stored copy a refusal has overtaken. The payload, its digest and
   * the whole publication clock are cleared and the refresh generation advances, so a publish already in flight cannot
   * put the rows back. What is left is the shell of a row that has gathered nothing, which is the truth: we hold no
   * publishable evidence for this company. The payload format stays healthy-evidence-only - an unavailable document is
   * derived on every read from the refusal itself, never stored. "absent" means there was no copy to withdraw.
   */
  withdraw(domain: string, nowMs: number): Promise<"withdrawn" | "absent">;
  listCurrent(afterDomain: string | null, limit: number, nowMs: number): Promise<{ snapshots: CompanySeoStoredSnapshot[]; nextCursor: string | null }>;
  /** One query for a whole current set up to maxRows; null means the caller pages with listCurrent. */
  listCurrentBatch?(maxRows: number, nowMs: number): Promise<CompanySeoStoredSnapshot[] | null>;
  listRefreshDue(limit: number, nowMs: number): Promise<string[]>;
}
export class CompanySeoStoreUnavailableError extends Error {
  constructor() { super("Company SEO storage unavailable"); this.name = "CompanySeoStoreUnavailableError"; }
}
class InvalidArguments extends Error {
  constructor() { super("Invalid company SEO store arguments"); }
}
function validate(domain: string, nowMs: number): void {
  if (!domainSchema.safeParse(domain).success || !timeSchema.safeParse(nowMs).success) throw new InvalidArguments();
}
async function available<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch (error) { if (error instanceof InvalidArguments) throw error; throw new CompanySeoStoreUnavailableError(); }
}
function time(value: Date | null): number {
  if (!(value instanceof Date) || !timeSchema.safeParse(value.getTime()).success) throw new CompanySeoStoreUnavailableError();
  return value.getTime();
}
type Inspection = { status: "corrupt" } | { status: "reserved"; refreshGeneration: string }
  | { status: "verified"; snapshot: CompanySeoStoredSnapshot; expired: boolean };
function inspect(row: CompanySeoStoreRow, domain: string, nowMs: number): Inspection {
  try {
    if (row.domain !== domain || !domainSchema.safeParse(row.domain).success || row.schemaVersion !== 1
      || !companyIdSchema.safeParse(row.companyId).success || !tokenSchema.safeParse(row.refreshGeneration).success
      || time(row.updatedAt) > nowMs) return { status: "corrupt" };
    const fields = [row.generation, row.payload, row.digest, row.checkedAt, row.expiresAt, row.generatedAt, row.contentLastmod];
    if (fields.every(value => value === null)) return row.companyId === null
      ? { status: "reserved", refreshGeneration: row.refreshGeneration } : { status: "corrupt" };
    if (row.generation === null || !tokenSchema.safeParse(row.generation).success || BigInt(row.generation) === BigInt(0)
      || BigInt(row.generation) > BigInt(row.refreshGeneration) || row.payload === null) return { status: "corrupt" };
    const generated = time(row.generatedAt), expires = time(row.expiresAt), checked = time(row.checkedAt);
    if (generated > time(row.updatedAt) || (row.contentLastmod !== null && time(row.contentLastmod) > generated)) return { status: "corrupt" };
    // Historical validation distinguishes expired intact evidence from corruption.
    const payload = parseCompanySeoSnapshot(row.payload, generated);
    if (payload.identity.domain !== domain || payload.digest !== row.digest || Date.parse(payload.generatedAt) !== generated
      || Date.parse(payload.checkedAt) !== checked || Date.parse(payload.validUntil) !== expires) return { status: "corrupt" };
    // The historical parse above already proves every clock-independent invariant; for a row
    // still current (expires > nowMs) the remaining clock checks follow from generated <= nowMs
    // (updatedAt <= nowMs, generated <= updatedAt) and expires <= checked/source + MAX_AGE.
    return { status: "verified", expired: expires <= nowMs, snapshot: {
      domain, companyId: row.companyId, generation: row.generation, refreshGeneration: row.refreshGeneration,
      payload, contentLastmod: row.contentLastmod === null ? null : row.contentLastmod.toISOString(),
    } };
  } catch { return { status: "corrupt" }; }
}

/** Actual production state machine; the injected adapter owns durability, not
 * business decisions. Every callback is fenced by its domain's database lock. */
export function createCompanySeoStore(adapter: CompanySeoRowAdapter): CompanySeoStore {
  return {
    async reserveRefresh(domain, nowMs) {
      validate(domain, nowMs);
      return available(() => adapter.withLockedRow(domain, new Date(nowMs), async (row, write) => {
        if (!row || inspect(row, domain, nowMs).status === "corrupt") throw new CompanySeoStoreUnavailableError();
        const previous = BigInt(row.refreshGeneration);
        if (previous === MAX) throw new CompanySeoStoreUnavailableError();
        const generation = previous + BigInt(1);
        await write({ refreshGeneration: generation, updatedAt: new Date(nowMs) });
        return generation.toString();
      }));
    },
    async readByDomain(domain, nowMs) {
      validate(domain, nowMs);
      return available(async () => {
        const row = await adapter.read(domain);
        if (!row) return { status: "missing" };
        const result = inspect(row, domain, nowMs);
        return result.status === "verified" ? result.expired ? { status: "expired", snapshot: result.snapshot }
          : { status: "current", snapshot: result.snapshot } : result;
      });
    },
    async upsertSuccessful(input) {
      let serialized: ReturnType<typeof serializeCompanySeoSnapshot>;
      try {
        const { payload, ...metadata } = input;
        if (!metadataSchema.safeParse(metadata).success) throw new InvalidArguments();
        serialized = serializeCompanySeoSnapshot(payload, input.nowMs);
        const evidence = serialized.payload;
        if (evidence.identity.domain !== input.domain || !timeSchema.safeParse(Date.parse(evidence.generatedAt)).success
          || !timeSchema.safeParse(Date.parse(evidence.checkedAt)).success || !timeSchema.safeParse(Date.parse(evidence.validUntil)).success) throw new InvalidArguments();
      } catch { throw new InvalidArguments(); }
      const { domain, generation, companyId, nowMs } = input, { payload, digest } = serialized;
      return available(() => adapter.withLockedRow(domain, null, async (row, write) => {
        if (!row) return "stale";
        const result = inspect(row, domain, nowMs);
        if (result.status === "corrupt") throw new CompanySeoStoreUnavailableError();
        if (generation !== row.refreshGeneration) return "stale";
        if (result.status === "verified" && generation === result.snapshot.generation)
          return digest === result.snapshot.payload.digest ? "replay" : "conflict";
        if (Date.parse(payload.generatedAt) < time(row.updatedAt)) throw new InvalidArguments();
        const same = result.status === "verified" && result.snapshot.payload.digest === digest;
        const lastmod = same ? result.snapshot.contentLastmod : payload.generatedAt;
        await write({ companyId, schemaVersion: 1, generation: BigInt(generation), payload, digest,
          checkedAt: new Date(payload.checkedAt), expiresAt: new Date(payload.validUntil), generatedAt: new Date(payload.generatedAt),
          contentLastmod: lastmod === null ? null : new Date(lastmod), updatedAt: new Date(nowMs) });
        return "published";
      }));
    },
    async withdraw(domain, nowMs) {
      validate(domain, nowMs);
      return available(() => adapter.withLockedRow(domain, null, async (row, write) => {
        if (!row) return "absent";
        const result = inspect(row, domain, nowMs);
        if (result.status === "corrupt") throw new CompanySeoStoreUnavailableError();
        // Already a shell: nothing is published, so there is nothing to withdraw. Idempotent by design.
        if (row.generation === null) return "absent";
        const previous = BigInt(row.refreshGeneration);
        await write({ companyId: null, generation: null, payload: null, digest: null, checkedAt: null, expiresAt: null,
          generatedAt: null, contentLastmod: null, refreshGeneration: previous === MAX ? previous : previous + BigInt(1),
          updatedAt: new Date(nowMs) });
        return "withdrawn";
      }));
    },
    async listRefreshDue(limit, nowMs) {
      if (!timeSchema.safeParse(nowMs).success || !z.number().int().min(1).max(25).safeParse(limit).success) throw new InvalidArguments();
      return available(async () => {
        if (!adapter.scanRefreshDue) throw new CompanySeoStoreUnavailableError();
        const cutoff = nowMs - 50 * 60_000, rows = await adapter.scanRefreshDue(new Date(cutoff), limit);
        if (rows.length > limit) throw new CompanySeoStoreUnavailableError();
        const domains = new Set<string>();
        for (const row of rows) {
          const result = inspect(row, row.domain, nowMs);
          if (result.status !== "corrupt" && time(row.updatedAt) <= cutoff) domains.add(row.domain);
        }
        return Array.from(domains);
      });
    },
    async listCurrent(afterDomain, limit, nowMs) {
      if ((afterDomain !== null && !domainSchema.safeParse(afterDomain).success) || !timeSchema.safeParse(nowMs).success
        || !z.number().int().min(1).max(100).safeParse(limit).success) throw new InvalidArguments();
      return available(async () => {
        const rows = await adapter.scan(afterDomain, limit), snapshots: CompanySeoStoredSnapshot[] = [];
        if (rows.length > limit) throw new CompanySeoStoreUnavailableError();
        let cursor = afterDomain;
        for (const row of rows) {
          if (!domainSchema.safeParse(row.domain).success || (cursor !== null && row.domain <= cursor)) throw new CompanySeoStoreUnavailableError();
          cursor = row.domain;
          const result = inspect(row, row.domain, nowMs);
          if (result.status === "verified" && !result.expired) snapshots.push(result.snapshot);
        }
        return { snapshots, nextCursor: rows.length === limit ? cursor : null };
      });
    },
    async listCurrentBatch(maxRows, nowMs) {
      if (!timeSchema.safeParse(nowMs).success || !z.number().int().min(1).max(1000).safeParse(maxRows).success) throw new InvalidArguments();
      return available(async () => {
        const rows = await adapter.scan(null, maxRows + 1);
        if (rows.length > maxRows) return null;
        const snapshots: CompanySeoStoredSnapshot[] = [];
        let cursor: string | null = null;
        for (const row of rows) {
          if (!domainSchema.safeParse(row.domain).success || (cursor !== null && row.domain <= cursor)) throw new CompanySeoStoreUnavailableError();
          cursor = row.domain;
          const result = inspect(row, row.domain, nowMs);
          if (result.status === "verified" && !result.expired) snapshots.push(result.snapshot);
        }
        return snapshots;
      });
    },
  };
}

// Never select raw BIGINT columns: mysql2's default big-number handling is not
// exact above 2^53. CAST happens in SQL, before any driver decoding or mapping.
const selection = { ...getTableColumns(table), refreshGeneration: sql<string>`CAST(${table.refreshGeneration} AS CHAR)`,
  generation: sql<string | null>`CAST(${table.generation} AS CHAR)` };
/** Uses the existing factory's inferred database type, with no alternate pool,
 * package, process counter, fallback state or business-table write. */
export function createMysqlCompanySeoStore(getDatabase: typeof getDb): CompanySeoStore {
  const database = async () => {
    const db = await getDatabase();
    if (!db) throw new CompanySeoStoreUnavailableError();
    return db;
  };
  return createCompanySeoStore({
    async withLockedRow(domain, createAt, action) {
      const db = await database();
      return db.transaction(async tx => {
        if (createAt !== null) await tx.insert(table).values({ domain, updatedAt: createAt })
          .onDuplicateKeyUpdate({ set: { domain: sql`${table.domain}` } });
        const [row] = await tx.select(selection).from(table).where(eq(table.domain, domain)).limit(1).for("update");
        return action(row, async update => { await tx.update(table).set(update).where(eq(table.domain, domain)); });
      });
    },
    async read(domain) {
      return (await (await database()).select(selection).from(table).where(eq(table.domain, domain)).limit(1))[0];
    },
    async scanRefreshDue(before, limit) {
      return (await database()).select(selection).from(table).where(lte(table.updatedAt, before))
        .orderBy(sql`${table.updatedAt} ASC`, sql`${table.domain} COLLATE ascii_bin ASC`).limit(limit);
    },
    async scan(afterDomain, limit) {
      return (await database()).select(selection).from(table)
        .where(afterDomain === null ? undefined : sql`${table.domain} COLLATE ascii_bin > ${afterDomain}`)
        .orderBy(sql`${table.domain} COLLATE ascii_bin ASC`).limit(limit);
    },
  });
}
