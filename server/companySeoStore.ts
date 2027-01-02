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
type RowWrite = { refreshGeneration: bigint; updatedAt: Date } | PublicationWrite;
export interface CompanySeoRowAdapter {
  /** createAt != null inserts an all-publication-null row if absent. The row
   * lock, callback writes and commit/rollback MUST be one database transaction. */
  withLockedRow<T>(domain: string, createAt: Date | null,
    action: (row: CompanySeoStoreRow | undefined, write: (update: RowWrite) => Promise<void>) => Promise<T>): Promise<T>;
  read(domain: string): Promise<CompanySeoStoreRow | undefined>;
  scan(afterDomain: string | null, limit: number): Promise<CompanySeoStoreRow[]>;
  scanRefreshDue?(before: Date, limit: number): Promise<CompanySeoStoreRow[]>;
  /**
   * JOBS-seo-refresh-demand (owner, 29 Dec 2026): the same scan, with a wider limit, for a caller that ranks the
   * candidates itself. The refresher reads a window and spends its batch on the demanded pages inside it.
   */
  scanRefreshCandidates?(before: Date, limit: number): Promise<CompanySeoStoreRow[]>;
  /**
   * COMPANY-seo-expired-named (#7913): lapsed publications (expiresAt <= now), earliest expiry first, for a caller
   * that retries them ahead of due work. Bounded by the caller so the read never becomes a table scan.
   */
  scanRefreshExpired?(now: Date, limit: number): Promise<CompanySeoStoreRow[]>;
  /**
   * COMPANY-seo-expiring-soon: publications whose expiry is at or before the bound, earliest expiry
   * first. The bound is a horizon - now plus the refresher's lead - so a copy is renewed while it is still current.
   * Bounded by the caller so the read never becomes a table scan.
   */
  scanRefreshExpiring?(before: Date, limit: number): Promise<CompanySeoStoreRow[]>;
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
  listCurrent(afterDomain: string | null, limit: number, nowMs: number): Promise<{ snapshots: CompanySeoStoredSnapshot[]; nextCursor: string | null }>;
  /** One query for a whole current set up to maxRows; null means the caller pages with listCurrent. */
  listCurrentBatch?(maxRows: number, nowMs: number): Promise<CompanySeoStoredSnapshot[] | null>;
  listRefreshDue(limit: number, nowMs: number): Promise<string[]>;
  /** JOBS-seo-refresh-demand (owner, 29 Dec 2026): a wider window of the same rows, for a caller that ranks them. */
  listRefreshCandidates?(limit: number, nowMs: number): Promise<string[]>;
  /** COMPANY-seo-expired-named (#7913): lapsed publications (expiresAt <= nowMs), earliest expiry first, bounded. */
  listRefreshExpired?(limit: number, nowMs: number): Promise<string[]>;
  /**
   * COMPANY-seo-expiring-soon: publications expiring at or before nowMs + horizonMs, soonest expiry
   * first, with the expiry attached so the caller ranks by it. Includes already-lapsed rows, which come first.
   */
  listRefreshExpiring?(limit: number, nowMs: number, horizonMs: number): Promise<CompanySeoRefreshExpiring[]>;
}
export interface CompanySeoRefreshExpiring { domain: string; expiresAtMs: number }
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
    async listRefreshDue(limit, nowMs) {
      if (!timeSchema.safeParse(nowMs).success || !z.number().int().min(1).max(COMPANY_SEO_REFRESH_DUE_MAX).safeParse(limit).success) throw new InvalidArguments();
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
    /**
     * JOBS-seo-refresh-demand (owner, 29 Dec 2026): the due rows as a window wide enough to rank - the refresher's batch
     * is COMPANY_SEO_REFRESH_BATCH, and it reads COMPANY_SEO_REFRESH_CANDIDATES so the pages people ask about are inside
     * the window rather than however many hours behind them. SEO-refresh-due: an adapter that has only the due scan
     * answers this read through it, so a store without the wider scan falls back to the due order instead of failing.
     */
    async listRefreshCandidates(limit, nowMs) {
      if (!timeSchema.safeParse(nowMs).success || !z.number().int().min(1).max(COMPANY_SEO_REFRESH_CANDIDATE_MAX).safeParse(limit).success) throw new InvalidArguments();
      return available(async () => {
        const scan = adapter.scanRefreshCandidates ?? adapter.scanRefreshDue;
        if (!scan) throw new CompanySeoStoreUnavailableError();
        const cutoff = nowMs - 50 * 60_000, rows = await scan(new Date(cutoff), limit);
        if (rows.length > limit) throw new CompanySeoStoreUnavailableError();
        const domains = new Set<string>();
        for (const row of rows) {
          const result = inspect(row, row.domain, nowMs);
          if (result.status !== "corrupt" && time(row.updatedAt) <= cutoff) domains.add(row.domain);
        }
        return Array.from(domains);
      });
    },
    /**
     * COMPANY-seo-expired-named (#7913): the lapsed rows, earliest expiry first. An expired row is invisible to the
     * sitemap until a refresh makes it current, so the refresher retries these ahead of due work - whatever the row's
     * reservation time - and names them in its notes. Corrupt rows are skipped, never repaired.
     */
    async listRefreshExpired(limit, nowMs) {
      if (!timeSchema.safeParse(nowMs).success || !z.number().int().min(1).max(COMPANY_SEO_REFRESH_EXPIRED_MAX).safeParse(limit).success) throw new InvalidArguments();
      return available(async () => {
        if (!adapter.scanRefreshExpired) throw new CompanySeoStoreUnavailableError();
        const rows = await adapter.scanRefreshExpired(new Date(nowMs), limit);
        if (rows.length > limit) throw new CompanySeoStoreUnavailableError();
        const domains = new Set<string>();
        for (const row of rows) {
          const result = inspect(row, row.domain, nowMs);
          if (result.status === "verified" && result.expired) domains.add(row.domain);
        }
        return Array.from(domains);
      });
    },
    /**
     * COMPANY-seo-expiring-soon: the lapsed rows and the ones about to lapse, soonest expiry first.
     * #7913 retried a publication only once it had already gone - too late for the sitemap, which drops an expired row
     * the moment it expires - so the refresher could only restore a page, never keep it. This read gives it the row
     * before the deadline. Corrupt rows are skipped, never repaired; the order is expiry, then domain.
     */
    async listRefreshExpiring(limit, nowMs, horizonMs) {
      if (!timeSchema.safeParse(nowMs).success || !timeSchema.safeParse(horizonMs).success || horizonMs < 0
        || !z.number().int().min(1).max(COMPANY_SEO_REFRESH_EXPIRING_MAX).safeParse(limit).success) throw new InvalidArguments();
      return available(async () => {
        // SEO-refresh-capacity-guard (2 Jan 2027): the horizon scan is optional on an adapter, and a store whose adapter
        // does not have one must not fail the run for it. It answers with the lapsed rows it can read - the #7913 read -
        // mapped onto the horizon shape with the clock as their expiry, so the lapsed publications still lead the batch
        // and every caller keeps one code path.
        if (!adapter.scanRefreshExpiring) {
          // With no expired scan either there is nothing this store can answer with, and an empty list would read as "no
          // publication is expiring" when the truth is "this adapter cannot say". The caller must see the difference.
          if (!adapter.scanRefreshExpired) throw new CompanySeoStoreUnavailableError();
          const lapsed = await adapter.scanRefreshExpired(new Date(nowMs), limit);
          if (lapsed.length > limit) throw new CompanySeoStoreUnavailableError();
          const seenLapsed = new Set<string>(), lapsedOut: CompanySeoRefreshExpiring[] = [];
          for (const row of lapsed) {
            if (inspect(row, row.domain, nowMs).status !== "verified" || seenLapsed.has(row.domain)) continue;
            seenLapsed.add(row.domain);
            lapsedOut.push({ domain: row.domain, expiresAtMs: row.expiresAt === null ? nowMs : time(row.expiresAt) });
          }
          return lapsedOut.sort((left, right) => left.expiresAtMs - right.expiresAtMs
            || (left.domain < right.domain ? -1 : left.domain > right.domain ? 1 : 0));
        }
        const until = nowMs + horizonMs, rows = await adapter.scanRefreshExpiring(new Date(until), limit);
        if (rows.length > limit) throw new CompanySeoStoreUnavailableError();
        const seen = new Set<string>(), expiring: CompanySeoRefreshExpiring[] = [];
        for (const row of rows) {
          if (inspect(row, row.domain, nowMs).status !== "verified") continue;
          const expiresAtMs = row.expiresAt === null ? null : time(row.expiresAt);
          if (expiresAtMs === null || expiresAtMs > until || seen.has(row.domain)) continue;
          seen.add(row.domain);
          expiring.push({ domain: row.domain, expiresAtMs });
        }
        return expiring.sort((left, right) => left.expiresAtMs - right.expiresAtMs
          || (left.domain < right.domain ? -1 : left.domain > right.domain ? 1 : 0));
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
/**
 * JOBS-seo-refresh-demand (owner, 29 Dec 2026): the widest window a caller may rank in one run. The point is to see the
 * pages people ask about inside a window that is otherwise hours deep; a much wider one would turn one read into a
 * table scan.
 *
 * SEO-refresh-capacity-guard (2 Jan 2027): this bound must never be smaller than COMPANY_SEO_REFRESH_CANDIDATES, or the
 * refresher's own read is rejected as invalid arguments before it reaches the store - which is what a 200 bound against
 * a 1,200 read would do on every run.
 */
export const COMPANY_SEO_REFRESH_CANDIDATE_MAX = 1_200;
/**
 * SEO-refresh-due (CEO review 2 Jan 2027): the due read's bound is the refresh batch's bound, not the old 25 it was
 * when COMPANY_SEO_REFRESH_BATCH was 25. A store asked for the batch (180) must accept it; the value stays at the
 * candidate window (200) so one bound covers both reads. `server/companySeoStore.test.ts` pins
 * COMPANY_SEO_REFRESH_BATCH <= COMPANY_SEO_REFRESH_DUE_MAX.
 */
export const COMPANY_SEO_REFRESH_DUE_MAX = 200;
/** COMPANY-seo-expired-named (#7913): the most lapsed publications one run retries first, and the expired read's cap. */
export const COMPANY_SEO_REFRESH_EXPIRED_MAX = 25;
/**
 * COMPANY-seo-expiring-soon (2 Jan 2027): the horizon read's cap, and the most expiring publications one run may read.
 * 200, not the 25 the lapsed read uses. Expiries arrive in cohorts rather than evenly, and a cap has to cover the largest
 * thing that arrives at once instead of the typical arrival: measured over all 749 published copies on 2 Jan 2027, the
 * largest expiry cohort was 189 copies inside ten minutes and 166 inside five, while only 46 copies sat inside a
 * 70-minute horizon at the moment of reading. A cap of 25 therefore covered a seventh of a single cohort. 189 is a floor
 * on the worst case from one reading, not the worst case, so the cap is the batch's size and not the cohort's: reading
 * more rows than a run can renew would not renew any of them.
 */
export const COMPANY_SEO_REFRESH_EXPIRING_MAX = 200;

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
    // JOBS-seo-refresh-demand (owner, 29 Dec 2026): the same query with a wider limit, so the refresher can rank a
    // window by demand before spending its batch. Same ordering, same cutoff, no new index and no schema change.
    async scanRefreshCandidates(before, limit) {
      return (await database()).select(selection).from(table).where(lte(table.updatedAt, before))
        .orderBy(sql`${table.updatedAt} ASC`, sql`${table.domain} COLLATE ascii_bin ASC`).limit(limit);
    },
    // COMPANY-seo-expired-named (#7913): the lapsed rows (expiresAt <= now), earliest expiry first, bounded by the
    // caller. Same selection; reserved rows have a NULL expiresAt and never match this predicate.
    async scanRefreshExpired(now, limit) {
      return (await database()).select(selection).from(table).where(lte(table.expiresAt, now))
        .orderBy(sql`${table.expiresAt} ASC`, sql`${table.domain} COLLATE ascii_bin ASC`).limit(limit);
    },
    // COMPANY-seo-expiring-soon: the expired scan with a horizon bound instead of the clock, so the
    // refresher can renew a copy before it lapses. Same selection, same index, same ordering; NULL expiresAt (a reserved
    // row) never matches the predicate.
    async scanRefreshExpiring(before, limit) {
      return (await database()).select(selection).from(table).where(lte(table.expiresAt, before))
        .orderBy(sql`${table.expiresAt} ASC`, sql`${table.domain} COLLATE ascii_bin ASC`).limit(limit);
    },
    async scan(afterDomain, limit) {
      return (await database()).select(selection).from(table)
        .where(afterDomain === null ? undefined : sql`${table.domain} COLLATE ascii_bin > ${afterDomain}`)
        .orderBy(sql`${table.domain} COLLATE ascii_bin ASC`).limit(limit);
    },
  });
}
