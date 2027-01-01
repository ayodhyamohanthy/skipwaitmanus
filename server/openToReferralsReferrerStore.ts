// OPEN-referrer-cards (D-425, D-471, D-531): the storage boundary for the referrer card read and
// the role-tied interest write. The service never touches Drizzle directly; it runs inside one
// transaction here, so every privacy input (consent history, aliases, work emails, blocks, roles)
// is read from one locked snapshot.
//
// Locking rule (packet "safe locking/gap-range reads"): external block and work-email writers do
// not share an OPEN mutex. The adapter opens every transaction with MySQL SERIALIZABLE isolation
// and reads the privacy inputs with FOR SHARE, so InnoDB converts the plain reads into shared
// next-key locks: a concurrent block insert, work-email change, consent write, role close or
// suspension update in any scanned range waits for this transaction to commit (and a writer that
// already holds the row makes the read wait for it). No card or interest decision is made from an
// unlocked or partially refreshed snapshot.
import { and, asc, eq, inArray, isNull, like, or, sql } from "drizzle-orm";
import {
  canonicalPeople, catalogJobs, companies, companyDomains, companyJobSources, openReferralCardGrants,
  openReferralConsents, openReferralInterests, openReferralOutbox, openReferralTargets,
  openReferralWeekCounters, profiles, userBlocks, users,
} from "../drizzle/schema";
import { getDb, likeSearchPattern } from "./db";

export type OpenReferralReferrerDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type OpenReferralReferrerTx = Parameters<Parameters<OpenReferralReferrerDb["transaction"]>[0]>[0];

const ID_CHUNK = 200;

function chunks<Value>(values: readonly Value[], size: number): Value[][] {
  const result: Value[][] = [];
  for (let offset = 0; offset < values.length; offset += size) result.push(values.slice(offset, offset + size));
  return result;
}

export type OpenReferralViewerAccount = {
  readonly userId: number;
  readonly email: string | null;
  readonly suspended: boolean;
  readonly canonicalPersonId: number | null;
};

export type OpenReferralCanonicalPersonRecord = { readonly id: number; readonly suspended: boolean };

export type OpenReferralAliasRecord = {
  readonly userId: number;
  readonly suspended: boolean;
  readonly email: string | null;
};

export type OpenReferralProfileRecord = {
  readonly userId: number;
  readonly accountType: string | null;
  readonly workEmailDomain: string | null;
  readonly workEmailVerifiedAt: Date | null;
  readonly workEmailBouncedAt: Date | null;
};

export type OpenReferralDirectoryCompanyRecord = {
  readonly companyId: number;
  readonly slug: string;
  readonly name: string;
  readonly listed: boolean;
  readonly domains: readonly string[];
};

export type OpenReferralConsentRecord = {
  readonly id: number;
  readonly canonicalPersonId: number;
  readonly policyVersion: string;
  readonly consent: boolean;
  readonly jobFunction: string | null;
  readonly levelBand: string | null;
  readonly preferenceKind: string | null;
  readonly countryCode: string | null;
  readonly targets: readonly { readonly companyId: number; readonly catalogJobId: number }[];
};

export type OpenReferralPersonRecord = {
  readonly canonicalPersonId: number;
  readonly personSuspended: boolean;
  readonly aliases: readonly OpenReferralAliasRecord[];
  readonly workEmails: readonly { readonly workEmailDomain: string | null; readonly workEmailVerifiedAt: Date | null }[];
};

export type OpenReferralRoleRecord = {
  readonly catalogJobId: number;
  readonly companyId: number;
  readonly title: string;
  readonly open: boolean;
};

export type OpenReferralBlockRecord = { readonly blockerUserId: number; readonly blockedUserId: number };

export type OpenReferralCardGrantRecord = {
  readonly tokenHash: string;
  readonly referrerPersonId: number;
  readonly seekerPersonId: number;
  readonly consentId: number;
  readonly companyId: number;
  readonly expiresAt: Date;
  readonly createdAt: Date;
};

export type NewOpenReferralCardGrant = OpenReferralCardGrantRecord;

export type OpenReferralInterestRecord = {
  readonly id: number;
  readonly publicRef: string;
  readonly referrerPersonId: number;
  readonly seekerPersonId: number;
  readonly consentId: number;
  readonly companyId: number;
  readonly catalogJobId: number;
  readonly cardTokenHash: string;
  readonly idempotencyKey: string;
  readonly state: "open" | "accepted" | "closed";
  readonly createdAt: Date;
  readonly expiresAt: Date;
};

