import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import type { getDb } from "./db";
import { canonicalPeople, operationalActivityLogs, profiles, referralRequests, users } from "../drizzle/schema";
import {
  BOTH_ROLES_PROMPT_DISMISS_ACTION,
  BOTH_ROLES_PROMPT_OFFERED_ACTION,
  bothRolesPromptDismissMetadataSchema,
  bothRolesOfferCohort,
  bothRolesOfferedActiveKey,
  bothRolesSessionDismissMetadataSchema,
  type BothRolesPromptDismissRequest,
  type BothRolesPromptTrigger,
} from "../shared/bothRolesPrompt";
import { drizzleOwnEmployerStore, type OwnEmployerDb } from "./ownEmployerGuard";

export type BothRolesPromptDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

type BothRolesPromptReceipt = Pick<
  typeof operationalActivityLogs.$inferSelect,
  "action" | "actorUserId" | "outcome" | "resourceType" | "resourceId" | "metadata"
>;

export type BothRolesPromptStore = {
  personUserIds(userId: number): Promise<readonly number[]>;
  hasVerifiedWorkEmail(userIds: readonly number[]): Promise<boolean>;
  firstRequestIds(userIds: readonly number[]): Promise<readonly number[]>;
  dismissed(userIds: readonly number[], requestId: number): Promise<boolean>;
  dismiss(input: BothRolesPromptDismissRequest & { userId: number }): Promise<"recorded" | "replayed" | "not_eligible">;
  /** BOTH-ROLES-SESSION: any dismissal, from either trigger, ends the offer for this person. */
  dismissedAny(userIds: readonly number[]): Promise<boolean>;
  dismissSession(input: { userId: number }): Promise<"recorded" | "replayed" | "not_eligible">;
  /** The cohort anchor: one `both_roles_prompt.offered` receipt per person, whichever trigger offered it. */
  recordOffered(input: { userId: number; trigger: BothRolesPromptTrigger }): Promise<void>;
};

type DismissalScope = {
  readonly personId: number | null;
  readonly userIds: readonly number[];
};

function matchingResourceIds(scope: DismissalScope): readonly string[] {
  return scope.personId === null
    ? scope.userIds.map(userId => `user:${userId}`)
    : [`person:${scope.personId}`];
}

/** Parse only a receipt whose scope matches this person's canonical rows. Malformed matches fail closed. */
export function readBothRolesPromptDismissal(rows: readonly BothRolesPromptReceipt[], scope: DismissalScope, requestId: number): boolean {
  const resourceIds = matchingResourceIds(scope);
  for (const row of rows) {
    const matchesScope = (row.resourceType === "both_roles_prompt" && row.resourceId !== null && resourceIds.includes(row.resourceId))
      || (row.actorUserId !== null && scope.userIds.includes(row.actorUserId));
    if (!matchesScope) continue;
    const metadata = typeof row.metadata === "string" ? parseMetadata(row.metadata) : null;
    if (row.action !== BOTH_ROLES_PROMPT_DISMISS_ACTION || row.outcome !== "success" || row.resourceType !== "both_roles_prompt" || metadata === null) {
      throw new Error("Malformed both-role dismissal receipt");
    }
    if (metadata.requestId === requestId) return true;
  }
  return false;
}

function parseMetadata(raw: string): { requestId: number | null } | null {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  const request = bothRolesPromptDismissMetadataSchema.safeParse(value);
  if (request.success) return { requestId: request.data.requestId };
  const session = bothRolesSessionDismissMetadataSchema.safeParse(value);
  return session.success ? { requestId: null } : null;
}

