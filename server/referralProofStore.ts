// REFERRAL-proof-link store (D-556, D-558, D-569, migration 0170): hash-only, two-sided-consent
// proof links for an accepted or referred private referral. The link token is derived from the
// server secret and never stored; only its SHA-256 hex digest lives in the database. Every owner
// action and every public read re-runs the full eligibility chain: current acceptance epoch, a
// real referred proof or acceptance, active non-suspended people, no blocks, listed company with
// a verified work email at that company and no sandbox account. The public projection is only
// company, role, verified-employee marker, stage and timestamp. No money, notification, message,
// resume, name or outcome is read or written.
import { createHash, createHmac } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { z } from "zod";
import {
  canonicalPeople, companies, companyDomains, jobs, profiles, referralProofLinks, referralRequests,
  referralTransitionEvents, userBlocks, users, verifiedLoginAliases,
} from "../drizzle/schema";
import { companyDomainSchema } from "../shared/companies";
import { isPostApprovalReferralStatus, postApprovalReferralStatuses } from "../shared/referral";
import { normalizeReferralRoleTitle } from "../shared/referralTitle";
import { isSandboxAccount } from "../shared/sandboxRequests";
import {
  REFERRAL_PROOF_MAX_ITEMS, REFERRAL_PROOF_TTL_MS, referralProofConsentResponseSchema,
  referralProofCreateResponseSchema, referralProofErrorSchema, referralProofLinkViewSchema,
  referralProofListResponseSchema, referralProofOperationIdSchema, referralProofPublicSchema,
  referralProofRevokeResponseSchema, referralProofRoleForPerson,
  referralProofStoredLinkSchema, referralProofTokenSchema, referralProofUrl,
  referralProofUtcTimestampSchema, referralProofEffectiveState,
  type ReferralProofConsentResponse, type ReferralProofCreateResponse, type ReferralProofError,
  type ReferralProofLinkView, type ReferralProofListResponse, type ReferralProofPublic,
  type ReferralProofRevokeResponse, type ReferralProofRole, type ReferralProofStage,
  type ReferralProofStoredLink,
} from "../shared/referralProof";
import type { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { hasReferralOutcomeReferredProof, resolveReferralOutcomeEpoch } from "./referralOutcomeEligibility";

export type ReferralProofDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type ReferralProofTx = Parameters<Parameters<ReferralProofDb["transaction"]>[0]>[0];
export type ReferralProofStoreDeps = {
  clock?: () => Date;
  /** Injection changes token derivation only for isolated proof; production derives from the server secret. */
  deriveToken?: (requestId: number, operationId: string) => string;
};

type StoreErrorCode = ReferralProofError["error"];
export class ReferralProofStoreError extends Error {
  readonly code: StoreErrorCode;
  readonly status: number;
  readonly response: ReferralProofError;
  constructor(error: ReferralProofError) {
    const response = referralProofErrorSchema.parse(error);
    super(response.error);
    this.name = "ReferralProofStoreError";
    this.code = response.error;
    this.response = response;
    this.status = response.error === "temporarily_unavailable" ? 503
      : response.error === "rate_limited" ? 429
      : response.error === "not_available" ? 404
      : response.error === "invalid_input" ? 400
      : response.error === "sign_in_required" ? 401 : 409;
  }
}

const id = z.number().int().min(1).max(2_147_483_647);
const linkViewSchema = referralProofLinkViewSchema;
const listInput = z.strictObject({ userId: id });
const createInput = z.strictObject({ userId: id, requestId: id, operationId: referralProofOperationIdSchema });
const targetInput = z.strictObject({ userId: id, linkId: id });
const publicInput = z.strictObject({ token: referralProofTokenSchema });
const accountSchema = z.object({ id, canonicalPersonId: id.nullable(), suspended: z.boolean(), email: z.string().nullable() });
const identityRowSchema = z.object({ userId: id, canonicalPersonId: id.nullable(), suspended: z.boolean() });
const personSchema = z.object({ id, suspended: z.boolean(), reviewReason: z.string().nullable() });
const eventSchema = z.object({ id, action: z.string(), resultingStatus: z.string(), actorUserId: id, createdAt: z.date() });

type Facts = {
  readonly requestId: number;
  readonly companyId: number;
  readonly companyName: string;
  readonly roleTitle: string;
  readonly referralStage: ReferralProofStage;
  readonly referralAt: Date;
  readonly seekerCanonicalPersonId: number;
  readonly referrerCanonicalPersonId: number;
};

const LOCAL_SECRET = "skipwait-local-development-secret";

function referralProofSecret(env: NodeJS.ProcessEnv = process.env): string {
  return `referral-proof-link:${env.JWT_SECRET?.trim() || LOCAL_SECRET}`;
}

/** 32-byte HMAC-SHA256 base64url (43 chars): deterministic so an idempotent replay returns the same link. */
export function deriveReferralProofToken(requestId: number, operationId: string, env: NodeJS.ProcessEnv = process.env): string {
  const digest = createHmac("sha256", referralProofSecret(env)).update(`proof/${id.parse(requestId)}:${referralProofOperationIdSchema.parse(operationId)}`).digest("base64url");
  return referralProofTokenSchema.parse(digest);
}

/** The only form of a proof token stored by SkipWait. */
export function referralProofTokenHash(token: string): string {
  return createHash("sha256").update(referralProofTokenSchema.parse(token)).digest("hex");
}

function fail(error: StoreErrorCode): never { throw new ReferralProofStoreError({ error }); }
function parseInput<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) fail("invalid_input");
  return parsed.data;
}
async function sanitized<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch (error) {
    if (error instanceof ReferralProofStoreError) throw error;
    // Never capture, attach or interpolate the driver error or its cause.
    throw new ReferralProofStoreError({ error: "temporarily_unavailable" });
  }
}