export type NewOpenReferralInterest = {
  readonly publicRef: string;
  readonly referrerPersonId: number;
  readonly seekerPersonId: number;
  readonly consentId: number;
  readonly companyId: number;
  readonly catalogJobId: number;
  readonly cardTokenHash: string;
  readonly idempotencyKey: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
};

export type OpenReferralOutboxEventName =
  | "consent_granted" | "consent_revoked" | "cards_viewed" | "interest_created"
  | "interest_accepted" | "interest_closed" | "request_created";

export type OpenReferralOutboxEvent = {
  readonly eventKey: string;
  readonly eventName: OpenReferralOutboxEventName;
  readonly consentId: number;
  readonly interestId: number | null;
  readonly createdAt: Date;
};

export interface OpenReferralReferrerTransaction {
  loadViewerAccount(userId: number): Promise<OpenReferralViewerAccount | null>;
  loadCanonicalPerson(personId: number): Promise<OpenReferralCanonicalPersonRecord | null>;
  loadPersonAliases(personId: number): Promise<readonly OpenReferralAliasRecord[]>;
  loadProfile(userId: number): Promise<OpenReferralProfileRecord | null>;
  loadDirectoryCompany(domain: string): Promise<OpenReferralDirectoryCompanyRecord | null>;
  loadConsentHistory(): Promise<readonly OpenReferralConsentRecord[]>;
  loadPeople(personIds: readonly number[]): Promise<readonly OpenReferralPersonRecord[] | null>;
  loadRoles(catalogJobIds: readonly number[]): Promise<readonly OpenReferralRoleRecord[] | null>;
  loadBlocksForUsers(userIds: readonly number[]): Promise<readonly OpenReferralBlockRecord[] | null>;
  listOpenCompanyRoles(companyId: number, input: { readonly q?: string; readonly page: number; readonly limit: number }): Promise<{
    readonly roles: readonly OpenReferralRoleRecord[];
    readonly hasMore: boolean;
  }>;
  insertCardGrants(grants: readonly NewOpenReferralCardGrant[]): Promise<void>;
  findCardGrant(tokenHash: string): Promise<OpenReferralCardGrantRecord | null>;
  findInterestByIdempotency(referrerPersonId: number, idempotencyKey: string): Promise<OpenReferralInterestRecord | null>;
  findOpenInterest(referrerPersonId: number, seekerPersonId: number): Promise<OpenReferralInterestRecord | null>;
  /** Creates the UTC-Monday row when absent and locks it for the rest of the transaction; returns the current count. */
  lockWeekCounter(referrerPersonId: number, weekStart: string): Promise<number>;
  incrementWeekCounter(referrerPersonId: number, weekStart: string): Promise<void>;
  insertInterest(input: NewOpenReferralInterest): Promise<{ readonly id: number }>;
  insertOutboxEvent(input: OpenReferralOutboxEvent): Promise<void>;
}

export interface OpenReferralReferrerStore {
  transaction<T>(operation: (tx: OpenReferralReferrerTransaction) => Promise<T>): Promise<T>;
}

