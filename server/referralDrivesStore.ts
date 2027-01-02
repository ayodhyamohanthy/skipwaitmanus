// DRIVE-backend (D-177 / D-476, migration 0139): server-derived publication,
// public read, colleague co-host enrollment and the poster/employer-admin/admin
// takedown. The actor, canonical person and company domain come only from server
// proof; the client sends facts it can see. No money, payout, email thread or
// private contact field is read or written.
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt } from "drizzle-orm";
import {
  canonicalPeople, companyDomains, employerAccounts, profiles, referralDriveCoHosts,
  referralDriveRoles, referralDrives, users,
} from "../drizzle/schema";
import { companyDomainSchema } from "../shared/companies";
import {
  publicReferralDriveSchema, referralDriveCoHostJoinSchema, referralDriveCreateSchema,
  referralDriveExpiresAtFrom, referralDriveSlugSchema, REFERRAL_DRIVES_LIST_MAX,
  type PublicReferralDrive, type ReferralDriveCreate, type ReferralDriveProvenance,
} from "../shared/referralDrives";
import { resolveCompanyIdentities, type CompanyIdentityRecord } from "./companyDirectory";
import { getDb } from "./db";
import { isSandboxAccount } from "../shared/sandboxRequests";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import { isDuplicateKeyError } from "./dbErrors";
import { isVerifiedEmployeeOfCompany } from "./referrerAvailability";

export type ReferralDriveDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type ReferralDriveTx = Parameters<Parameters<ReferralDriveDb["transaction"]>[0]>[0];
type ReadDb = Pick<ReferralDriveDb, "select"> | ReferralDriveTx;

type DriveRow = typeof referralDrives.$inferSelect;
type RoleRow = typeof referralDriveRoles.$inferSelect;

export type ReferralDrivePublishResult =
  | { ok: true; replayed: boolean; drive: PublicReferralDrive }
  | { ok: false; error: "invalid_input" | "not_verified_employee" | "not_available" | "operation_conflict" | "temporarily_unavailable" };
export type ReferralDriveJoinResult =
  | { ok: true; already: boolean }
  | { ok: false; error: "invalid_input" | "not_verified_employee" | "not_available" | "temporarily_unavailable" };
export type ReferralDriveCloseResult =
  | { ok: true; alreadyClosed: boolean }
  | { ok: false; error: "invalid_input" | "not_available" | "temporarily_unavailable" };

export type ReferralDriveStore = {
  publish(input: { userId: number; input: unknown; now: Date }): Promise<ReferralDrivePublishResult>;
  readPublic(input: { slug: string; now: Date }): Promise<PublicReferralDrive | null>;
  listPublic(input: { now: Date }): Promise<PublicReferralDrive[]>;
  joinCoHost(input: { userId: number; slug: string; now: Date }): Promise<ReferralDriveJoinResult>;
  close(input: { userId: number; role?: string | null; slug: string; now: Date }): Promise<ReferralDriveCloseResult>;
};

export type ReferralDriveStoreDeps = {
  /** Display-only directory enrichment; a lookup failure leaves the names null. */
  identities?: (domains: readonly string[]) => Promise<ReadonlyMap<string, CompanyIdentityRecord>>;
  /** Server-generated opaque slug; production uses 144 random bits. */
  slug?: () => string;
};

export type NormalizedReferralDriveRole = {
  position: number;
  title: string;
  provenance: ReferralDriveProvenance;
  roleUrl: string | null;
};

/** Ordered roles 1..n; an omitted employee-shared link is stored as null. */
export function normalizeReferralDriveRoles(input: ReferralDriveCreate): NormalizedReferralDriveRole[] {
  return input.roles.map((role, index) => ({
    position: index + 1,
    title: role.title,
    provenance: role.provenance,
    roleUrl: role.provenance === "career_portal_confirmed" ? role.roleUrl : role.roleUrl ?? null,
  }));
}