/** Any valid dismissal for this person, from either trigger. Malformed receipts fail closed. */
export function readAnyBothRolesPromptDismissal(rows: readonly BothRolesPromptReceipt[], scope: DismissalScope): boolean {
  const resourceIds = matchingResourceIds(scope);
  for (const row of rows) {
    const matchesScope = (row.resourceType === "both_roles_prompt" && row.resourceId !== null && resourceIds.includes(row.resourceId))
      || (row.actorUserId !== null && scope.userIds.includes(row.actorUserId));
    if (!matchesScope) continue;
    const metadata = typeof row.metadata === "string" ? parseMetadata(row.metadata) : null;
    if (row.action !== BOTH_ROLES_PROMPT_DISMISS_ACTION || row.outcome !== "success" || row.resourceType !== "both_roles_prompt" || metadata === null) {
      throw new Error("Malformed both-role dismissal receipt");
    }
    return true;
  }
  return false;
}

/** The store's read queries as builders, so tests can pin the SQL without a database. */
export function bothRolesPromptQueries(db: OwnEmployerDb) {
  return {
    firstRequests: (userIds: readonly number[]) => db.select({ id: referralRequests.id }).from(referralRequests)
      .where(inArray(referralRequests.jobSeekerId, [...userIds])).orderBy(asc(referralRequests.id)).limit(2),
    offers: (userIds: readonly number[], resourceIds: readonly string[]) => db.select({
      action: operationalActivityLogs.action,
      actorUserId: operationalActivityLogs.actorUserId,
      outcome: operationalActivityLogs.outcome,
      resourceType: operationalActivityLogs.resourceType,
      resourceId: operationalActivityLogs.resourceId,
      metadata: operationalActivityLogs.metadata,
    }).from(operationalActivityLogs).where(and(
      eq(operationalActivityLogs.action, BOTH_ROLES_PROMPT_OFFERED_ACTION),
      or(
        inArray(operationalActivityLogs.actorUserId, [...userIds]),
        inArray(operationalActivityLogs.resourceId, [...resourceIds]),
      ),
    )),
    dismissals: (userIds: readonly number[], resourceIds: readonly string[]) => db.select({
      action: operationalActivityLogs.action,
      actorUserId: operationalActivityLogs.actorUserId,
      outcome: operationalActivityLogs.outcome,
      resourceType: operationalActivityLogs.resourceType,
      resourceId: operationalActivityLogs.resourceId,
      metadata: operationalActivityLogs.metadata,
    }).from(operationalActivityLogs).where(and(
      eq(operationalActivityLogs.action, BOTH_ROLES_PROMPT_DISMISS_ACTION),
      or(
        inArray(operationalActivityLogs.actorUserId, [...userIds]),
        inArray(operationalActivityLogs.resourceId, [...resourceIds]),
      ),
    )),
  };
}

type LockedPerson = DismissalScope & { readonly active: boolean };

async function lockedPerson(tx: Parameters<Parameters<BothRolesPromptDb["transaction"]>[0]>[0], userId: number): Promise<LockedPerson | null> {
  const observed = (await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(eq(users.id, userId)).limit(1))[0];
  if (!observed) return null;

  if (observed.canonicalPersonId === null) {
    const account = (await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
      .from(users).where(eq(users.id, userId)).limit(1).for("update"))[0];
    if (!account || account.canonicalPersonId !== null) throw new Error("Canonical identity changed during prompt dismissal");
    return { personId: null, userIds: [account.id], active: !account.suspended };
  }

  const person = (await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, observed.canonicalPersonId)).limit(1).for("update"))[0];
  if (!person) throw new Error("Canonical identity is unavailable");
  const accounts = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.canonicalPersonId, person.id)).orderBy(asc(users.id)).for("update");
  const actor = accounts.find(account => account.id === userId);
  if (!actor || actor.canonicalPersonId !== person.id) throw new Error("Canonical identity changed during prompt dismissal");
  return {
    personId: person.id,
    userIds: accounts.map(account => account.id),
    active: !person.suspended && person.reviewReason === null && accounts.every(account => !account.suspended),
  };
}