function createDrizzleTransaction(tx: OpenReferralReferrerTx): OpenReferralReferrerTransaction {
  return {
    async loadViewerAccount(userId) {
      const rows = await tx.select({
        userId: users.id, email: users.email, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId,
      }).from(users).where(eq(users.id, userId)).limit(1).for("share");
      return rows[0] ?? null;
    },
    async loadCanonicalPerson(personId) {
      const rows = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended })
        .from(canonicalPeople).where(eq(canonicalPeople.id, personId)).limit(1).for("share");
      return rows[0] ?? null;
    },
    async loadPersonAliases(personId) {
      return tx.select({ userId: users.id, suspended: users.suspended, email: users.email }).from(users)
        .where(eq(users.canonicalPersonId, personId)).orderBy(asc(users.id)).for("share");
    },
    async loadProfile(userId) {
      const rows = await tx.select({
        userId: profiles.userId, accountType: profiles.accountType,
        workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt,
        workEmailBouncedAt: profiles.workEmailBouncedAt,
      }).from(profiles).where(eq(profiles.userId, userId)).limit(1).for("share");
      return rows[0] ?? null;
    },
    async loadDirectoryCompany(domain) {
      const normalized = domain.trim().toLowerCase();
      const owners = await tx.select({
        companyId: companies.id, slug: companies.slug, name: companies.name, status: companies.status,
      }).from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId))
        .where(eq(companyDomains.domain, normalized)).limit(1).for("share");
      const owner = owners[0];
      if (!owner) return null;
      const domains = await tx.select({ domain: companyDomains.domain }).from(companyDomains)
        .where(eq(companyDomains.companyId, owner.companyId)).orderBy(asc(companyDomains.domain)).for("share");
      return {
        companyId: owner.companyId, slug: owner.slug, name: owner.name, listed: owner.status === "listed",
        domains: domains.map(row => row.domain.trim().toLowerCase()).filter(value => value.length > 0),
      };
    },
    async loadConsentHistory() {
      const consentRows = await tx.select({
        id: openReferralConsents.id, canonicalPersonId: openReferralConsents.canonicalPersonId,
        policyVersion: openReferralConsents.policyVersion, consent: openReferralConsents.consent,
        jobFunction: openReferralConsents.jobFunction, levelBand: openReferralConsents.levelBand,
        preferenceKind: openReferralConsents.preferenceKind, countryCode: openReferralConsents.countryCode,
      }).from(openReferralConsents).orderBy(asc(openReferralConsents.id)).for("share");
      const targetRows = await tx.select({
        consentId: openReferralTargets.consentId, companyId: openReferralTargets.companyId, catalogJobId: openReferralTargets.catalogJobId,
      }).from(openReferralTargets).orderBy(asc(openReferralTargets.consentId), asc(openReferralTargets.catalogJobId)).for("share");
      const targetsByConsent = new Map<number, { companyId: number; catalogJobId: number }[]>();
      for (const target of targetRows) {
        const list = targetsByConsent.get(target.consentId) ?? [];
        list.push({ companyId: target.companyId, catalogJobId: target.catalogJobId });
        targetsByConsent.set(target.consentId, list);
      }
      return consentRows.map(row => ({ ...row, targets: targetsByConsent.get(row.id) ?? [] }));
    },
    async loadPeople(personIds) {
      const ids = Array.from(new Set(personIds.filter(id => Number.isInteger(id) && id > 0)));
      if (ids.length === 0) return [];
      const people = new Map<number, { personSuspended: boolean; aliases: OpenReferralAliasRecord[] }>();
      for (const chunk of chunks(ids, ID_CHUNK)) {
        const peopleRows = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended })
          .from(canonicalPeople).where(inArray(canonicalPeople.id, chunk)).for("share");
        for (const row of peopleRows) people.set(row.id, { personSuspended: row.suspended, aliases: [] });
        const aliasRows = await tx.select({
          canonicalPersonId: users.canonicalPersonId, userId: users.id, suspended: users.suspended, email: users.email,
        }).from(users).where(inArray(users.canonicalPersonId, chunk)).orderBy(asc(users.id)).for("share");
        for (const row of aliasRows) {
          const person = row.canonicalPersonId === null ? undefined : people.get(row.canonicalPersonId);
          person?.aliases.push({ userId: row.userId, suspended: row.suspended, email: row.email });
        }
      }
      const userIds = Array.from(new Set(Array.from(people.values()).flatMap(person => person.aliases.map(alias => alias.userId))));
      const profilesByUser = new Map<number, { workEmailDomain: string | null; workEmailVerifiedAt: Date | null }>();
      for (const chunk of chunks(userIds, ID_CHUNK)) {
        const profileRows = await tx.select({
          userId: profiles.userId, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt,
        }).from(profiles).where(inArray(profiles.userId, chunk)).for("share");
        for (const row of profileRows) profilesByUser.set(row.userId, { workEmailDomain: row.workEmailDomain, workEmailVerifiedAt: row.workEmailVerifiedAt });
      }
      return Array.from(people.entries()).flatMap(([canonicalPersonId, person]): OpenReferralPersonRecord[] => {
        if (person.aliases.length === 0) return [];
        return [{
          canonicalPersonId, personSuspended: person.personSuspended, aliases: person.aliases,
          workEmails: person.aliases.map(alias => profilesByUser.get(alias.userId) ?? { workEmailDomain: null, workEmailVerifiedAt: null }),
        }];
      });
    },
    async loadRoles(catalogJobIds) {
      const ids = Array.from(new Set(catalogJobIds.filter(id => Number.isInteger(id) && id > 0)));
      if (ids.length === 0) return [];
      const result: OpenReferralRoleRecord[] = [];
      for (const chunk of chunks(ids, ID_CHUNK)) {
        const rows = await tx.select({
          catalogJobId: catalogJobs.id, companyId: catalogJobs.companyId, title: catalogJobs.title,
          closedAt: catalogJobs.closedAt, sourceStatus: companyJobSources.status,
        }).from(catalogJobs).innerJoin(companyJobSources, and(
          eq(companyJobSources.id, catalogJobs.sourceId), eq(companyJobSources.companyId, catalogJobs.companyId),
        )).where(inArray(catalogJobs.id, chunk)).for("share");
        for (const row of rows) {
          result.push({
            catalogJobId: row.catalogJobId, companyId: row.companyId, title: row.title,
            open: row.closedAt === null && row.sourceStatus === "verified",
          });
        }
      }
      return result;
    },
    async loadBlocksForUsers(userIds) {
      const ids = Array.from(new Set(userIds.filter(id => Number.isInteger(id) && id > 0)));
      if (ids.length === 0) return [];
      const pairs = new Map<string, OpenReferralBlockRecord>();
      for (const chunk of chunks(ids, ID_CHUNK)) {
        const rows = await tx.select({ blockerUserId: userBlocks.blockerUserId, blockedUserId: userBlocks.blockedUserId })
          .from(userBlocks).where(or(inArray(userBlocks.blockerUserId, chunk), inArray(userBlocks.blockedUserId, chunk)))
          .for("share");
        for (const row of rows) pairs.set(`${row.blockerUserId}:${row.blockedUserId}`, row);
      }
      return Array.from(pairs.values());
    },
    async listOpenCompanyRoles(companyId, input) {
      const clauses = [
        eq(catalogJobs.companyId, companyId),
        eq(companyJobSources.companyId, companyId),
        eq(companyJobSources.status, "verified"),
        isNull(catalogJobs.closedAt),
      ];
      if (input.q) clauses.push(like(catalogJobs.title, likeSearchPattern(input.q)));
      const rows = await tx.select({
        catalogJobId: catalogJobs.id, companyId: catalogJobs.companyId, title: catalogJobs.title,
        closedAt: catalogJobs.closedAt, sourceStatus: companyJobSources.status,
      }).from(catalogJobs).innerJoin(companyJobSources, and(
        eq(companyJobSources.id, catalogJobs.sourceId), eq(companyJobSources.companyId, catalogJobs.companyId),
      )).where(and(...clauses)).orderBy(asc(catalogJobs.title), asc(catalogJobs.id))
        .limit(input.limit + 1).offset(input.page * input.limit);
      const visible = rows.slice(0, input.limit);
      return {
        roles: visible.map(row => ({
          catalogJobId: row.catalogJobId, companyId: row.companyId, title: row.title,
          open: row.closedAt === null && row.sourceStatus === "verified",
        })),
        hasMore: rows.length > input.limit,
      };
    },
    async insertCardGrants(grants) {
      if (grants.length === 0) return;
      await tx.insert(openReferralCardGrants).values(grants.map(grant => ({
        tokenHash: grant.tokenHash, referrerPersonId: grant.referrerPersonId, seekerPersonId: grant.seekerPersonId,
        consentId: grant.consentId, companyId: grant.companyId, expiresAt: grant.expiresAt, createdAt: grant.createdAt,
      })));
    },
    async findCardGrant(tokenHash) {
      const rows = await tx.select({
        tokenHash: openReferralCardGrants.tokenHash, referrerPersonId: openReferralCardGrants.referrerPersonId,
        seekerPersonId: openReferralCardGrants.seekerPersonId, consentId: openReferralCardGrants.consentId,
        companyId: openReferralCardGrants.companyId, expiresAt: openReferralCardGrants.expiresAt, createdAt: openReferralCardGrants.createdAt,
      }).from(openReferralCardGrants).where(eq(openReferralCardGrants.tokenHash, tokenHash)).limit(1).for("share");
      return rows[0] ?? null;
    },
    async findInterestByIdempotency(referrerPersonId, idempotencyKey) {
      const rows = await tx.select(interestColumns()).from(openReferralInterests)
        .where(and(eq(openReferralInterests.referrerPersonId, referrerPersonId), eq(openReferralInterests.idempotencyKey, idempotencyKey)))
        .limit(1).for("share");
      return rows[0] ?? null;
    },
    async findOpenInterest(referrerPersonId, seekerPersonId) {
      const rows = await tx.select(interestColumns()).from(openReferralInterests)
        .where(and(
          eq(openReferralInterests.referrerPersonId, referrerPersonId),
          eq(openReferralInterests.seekerPersonId, seekerPersonId),
          eq(openReferralInterests.state, "open"),
        )).limit(1).for("share");
      return rows[0] ?? null;
    },
    async lockWeekCounter(referrerPersonId, weekStart) {
      await tx.insert(openReferralWeekCounters).values({ referrerPersonId, weekStart, used: 0 })
        .onDuplicateKeyUpdate({ set: { used: sql`${openReferralWeekCounters.used}` } });
      const rows = await tx.select({ used: openReferralWeekCounters.used }).from(openReferralWeekCounters)
        .where(and(eq(openReferralWeekCounters.referrerPersonId, referrerPersonId), eq(openReferralWeekCounters.weekStart, weekStart)))
        .limit(1).for("update");
      return rows[0]?.used ?? 0;
    },
    async incrementWeekCounter(referrerPersonId, weekStart) {
      await tx.update(openReferralWeekCounters).set({ used: sql`${openReferralWeekCounters.used} + 1` })
        .where(and(eq(openReferralWeekCounters.referrerPersonId, referrerPersonId), eq(openReferralWeekCounters.weekStart, weekStart)));
    },
    async insertInterest(input) {
      const inserted = await tx.insert(openReferralInterests).values({
        publicRef: input.publicRef, referrerPersonId: input.referrerPersonId, seekerPersonId: input.seekerPersonId,
        consentId: input.consentId, companyId: input.companyId, catalogJobId: input.catalogJobId,
        cardTokenHash: input.cardTokenHash, idempotencyKey: input.idempotencyKey, state: "open",
        createdAt: input.createdAt, expiresAt: input.expiresAt,
      });
      return { id: Number(inserted[0]?.insertId ?? 0) };
    },
    async insertOutboxEvent(input) {
      await tx.insert(openReferralOutbox).values({
        eventKey: input.eventKey, eventName: input.eventName, consentId: input.consentId,
        interestId: input.interestId, createdAt: input.createdAt,
      });
    },
  };
}

