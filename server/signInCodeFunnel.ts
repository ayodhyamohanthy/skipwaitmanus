// D-490 A3 (AUDIT-referrer-code-help): count how far people get through the sign-in code step
// from the auth events that already record every code send and verify. No new client tracking, no
// addresses, codes or links leave this module: only whole-number counts and a completion share.
//
// Events read (all `outcome: "success"`):
//  - auth.work_email_code_sent     -> referrer code sent
//  - auth.work_email_code_verified -> referrer code verified
//  - auth.seeker_email_code        -> seeker code: `reason: "check_email"` is a send, anything else is a verify
//
// A send that follows another send to the same recipient while that earlier code is still live
// (10 minutes) counts as a resend as well as a send.
import { and, asc, eq, gt, gte, inArray } from "drizzle-orm";
import { canonicalPeople, operationalActivityLogs, users } from "../drizzle/schema";
import { isDemandEligibleSeeker } from "../shared/companyDemand";
import { DEFAULT_CODE_FUNNEL_DAYS, SIGN_IN_CODE_ACTIONS, SIGN_IN_CODE_LIFETIME_MS, type SignInCodeFunnel, type SignInCodeRow } from "../shared/signInCodeFunnel";
import { outcomeOperatorDomains } from "./companyOutcomeCounts";
import type { getDb } from "./db";

type SignInCodeDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
/** Rows read per keyset page: an in-window read is never one capped page. */
export const SIGN_IN_CODE_EVENT_BATCH = 500;

/**
 * D-1420 (ADMIN-signin-code-funnel-window): every sign-in code event at or after `since`, read in
 * ascending id keyset pages until a short page. A page that does not move past the last id throws
 * rather than returning a partial window; never an id. D-4000000000 / ADMIN-signin-code-account-scope:
 * each row also carries the event's actor and the joined account scope (role and the two suspended
 * flags), and a missing user row yields nulls. D-9000000000000000 / ADMIN-ops-signin-operator-email-scope:
 * the joined email is read only to compute the operator-domain account exclusion and never leaves
 * the module or any response.
 */
export async function readSignInCodeEventsSince(db: SignInCodeDb, since: Date, batch: number = SIGN_IN_CODE_EVENT_BATCH): Promise<SignInCodeRow[]> {
  const pageSize = Number.isInteger(batch) && batch > 0 ? batch : SIGN_IN_CODE_EVENT_BATCH;
  const rows: SignInCodeRow[] = [];
  let afterId = 0;
  for (;;) {
    const page = await db.select({
      id: operationalActivityLogs.id,
      action: operationalActivityLogs.action,
      outcome: operationalActivityLogs.outcome,
      metadata: operationalActivityLogs.metadata,
      createdAt: operationalActivityLogs.createdAt,
      actorUserId: operationalActivityLogs.actorUserId,
      role: users.role,
      userSuspended: users.suspended,
      personSuspended: canonicalPeople.suspended,
      email: users.email,
    }).from(operationalActivityLogs)
      .leftJoin(users, eq(users.id, operationalActivityLogs.actorUserId))
      .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
      .where(and(
        inArray(operationalActivityLogs.action, [...SIGN_IN_CODE_ACTIONS]),
        gte(operationalActivityLogs.createdAt, since),
        gt(operationalActivityLogs.id, afterId),
      ))
      .orderBy(asc(operationalActivityLogs.id)).limit(pageSize);
    if (page.length === 0) break;
    let lastId = afterId;
    for (const row of page) {
      rows.push({
        action: row.action,
        outcome: row.outcome,
        metadata: row.metadata,
        createdAt: row.createdAt,
        actorUserId: row.actorUserId,
        role: row.role,
        userSuspended: row.userSuspended,
        personSuspended: row.personSuspended,
        email: row.email,
      });
      if (row.id > lastId) lastId = row.id;
    }
    if (page.length < pageSize) break;
    if (lastId <= afterId) throw new Error(`sign_in_code_events: the event page after #${afterId} did not move past it (last #${lastId})`);
    afterId = lastId;
  }
  return rows;
}

const DAY_MS = 86_400_000;
const SIGN_IN_CODE_ACTION_SET: ReadonlySet<string> = new Set(SIGN_IN_CODE_ACTIONS);