export function drizzleBothRolesPromptStore(db: BothRolesPromptDb): BothRolesPromptStore {
  const person = drizzleOwnEmployerStore(db);
  const queries = bothRolesPromptQueries(db);
  return {
    personUserIds: userId => person.personUserIds(userId),
    async hasVerifiedWorkEmail(userIds) {
      const rows = await person.verifiedWorkEmails(userIds);
      return rows.some(row => row.workEmailVerifiedAt !== null && Boolean(row.workEmailDomain));
    },
    async firstRequestIds(userIds) {
      if (userIds.length === 0) return [];
      return (await queries.firstRequests(userIds)).map(row => row.id);
    },
    async dismissed(userIds, requestId) {
      if (userIds.length === 0) return false;
      const own = (await db.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userIds[0])).limit(1))[0];
      const scope = { personId: own?.canonicalPersonId ?? null, userIds };
      const rows = await queries.dismissals(userIds, matchingResourceIds(scope));
      return readBothRolesPromptDismissal(rows, scope, requestId);
    },
    async dismiss(input) {
      return db.transaction(async tx => {
        const scope = await lockedPerson(tx, input.userId);
        if (!scope?.active) return "not_eligible";
        const requests = scope.userIds.length === 0 ? [] : await tx.select({ id: referralRequests.id })
          .from(referralRequests).where(inArray(referralRequests.jobSeekerId, [...scope.userIds]))
          .orderBy(asc(referralRequests.id)).limit(2);
        if (requests.length === 0 || requests[0]?.id !== input.requestId) return "not_eligible";

        const dismissalRows = await tx.select({
          action: operationalActivityLogs.action,
          actorUserId: operationalActivityLogs.actorUserId,
          outcome: operationalActivityLogs.outcome,
          resourceType: operationalActivityLogs.resourceType,
          resourceId: operationalActivityLogs.resourceId,
          metadata: operationalActivityLogs.metadata,
        }).from(operationalActivityLogs).where(and(
          eq(operationalActivityLogs.action, BOTH_ROLES_PROMPT_DISMISS_ACTION),
          or(
            inArray(operationalActivityLogs.actorUserId, [...scope.userIds]),
            inArray(operationalActivityLogs.resourceId, [...matchingResourceIds(scope)]),
          ),
        ));
        if (readBothRolesPromptDismissal(dismissalRows, scope, input.requestId)) return "replayed";
        if (requests.length !== 1) return "not_eligible";

        const verified = await tx.select({ userId: profiles.userId }).from(profiles)
          .where(and(inArray(profiles.userId, [...scope.userIds]), isNotNull(profiles.workEmailVerifiedAt))).limit(1);
        if (verified.length > 0) return "not_eligible";
        await tx.insert(operationalActivityLogs).values({
          actorUserId: input.userId,
          action: BOTH_ROLES_PROMPT_DISMISS_ACTION,
          outcome: "success",
          resourceType: "both_roles_prompt",
          resourceId: matchingResourceIds(scope)[0] ?? `user:${input.userId}`,
          metadata: JSON.stringify({ version: 1, requestId: input.requestId }),
        });
        return "recorded";
      }, { isolationLevel: "read committed" });
    },
    async dismissedAny(userIds) {
      if (userIds.length === 0) return false;
      const own = (await db.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userIds[0])).limit(1))[0];
      const scope = { personId: own?.canonicalPersonId ?? null, userIds };
      const rows = await queries.dismissals(userIds, matchingResourceIds(scope));
      return readAnyBothRolesPromptDismissal(rows, scope);
    },
    async dismissSession(input) {
      return db.transaction(async tx => {
        const scope = await lockedPerson(tx, input.userId);
        if (!scope?.active || scope.userIds.length === 0) return "not_eligible";
        const dismissalRows = await tx.select({
          action: operationalActivityLogs.action,
          actorUserId: operationalActivityLogs.actorUserId,
          outcome: operationalActivityLogs.outcome,
          resourceType: operationalActivityLogs.resourceType,
          resourceId: operationalActivityLogs.resourceId,
          metadata: operationalActivityLogs.metadata,
        }).from(operationalActivityLogs).where(and(
          eq(operationalActivityLogs.action, BOTH_ROLES_PROMPT_DISMISS_ACTION),
          or(
            inArray(operationalActivityLogs.actorUserId, [...scope.userIds]),
            inArray(operationalActivityLogs.resourceId, [...matchingResourceIds(scope)]),
          ),
        ));
        if (readAnyBothRolesPromptDismissal(dismissalRows, scope)) return "replayed";
        const verified = await tx.select({ userId: profiles.userId }).from(profiles)
          .where(and(inArray(profiles.userId, [...scope.userIds]), isNotNull(profiles.workEmailVerifiedAt))).limit(1);
        if (verified.length > 0) return "not_eligible";
        await tx.insert(operationalActivityLogs).values({
          actorUserId: input.userId,
          action: BOTH_ROLES_PROMPT_DISMISS_ACTION,
          outcome: "success",
          resourceType: "both_roles_prompt",
          resourceId: matchingResourceIds(scope)[0] ?? `user:${input.userId}`,
          metadata: JSON.stringify({ version: 2, trigger: "first_session" }),
        });
        return "recorded";
      }, { isolationLevel: "read committed" });
    },
    async recordOffered(input) {
      // BOTH-ROLES-OFFERED-GUARD (owner, 1 Jan 2027): this receipt is written on the read path that decides to offer the
      // sheet, so the same person can reach it twice at once - two tabs, a reload, two app instances opening together.
      // Read-then-insert with no lock let both callers see no receipt and both write one, which double-counts the
      // denominator of the owner's 20-person cohort test. The insert now happens inside the same transaction and the
      // same person row lock the dismissal below already uses, and the existing-receipt check is repeated under that
      // lock: a second writer waits for the first to commit, then finds its row and returns.
      //
      // BOTH-ROLES-OFFERED-UNIQUE (1 Jan 2027): the lock above is a lock, not a constraint - it covers the writers that
      // take it and leaves the invariant invisible to every reader. `activeKey` is now the constraint: the row carries
      // the person key and `operational_activity_active_key_unique` (drizzle/deploy/0198) refuses a second one, and the
      // insert is ON DUPLICATE KEY UPDATE so the loser of a race is a no-op rather than an error. The pre-check below
      // stays because it keeps a replay off the write path entirely; correctness no longer depends on it.
      //
      // What is still not covered: receipts written before the guard, which carry no key, so a count that spans them
      // still needs DISTINCT on the person key.
      await db.transaction(async tx => {
        const scope = await lockedPerson(tx, input.userId);
        if (!scope || scope.userIds.length === 0) return;
        const activeKey = bothRolesOfferedActiveKey(scope);
        if (activeKey === null) return;
        const resourceIds = matchingResourceIds(scope);
        const existing = await tx.select({ id: operationalActivityLogs.id }).from(operationalActivityLogs).where(and(
          eq(operationalActivityLogs.action, BOTH_ROLES_PROMPT_OFFERED_ACTION),
          or(
            inArray(operationalActivityLogs.actorUserId, [...scope.userIds]),
            inArray(operationalActivityLogs.resourceId, [...resourceIds]),
          ),
        )).limit(1);
        if (existing.length > 0) return;
        // The owner reads the two cohorts as separate lines, so the offered row carries which one.
        const created = (await tx.select({ createdAt: users.createdAt }).from(users)
          .where(inArray(users.id, [...scope.userIds])).orderBy(asc(users.id)).limit(1))[0];
        await tx.insert(operationalActivityLogs).values({
          actorUserId: input.userId,
          action: BOTH_ROLES_PROMPT_OFFERED_ACTION,
          outcome: "success",
          resourceType: "both_roles_prompt",
          resourceId: resourceIds[0] ?? `user:${input.userId}`,
          activeKey,
          metadata: JSON.stringify({ version: 2, trigger: input.trigger, cohort: bothRolesOfferCohort(created?.createdAt) }),
        }).onDuplicateKeyUpdate({ set: { activeKey: sql`${operationalActivityLogs.activeKey}` } });
      }, { isolationLevel: "read committed" });
    },
  };
}
