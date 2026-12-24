// ALERTS-backend (D-455, D-475): durable store for a person's saved job searches and the
// signed-token unsubscribe scopes. The wire envelope and validation live in
// shared/seekerJobAlerts.ts; this module owns ownership scoping, the saved-search limit,
// duplicate detection and durable request idempotency (no new table or column beyond 0147).
import { and, desc, eq, inArray, type SQL } from "drizzle-orm";
import {
  canonicalPeople, operationalActivityLogs, seekerAlerts, seekerJobAlerts, users,
} from "../drizzle/schema";
import {
  savedJobAlertInputSchema, savedJobAlertPauseInputSchema, savedJobAlertSchema,
  savedJobSearchKey, type SavedJobAlert, type SavedJobAlertInput, type UnsubscribeTokenPayload,
} from "../shared/seekerJobAlerts";

export type SeekerJobAlertsDb = NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
type Queryable = Pick<SeekerJobAlertsDb, "select" | "update" | "delete" | "insert">;
type Transactional = Queryable & Pick<SeekerJobAlertsDb, "transaction">;

/** Internal record that a create request with this idempotency key produced an alert (existing activity log table). */
export const SEEKER_JOB_ALERT_REQUEST_ACTION = "seeker_job_alert.request";
export const SEEKER_JOB_ALERT_REQUEST_RESOURCE = "seeker_job_alert";
const SEARCH_LIMIT_FALLBACK = 3;

export type SeekerJobAlertsErrorCode =
  | "invalid_input" | "sign_in_required" | "account_not_ready"
  | "duplicate_search" | "search_limit" | "not_found" | "unavailable";

const ERROR_STATUS: Readonly<Record<SeekerJobAlertsErrorCode, number>> = {
  invalid_input: 400,
  sign_in_required: 401,
  account_not_ready: 403,
  duplicate_search: 400,
  search_limit: 400,
  not_found: 404,
  unavailable: 503,
};

export class SeekerJobAlertsStoreError extends Error {
  readonly code: SeekerJobAlertsErrorCode;
  readonly status: number;
  constructor(code: SeekerJobAlertsErrorCode, message: string) {
    super(message);
    this.name = "SeekerJobAlertsStoreError";
    this.code = code;
    this.status = ERROR_STATUS[code];
  }
}

const alertColumns = {
  id: seekerJobAlerts.id,
  query: seekerJobAlerts.query,
  location: seekerJobAlerts.location,
  workMode: seekerJobAlerts.workMode,
  companySlug: seekerJobAlerts.companySlug,
  paused: seekerJobAlerts.paused,
  lastMatchedJobId: seekerJobAlerts.lastMatchedJobId,
  lastDigestAt: seekerJobAlerts.lastDigestAt,
  createdAt: seekerJobAlerts.createdAt,
};

type AlertRow = {
  id: number;
  query: string;
  location: string | null;
  workMode: "remote" | "hybrid" | "onsite" | null;
  companySlug: string | null;
  paused: boolean;
  lastMatchedJobId: number;
  lastDigestAt: Date | string | null;
  createdAt: Date | string;
};

function iso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new SeekerJobAlertsStoreError("unavailable", "We could not load your saved job searches.");
  return date.toISOString();
}

/** Storage projection → strict wire projection (`lastSentAt` is stored as `lastDigestAt`). */
export function toSavedJobAlert(row: AlertRow): SavedJobAlert {
  return savedJobAlertSchema.parse({
    id: row.id,
    query: row.query,
    location: row.location ?? null,
    workMode: row.workMode ?? null,
    companySlug: row.companySlug ?? null,
    paused: Boolean(row.paused),
    lastMatchedJobId: row.lastMatchedJobId,
    lastSentAt: row.lastDigestAt === null || row.lastDigestAt === undefined ? null : iso(row.lastDigestAt),
    createdAt: iso(row.createdAt),
  });
}

const affectedRows = (result: unknown): number => {
  const header = Array.isArray(result) ? result[0] : result;
  if (header && typeof header === "object" && "affectedRows" in header) return Number((header as { affectedRows?: number }).affectedRows) || 0;
  return 0;
};