/** True when a retry of the same operation carries exactly the stored drive facts. */
export function referralDriveInputMatches(
  stored: {
    companyDomain: string; title: string; teamSummary: string;
    roles: readonly { position: number; title: string; provenance: string; roleUrl: string | null }[];
  },
  companyDomain: string,
  input: ReferralDriveCreate,
): boolean {
  if (stored.companyDomain.trim().toLowerCase() !== companyDomain.trim().toLowerCase()) return false;
  if (stored.title !== input.title || stored.teamSummary !== input.teamSummary) return false;
  const wanted = normalizeReferralDriveRoles(input);
  if (stored.roles.length !== wanted.length) return false;
  const roles = [...stored.roles].sort((a, b) => a.position - b.position);
  return roles.every((role, index) => {
    const expected = wanted[index];
    return Boolean(expected) && role.position === expected!.position && role.title === expected!.title
      && role.provenance === expected!.provenance && (role.roleUrl ?? null) === expected!.roleUrl;
  });
}

/** Active, unexpired and backed by a creator who is still a verified employee there. */
export function isReferralDriveVisible(
  drive: { state: string; expiresAt: Date },
  creatorVerified: boolean,
  now: Date,
): boolean {
  return creatorVerified && drive.state === "active" && drive.expiresAt.getTime() > now.getTime();
}

/** The poster, a SkipWait admin or an approved employer admin for that exact domain. */
export function canTakedownReferralDrive(
  actor: { canonicalPersonId: number | null | undefined; role?: string | null },
  drive: { canonicalPersonId: number; companyDomain: string },
  employerDomains: readonly string[],
): boolean {
  if ((actor.role ?? "").trim().toLowerCase() === "admin") return true;
  if (actor.canonicalPersonId !== null && actor.canonicalPersonId !== undefined && actor.canonicalPersonId === drive.canonicalPersonId) return true;
  const companyDomain = drive.companyDomain.trim().toLowerCase();
  return employerDomains.some(domain => domain.trim().toLowerCase() === companyDomain);
}

const defaultSlug = () => randomBytes(18).toString("base64url");
const isoDate = (value: Date) => value.toISOString();
const normalizeDomain = (value: string) => value.trim().toLowerCase();

type VerifiedEmployee = { domain: string; personId: number };

/** The signed-in person's active canonical person id; undefined when suspended, reviewed or missing. */
async function activePersonId(tx: ReadDb, userId: number): Promise<number | undefined> {
  const [account] = await tx.select({ canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.id, userId)).limit(2);
  if (!account || account.suspended || account.canonicalPersonId === null || !Number.isInteger(account.canonicalPersonId) || account.canonicalPersonId <= 0) return undefined;
  const [person] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended })
    .from(canonicalPeople).where(eq(canonicalPeople.id, account.canonicalPersonId)).limit(2);
  if (!person || person.suspended) return undefined;
  const blocked = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.canonicalPersonId, person.id), eq(users.suspended, true))).limit(1);
  if (blocked.length) return undefined;
  return person.id;
}

/** The actor's server-verified work-email company domain for a current verified employee (D-494: within 30 days, not bounced; D-393 sandbox exempt). */
async function verifiedWorkDomain(tx: ReadDb, userId: number, nowMs: number): Promise<string | undefined> {
  const [profile] = await tx.select({
    accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain,
    workEmailVerifiedAt: profiles.workEmailVerifiedAt, workEmailBouncedAt: profiles.workEmailBouncedAt,
    accountEmail: users.email,
  }).from(profiles).innerJoin(users, eq(users.id, profiles.userId)).where(eq(profiles.userId, userId)).limit(2);
  if (!profile || profile.workEmailBouncedAt || !profile.workEmailDomain) return undefined;
  if (!isSandboxAccount(profile.accountEmail) && !isReferrerReverifyCurrent(profile.workEmailVerifiedAt, nowMs, profile.workEmailBouncedAt)) return undefined;
  const domain = companyDomainSchema.safeParse(normalizeDomain(profile.workEmailDomain));
  if (!domain.success || !isVerifiedEmployeeOfCompany(profile, domain.data)) return undefined;
  return domain.data;
}