function isoOf(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) fail("temporarily_unavailable");
  return referralProofUtcTimestampSchema.parse(date.toISOString());
}

function stored(row: typeof referralProofLinks.$inferSelect): ReferralProofStoredLink {
  return referralProofStoredLinkSchema.parse({
    ...row,
    referralAt: isoOf(row.referralAt),
    seekerConsentAt: row.seekerConsentAt === null ? null : isoOf(row.seekerConsentAt),
    referrerConsentAt: row.referrerConsentAt === null ? null : isoOf(row.referrerConsentAt),
    createdAt: isoOf(row.createdAt),
    expiresAt: isoOf(row.expiresAt),
    revokedAt: row.revokedAt === null ? null : isoOf(row.revokedAt),
  });
}

function sortByIdDesc(rows: ReferralProofStoredLink[]): ReferralProofStoredLink[] {
  return [...rows].sort((a, b) => b.id - a.id);
}

const safeLabel = z.string().min(1).max(200)
  .refine(value => value === value.trim(), "Use a trimmed label")
  .refine(value => !new RegExp("[<>\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]", "u").test(value), "Use a plain-text label")
  .refine(value => !/(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|[^\s@]+@[^\s@]+\.[^\s@]+)/i.test(value), "Do not publish an address");

/** Hash-only lifecycle transactions. No provider, routing, money, notification or token-recovery path. */
export function createReferralProofStore(db: ReferralProofDb, deps: ReferralProofStoreDeps = {}) {
  const derive = deps.deriveToken ?? ((requestId: number, operationId: string) => deriveReferralProofToken(requestId, operationId));
  const time = () => new Date(referralProofUtcTimestampSchema.parse((deps.clock?.() ?? new Date()).toISOString()));

  async function identity(tx: ReferralProofTx, userId: number): Promise<number> {
    const rows = await tx.select({ userId: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
      .from(users).where(eq(users.id, userId)).limit(1);
    if (!rows[0]) fail("not_available");
    const account = identityRowSchema.parse(rows[0]);
    if (account.canonicalPersonId === null) fail("temporarily_unavailable");
    const people = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
      .from(canonicalPeople).where(eq(canonicalPeople.id, account.canonicalPersonId)).limit(1);
    if (!people[0]) fail("temporarily_unavailable");
    const person = personSchema.parse(people[0]);
    if (person.reviewReason !== null) fail("temporarily_unavailable");
    if (account.suspended || person.suspended) fail("not_available");
    const accounts = await tx.select({ suspended: users.suspended }).from(users)
      .where(eq(users.canonicalPersonId, person.id)).limit(201);
    if (accounts.length > 200 || accounts.some(row => row.suspended)) fail("not_available");
    const aliases = z.array(z.object({ canonicalPersonId: id })).max(1000).parse(
      await tx.select({ canonicalPersonId: verifiedLoginAliases.canonicalPersonId }).from(verifiedLoginAliases)
        .where(eq(verifiedLoginAliases.canonicalUserId, userId)).limit(1001),
    );
    if (aliases.some(alias => alias.canonicalPersonId !== person.id)) fail("temporarily_unavailable");
    return person.id;
  }

  async function readFacts(tx: ReferralProofTx, requestId: number): Promise<Facts | null> {
    const rows = await tx.select({
      requestId: referralRequests.id, status: referralRequests.status, jobSeekerId: referralRequests.jobSeekerId,
      referrerId: referralRequests.referrerId, companyDomain: jobs.company, jobTitle: jobs.title,
      referralRoleTitle: jobs.referralRoleTitle, isPrivateReferral: jobs.isPrivateReferral,
    }).from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
      .where(eq(referralRequests.id, requestId)).limit(2);
    if (rows.length !== 1) return null;
    const request = rows[0];
    if (!request || !isPostApprovalReferralStatus(request.status) || request.referrerId === null || !request.isPrivateReferral) return null;
    const events = (await tx.select({
      id: referralTransitionEvents.id, action: referralTransitionEvents.action,
      resultingStatus: referralTransitionEvents.resultingStatus, actorUserId: referralTransitionEvents.actorUserId,
      createdAt: referralTransitionEvents.createdAt,
    }).from(referralTransitionEvents).where(eq(referralTransitionEvents.referralRequestId, requestId)).limit(100))
      .map((row, index) => ({ ...eventSchema.parse(row), index }))
      .sort((a, b) => a.id - b.id);
    const epoch = resolveReferralOutcomeEpoch(events);
    if (!epoch || epoch.acceptedReferrerUserId !== request.referrerId) return null;
    const acceptEvent = events.find(event => event.id === epoch.acceptEventId);
    if (!acceptEvent) return null;
    const referredEvent = events.find(event => event.id > epoch.acceptEventId
      && (event.action === "seeker_confirmed_referred" || (event.action === "progress" && event.resultingStatus === "intro_made")));
    if (!hasReferralOutcomeReferredProof(events, epoch.acceptEventId) && referredEvent) return null;
    const referralStage: ReferralProofStage = referredEvent ? "referred" : "accepted";
    const referralAt = referredEvent ? referredEvent.createdAt : acceptEvent.createdAt;

    const parties = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended, email: users.email })
      .from(users).where(inArray(users.id, [request.jobSeekerId, epoch.acceptedReferrerUserId])).limit(3);
    if (parties.length !== 2) return null;
    const seekerUser = parties.find(row => row.id === request.jobSeekerId);
    const referrerUser = parties.find(row => row.id === epoch.acceptedReferrerUserId);
    if (!seekerUser || !referrerUser) return null;
    const seekerPersonId = seekerUser.canonicalPersonId;
    const referrerPersonId = referrerUser.canonicalPersonId;
    if (seekerPersonId === null || referrerPersonId === null || seekerPersonId === referrerPersonId) return null;
    const people = (await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
      .from(canonicalPeople).where(inArray(canonicalPeople.id, [seekerPersonId, referrerPersonId])).limit(3)).map(row => personSchema.parse(row));
    if (people.length !== 2 || people.some(person => person.suspended || person.reviewReason !== null)) return null;
    const personAccounts = await tx.select({ id: users.id, email: users.email, suspended: users.suspended })
      .from(users).where(inArray(users.canonicalPersonId, [seekerPersonId, referrerPersonId])).limit(401);
    if (personAccounts.length === 0 || personAccounts.length > 400) return null;
    if (personAccounts.some(account => account.suspended || isSandboxAccount(account.email))) return null;
    const allParties = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users)
      .where(inArray(users.canonicalPersonId, [seekerPersonId, referrerPersonId])).limit(401);
    const seekerIds = allParties.filter(row => row.canonicalPersonId === seekerPersonId).map(row => row.id);
    const referrerIds = allParties.filter(row => row.canonicalPersonId === referrerPersonId).map(row => row.id);
    if (seekerIds.length === 0 || referrerIds.length === 0) return null;
    const blocks = await tx.select({ id: userBlocks.id }).from(userBlocks).where(or(
      and(inArray(userBlocks.blockerUserId, seekerIds), inArray(userBlocks.blockedUserId, referrerIds)),
      and(inArray(userBlocks.blockerUserId, referrerIds), inArray(userBlocks.blockedUserId, seekerIds)),
    )).limit(1);
    if (blocks.length > 0) return null;

    const domainText = request.companyDomain.trim().toLowerCase();
    const domain = companyDomainSchema.safeParse(domainText);
    if (!domain.success || domain.data !== domainText) return null;
    const companyRows = await tx.select({ companyId: companies.id, companyName: companies.name })
      .from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId))
      .where(and(eq(companyDomains.domain, domain.data), eq(companies.status, "listed"))).limit(2);
    if (companyRows.length !== 1 || !companyRows[0]) return null;
    const companyId = id.parse(companyRows[0].companyId);
    const companyName = safeLabel.safeParse(companyRows[0].companyName);
    if (!companyName.success) return null;
    const domains = z.array(z.object({ domain: z.string() })).min(1).max(200).parse(
      await tx.select({ domain: companyDomains.domain }).from(companyDomains).where(eq(companyDomains.companyId, companyId)).limit(201),
    ).map(row => { const parsed = companyDomainSchema.safeParse(row.domain.trim().toLowerCase()); return parsed.success ? parsed.data : null; })
      .filter((value): value is string => value !== null);
    if (!domains.includes(domain.data) || new Set(domains).size !== domains.length) return null;
    const workProfiles = await tx.select({ workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt })
      .from(profiles).where(inArray(profiles.userId, referrerIds)).limit(201);
    if (workProfiles.length > 200) return null;
    const verifiedEmployee = workProfiles.some(profile => profile.workEmailVerifiedAt !== null && profile.workEmailDomain !== null
      && domains.includes(profile.workEmailDomain.trim().toLowerCase()));
    if (!verifiedEmployee) return null;

    const roleTitle = safeLabel.safeParse(
      normalizeReferralRoleTitle(request.referralRoleTitle) ?? normalizeReferralRoleTitle(request.jobTitle) ?? "Referral",
    );
    if (!roleTitle.success) return null;
    return {
      requestId, companyId, companyName: companyName.data, roleTitle: roleTitle.data,
      referralStage, referralAt, seekerCanonicalPersonId: seekerPersonId, referrerCanonicalPersonId: referrerPersonId,
    };
  }

  function roleOf(facts: Facts, personId: number): ReferralProofRole | null {
    if (personId === facts.seekerCanonicalPersonId) return "seeker";
    if (personId === facts.referrerCanonicalPersonId) return "referrer";
    return null;
  }

  function linkView(row: ReferralProofStoredLink, role: ReferralProofRole, nowMs: number): ReferralProofLinkView {
    const state = referralProofEffectiveState(row, nowMs);
    const youConsented = role === "seeker" ? row.seekerConsentAt !== null : row.referrerConsentAt !== null;
    const otherConsented = role === "seeker" ? row.referrerConsentAt !== null : row.seekerConsentAt !== null;
    let url: string | null = null;
    if (state === "active") {
      try {
        const token = derive(row.requestId, row.operationId);
        if (referralProofTokenHash(token) === row.tokenHash) url = referralProofUrl(token);
      } catch { url = null; }
    }
    return linkViewSchema.parse({
      id: row.id, state, createdAt: row.createdAt, expiresAt: row.expiresAt, youConsented, otherConsented, url,
    });
  }

  const factsMatchRow = (facts: Facts, row: ReferralProofStoredLink): boolean =>
    facts.requestId === row.requestId && facts.companyId === row.companyId && facts.companyName === row.companyName
    && facts.roleTitle === row.roleTitle
    && facts.seekerCanonicalPersonId === row.seekerCanonicalPersonId
    && facts.referrerCanonicalPersonId === row.referrerCanonicalPersonId;

  async function rowsForRequest(tx: ReferralProofTx, requestId: number, lock = false): Promise<ReferralProofStoredLink[]> {
    const query = tx.select().from(referralProofLinks).where(eq(referralProofLinks.requestId, requestId))
      .orderBy(desc(referralProofLinks.id)).limit(100);
    return sortByIdDesc((await (lock ? query.for("update") : query)).map(row => stored(row)));
  }

  async function linkById(tx: ReferralProofTx, linkId: number, lock: boolean): Promise<ReferralProofStoredLink | null> {
    const query = tx.select().from(referralProofLinks).where(eq(referralProofLinks.id, linkId)).limit(2);
    const rows = await (lock ? query.for("update") : query);
    if (rows.length !== 1 || !rows[0]) return null;
    return stored(rows[0]);
  }

  async function list(input: z.infer<typeof listInput>): Promise<ReferralProofListResponse> {
    const check = parseInput(listInput, input);
    return sanitized(() => db.transaction(async tx => {
      const personId = await identity(tx, check.userId);
      const accounts = await tx.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, personId)).limit(200);
      const accountIds = accounts.map(account => account.id);
      if (accountIds.length === 0) return referralProofListResponseSchema.parse({ items: [] });
      const requests = await tx.select({ id: referralRequests.id, updatedAt: referralRequests.updatedAt })
        .from(referralRequests)
        .where(and(
          or(inArray(referralRequests.jobSeekerId, accountIds), inArray(referralRequests.referrerId, accountIds)),
          isNotNull(referralRequests.referrerId),
          inArray(referralRequests.status, [...postApprovalReferralStatuses]),
        )).orderBy(desc(referralRequests.updatedAt), desc(referralRequests.id)).limit(200);
      const ordered = [...requests].sort((a, b) => Number(new Date(b.updatedAt)) - Number(new Date(a.updatedAt)) || b.id - a.id).slice(0, REFERRAL_PROOF_MAX_ITEMS);
      const now = time().getTime();
      const items = [];
      for (const request of ordered) {
        const facts = await readFacts(tx, request.id);
        if (!facts) continue;
        const role = roleOf(facts, personId);
        if (!role) continue;
        const rows = await rowsForRequest(tx, request.id);
        const latest = rows[0];
        items.push({
          requestId: facts.requestId, companyName: facts.companyName, roleTitle: facts.roleTitle,
          referralStage: facts.referralStage, referralAt: isoOf(facts.referralAt), yourRole: role,
          link: latest ? linkView(latest, role, now) : null,
        });
      }
      return referralProofListResponseSchema.parse({ items });
    }, { isolationLevel: "repeatable read", accessMode: "read only" }));
  }

  async function create(input: z.infer<typeof createInput>): Promise<ReferralProofCreateResponse> {
    const check = parseInput(createInput, input);
    return sanitized(async () => {
      try {
        return await db.transaction(async tx => {
          const personId = await identity(tx, check.userId);
          const now = time();
          const nowMs = now.getTime();
          const operations = await tx.select().from(referralProofLinks)
            .where(and(eq(referralProofLinks.createdByCanonicalPersonId, personId), eq(referralProofLinks.operationId, check.operationId))).limit(2);
          if (operations.length > 1) fail("temporarily_unavailable");
          if (operations[0]) {
            const prior = stored(operations[0]);
            if (prior.requestId !== check.requestId) fail("invalid_input");
            const facts = await readFacts(tx, prior.requestId);
            const role = facts ? roleOf(facts, personId) : null;
            if (!facts || !role) fail("not_available");
            return referralProofCreateResponseSchema.parse({ state: "existing", link: linkView(prior, role, nowMs) });
          }
          const facts = await readFacts(tx, check.requestId);
          if (!facts) fail("not_available");
          const role = roleOf(facts, personId);
          if (!role) fail("not_available");
          const rows = await rowsForRequest(tx, check.requestId, true);
          for (const row of rows) {
            if ((row.state === "awaiting_consent" || row.state === "active") && Date.parse(row.expiresAt) <= nowMs) {
              await tx.update(referralProofLinks).set({ state: "expired", liveRequestKey: null }).where(eq(referralProofLinks.id, row.id));
            }
          }
          if (rows.some(row => (row.state === "awaiting_consent" || row.state === "active") && Date.parse(row.expiresAt) > nowMs)) fail("link_active");
          const token = derive(check.requestId, check.operationId);
          const tokenHash = referralProofTokenHash(token);
          const expiresAt = new Date(nowMs + REFERRAL_PROOF_TTL_MS);
          const values = {
            requestId: facts.requestId, companyId: facts.companyId, companyName: facts.companyName,
            roleTitle: facts.roleTitle, referralStage: facts.referralStage, referralAt: facts.referralAt,
            seekerCanonicalPersonId: facts.seekerCanonicalPersonId, referrerCanonicalPersonId: facts.referrerCanonicalPersonId,
            createdByCanonicalPersonId: personId, operationId: check.operationId, tokenHash,
            liveRequestKey: `proof:${facts.requestId}`, state: "awaiting_consent" as const,
            seekerConsentAt: role === "seeker" ? now : null, referrerConsentAt: role === "referrer" ? now : null,
            createdAt: now, expiresAt, revokedAt: null,
          };
          const inserted = await tx.insert(referralProofLinks).values(values);
          const linkId = Number(inserted[0]?.insertId);
          if (!Number.isSafeInteger(linkId) || linkId <= 0) throw new Error("Missing proof-link id");
          const created = stored({ id: linkId, ...values });
          return referralProofCreateResponseSchema.parse({ state: "created", link: linkView(created, role, nowMs) });
        }, { isolationLevel: "read committed" });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        // The failed transaction rolled back. Read the committed winner in a new transaction; never insert again.
        return db.transaction(async tx => {
          const personId = await identity(tx, check.userId);
          const operations = await tx.select().from(referralProofLinks)
            .where(and(eq(referralProofLinks.createdByCanonicalPersonId, personId), eq(referralProofLinks.operationId, check.operationId))).limit(2);
          if (operations.length === 1 && operations[0] && operations[0].requestId === check.requestId) {
            const prior = stored(operations[0]);
            const facts = await readFacts(tx, prior.requestId);
            const role = facts ? roleOf(facts, personId) : null;
            if (facts && role) return referralProofCreateResponseSchema.parse({ state: "existing", link: linkView(prior, role, time().getTime()) });
          }
          if (operations.length > 0) fail("invalid_input");
          fail("link_active");
        }, { isolationLevel: "read committed", accessMode: "read only" });
      }
    });
  }

  async function consent(input: z.infer<typeof targetInput>): Promise<ReferralProofConsentResponse> {
    const check = parseInput(targetInput, input);
    return sanitized(() => db.transaction(async tx => {
      const personId = await identity(tx, check.userId);
      const row = await linkById(tx, check.linkId, true);
      if (!row) fail("not_available");
      const role = referralProofRoleForPerson(row, personId);
      if (!role) fail("not_available");
      const facts = await readFacts(tx, row.requestId);
      if (!facts || !factsMatchRow(facts, row)) fail("not_available");
      const now = time();
      const nowMs = now.getTime();
      const state = referralProofEffectiveState(row, nowMs);
      if (state === "expired") {
        if (row.state === "awaiting_consent" || row.state === "active") {
          await tx.update(referralProofLinks).set({ state: "expired", liveRequestKey: null }).where(eq(referralProofLinks.id, row.id));
        }
        fail("link_inactive");
      }
      if (state !== "awaiting_consent" && state !== "active") fail("link_inactive");
      const already = role === "seeker" ? row.seekerConsentAt !== null : row.referrerConsentAt !== null;
      if (already) return referralProofConsentResponseSchema.parse({ link: linkView(row, role, nowMs) });
      if (state === "active") fail("link_inactive");
      const seekerConsentAt = role === "seeker" ? now : row.seekerConsentAt;
      const referrerConsentAt = role === "referrer" ? now : row.referrerConsentAt;
      const nextState = seekerConsentAt !== null && referrerConsentAt !== null ? "active" as const : "awaiting_consent" as const;
      const instant = { seekerConsentAt: seekerConsentAt === null ? null : new Date(seekerConsentAt), referrerConsentAt: referrerConsentAt === null ? null : new Date(referrerConsentAt), state: nextState };
      await tx.update(referralProofLinks).set(instant).where(eq(referralProofLinks.id, row.id));
      const updated = stored({
        id: row.id, requestId: row.requestId, companyId: row.companyId, companyName: row.companyName, roleTitle: row.roleTitle,
        referralStage: row.referralStage, referralAt: new Date(row.referralAt), seekerCanonicalPersonId: row.seekerCanonicalPersonId,
        referrerCanonicalPersonId: row.referrerCanonicalPersonId, createdByCanonicalPersonId: row.createdByCanonicalPersonId,
        operationId: row.operationId, tokenHash: row.tokenHash, liveRequestKey: row.liveRequestKey, state: nextState,
        seekerConsentAt: instant.seekerConsentAt, referrerConsentAt: instant.referrerConsentAt,
        createdAt: new Date(row.createdAt), expiresAt: new Date(row.expiresAt), revokedAt: null,
      });
      return referralProofConsentResponseSchema.parse({ link: linkView(updated, role, nowMs) });
    }, { isolationLevel: "read committed" }));
  }

  async function revoke(input: z.infer<typeof targetInput>): Promise<ReferralProofRevokeResponse> {
    const check = parseInput(targetInput, input);
    return sanitized(() => db.transaction(async tx => {
      const personId = await identity(tx, check.userId);
      const row = await linkById(tx, check.linkId, true);
      if (!row) fail("not_available");
      if (!referralProofRoleForPerson(row, personId)) fail("not_available");
      const now = time();
      const nowMs = now.getTime();
      if (row.state === "awaiting_consent" || row.state === "active") {
        if (Date.parse(row.expiresAt) <= nowMs) {
          await tx.update(referralProofLinks).set({ state: "expired", liveRequestKey: null }).where(eq(referralProofLinks.id, row.id));
          return referralProofRevokeResponseSchema.parse({ revoked: false });
        }
        const revokedAt = new Date(Math.max(nowMs, Date.parse(row.createdAt)));
        await tx.update(referralProofLinks).set({ state: "revoked", liveRequestKey: null, revokedAt }).where(eq(referralProofLinks.id, row.id));
        return referralProofRevokeResponseSchema.parse({ revoked: true });
      }
      return referralProofRevokeResponseSchema.parse({ revoked: false });
    }, { isolationLevel: "read committed" }));
  }

  async function publicRead(input: z.infer<typeof publicInput>): Promise<ReferralProofPublic | null> {
    if (!referralProofTokenSchema.safeParse(input?.token).success) return null;
    const check = parseInput(publicInput, input);
    return sanitized(() => db.transaction(async tx => {
      const rows = await tx.select().from(referralProofLinks)
        .where(eq(referralProofLinks.tokenHash, referralProofTokenHash(check.token))).limit(2);
      if (rows.length !== 1 || !rows[0]) return null;
      const row = stored(rows[0]);
      const now = time();
      if (referralProofEffectiveState(row, now.getTime()) !== "active") return null;
      if (row.seekerConsentAt === null || row.referrerConsentAt === null) return null;
      const facts = await readFacts(tx, row.requestId);
      if (!facts || !factsMatchRow(facts, row)) return null;
      return referralProofPublicSchema.parse({
        state: "verified", companyName: row.companyName, roleTitle: row.roleTitle,
        verifiedEmployee: true, referralStage: row.referralStage, referralAt: row.referralAt,
      });
    }, { isolationLevel: "repeatable read", accessMode: "read only" }));
  }

  return { list, create, consent, revoke, publicRead };
}
export type ReferralProofStore = ReturnType<typeof createReferralProofStore>;