const insertedId = (result: unknown): number => {
  const header = Array.isArray(result) ? result[0] : result;
  if (header && typeof header === "object" && "insertId" in header) {
    const id = Number((header as { insertId?: number }).insertId);
    if (Number.isSafeInteger(id) && id > 0) return id;
  }
  throw new SeekerJobAlertsStoreError("unavailable", "We could not save this alert");
};

/** The caller's canonical person; every saved search is owned by the person, never by another account. */
async function canonicalPersonIdOf(db: Queryable, userId: number): Promise<number> {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new SeekerJobAlertsStoreError("sign_in_required", "Sign in to manage your saved job searches.");
  const rows = await db.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1);
  const personId = rows[0]?.canonicalPersonId;
  if (personId === null || personId === undefined || !Number.isSafeInteger(personId) || personId <= 0) {
    throw new SeekerJobAlertsStoreError("account_not_ready", "Sign in again to manage your saved job searches.");
  }
  return personId;
}

function idempotencyMetadata(metadata: string | null): { idempotencyKey: string; canonicalPersonId: number } | null {
  if (!metadata) return null;
  try {
    const parsed: unknown = JSON.parse(metadata);
    if (!parsed || typeof parsed !== "object") return null;
    const value = parsed as { idempotencyKey?: unknown; canonicalPersonId?: unknown };
    if (typeof value.idempotencyKey !== "string" || !value.idempotencyKey) return null;
    if (typeof value.canonicalPersonId !== "number" || !Number.isSafeInteger(value.canonicalPersonId)) return null;
    return { idempotencyKey: value.idempotencyKey, canonicalPersonId: value.canonicalPersonId };
  } catch {
    return null;
  }
}

export type SeekerJobAlertsStoreDeps = {
  now?: () => number;
  /**
   * Saved-search cap for this account: a positive integer, or null when the plan allows unlimited.
   * Defaults to the existing seeker savedAlerts entitlement (Free 3, paid unlimited).
   */
  alertLimit?: (userId: number) => Promise<number | null>;
  /** Injectable for tests; production reads the real seeker entitlement. */
  entitlement?: (userId: number) => Promise<{ savedAlerts: number | null }>;
};

export type SeekerJobAlertsStore = {
  list(userId: number): Promise<SavedJobAlert[]>;
  create(userId: number, input: unknown): Promise<{ alert: SavedJobAlert; replayed: boolean }>;
  setPaused(userId: number, alertId: number, input: unknown): Promise<SavedJobAlert>;
  remove(userId: number, alertId: number): Promise<{ deleted: true; id: number }>;
  applyUnsubscribe(payload: UnsubscribeTokenPayload, nowMs: number): Promise<{ jobAlertsPaused: number; companyWatchesPaused: number }>;
};