/** A canonical person is still authorized when one active login is a current verified employee there (D-494; D-393 sandbox exempt). */
async function creatorAuthorized(tx: ReadDb, canonicalPersonId: number, companyDomain: string, nowMs: number): Promise<boolean> {
  const [person] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended })
    .from(canonicalPeople).where(eq(canonicalPeople.id, canonicalPersonId)).limit(2);
  if (!person || person.suspended) return false;
  const blocked = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.canonicalPersonId, canonicalPersonId), eq(users.suspended, true))).limit(1);
  if (blocked.length) return false;
  const rows = await tx.select({
    accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain,
    workEmailVerifiedAt: profiles.workEmailVerifiedAt, workEmailBouncedAt: profiles.workEmailBouncedAt,
    accountEmail: users.email,
  }).from(users).innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(eq(users.canonicalPersonId, canonicalPersonId), eq(users.suspended, false))).limit(100);
  const wanted = normalizeDomain(companyDomain);
  return rows.some(row => !row.workEmailBouncedAt && typeof row.workEmailDomain === "string"
    && normalizeDomain(row.workEmailDomain) === wanted && isVerifiedEmployeeOfCompany(row, wanted)
    && (isSandboxAccount(row.accountEmail) || isReferrerReverifyCurrent(row.workEmailVerifiedAt, nowMs, row.workEmailBouncedAt)));
}

async function rolesOf(tx: ReadDb, driveId: number): Promise<RoleRow[]> {
  return tx.select().from(referralDriveRoles).where(eq(referralDriveRoles.driveId, driveId))
    .orderBy(asc(referralDriveRoles.position)).limit(11);
}

/** Approved employer admins act for their billing-email domain and its listed directory company. */
async function employerAdminDomains(tx: ReadDb, userId: number): Promise<string[]> {
  const [account] = await tx.select({ billingEmail: employerAccounts.billingEmail }).from(employerAccounts)
    .where(and(eq(employerAccounts.userId, userId), eq(employerAccounts.approvalStatus, "approved"))).limit(2);
  if (!account) return [];
  const at = account.billingEmail.lastIndexOf("@");
  const billingDomain = at > 0 ? normalizeDomain(account.billingEmail.slice(at + 1)) : "";
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(billingDomain)) return [];
  const domains = new Set<string>([billingDomain]);
  const listed = await tx.select({ companyId: companyDomains.companyId }).from(companyDomains)
    .where(eq(companyDomains.domain, billingDomain)).limit(2);
  if (listed.length === 1) {
    const family = await tx.select({ domain: companyDomains.domain }).from(companyDomains)
      .where(eq(companyDomains.companyId, listed[0]!.companyId)).limit(100);
    for (const row of family) domains.add(normalizeDomain(row.domain));
  }
  return Array.from(domains);
}

/** Builds the strict public allow-list from stored rows; enrichment is display-only. */
async function publicDriveView(
  drive: DriveRow,
  roles: readonly RoleRow[],
  lookup: (domains: readonly string[]) => Promise<ReadonlyMap<string, CompanyIdentityRecord>>,
): Promise<PublicReferralDrive> {
  let identity: CompanyIdentityRecord | undefined;
  try {
    identity = (await lookup([drive.companyDomain])).get(drive.companyDomain);
  } catch {
    identity = undefined;
  }
  return publicReferralDriveSchema.parse({
    slug: drive.slug,
    companyDomain: drive.companyDomain,
    companyName: identity?.name ?? null,
    companyInitials: identity?.initials ?? null,
    employeeVerified: true,
    title: drive.title,
    teamSummary: drive.teamSummary,
    roles: roles.map(role => ({
      id: role.id, position: role.position, title: role.title,
      provenance: role.provenance, roleUrl: role.roleUrl ?? null,
    })),
    createdAt: isoDate(drive.createdAt),
    publishedAt: isoDate(drive.publishedAt),
    expiresAt: isoDate(drive.expiresAt),
  });
}

const publicRoles = (roles: readonly RoleRow[]) => roles.map(role => ({
  id: role.id, position: role.position, title: role.title, provenance: role.provenance, roleUrl: role.roleUrl ?? null,
}));