function interestColumns() {
  return {
    id: openReferralInterests.id, publicRef: openReferralInterests.publicRef,
    referrerPersonId: openReferralInterests.referrerPersonId, seekerPersonId: openReferralInterests.seekerPersonId,
    consentId: openReferralInterests.consentId, companyId: openReferralInterests.companyId,
    catalogJobId: openReferralInterests.catalogJobId, cardTokenHash: openReferralInterests.cardTokenHash,
    idempotencyKey: openReferralInterests.idempotencyKey, state: openReferralInterests.state,
    createdAt: openReferralInterests.createdAt, expiresAt: openReferralInterests.expiresAt,
  };
}

/**
 * SERIALIZABLE gives the locked read snapshot; FOR SHARE in the queries makes the same intent explicit
 * when a caller hands this adapter another database handle. Every transaction is short (one read page
 * or one interest write) and rolls back whole on any error or unique-key loss.
 */
export function drizzleOpenReferralReferrerStore(database: OpenReferralReferrerDb): OpenReferralReferrerStore {
  return {
    transaction<T>(operation: (tx: OpenReferralReferrerTransaction) => Promise<T>): Promise<T> {
      return database.transaction(async tx => operation(createDrizzleTransaction(tx)), {
        isolationLevel: "serializable",
      });
    },
  };
}

/** Production store: resolves the cached Drizzle connection on each transaction, never at module load. */
export function createDrizzleOpenReferralReferrerStore(): OpenReferralReferrerStore {
  return {
    async transaction<T>(operation: (tx: OpenReferralReferrerTransaction) => Promise<T>): Promise<T> {
      const database = await getDb();
      if (!database) throw new Error("Open referrals database unavailable");
      return drizzleOpenReferralReferrerStore(database).transaction(operation);
    },
  };
}

/**
 * BUG-3154: the slug of the listed company that owns this exact work-email domain, or null. A
 * plain read for the home's availability answer; the card routes still run their own locked
 * viewer gate. Throws when the database is unavailable so the caller can fail closed.
 */
export async function findListedOpenReferralCompanySlug(domain: string): Promise<string | null> {
  const normalized = domain.trim().toLowerCase();
  if (!normalized) return null;
  const database = await getDb();
  if (!database) throw new Error("Open referrals database unavailable");
  const owners = await database.select({ slug: companies.slug }).from(companyDomains)
    .innerJoin(companies, eq(companies.id, companyDomains.companyId))
    .where(and(eq(companyDomains.domain, normalized), eq(companies.status, "listed"))).limit(1);
  return owners[0]?.slug ?? null;
}
