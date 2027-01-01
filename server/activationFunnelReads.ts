// D-1483 (ADMIN-activation-funnel-window-caps): the activation funnel's sign-in and draft reads.
// Both page through every row inside the 30-day window by ascending id instead of taking the
// newest 5,000 rows; a page that does not move past the last id throws rather than returning a
// partial window. Counts only: the account scope columns (role, suspension and the operator-domain
// email check, D-40000000000) are returned for the funnel builder; no address, code, link or id
// enters the response.
import { and, asc, eq, gt, gte, inArray } from "drizzle-orm";
import { canonicalPeople, operationalActivityLogs, users } from "../drizzle/schema";
import {
  ACTIVATION_SIGN_IN_ACTIONS,
  type ActivationFunnelAuthEventRow,
  type ActivationFunnelDraftSaveRow,
} from "../shared/activationFunnel";
import type { getDb } from "./db";

type ActivationFunnelDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
/** Rows read per keyset page: an in-window read is never one capped page. */
export const ACTIVATION_FUNNEL_READ_BATCH = 500;

function pageSizeOf(batch: number): number {
  return Number.isInteger(batch) && batch > 0 ? batch : ACTIVATION_FUNNEL_READ_BATCH;
}

/** Every successful sign-in auth event at or after `since`, across keyset pages by ascending id. */
export async function readActivationAuthEventsSince(
  db: ActivationFunnelDb,
  since: Date,
  batch: number = ACTIVATION_FUNNEL_READ_BATCH,
): Promise<ActivationFunnelAuthEventRow[]> {
  const pageSize = pageSizeOf(batch);
  const rows: ActivationFunnelAuthEventRow[] = [];
  let afterId = 0;
  for (;;) {
    const page = await db.select({
      id: operationalActivityLogs.id,
      action: operationalActivityLogs.action,
      outcome: operationalActivityLogs.outcome,
      actorUserId: operationalActivityLogs.actorUserId,
      metadata: operationalActivityLogs.metadata,
      createdAt: operationalActivityLogs.createdAt,
      role: users.role,
      userSuspended: users.suspended,
      personSuspended: canonicalPeople.suspended,
      email: users.email,
    }).from(operationalActivityLogs)
      .leftJoin(users, eq(users.id, operationalActivityLogs.actorUserId))
      .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
      .where(and(
        inArray(operationalActivityLogs.action, [...ACTIVATION_SIGN_IN_ACTIONS]),
        eq(operationalActivityLogs.outcome, "success"),
        gte(operationalActivityLogs.createdAt, since),
        gt(operationalActivityLogs.id, afterId),
      ))
      .orderBy(asc(operationalActivityLogs.id)).limit(pageSize);
    if (page.length === 0) break;
    let lastId = afterId;
    for (const row of page) {
      rows.push({ action: row.action, outcome: row.outcome, actorUserId: row.actorUserId, metadata: row.metadata, createdAt: row.createdAt, role: row.role, userSuspended: row.userSuspended, personSuspended: row.personSuspended, email: row.email });
      if (row.id > lastId) lastId = row.id;
    }
    if (page.length < pageSize) break;
    if (lastId <= afterId) throw new Error(`activation_auth_events: the event page after #${afterId} did not move past it (last #${lastId})`);
    afterId = lastId;
  }
  return rows;
}

/** Every successful `ask_draft.saved` row at or after `since`, across keyset pages with its account scope. */
export async function readActivationDraftSavesSince(
  db: ActivationFunnelDb,
  since: Date,
  batch: number = ACTIVATION_FUNNEL_READ_BATCH,
): Promise<ActivationFunnelDraftSaveRow[]> {
  const pageSize = pageSizeOf(batch);
  const rows: ActivationFunnelDraftSaveRow[] = [];
  let afterId = 0;
  for (;;) {
    const page = await db.select({
      id: operationalActivityLogs.id,
      actorUserId: operationalActivityLogs.actorUserId,
      createdAt: operationalActivityLogs.createdAt,
      role: users.role,
      userSuspended: users.suspended,
      personSuspended: canonicalPeople.suspended,
      email: users.email,
    }).from(operationalActivityLogs)
      .leftJoin(users, eq(users.id, operationalActivityLogs.actorUserId))
      .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
      .where(and(
        eq(operationalActivityLogs.action, "ask_draft.saved"),
        eq(operationalActivityLogs.outcome, "success"),
        gte(operationalActivityLogs.createdAt, since),
        gt(operationalActivityLogs.id, afterId),
      ))
      .orderBy(asc(operationalActivityLogs.id)).limit(pageSize);
    if (page.length === 0) break;
    let lastId = afterId;
    for (const row of page) {
      rows.push({ actorUserId: row.actorUserId, createdAt: row.createdAt, role: row.role, userSuspended: row.userSuspended, personSuspended: row.personSuspended, email: row.email });
      if (row.id > lastId) lastId = row.id;
    }
    if (page.length < pageSize) break;
    if (lastId <= afterId) throw new Error(`activation_draft_saves: the event page after #${afterId} did not move past it (last #${lastId})`);
    afterId = lastId;
  }
  return rows;
}