export function createReferralDriveStore(db: ReferralDriveDb, deps: ReferralDriveStoreDeps = {}): ReferralDriveStore {
  const lookup = deps.identities ?? resolveCompanyIdentities;
  const newSlug = deps.slug ?? defaultSlug;
  const view = (drive: DriveRow, roles: readonly RoleRow[]) => publicDriveView(drive, roles, lookup);

  async function publishInTransaction(tx: ReferralDriveTx, userId: number, input: ReferralDriveCreate, now: Date): Promise<ReferralDrivePublishResult> {
    const personId = await activePersonId(tx, userId);
    if (personId === undefined) return { ok: false, error: "not_verified_employee" };
    const domain = await verifiedWorkDomain(tx, userId, now.getTime());
    if (!domain) return { ok: false, error: "not_verified_employee" };
    const existing = await tx.select().from(referralDrives)
      .where(and(eq(referralDrives.canonicalPersonId, personId), eq(referralDrives.operationId, input.idempotencyKey))).limit(2);
    if (existing.length > 1) throw new Error("Ambiguous drive operation");
    const prior = existing[0];
    if (prior) {
      const stored = await rolesOf(tx, prior.id);
      if (!referralDriveInputMatches({ ...prior, roles: publicRoles(stored) }, domain, input)) {
        return { ok: false, error: "operation_conflict" };
      }
      return { ok: true, replayed: true, drive: await view(prior, stored) };
    }
    const roles = normalizeReferralDriveRoles(input);
    const slug = referralDriveSlugSchema.parse(newSlug());
    const expiresAt = referralDriveExpiresAtFrom(now);
    const inserted = await tx.insert(referralDrives).values({
      slug, canonicalPersonId: personId, operationId: input.idempotencyKey, companyDomain: domain,
      title: input.title, teamSummary: input.teamSummary, state: "active", publishAttestation: 1,
      createdAt: now, publishedAt: now, expiresAt, closedAt: null,
    });
    const driveId = Number(inserted[0]?.insertId);
    if (!Number.isSafeInteger(driveId) || driveId <= 0) throw new Error("Missing drive id");
    await tx.insert(referralDriveRoles).values(roles.map(role => ({ driveId, ...role })));
    const stored = await rolesOf(tx, driveId);
    return {
      ok: true, replayed: false,
      drive: await view({
        id: driveId, slug, canonicalPersonId: personId, operationId: input.idempotencyKey, companyDomain: domain,
        title: input.title, teamSummary: input.teamSummary, state: "active", publishAttestation: 1,
        createdAt: now, publishedAt: now, expiresAt, closedAt: null,
      }, stored),
    };
  }

  async function publish({ userId, input, now }: { userId: number; input: unknown; now: Date }): Promise<ReferralDrivePublishResult> {
    const parsed = referralDriveCreateSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "invalid_input" };
    const create = parsed.data;
    try {
      return await db.transaction(tx => publishInTransaction(tx, userId, create, now));
    } catch (error) {
      if (!isDuplicateKeyError(error)) return { ok: false, error: "temporarily_unavailable" };
      // The failed transaction rolled back; read the committed winner in a new read-only transaction.
      try {
        return await db.transaction(async tx => {
          const personId = await activePersonId(tx, userId);
          if (personId === undefined) return { ok: false, error: "not_verified_employee" } as const;
          const existing = await tx.select().from(referralDrives)
            .where(and(eq(referralDrives.canonicalPersonId, personId), eq(referralDrives.operationId, create.idempotencyKey))).limit(2);
          if (existing.length > 1) return { ok: false, error: "temporarily_unavailable" } as const;
          const prior = existing[0];
          if (!prior) return { ok: false, error: "temporarily_unavailable" } as const;
          const domain = await verifiedWorkDomain(tx, userId, now.getTime());
          const stored = await rolesOf(tx, prior.id);
          if (!domain || !referralDriveInputMatches({ ...prior, roles: publicRoles(stored) }, domain, create)) {
            return { ok: false, error: "operation_conflict" } as const;
          }
          return { ok: true, replayed: true, drive: await view(prior, stored) } as const;
        }, { isolationLevel: "read committed", accessMode: "read only" });
      } catch {
        return { ok: false, error: "temporarily_unavailable" };
      }
    }
  }

  async function readPublic({ slug, now }: { slug: string; now: Date }): Promise<PublicReferralDrive | null> {
    const parsed = referralDriveSlugSchema.safeParse(slug);
    if (!parsed.success) return null;
    const [drive] = await db.select().from(referralDrives).where(eq(referralDrives.slug, parsed.data)).limit(2);
    if (!drive) return null;
    const authorized = await creatorAuthorized(db, drive.canonicalPersonId, drive.companyDomain, now.getTime());
    if (!isReferralDriveVisible(drive, authorized, now)) return null;
    const roles = await rolesOf(db, drive.id);
    if (roles.length === 0) return null;
    return view(drive, roles);
  }

  /** WALL-front (D-569): active, unexpired drives whose creator is still a verified employee, newest first. */
  async function listPublic({ now }: { now: Date }): Promise<PublicReferralDrive[]> {
    const rows = await db.select().from(referralDrives)
      .where(and(eq(referralDrives.state, "active"), gt(referralDrives.expiresAt, now)))
      .orderBy(desc(referralDrives.publishedAt), desc(referralDrives.id))
      .limit(REFERRAL_DRIVES_LIST_MAX);
    const drives: PublicReferralDrive[] = [];
    for (const drive of rows) {
      if (drive.state !== "active" || drive.expiresAt.getTime() <= now.getTime()) continue;
      const authorized = await creatorAuthorized(db, drive.canonicalPersonId, drive.companyDomain, now.getTime());
      if (!isReferralDriveVisible(drive, authorized, now)) continue;
      const roles = await rolesOf(db, drive.id);
      if (roles.length === 0) continue;
      drives.push(await view(drive, roles));
    }
    return drives;
  }

  async function joinCoHost({ userId, slug, now }: { userId: number; slug: string; now: Date }): Promise<ReferralDriveJoinResult> {
    const parsed = referralDriveCoHostJoinSchema.safeParse({ slug });
    if (!parsed.success) return { ok: false, error: "invalid_input" };
    try {
      return await db.transaction(async tx => {
        const [drive] = await tx.select().from(referralDrives)
          .where(eq(referralDrives.slug, parsed.data.slug)).limit(2).for("update");
        if (!drive) return { ok: false, error: "not_available" } as const;
        if (!isReferralDriveVisible(drive, await creatorAuthorized(tx, drive.canonicalPersonId, drive.companyDomain, now.getTime()), now)) {
          return { ok: false, error: "not_available" } as const;
        }
        const personId = await activePersonId(tx, userId);
        if (personId === undefined) return { ok: false, error: "not_available" } as const;
        const domain = await verifiedWorkDomain(tx, userId, now.getTime());
        if (!domain || domain !== normalizeDomain(drive.companyDomain)) return { ok: false, error: "not_verified_employee" } as const;
        // The creator is the host; a co-host row is for a colleague, so joining again is a replay.
        if (personId === drive.canonicalPersonId) return { ok: true, already: true } as const;
        const existing = await tx.select({ driveId: referralDriveCoHosts.driveId }).from(referralDriveCoHosts)
          .where(and(eq(referralDriveCoHosts.driveId, drive.id), eq(referralDriveCoHosts.canonicalPersonId, personId))).limit(2);
        if (existing.length) return { ok: true, already: true } as const;
        try {
          await tx.insert(referralDriveCoHosts).values({
            driveId: drive.id, canonicalPersonId: personId, verifiedDomain: domain, joinedAt: now,
          });
        } catch (error) {
          if (!isDuplicateKeyError(error)) throw error;
          return { ok: true, already: true } as const;
        }
        return { ok: true, already: false } as const;
      });
    } catch {
      return { ok: false, error: "temporarily_unavailable" };
    }
  }

  async function close({ userId, role, slug, now }: { userId: number; role?: string | null; slug: string; now: Date }): Promise<ReferralDriveCloseResult> {
    const parsed = referralDriveSlugSchema.safeParse(slug);
    if (!parsed.success) return { ok: false, error: "invalid_input" };
    try {
      return await db.transaction(async tx => {
        const [drive] = await tx.select().from(referralDrives)
          .where(eq(referralDrives.slug, parsed.data)).limit(2).for("update");
        if (!drive) return { ok: false, error: "not_available" } as const;
        const personId = await activePersonId(tx, userId);
        const employerDomains = (role ?? "").trim().toLowerCase() === "admin" ? [] : await employerAdminDomains(tx, userId);
        if (!canTakedownReferralDrive({ canonicalPersonId: personId ?? null, role }, drive, employerDomains)) {
          return { ok: false, error: "not_available" } as const;
        }
        if (drive.state === "closed") return { ok: true, alreadyClosed: true } as const;
        await tx.update(referralDrives).set({ state: "closed", closedAt: now })
          .where(eq(referralDrives.id, drive.id));
        return { ok: true, alreadyClosed: false } as const;
      });
    } catch {
      return { ok: false, error: "temporarily_unavailable" };
    }
  }

  return { publish, readPublic, listPublic, joinCoHost, close };
}
