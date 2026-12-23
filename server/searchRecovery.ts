import { z } from "zod";
import { searchJobHitSchema } from "../shared/search";
import type { CatalogJobRow } from "./search";
import { captureServerError } from "./sentry";

export type SearchFailure = "catalog_read" | "catalog_row" | "location_split" | "location_resolver" | "job_link_preview";

/** Only closed reasons and a proven numeric catalog id leave the search boundary. */
export function reportSearchFailure(failure: SearchFailure, id?: number): void {
  const safeId = typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : undefined;
  captureServerError(new Error("Search optional source failed"), {
    route: "/api/search", failure, ...(safeId === undefined ? {} : { id: safeId }),
  });
}

export class SearchRecoveryError extends Error {
  constructor(readonly failure: SearchFailure, readonly reported = false) {
    super("Search optional source unavailable");
  }
}

/** Driver errors can be wrapped by Drizzle; never inspect SQL or error messages. */
export function isTransientCatalogError(error: unknown): boolean {
  const seen = new Set<object>();
  let current = error;
  while (typeof current === "object" && current !== null && !seen.has(current) && seen.size < 16) {
    seen.add(current);
    if ("code" in current && (current.code === "ECONNRESET" || current.code === "PROTOCOL_CONNECTION_LOST" || current.code === "ETIMEDOUT")) return true;
    if ("errno" in current && (current.errno === 2006 || current.errno === 2013)) return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

/** One retry, inside the catalog boundary; callers report only an exhausted read. */
export async function readCatalogWithRetry<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!isTransientCatalogError(error)) throw error;
    return read();
  }
}

export const catalogLocationsSchema = z.preprocess(value => {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); }
  catch { return undefined; }
}, searchJobHitSchema.shape.locations);

const catalogDateSchema = z.preprocess(value => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  // Raw SQL aggregates can return MySQL's UTC storage string; parse it at this boundary like the store does.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(value)) {
    return `${value.replace(" ", "T")}Z`;
  }
  return value;
}, searchJobHitSchema.shape.publishedAt);

/** Derive every public field from the shared schema before ranking or matching it. */
const catalogRowSchema = searchJobHitSchema.omit({ referrerPresence: true }).extend({
  companyId: z.number().int().positive(),
  locations: catalogLocationsSchema,
  publishedAt: catalogDateSchema,
  closedAt: catalogDateSchema,
  workMode: z.string().optional(),
  /** D-755/D-452 (8): the newest source fetch time behind the read, carried by each row; never public per row. */
  updatedAt: catalogDateSchema.optional(),
}).strict();

/** SQL supplies native dates/JSON; injected sources may already supply public fields. */
export type CatalogJobCandidateRow = Omit<CatalogJobRow, "locations" | "publishedAt" | "closedAt" | "updatedAt"> & {
  locations: string | string[];
  publishedAt: string | Date | null;
  closedAt: string | Date | null;
  updatedAt?: string | Date | null;
};

/** One validator per request deduplicates rows across general/local and typo reads. */
export function createCatalogRowValidator() {
  const reportedIds = new Set<number | undefined>();
  let invalid = false;
  let valid = false;
  return {
    validate(rows: readonly unknown[]): CatalogJobRow[] {
      const accepted: CatalogJobRow[] = [];
      for (const row of rows) {
        const parsed = catalogRowSchema.safeParse(row);
        if (parsed.success) {
          valid = true;
          accepted.push(parsed.data);
          continue;
        }
        invalid = true;
        const candidate = typeof row === "object" && row !== null && "id" in row ? row.id : undefined;
        const id = typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate > 0 ? candidate : undefined;
        if (!reportedIds.has(id)) {
          reportedIds.add(id);
          reportSearchFailure("catalog_row", id);
        }
      }
      return accepted;
    },
    assertAvailable(): void {
      if (invalid && !valid) throw new SearchRecoveryError("catalog_row", true);
    },
  };
}