function parseMetadata(raw: string | null): { reason?: string; plane?: string; emailKey?: string; maskedEmail?: string } | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const record = value as Record<string, unknown>;
    const text = (field: string) => (typeof record[field] === "string" && (record[field] as string).trim() ? (record[field] as string) : undefined);
    return { reason: text("reason"), plane: text("plane"), emailKey: text("emailKey"), maskedEmail: text("maskedEmail") };
  } catch { return null; }
}

function timeOf(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

/** True when the event is one of the sign-in code events this funnel counts. */
function kindOf(row: SignInCodeRow, meta: ReturnType<typeof parseMetadata>): "send" | "verify" | null {
  if (row.outcome !== "success") return null;
  if (row.action === "auth.work_email_code_sent") return "send";
  if (row.action === "auth.work_email_code_verified") return "verify";
  if (row.action === "auth.seeker_email_code") return meta?.reason === "check_email" ? "send" : "verify";
  return null;
}

export function emptySignInCodeFunnel(windowDays: number = DEFAULT_CODE_FUNNEL_DAYS): SignInCodeFunnel {
  return { windowDays, sent: 0, resent: 0, verified: 0, peopleSent: 0, peopleFinished: 0, completionPct: null };
}

/**
 * Aggregate the code-step counts over the last `windowDays` ending at `nowMs`.
 * A row without an `emailKey` or `maskedEmail` cannot be tied to anyone else, so it is its own
 * recipient: people counts never merge two strangers, and no address is read or returned.
 * D-4000000000 / ADMIN-signin-code-account-scope: an `admin`-role account and a suspended user or
 * canonical person are excluded like every sibling funnel (isDemandEligibleSeeker, D-086/D-710);
 * a row with no scope fields (legacy event or missing user row) counts exactly as before.
 * D-9000000000000000 / ADMIN-ops-signin-operator-email-scope: an account whose email is on an
 * operator domain (or a subdomain) is excluded too; a row with no email counts as before.
 */
export function buildSignInCodeFunnel(rows: readonly SignInCodeRow[], nowMs: number = Date.now(), windowDays: number = DEFAULT_CODE_FUNNEL_DAYS, operatorDomains: readonly string[] = outcomeOperatorDomains()): SignInCodeFunnel {
  const since = nowMs - windowDays * DAY_MS;
  const events: Array<{ kind: "send" | "verify"; recipient: string; at: number; order: number }> = [];
  rows.forEach((row, order) => {
    if (!SIGN_IN_CODE_ACTION_SET.has(row.action)) return;
    if (!isDemandEligibleSeeker(row, operatorDomains)) return;
    const at = timeOf(row.createdAt);
    if (!Number.isFinite(at) || at < since || at > nowMs) return;
    const meta = parseMetadata(row.metadata);
    const kind = kindOf(row, meta);
    if (!kind) return;
    const identity = meta?.emailKey ?? meta?.maskedEmail ?? `anonymous:${order}`;
    events.push({ kind, recipient: `${meta?.plane ?? "unknown"}:${identity}`, at, order });
  });
  events.sort((a, b) => a.at - b.at || a.order - b.order);

  let sent = 0;
  let resent = 0;
  let verified = 0;
  const sentRecipients = new Set<string>();
  const verifiedRecipients = new Set<string>();
  const lastSendAt = new Map<string, number>();
  for (const event of events) {
    if (event.kind === "send") {
      sent += 1;
      const previous = lastSendAt.get(event.recipient);
      if (previous !== undefined && event.at - previous < SIGN_IN_CODE_LIFETIME_MS) resent += 1;
      lastSendAt.set(event.recipient, event.at);
      sentRecipients.add(event.recipient);
    } else {
      verified += 1;
      verifiedRecipients.add(event.recipient);
    }
  }
  const peopleFinished = Array.from(verifiedRecipients).filter(recipient => sentRecipients.has(recipient)).length;
  const peopleSent = sentRecipients.size;
  const completionPct = peopleSent === 0 ? null : Math.round((peopleFinished / peopleSent) * 100);
  return { windowDays, sent, resent, verified, peopleSent, peopleFinished, completionPct };
}
