// CIRCLE-backend (D-476, migration 0165): Trusted Referral Circles store.
// The server derives the actor's canonical person and every invite digest; a client
// sends only the shared strict contracts. Invite codes are derived-but-never-stored
// bearers: only SHA-256 hex digests live in the database, so an idempotent create or
// rotation replay reproduces the same link without a plaintext column or token log.
// Aggregates run through the shared viewer-scoped helper (canonical dedupe, D-414
// own-employer exclusion, blocks, suspension and the k=3 floor). No money, priority,
// contact list, resume or external message is read or written.
import { createHash, createHmac, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import {
  canonicalPeople, companies, companyDomains, jobs, profiles, referralCircleMembers, referralCircles,
  referralRequests, userBlocks, users,
} from "../drizzle/schema";
import { companySlugFromDomain, companySlugSchema } from "../shared/companies";
import type { PersonWorkEmail } from "../shared/ownEmployer";
import {
  REFERRAL_CIRCLE_KINDS, REFERRAL_CIRCLE_MAX_MEMBERS, aggregateReferralCircleCompanies,
  canAdmitReferralCircleMember, referralCircleCreateInputSchema, referralCircleCreateResponseSchema,
  referralCircleInviteCodeSchema, referralCircleInvitePath, referralCircleJoinInputSchema,
  referralCircleJoinResponseSchema, referralCircleLeaveInputSchema, referralCircleLeaveResponseSchema,
  referralCircleMembershipSchema, referralCircleRevokeInviteInputSchema,
  referralCircleRevokeInviteResponseSchema, referralCircleSummariesResponseSchema, referralCircleSummarySchema,
  type CircleAggregateCompany, type CircleAggregateMember, type CircleAggregateOpenRequest,
  type ReferralCircleCompanyAggregate, type ReferralCircleKind, type ReferralCircleMembership,
  type ReferralCircleRole, type ReferralCircleSummary,
} from "../shared/referralCircles";
import type { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";

export type ReferralCircleDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type ReferralCircleTx = Parameters<Parameters<ReferralCircleDb["transaction"]>[0]>[0];
type ReadDb = Pick<ReferralCircleDb, "select"> | ReferralCircleTx;

export type ReferralCircleStoreError =
  | "invalid_input" | "not_available" | "operation_conflict" | "circle_full"
  | "owner_required" | "owner_cannot_leave" | "temporarily_unavailable";

export type ReferralCircleCreateResult =
  | { ok: true; replayed: boolean; circle: ReferralCircleMembership; invitePath: string }
  | { ok: false; error: ReferralCircleStoreError };
export type ReferralCircleJoinResult =
  | { ok: true; already: boolean; circle: ReferralCircleMembership }
  | { ok: false; error: ReferralCircleStoreError };
export type ReferralCircleRevokeResult =
  | { ok: true; circleId: number; invitePath: string | null }
  | { ok: false; error: ReferralCircleStoreError };
export type ReferralCircleLeaveResult =
  | { ok: true; circleId: number }
  | { ok: false; error: ReferralCircleStoreError };
export type ReferralCircleSummariesResult =
  | { ok: true; circles: ReferralCircleSummary[] }
  | { ok: false; error: ReferralCircleStoreError };

export type ReferralCircleStore = {
  create(input: { userId: number; input: unknown; now: Date }): Promise<ReferralCircleCreateResult>;
  join(input: { userId: number; input: unknown; now: Date }): Promise<ReferralCircleJoinResult>;
  revokeInvite(input: { userId: number; input: unknown; now: Date }): Promise<ReferralCircleRevokeResult>;
  leave(input: { userId: number; input: unknown; now: Date }): Promise<ReferralCircleLeaveResult>;
  summaries(input: { userId: number }): Promise<ReferralCircleSummariesResult>;
};

export type ReferralCircleStoreDeps = {
  deriveInviteCode?: (circleId: number, operationId: string, purpose: "create" | "rotate") => string;
  newOperationId?: () => string;
};

type CircleRow = typeof referralCircles.$inferSelect;
type MemberRow = typeof referralCircleMembers.$inferSelect;

const LOCAL_SECRET = "skipwait-local-development-secret";
const circleSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const domainLikePattern = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/;

const normalizeDomain = (value: string) => value.trim().toLowerCase().replace(/\.$/, "");
const iso = (value: Date) => value.toISOString();

function inviteSecret(env: NodeJS.ProcessEnv = process.env): string {
  return `referral-circle-invite:${env.JWT_SECRET?.trim() || LOCAL_SECRET}`;
}

/** 32-byte HMAC-SHA256 base64url (43 chars); deterministic so an idempotent replay returns the same bearer link. */
export function deriveReferralCircleInviteCode(
  circleId: number,
  operationId: string,
  purpose: "create" | "rotate",
  env: NodeJS.ProcessEnv = process.env,
): string {
  const digest = createHmac("sha256", inviteSecret(env)).update(`circle/${purpose}:${circleId}:${operationId}`).digest("base64url");
  return referralCircleInviteCodeSchema.parse(digest);
}

/** The only form of an invite code stored by SkipWait. */
export function referralCircleInviteHash(code: string): string {
  return createHash("sha256").update(referralCircleInviteCodeSchema.parse(code)).digest("hex");
}

/** True when a create retry repeats exactly the stored circle facts. */
export function referralCircleInputMatches(
  stored: { name: string; kind: string },
  input: { name: string; kind: ReferralCircleKind } | { name: string; kind: string },
): boolean {
  return stored.name === input.name && stored.kind === input.kind;
}

function recoverInviteCode(circle: Pick<CircleRow, "id" | "operationId" | "inviteOperationId" | "inviteCodeHash">, derive: ReferralCircleStoreDeps["deriveInviteCode"] = deriveReferralCircleInviteCode): string | null {
  if (circle.inviteCodeHash === null) return null;
  const candidates: Array<{ purpose: "create" | "rotate"; operationId: string }> = [
    { purpose: "create", operationId: circle.operationId },
  ];
  if (circle.inviteOperationId) candidates.push({ purpose: "rotate", operationId: circle.inviteOperationId });
  for (const candidate of candidates) {
    const code = derive(circle.id, candidate.operationId, candidate.purpose);
    if (referralCircleInviteHash(code) === circle.inviteCodeHash) return code;
  }
  return null;
}

function membershipView(
  circle: { id: number; name: string; kind: string },
  member: { role: string; joinedAt: Date },
): ReferralCircleMembership {
  const kind = REFERRAL_CIRCLE_KINDS.includes(circle.kind as ReferralCircleKind) ? circle.kind : undefined;
  return referralCircleMembershipSchema.parse({
    circleId: circle.id, name: circle.name, kind, role: member.role, joinedAt: iso(member.joinedAt),
  });
}

/** A person under identity review (reviewReason set) is frozen like a suspended one: it acts and counts nowhere. */
export type CirclePersonRow = { id: number; suspended: boolean; reviewReason?: string | null };
const personFrozen = (row: CirclePersonRow | undefined): boolean => Boolean(row && (row.suspended || (row.reviewReason ?? null) !== null));
export type CircleUserRow = { id: number; canonicalPersonId: number | null; suspended: boolean };
export type CircleProfileRow = { userId: number; workEmailDomain: string | null; workEmailVerifiedAt: Date | null };
export type CircleDirectoryRecord = { companyId: number; slug: string; name: string; status: string; domains: readonly string[] };

function verifiedWorkEmailsOf(
  personId: number,
  usersByPerson: ReadonlyMap<number, CircleUserRow[]>,
  profilesByUser: ReadonlyMap<number, CircleProfileRow>,
): PersonWorkEmail[] {
  const emails: PersonWorkEmail[] = [];
  for (const alias of usersByPerson.get(personId) ?? []) {
    const profile = profilesByUser.get(alias.id);
    if (!profile || profile.workEmailVerifiedAt === null) continue;
    const domain = profile.workEmailDomain?.trim();
    if (!domain) continue;
    emails.push({ workEmailDomain: domain, workEmailVerifiedAt: profile.workEmailVerifiedAt });
  }
  return emails;
}

/** One aggregate member per canonical person, merging every linked account's verified work emails. */
export function buildCircleMemberEntries(input: {
  memberPersonIds: readonly number[];
  people: readonly CirclePersonRow[];
  users: readonly CircleUserRow[];
  profiles: readonly CircleProfileRow[];
}): CircleAggregateMember[] {
  const peopleById = new Map(input.people.map(row => [row.id, row]));
  const usersByPerson = new Map<number, CircleUserRow[]>();
  for (const user of input.users) {
    if (user.canonicalPersonId === null) continue;
    const list = usersByPerson.get(user.canonicalPersonId) ?? [];
    list.push(user);
    usersByPerson.set(user.canonicalPersonId, list);
  }
  const profilesByUser = new Map(input.profiles.map(row => [row.userId, row]));
  const members: CircleAggregateMember[] = [];
  const seen = new Set<number>();
  for (const personId of input.memberPersonIds) {
    if (seen.has(personId)) continue;
    seen.add(personId);
    const aliases = usersByPerson.get(personId) ?? [];
    if (aliases.length === 0) continue;
    const userSuspended = aliases.some(alias => alias.suspended);
    const personSuspended = personFrozen(peopleById.get(personId)) || userSuspended;
    members.push({
      userId: aliases[0]!.id,
      canonicalPersonId: personId,
      userSuspended,
      personSuspended,
      verifiedWorkEmails: verifiedWorkEmailsOf(personId, usersByPerson, profilesByUser),
    });
  }
  return members;
}

/** A domain and each parent with at least two labels: eu.contoso.com -> eu.contoso.com, contoso.com. */
function domainSuffixes(domain: string): string[] {
  const labels = domain.split(".");
  const suffixes: string[] = [];
  for (let start = 0; start <= labels.length - 2; start += 1) suffixes.push(labels.slice(start).join("."));
  return suffixes;
}

/** Directory domains to read for these work-email or request domains: each one plus its parents. */
export function circleDomainLookupKeys(domains: readonly string[]): string[] {
  const keys = new Set<string>();
  for (const raw of domains) {
    const domain = normalizeDomain(raw);
    if (!domainLikePattern.test(domain)) continue;
    for (const suffix of domainSuffixes(domain)) keys.add(suffix);
  }
  return Array.from(keys);
}

/**
 * Directory-listed companies plus factual opening-only companies; hidden companies never appear.
 * A subdomain belongs to the company of its nearest listed or hidden parent (never a separate entry),
 * and an unlisted subdomain folds into an unlisted parent that is also present.
 */
export function buildCircleCompanyEntries(input: {
  domains: readonly string[];
  directory: readonly CircleDirectoryRecord[];
}): CircleAggregateCompany[] {
  const wanted = new Set(input.domains.map(normalizeDomain).filter(Boolean));
  const listedByDomain = new Map<string, CircleDirectoryRecord>();
  const hiddenDomains = new Set<string>();
  const listedSlugs = new Set<string>();
  for (const record of input.directory) {
    const domains = Array.from(new Set(record.domains.map(normalizeDomain).filter(Boolean)));
    if (record.status === "listed") {
      if (!companySlugSchema.safeParse(record.slug).success || !record.name.trim()) continue;
      for (const domain of domains) listedByDomain.set(domain, record);
      listedSlugs.add(record.slug);
    } else {
      for (const domain of domains) hiddenDomains.add(domain);
    }
  }
  const merged = new Map<string, { slug: string; name: string; domains: Set<string> }>();
  for (const domain of Array.from(wanted).sort()) {
    if (!domainLikePattern.test(domain)) continue;
    const suffixes = domainSuffixes(domain);
    // The nearest parent decides: a listed parent takes the subdomain, a hidden one hides it.
    const owner = suffixes.find(suffix => listedByDomain.has(suffix) || hiddenDomains.has(suffix));
    const listed = owner === undefined ? undefined : listedByDomain.get(owner);
    if (listed) {
      const entry = merged.get(listed.slug) ?? { slug: listed.slug, name: listed.name.trim(), domains: new Set<string>() };
      for (const alias of listed.domains.map(normalizeDomain).filter(Boolean)) entry.domains.add(alias);
      merged.set(listed.slug, entry);
      continue;
    }
    if (owner !== undefined) continue;
    const root = suffixes.slice().reverse().find(suffix => wanted.has(suffix)) ?? domain;
    const slug = companySlugFromDomain(root);
    if (!circleSlugPattern.test(slug) || !companySlugSchema.safeParse(slug).success || listedSlugs.has(slug)) continue;
    const entry = merged.get(slug) ?? { slug, name: root, domains: new Set<string>() };
    entry.domains.add(domain);
    merged.set(slug, entry);
  }
  return Array.from(merged.values()).map(entry => ({
    slug: entry.slug, name: entry.name, domains: Array.from(entry.domains).sort(),
  }));
}

/** Open requests placed by circle members only, with canonical suspension and verified work-email facts. */
export function buildCircleOpenRequestEntries(input: {
  memberPersonIds: readonly number[];
  requests: readonly { companyDomain: string; seekerUserId: number }[];
  people: readonly CirclePersonRow[];
  users: readonly CircleUserRow[];
  profiles: readonly CircleProfileRow[];
}): CircleAggregateOpenRequest[] {
  const memberSet = new Set(input.memberPersonIds);
  const peopleById = new Map(input.people.map(row => [row.id, row]));
  const usersById = new Map(input.users.map(row => [row.id, row]));
  const usersByPerson = new Map<number, CircleUserRow[]>();
  for (const user of input.users) {
    if (user.canonicalPersonId === null) continue;
    const list = usersByPerson.get(user.canonicalPersonId) ?? [];
    list.push(user);
    usersByPerson.set(user.canonicalPersonId, list);
  }
  const profilesByUser = new Map(input.profiles.map(row => [row.userId, row]));
  const result: CircleAggregateOpenRequest[] = [];
  const seen = new Set<string>();
  for (const request of input.requests) {
    const user = usersById.get(request.seekerUserId);
    if (!user || user.canonicalPersonId === null || !memberSet.has(user.canonicalPersonId)) continue;
    const companyDomain = normalizeDomain(request.companyDomain);
    if (!companyDomain) continue;
    const key = `${request.seekerUserId}|${companyDomain}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const personId = user.canonicalPersonId;
    const personSuspended = personFrozen(peopleById.get(personId))
      || (usersByPerson.get(personId) ?? []).some(alias => alias.suspended);
    result.push({
      companyDomain,
      seekerUserId: request.seekerUserId,
      seekerCanonicalPersonId: personId,
      seekerUserSuspended: user.suspended,
      seekerPersonSuspended: personSuspended,
      seekerVerifiedWorkEmails: verifiedWorkEmailsOf(personId, usersByPerson, profilesByUser),
    });
  }
  return result;
}

/** The signed-in person's active canonical person id; undefined when suspended, reviewed or missing. */
async function activePersonId(tx: ReadDb, userId: number): Promise<number | undefined> {
  if (!Number.isSafeInteger(userId) || userId <= 0) return undefined;
  const [account] = await tx.select({ canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.id, userId)).limit(2);
  if (!account || account.suspended || account.canonicalPersonId === null || !Number.isInteger(account.canonicalPersonId) || account.canonicalPersonId <= 0) return undefined;
  const [person] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, account.canonicalPersonId)).limit(2);
  if (!person || personFrozen(person)) return undefined;
  const blocked = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.canonicalPersonId, person.id), eq(users.suspended, true))).limit(1);
  return blocked.length ? undefined : person.id;
}

const idList = (values: readonly number[]) => Array.from(new Set(values.filter(id => Number.isInteger(id) && id > 0)));

async function circleCompaniesCoverage(
  tx: ReadDb,
  circleId: number,
  viewerUserId: number,
  viewerPersonId: number,
): Promise<ReferralCircleCompanyAggregate[]> {
  const memberships = await tx.select({ canonicalPersonId: referralCircleMembers.canonicalPersonId })
    .from(referralCircleMembers)
    .where(and(eq(referralCircleMembers.circleId, circleId), isNull(referralCircleMembers.leftAt)))
    .limit(REFERRAL_CIRCLE_MAX_MEMBERS + 1);
  const memberPersonIds = idList(memberships.map(row => row.canonicalPersonId));
  if (memberPersonIds.length === 0) return [];
  const people = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(inArray(canonicalPeople.id, memberPersonIds)).limit(REFERRAL_CIRCLE_MAX_MEMBERS + 1);
  const memberUsers = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(inArray(users.canonicalPersonId, memberPersonIds)).limit(2000);
  const memberUserIds = idList(memberUsers.map(row => row.id));
  const memberProfiles = memberUserIds.length
    ? await tx.select({ userId: profiles.userId, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt })
      .from(profiles).where(inArray(profiles.userId, memberUserIds)).limit(2000)
    : [];
  const members = buildCircleMemberEntries({ memberPersonIds, people, users: memberUsers, profiles: memberProfiles });

  // A block made by or against any linked account of the viewer counts, either way (canonical person).
  const viewerAliasIds = idList([viewerUserId, ...memberUsers.filter(row => row.canonicalPersonId === viewerPersonId).map(row => row.id)]);
  const viewerAliases = new Set(viewerAliasIds);
  const blockRows = await tx.select({ blockerUserId: userBlocks.blockerUserId, blockedUserId: userBlocks.blockedUserId })
    .from(userBlocks)
    .where(or(inArray(userBlocks.blockerUserId, viewerAliasIds), inArray(userBlocks.blockedUserId, viewerAliasIds))).limit(2000);
  const otherUserIds = idList(blockRows.map(row => viewerAliases.has(row.blockerUserId) ? row.blockedUserId : row.blockerUserId))
    .filter(id => !viewerAliases.has(id));
  const blockedUserIds = new Set(otherUserIds);
  const blockedPersonIds = new Set<number>();
  if (otherUserIds.length) {
    const others = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId })
      .from(users).where(inArray(users.id, otherUserIds)).limit(2000);
    for (const row of others) if (row.canonicalPersonId !== null && row.canonicalPersonId > 0) blockedPersonIds.add(row.canonicalPersonId);
  }

  const requests = memberUserIds.length
    ? await tx.select({ companyDomain: jobs.company, seekerUserId: referralRequests.jobSeekerId })
      .from(referralRequests).innerJoin(jobs, eq(referralRequests.jobId, jobs.id))
      .where(and(inArray(referralRequests.jobSeekerId, memberUserIds), eq(referralRequests.status, "pending"))).limit(2000)
    : [];
  const openRequests = buildCircleOpenRequestEntries({
    memberPersonIds, requests, people, users: memberUsers, profiles: memberProfiles,
  });

  const domains = Array.from(new Set([
    ...members.flatMap(member => member.verifiedWorkEmails.map(email => email.workEmailDomain ? normalizeDomain(email.workEmailDomain) : "")),
    ...openRequests.map(request => normalizeDomain(request.companyDomain)),
  ].filter(Boolean)));
  if (domains.length === 0) return [];

  const matched = await tx.select({
    companyId: companies.id, slug: companies.slug, name: companies.name, status: companies.status, domain: companyDomains.domain,
  }).from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId))
    .where(inArray(companyDomains.domain, circleDomainLookupKeys(domains))).limit(2000);
  const companyIds = idList(matched.map(row => row.companyId));
  const allDomains = companyIds.length
    ? await tx.select({ companyId: companyDomains.companyId, domain: companyDomains.domain })
      .from(companyDomains).where(inArray(companyDomains.companyId, companyIds)).limit(4000)
    : [];
  const domainsByCompany = new Map<number, string[]>();
  for (const row of allDomains) {
    const list = domainsByCompany.get(row.companyId) ?? [];
    list.push(row.domain);
    domainsByCompany.set(row.companyId, list);
  }
  const directory = Array.from(new Map(matched.map(row => [row.companyId, {
    companyId: row.companyId, slug: row.slug, name: row.name, status: row.status,
    domains: domainsByCompany.get(row.companyId) ?? [row.domain],
  }])).values());
  const companiesForAggregate = buildCircleCompanyEntries({ domains, directory });

  return aggregateReferralCircleCompanies({
    viewerUserId,
    viewerCanonicalPersonId: viewerPersonId,
    viewerSuspended: false,
    blockedPersonIds,
    blockedUserIds,
    companies: companiesForAggregate,
    members,
    openRequests,
  });
}

export function createReferralCircleStore(
  db: ReferralCircleDb,
  deps: ReferralCircleStoreDeps = {},
): ReferralCircleStore {
  const derive = deps.deriveInviteCode ?? deriveReferralCircleInviteCode;
  const newOperationId = deps.newOperationId ?? (() => randomUUID());

  async function create({ userId, input, now }: { userId: number; input: unknown; now: Date }): Promise<ReferralCircleCreateResult> {
    const parsed = referralCircleCreateInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "invalid_input" };
    const data = parsed.data;
    async function replay(tx: ReadDb): Promise<ReferralCircleCreateResult> {
      const personId = await activePersonId(tx, userId);
      if (personId === undefined) return { ok: false, error: "not_available" };
      const [existing] = await tx.select().from(referralCircles)
        .where(and(eq(referralCircles.ownerCanonicalPersonId, personId), eq(referralCircles.operationId, data.idempotencyKey))).limit(2);
      if (!existing) return { ok: false, error: "temporarily_unavailable" };
      if (!referralCircleInputMatches(existing, data)) return { ok: false, error: "operation_conflict" };
      const [owner] = await tx.select().from(referralCircleMembers)
        .where(and(eq(referralCircleMembers.circleId, existing.id), eq(referralCircleMembers.canonicalPersonId, personId))).limit(2);
      if (!owner || owner.role !== "owner") return { ok: false, error: "not_available" };
      const code = recoverInviteCode(existing, derive);
      if (code === null) return { ok: false, error: "operation_conflict" };
      const parsedResponse = referralCircleCreateResponseSchema.safeParse({
        circle: membershipView(existing, owner), invitePath: referralCircleInvitePath(code),
      });
      return parsedResponse.success ? { ok: true, replayed: true, ...parsedResponse.data } : { ok: false, error: "temporarily_unavailable" };
    }
    try {
      return await db.transaction(async tx => {
        const personId = await activePersonId(tx, userId);
        if (personId === undefined) return { ok: false, error: "not_available" } as const;
        const existingRows = await tx.select().from(referralCircles)
          .where(and(eq(referralCircles.ownerCanonicalPersonId, personId), eq(referralCircles.operationId, data.idempotencyKey))).limit(2);
        if (existingRows.length > 1) return { ok: false, error: "operation_conflict" } as const;
        const existing = existingRows[0];
        if (existing) {
          if (!referralCircleInputMatches(existing, data)) return { ok: false, error: "operation_conflict" } as const;
          const [owner] = await tx.select().from(referralCircleMembers)
            .where(and(eq(referralCircleMembers.circleId, existing.id), eq(referralCircleMembers.canonicalPersonId, personId))).limit(2);
          if (!owner || owner.role !== "owner") return { ok: false, error: "operation_conflict" } as const;
          const code = recoverInviteCode(existing, derive);
          if (code === null) return { ok: false, error: "operation_conflict" } as const;
          const parsedResponse = referralCircleCreateResponseSchema.safeParse({
            circle: membershipView(existing, owner), invitePath: referralCircleInvitePath(code),
          });
          return parsedResponse.success ? { ok: true, replayed: true, ...parsedResponse.data } as const : { ok: false, error: "temporarily_unavailable" } as const;
        }
        const inserted = await tx.insert(referralCircles).values({
          name: data.name, kind: data.kind, ownerCanonicalPersonId: personId, operationId: data.idempotencyKey,
          inviteCodeHash: null, inviteRevokedAt: now, inviteOperationId: data.idempotencyKey, createdAt: now, updatedAt: now,
        });
        const circleId = Number(inserted[0]?.insertId);
        if (!Number.isSafeInteger(circleId) || circleId <= 0 || circleId > 2_147_483_647) throw new Error("Missing circle id");
        const code = derive(circleId, data.idempotencyKey, "create");
        const inviteCodeHash = referralCircleInviteHash(code);
        await tx.update(referralCircles)
          .set({ inviteCodeHash, inviteRevokedAt: null, inviteOperationId: data.idempotencyKey, updatedAt: now })
          .where(eq(referralCircles.id, circleId));
        await tx.insert(referralCircleMembers).values({
          circleId, canonicalPersonId: personId, role: "owner", joinOperationId: newOperationId(),
          leaveOperationId: null, joinedAt: now, leftAt: null,
        });
        const parsedResponse = referralCircleCreateResponseSchema.safeParse({
          circle: membershipView({ id: circleId, name: data.name, kind: data.kind }, { role: "owner", joinedAt: now }),
          invitePath: referralCircleInvitePath(code),
        });
        return parsedResponse.success ? { ok: true, replayed: false, ...parsedResponse.data } as const : { ok: false, error: "temporarily_unavailable" } as const;
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) return { ok: false, error: "temporarily_unavailable" };
      try {
        return await db.transaction(replay, { isolationLevel: "read committed", accessMode: "read only" });
      } catch {
        return { ok: false, error: "temporarily_unavailable" };
      }
    }
  }

  async function join({ userId, input, now }: { userId: number; input: unknown; now: Date }): Promise<ReferralCircleJoinResult> {
    const parsed = referralCircleJoinInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "invalid_input" };
    const data = parsed.data;
    const inviteHash = referralCircleInviteHash(data.inviteCode);
    async function finishJoin(tx: ReferralCircleTx, circle: CircleRow, personId: number, existing: MemberRow | undefined): Promise<ReferralCircleJoinResult> {
      if (existing) {
        if (existing.leftAt === null || existing.joinOperationId === data.idempotencyKey) {
          const response = referralCircleJoinResponseSchema.safeParse({ circle: membershipView(circle, existing) });
          return response.success ? { ok: true, already: true, circle: response.data.circle } : { ok: false, error: "temporarily_unavailable" };
        }
        const active = await tx.select({ canonicalPersonId: referralCircleMembers.canonicalPersonId }).from(referralCircleMembers)
          .where(and(eq(referralCircleMembers.circleId, circle.id), isNull(referralCircleMembers.leftAt))).limit(REFERRAL_CIRCLE_MAX_MEMBERS + 1);
        if (!canAdmitReferralCircleMember({ activeMemberCount: active.length, alreadyMember: false })) return { ok: false, error: "circle_full" };
        const claimed = await tx.select({ circleId: referralCircleMembers.circleId }).from(referralCircleMembers)
          .where(and(eq(referralCircleMembers.canonicalPersonId, personId), eq(referralCircleMembers.joinOperationId, data.idempotencyKey), ne(referralCircleMembers.circleId, circle.id))).limit(1);
        if (claimed.length) return { ok: false, error: "operation_conflict" };
        await tx.update(referralCircleMembers).set({ joinedAt: now, leftAt: null, joinOperationId: data.idempotencyKey })
          .where(and(eq(referralCircleMembers.circleId, circle.id), eq(referralCircleMembers.canonicalPersonId, personId)));
        const response = referralCircleJoinResponseSchema.safeParse({ circle: membershipView(circle, { role: existing.role, joinedAt: now }) });
        return response.success ? { ok: true, already: false, circle: response.data.circle } : { ok: false, error: "temporarily_unavailable" };
      }
      const active = await tx.select({ canonicalPersonId: referralCircleMembers.canonicalPersonId }).from(referralCircleMembers)
        .where(and(eq(referralCircleMembers.circleId, circle.id), isNull(referralCircleMembers.leftAt))).limit(REFERRAL_CIRCLE_MAX_MEMBERS + 1);
      if (!canAdmitReferralCircleMember({ activeMemberCount: active.length, alreadyMember: false })) return { ok: false, error: "circle_full" };
      const claimed = await tx.select({ circleId: referralCircleMembers.circleId }).from(referralCircleMembers)
        .where(and(eq(referralCircleMembers.canonicalPersonId, personId), eq(referralCircleMembers.joinOperationId, data.idempotencyKey))).limit(1);
      if (claimed.length) return { ok: false, error: "operation_conflict" };
      await tx.insert(referralCircleMembers).values({
        circleId: circle.id, canonicalPersonId: personId, role: "member", joinOperationId: data.idempotencyKey,
        leaveOperationId: null, joinedAt: now, leftAt: null,
      });
      const response = referralCircleJoinResponseSchema.safeParse({ circle: membershipView(circle, { role: "member", joinedAt: now }) });
      return response.success ? { ok: true, already: false, circle: response.data.circle } : { ok: false, error: "temporarily_unavailable" };
    }
    try {
      return await db.transaction(async tx => {
        const [circle] = await tx.select().from(referralCircles)
          .where(eq(referralCircles.inviteCodeHash, inviteHash)).limit(2).for("update");
        if (!circle || circle.inviteRevokedAt !== null || circle.inviteCodeHash === null) return { ok: false, error: "not_available" } as const;
        const personId = await activePersonId(tx, userId);
        if (personId === undefined) return { ok: false, error: "not_available" } as const;
        const [existing] = await tx.select().from(referralCircleMembers)
          .where(and(eq(referralCircleMembers.circleId, circle.id), eq(referralCircleMembers.canonicalPersonId, personId))).limit(2).for("update");
        return finishJoin(tx, circle, personId, existing);
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) return { ok: false, error: "temporarily_unavailable" };
      try {
        return await db.transaction(async tx => {
          const [circle] = await tx.select().from(referralCircles)
            .where(eq(referralCircles.inviteCodeHash, inviteHash)).limit(2);
          if (!circle || circle.inviteRevokedAt !== null || circle.inviteCodeHash === null) return { ok: false, error: "not_available" } as const;
          const personId = await activePersonId(tx, userId);
          if (personId === undefined) return { ok: false, error: "not_available" } as const;
          const [existing] = await tx.select().from(referralCircleMembers)
            .where(and(eq(referralCircleMembers.circleId, circle.id), eq(referralCircleMembers.canonicalPersonId, personId))).limit(2);
          if (existing && existing.leftAt === null) return finishJoin(tx, circle, personId, existing);
          return { ok: false, error: "operation_conflict" } as const;
        }, { isolationLevel: "read committed", accessMode: "read only" });
      } catch {
        return { ok: false, error: "temporarily_unavailable" };
      }
    }
  }

  async function revokeInvite({ userId, input, now }: { userId: number; input: unknown; now: Date }): Promise<ReferralCircleRevokeResult> {
    const parsed = referralCircleRevokeInviteInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "invalid_input" };
    const data = parsed.data;
    try {
      return await db.transaction(async tx => {
        const [circle] = await tx.select().from(referralCircles)
          .where(eq(referralCircles.id, data.circleId)).limit(2).for("update");
        if (!circle) return { ok: false, error: "not_available" } as const;
        const personId = await activePersonId(tx, userId);
        if (personId === undefined) return { ok: false, error: "not_available" } as const;
        if (personId !== circle.ownerCanonicalPersonId) return { ok: false, error: "owner_required" } as const;
        const [owner] = await tx.select({ role: referralCircleMembers.role }).from(referralCircleMembers)
          .where(and(
            eq(referralCircleMembers.circleId, circle.id), eq(referralCircleMembers.canonicalPersonId, personId),
            eq(referralCircleMembers.role, "owner"), isNull(referralCircleMembers.leftAt),
          )).limit(1);
        if (!owner) return { ok: false, error: "owner_required" } as const;
        if (circle.inviteOperationId === data.idempotencyKey) {
          if (circle.inviteCodeHash === null && circle.inviteRevokedAt !== null) {
            const response = referralCircleRevokeInviteResponseSchema.safeParse({ circleId: circle.id, invitePath: null });
            return response.success ? { ok: true, ...response.data } as const : { ok: false, error: "temporarily_unavailable" } as const;
          }
          const code = recoverInviteCode(circle, derive);
          if (code === null) return { ok: false, error: "operation_conflict" } as const;
          const response = referralCircleRevokeInviteResponseSchema.safeParse({ circleId: circle.id, invitePath: referralCircleInvitePath(code) });
          return response.success ? { ok: true, ...response.data } as const : { ok: false, error: "temporarily_unavailable" } as const;
        }
        const code = derive(circle.id, data.idempotencyKey, "rotate");
        const inviteCodeHash = referralCircleInviteHash(code);
        await tx.update(referralCircles)
          .set({ inviteCodeHash, inviteRevokedAt: null, inviteOperationId: data.idempotencyKey, updatedAt: now })
          .where(eq(referralCircles.id, circle.id));
        const response = referralCircleRevokeInviteResponseSchema.safeParse({ circleId: circle.id, invitePath: referralCircleInvitePath(code) });
        return response.success ? { ok: true, ...response.data } as const : { ok: false, error: "temporarily_unavailable" } as const;
      });
    } catch {
      return { ok: false, error: "temporarily_unavailable" };
    }
  }

  async function leave({ userId, input, now }: { userId: number; input: unknown; now: Date }): Promise<ReferralCircleLeaveResult> {
    const parsed = referralCircleLeaveInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "invalid_input" };
    const data = parsed.data;
    try {
      return await db.transaction(async tx => {
        const [circle] = await tx.select({ id: referralCircles.id }).from(referralCircles)
          .where(eq(referralCircles.id, data.circleId)).limit(2).for("update");
        if (!circle) return { ok: false, error: "not_available" } as const;
        const personId = await activePersonId(tx, userId);
        if (personId === undefined) return { ok: false, error: "not_available" } as const;
        const [member] = await tx.select().from(referralCircleMembers)
          .where(and(eq(referralCircleMembers.circleId, circle.id), eq(referralCircleMembers.canonicalPersonId, personId))).limit(2).for("update");
        if (!member) return { ok: true, circleId: circle.id } as const;
        if (member.role === "owner") return { ok: false, error: "owner_cannot_leave" } as const;
        if (member.leftAt !== null) return { ok: true, circleId: circle.id } as const;
        const claimed = await tx.select({ circleId: referralCircleMembers.circleId }).from(referralCircleMembers)
          .where(and(
            eq(referralCircleMembers.canonicalPersonId, personId),
            eq(referralCircleMembers.leaveOperationId, data.idempotencyKey),
            ne(referralCircleMembers.circleId, circle.id),
          )).limit(1);
        if (claimed.length) return { ok: false, error: "operation_conflict" } as const;
        await tx.update(referralCircleMembers).set({ leftAt: now, leaveOperationId: data.idempotencyKey })
          .where(and(eq(referralCircleMembers.circleId, circle.id), eq(referralCircleMembers.canonicalPersonId, personId)));
        return { ok: true, circleId: circle.id } as const;
      });
    } catch {
      return { ok: false, error: "temporarily_unavailable" };
    }
  }

  async function summaries({ userId }: { userId: number }): Promise<ReferralCircleSummariesResult> {
    try {
      return await db.transaction(async tx => {
        const personId = await activePersonId(tx, userId);
        if (personId === undefined) return { ok: false, error: "not_available" } as const;
        const rows = await tx.select({ circle: referralCircles, member: referralCircleMembers })
          .from(referralCircleMembers)
          .innerJoin(referralCircles, eq(referralCircles.id, referralCircleMembers.circleId))
          .where(and(eq(referralCircleMembers.canonicalPersonId, personId), isNull(referralCircleMembers.leftAt)))
          .orderBy(desc(referralCircleMembers.joinedAt), desc(referralCircleMembers.circleId))
          .limit(100);
        const circles: ReferralCircleSummary[] = [];
        for (const row of rows) {
          const companies = await circleCompaniesCoverage(tx, row.circle.id, userId, personId);
          const ready = referralCircleSummarySchema.safeParse({
            circle: membershipView(row.circle, row.member),
            companies,
          });
          if (!ready.success) return { ok: false, error: "temporarily_unavailable" } as const;
          circles.push(ready.data);
        }
        const response = referralCircleSummariesResponseSchema.safeParse({ circles });
        return response.success ? { ok: true, circles: response.data.circles } as const : { ok: false, error: "temporarily_unavailable" } as const;
      }, { isolationLevel: "read committed", accessMode: "read only" });
    } catch {
      return { ok: false, error: "temporarily_unavailable" };
    }
  }

  return { create, join, revokeInvite, leave, summaries };
}

/** Exported for tests and callers that need the strict role/kind guards. */
export type { ReferralCircleRole };