export function createSeekerJobAlertsStore(db: Transactional, deps: SeekerJobAlertsStoreDeps = {}): SeekerJobAlertsStore {
  const nowMs = deps.now ?? Date.now;
  const alertLimit = deps.alertLimit ?? (async (userId: number) => {
    if (deps.entitlement) return (await deps.entitlement(userId)).savedAlerts;
    return (await readSeekerSavedAlertsLimit(userId));
  });

  const sortedNewestFirst = (alerts: SavedJobAlert[]) => [...alerts].sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt) || right.id - left.id);

  return {
    async list(userId) {
      const personId = await canonicalPersonIdOf(db, userId);
      const rows = await db.select(alertColumns).from(seekerJobAlerts)
        .where(eq(seekerJobAlerts.canonicalPersonId, personId))
        .orderBy(desc(seekerJobAlerts.createdAt), desc(seekerJobAlerts.id));
      return sortedNewestFirst(rows.map(row => toSavedJobAlert(row as AlertRow)));
    },

    async create(userId, rawInput) {
      const parsed = savedJobAlertInputSchema.safeParse(rawInput);
      if (!parsed.success) throw new SeekerJobAlertsStoreError("invalid_input", "Check the job search and try again.");
      const input: SavedJobAlertInput = parsed.data;
      return db.transaction(async tx => {
        const personId = await canonicalPersonIdOf(tx, userId);
        // One write at a time per person: serializes duplicate, limit and idempotency checks.
        const locked = await tx.select({ id: canonicalPeople.id }).from(canonicalPeople)
          .where(eq(canonicalPeople.id, personId)).limit(1).for("update");
        if (!locked[0]) throw new SeekerJobAlertsStoreError("account_not_ready", "Sign in again to manage your saved job searches.");

        // Bound the idempotency lookup to every account of this canonical person (users_canonical_person_idx).
        const personAccounts = await tx.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, personId));
        const personAccountIds = personAccounts.map(row => row.id).filter(id => Number.isSafeInteger(id) && id > 0);
        const requests = personAccountIds.length === 0 ? [] : await tx.select({ resourceId: operationalActivityLogs.resourceId, metadata: operationalActivityLogs.metadata })
          .from(operationalActivityLogs)
          .where(and(
            eq(operationalActivityLogs.action, SEEKER_JOB_ALERT_REQUEST_ACTION),
            eq(operationalActivityLogs.resourceType, SEEKER_JOB_ALERT_REQUEST_RESOURCE),
            inArray(operationalActivityLogs.actorUserId, personAccountIds),
          ));
        const replay = requests.find(row => {
          const record = idempotencyMetadata(row.metadata);
          return record !== null && record.canonicalPersonId === personId && record.idempotencyKey === input.idempotencyKey;
        });
        if (replay) {
          const alertId = Number(replay.resourceId);
          if (Number.isSafeInteger(alertId) && alertId > 0) {
            const [existing] = await tx.select(alertColumns).from(seekerJobAlerts)
              .where(and(eq(seekerJobAlerts.id, alertId), eq(seekerJobAlerts.canonicalPersonId, personId))).limit(1);
            if (existing) return { alert: toSavedJobAlert(existing as AlertRow), replayed: true };
          }
        }

        const existing = await tx.select(alertColumns).from(seekerJobAlerts)
          .where(eq(seekerJobAlerts.canonicalPersonId, personId));
        const searchKey = savedJobSearchKey(input);
        if (existing.some(row => savedJobSearchKey({
          query: row.query, location: row.location ?? null, workMode: row.workMode ?? null, companySlug: row.companySlug ?? null,
        }) === searchKey)) {
          throw new SeekerJobAlertsStoreError("duplicate_search", "You already save this search.");
        }
        const cap = await alertLimit(userId);
        const limit = cap === null ? null : (Number.isSafeInteger(cap) && cap > 0 ? cap : SEARCH_LIMIT_FALLBACK);
        if (limit !== null && existing.length >= limit) {
          throw new SeekerJobAlertsStoreError("search_limit", `You can save up to ${limit} job searches. Delete one to save another.`);
        }

        const now = new Date(nowMs());
        const values = {
          canonicalPersonId: personId,
          userId,
          query: input.query,
          location: input.location,
          workMode: input.workMode,
          companySlug: input.companySlug,
          paused: false,
          lastMatchedJobId: 0,
          lastDigestAt: null as Date | null,
          createdAt: now,
          updatedAt: now,
        };
        const id = insertedId(await tx.insert(seekerJobAlerts).values(values));
        await tx.insert(operationalActivityLogs).values({
          actorUserId: userId,
          action: SEEKER_JOB_ALERT_REQUEST_ACTION,
          outcome: "success",
          resourceType: SEEKER_JOB_ALERT_REQUEST_RESOURCE,
          resourceId: String(id),
          metadata: JSON.stringify({ idempotencyKey: input.idempotencyKey, canonicalPersonId: personId }),
          createdAt: now,
        });
        return { alert: toSavedJobAlert({ id, ...values }), replayed: false };
      });
    },

    async setPaused(userId, alertId, rawInput) {
      if (!Number.isSafeInteger(alertId) || alertId <= 0) throw new SeekerJobAlertsStoreError("invalid_input", "Invalid saved search.");
      const parsed = savedJobAlertPauseInputSchema.safeParse(rawInput);
      if (!parsed.success) throw new SeekerJobAlertsStoreError("invalid_input", "Choose pause or resume for this saved search.");
      const personId = await canonicalPersonIdOf(db, userId);
      const [current] = await db.select(alertColumns).from(seekerJobAlerts)
        .where(and(eq(seekerJobAlerts.id, alertId), eq(seekerJobAlerts.canonicalPersonId, personId))).limit(1);
      if (!current) throw new SeekerJobAlertsStoreError("not_found", "This saved search is not in your account.");
      if (Boolean(current.paused) === parsed.data.paused) return toSavedJobAlert(current as AlertRow);
      const now = new Date(nowMs());
      await db.update(seekerJobAlerts).set({ paused: parsed.data.paused, updatedAt: now })
        .where(and(eq(seekerJobAlerts.id, alertId), eq(seekerJobAlerts.canonicalPersonId, personId)));
      return toSavedJobAlert({ ...(current as AlertRow), paused: parsed.data.paused });
    },

    async remove(userId, alertId) {
      if (!Number.isSafeInteger(alertId) || alertId <= 0) throw new SeekerJobAlertsStoreError("invalid_input", "Invalid saved search.");
      const personId = await canonicalPersonIdOf(db, userId);
      const result = await db.delete(seekerJobAlerts)
        .where(and(eq(seekerJobAlerts.id, alertId), eq(seekerJobAlerts.canonicalPersonId, personId)));
      if (affectedRows(result) !== 1) throw new SeekerJobAlertsStoreError("not_found", "This saved search is not in your account.");
      return { deleted: true, id: alertId };
    },

    async applyUnsubscribe(payload, timestampMs) {
      const now = new Date(timestampMs);
      const personId = payload.canonicalPersonId;
      const accounts = await db.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, personId));
      const accountIds = accounts.map(row => row.id).filter(id => Number.isSafeInteger(id) && id > 0);
      const pauseJobAlerts = async (where: SQL | undefined) => affectedRows(await db.update(seekerJobAlerts)
        .set({ paused: true, updatedAt: now }).where(where));
      const pauseCompanyWatches = async (where: SQL | undefined) => {
        if (!where) return 0;
        return affectedRows(await db.update(seekerAlerts).set({ paused: true }).where(where));
      };
      if (payload.scope === "all") {
        const jobAlertsPaused = await pauseJobAlerts(eq(seekerJobAlerts.canonicalPersonId, personId));
        const companyWatchesPaused = accountIds.length > 0
          ? await pauseCompanyWatches(inArray(seekerAlerts.userId, accountIds))
          : 0;
        return { jobAlertsPaused, companyWatchesPaused };
      }
      if (payload.scope.alertKind === "job") {
        const jobAlertsPaused = await pauseJobAlerts(and(
          eq(seekerJobAlerts.id, payload.scope.id), eq(seekerJobAlerts.canonicalPersonId, personId),
        ));
        return { jobAlertsPaused, companyWatchesPaused: 0 };
      }
      const companyWatchesPaused = accountIds.length > 0
        ? await pauseCompanyWatches(and(eq(seekerAlerts.id, payload.scope.id), inArray(seekerAlerts.userId, accountIds)))
        : 0;
      return { jobAlertsPaused: 0, companyWatchesPaused };
    },
  };
}

/**
 * The existing seeker savedAlerts entitlement (Free keeps FREE_ALERT_LIMIT; paid plans null/unlimited).
 * A missing database or wallet reads as Free, the same fail-closed rule the watched-company alerts use.
 * Kept in a lazy import so this module stays loadable by tests without starting a database pool.
 */
async function readSeekerSavedAlertsLimit(userId: number): Promise<number | null> {
  try {
    const { getSeekerEntitlements } = await import("./db");
    return (await getSeekerEntitlements(userId)).savedAlerts;
  } catch {
    return SEARCH_LIMIT_FALLBACK;
  }
}

/** Production factory: the process database handle wrapped in the store. */
export async function getSeekerJobAlertsStore(deps: SeekerJobAlertsStoreDeps = {}): Promise<SeekerJobAlertsStore> {
  const { getDb } = await import("./db");
  const db = await getDb();
  if (!db) throw new SeekerJobAlertsStoreError("unavailable", "We could not load your saved job searches.");
  return createSeekerJobAlertsStore(db as unknown as Transactional, deps);
}
