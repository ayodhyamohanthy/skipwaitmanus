// SHARE-storage (packet §3.2–§3.5, D-507): canonical-owner quota, hash-only link generations and
// immutable publication receipts. No routes, provider calls, delivery, money, notifications or token
// recovery live here. Every owner action binds the authenticated canonical person; every public
// read/resolve re-runs the full eligibility chain and compares the stored publication digest.
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { canonicalPeople, profiles, referralRequests, referralRequestPasses, referralTransitionEvents,
  requestShareLinks, requestSharePublications, requestShareQuotas, users, verifiedLoginAliases } from "../drizzle/schema";
import { ASK_RECONFIRM_ENABLED, RECONFIRM_AFTER_DAYS } from "../shared/askReconfirm";
import {
  prepareRequestShare, requestShareActiveRequestKey, requestShareCreateResponseSchema, requestShareErrorSchema,
  requestShareOperationIdSchema, requestShareOwnerMetadataSchema,
  requestSharePublicationDigestSchema, requestSharePublicSchema, requestShareQuotaSchema,
  requestShareResolveResponseSchema, requestShareRevokeResponseSchema, requestShareStoredLinkSchema,
  requestShareStoredPublicationSchema, requestShareTokenSchema, requestShareUtcTimestampSchema,
  REQUEST_SHARE_TOKEN_BYTES, REQUEST_SHARE_TTL_MS, REQUEST_SHARE_WEEKLY_CAP, REQUEST_SHARE_WEEKLY_WINDOW_MS,
  type RequestShareCreateResponse, type RequestShareError, type RequestShareOwnerMetadata,
  type RequestSharePreview, type RequestShareResolveResponse, type RequestShareStoredLink,
} from "../shared/requestSharing";
import { isSandboxReferrer } from "../shared/sandboxRequests";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import type { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { isVerifiedEmployeeOfCompany } from "./referrerAvailability";
import {
  readRequestShareEligibility, requestSharePreviewFor, requestSharePublicationDigest,
  type RequestShareEligibility, type RequestShareEligibilityInput,
} from "./requestShareEligibility";

export type RequestShareDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type RequestShareTx = Parameters<Parameters<RequestShareDb["transaction"]>[0]>[0];
export type RequestShareStoreDependencies = {
  clock?: () => Date;
  /** Injection changes eligibility only for isolated proof; production uses the real chain. */
  readEligibility?: (tx: RequestShareTx, input: RequestShareEligibilityInput) => Promise<RequestShareEligibility>;
};

type StoreErrorCode = Exclude<RequestShareError["error"], "weekly_link_cap">;
export class RequestShareStoreError extends Error {
  readonly code: RequestShareError["error"];
  readonly status: number;
  readonly response: RequestShareError;
  constructor(error: RequestShareError) {
    const response = requestShareErrorSchema.parse(error);
    super(response.error);
    this.name = "RequestShareStoreError";
    this.code = response.error;
    this.response = response;
    this.status = response.error === "temporarily_unavailable" ? 503
      : response.error === "weekly_link_cap" || response.error === "rate_limited" ? 429
      : response.error === "not_available" ? 404
      : response.error === "invalid_input" ? 400
      : response.error === "sign_in_required" ? 401
      : response.error === "work_email_code_required" ? 403 : 409;
  }
}

const id = requestShareQuotaSchema.shape.canonicalPersonId;
const ownerInput = z.strictObject({ userId: id, requestId: id });
const createInput = z.strictObject({ userId: id, requestId: id,
  operationId: requestShareOperationIdSchema, publicationDigest: requestSharePublicationDigestSchema });
const publicInput = z.strictObject({ token: requestShareTokenSchema, viewerUserId: id.optional() });
const resolveInput = z.strictObject({ token: requestShareTokenSchema, viewerUserId: id });
type OwnerInput = z.infer<typeof ownerInput>;
type CreateInput = z.infer<typeof createInput>;
type PublicInput = z.infer<typeof publicInput>;
type ResolveInput = z.infer<typeof resolveInput>;

export type RequestShareResolveOutcome = {
  readonly shareId: number | null;
  readonly response: RequestShareResolveResponse;
};

const identitySchema = z.object({ userId: id, canonicalPersonId: id.nullable(), suspended: z.boolean() });
const personSchema = z.object({ id, suspended: z.boolean(), reviewReason: z.string().nullable() });
const dateSchema = z.date();
const isoDate = (value: Date) => requestShareUtcTimestampSchema.parse(value.toISOString());

function fail(error: StoreErrorCode): never {
  throw new RequestShareStoreError({ error });
}
function capFail(nextSlotAt: string): never {
  throw new RequestShareStoreError({ error: "weekly_link_cap", nextSlotAt });
}
function parseInput<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) fail("invalid_input");
  return parsed.data;
}
async function sanitized<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch (error) {
    if (error instanceof RequestShareStoreError) throw error;
    // Never capture, attach or interpolate the driver error or its cause.
    throw new RequestShareStoreError({ error: "temporarily_unavailable" });
  }
}
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function link(row: typeof requestShareLinks.$inferSelect): RequestShareStoredLink {
  return requestShareStoredLinkSchema.parse({
    ...row,
    createdAt: isoDate(dateSchema.parse(row.createdAt)),
    expiresAt: isoDate(dateSchema.parse(row.expiresAt)),
    revokedAt: row.revokedAt === null ? null : isoDate(dateSchema.parse(row.revokedAt)),
  });
}
const publicationFields = {
  linkId: requestSharePublications.linkId, companyId: requestSharePublications.companyId,
  publicationDigest: requestSharePublications.publicationDigest, createdAt: requestSharePublications.createdAt,
};
function publicationRow(row: { linkId: number; companyId: number; publicationDigest: string; createdAt: Date }) {
  return requestShareStoredPublicationSchema.parse({
    ...row, createdAt: isoDate(dateSchema.parse(row.createdAt)),
  });
}
const live = (row: RequestShareStoredLink, now: Date) => row.state === "active" && Date.parse(row.expiresAt) > now.getTime();
const sortByIdDesc = (rows: RequestShareStoredLink[]) => [...rows].sort((a, b) => b.id - a.id);

/** Hash-only lifecycle transactions. No provider, routing, money, notification or token-recovery path. */
export function createRequestShareStore(db: RequestShareDb, deps: RequestShareStoreDependencies = {}) {
  const readEligibility = deps.readEligibility ?? readRequestShareEligibility;
  const time = () => new Date(requestShareUtcTimestampSchema.parse((deps.clock?.() ?? new Date()).toISOString()));

  async function identity(tx: RequestShareTx, userId: number): Promise<number> {
    const rows = await tx.select({ userId: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
      .from(users).where(eq(users.id, userId)).limit(1);
    if (!rows[0]) fail("not_available");
    const account = identitySchema.parse(rows[0]);
    if (account.canonicalPersonId === null) fail("temporarily_unavailable");
    const people = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
      .from(canonicalPeople).where(eq(canonicalPeople.id, account.canonicalPersonId)).limit(1);
    if (!people[0]) fail("temporarily_unavailable");
    const person = personSchema.parse(people[0]);
    if (person.reviewReason !== null) fail("temporarily_unavailable");
    if (account.suspended || person.suspended) fail("not_available");
    const suspended = await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.canonicalPersonId, person.id), eq(users.suspended, true))).limit(1);
    if (suspended.length) fail("not_available");
    const aliases = z.array(z.object({ canonicalPersonId: id })).max(1000).parse(
      await tx.select({ canonicalPersonId: verifiedLoginAliases.canonicalPersonId }).from(verifiedLoginAliases)
        .where(eq(verifiedLoginAliases.canonicalUserId, userId)).limit(1001),
    );
    if (aliases.some(alias => alias.canonicalPersonId !== person.id)) fail("temporarily_unavailable");
    return person.id;
  }

  async function owner(tx: RequestShareTx, input: OwnerInput, lock: boolean): Promise<number> {
    const query = tx.select({ ownerUserId: referralRequests.jobSeekerId }).from(referralRequests)
      .where(eq(referralRequests.id, input.requestId)).limit(1);
    const rows = await (lock ? query.for("update") : query);
    if (!rows[0]) fail("not_available");
    const ownerUserId = id.parse(rows[0].ownerUserId);
    const personId = await identity(tx, input.userId);
    if (await identity(tx, ownerUserId) !== personId) fail("not_available");
    return personId;
  }

  const sameOwner = (rows: RequestShareStoredLink[], personId: number) => {
    if (rows.some(row => row.canonicalPersonId !== personId)) fail("not_available");
  };

  async function rowsForRequest(tx: RequestShareTx, requestId: number, lock: boolean) {
    const query = tx.select().from(requestShareLinks).where(eq(requestShareLinks.requestId, requestId))
      .orderBy(desc(requestShareLinks.id)).limit(100);
    return (await (lock ? query.for("update") : query)).map(link);
  }

  async function windowRows(tx: RequestShareTx, personId: number, now: Date) {
    const cutoff = new Date(now.getTime() - REQUEST_SHARE_WEEKLY_WINDOW_MS);
    const rows = await tx.select().from(requestShareLinks)
      .where(and(eq(requestShareLinks.canonicalPersonId, personId), gt(requestShareLinks.createdAt, cutoff)))
      .orderBy(asc(requestShareLinks.createdAt), asc(requestShareLinks.id)).limit(REQUEST_SHARE_WEEKLY_CAP);
    return rows.map(link).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id);
  }

  async function eligibility(tx: RequestShareTx, input: RequestShareEligibilityInput, personId: number) {
    const result = await readEligibility(tx, input);
    if (result.state !== "eligible") fail("not_shareable");
    if (result.requestId !== input.requestId || result.canonicalPersonId !== personId) fail("not_available");
    prepareRequestShare(result.publication);
    return result;
  }

  async function replayOrConflict(tx: RequestShareTx, check: CreateInput, existing: RequestShareStoredLink, now: Date) {
    if (existing.requestId !== check.requestId) fail("invalid_input");
    const publications = await tx.select(publicationFields).from(requestSharePublications)
      .where(eq(requestSharePublications.linkId, existing.id)).limit(2);
    if (publications.length !== 1) fail("temporarily_unavailable");
    const stored = publicationRow(publications[0]);
    if (stored.linkId !== existing.id) fail("temporarily_unavailable");
    if (stored.publicationDigest !== check.publicationDigest) fail("invalid_input");
    if (!live(existing, now)) fail("not_shareable");
    return requestShareCreateResponseSchema.parse({ state: "already_created", expiresAt: existing.expiresAt });
  }

  async function preview(input: OwnerInput): Promise<RequestSharePreview> {
    const check = parseInput(ownerInput, input);
    return sanitized(() => db.transaction(async tx => {
      const personId = await owner(tx, check, false);
      const result = await eligibility(tx, { mode: "owner", userId: check.userId, requestId: check.requestId }, personId);
      return requestSharePreviewFor(result);
    }, { isolationLevel: "repeatable read", accessMode: "read only" }));
  }

  async function create(input: CreateInput): Promise<RequestShareCreateResponse> {
    const check = parseInput(createInput, input);
    return sanitized(async () => {
      try {
        return await db.transaction(async tx => {
          const personId = await identity(tx, check.userId);
          const now = time();
          await tx.insert(requestShareQuotas).values({ canonicalPersonId: personId, createdAt: now })
            .onDuplicateKeyUpdate({ set: { canonicalPersonId: personId } });
          const quotas = await tx.select().from(requestShareQuotas)
            .where(eq(requestShareQuotas.canonicalPersonId, personId)).limit(2).for("update");
          if (quotas.length !== 1 || !quotas[0]) fail("temporarily_unavailable");
          requestShareQuotaSchema.parse({ canonicalPersonId: quotas[0].canonicalPersonId,
            createdAt: isoDate(dateSchema.parse(quotas[0].createdAt)) });
          if (await owner(tx, check, true) !== personId) fail("not_available");
          const links = await rowsForRequest(tx, check.requestId, true);
          sameOwner(links, personId);
          const operations = await tx.select().from(requestShareLinks)
            .where(and(eq(requestShareLinks.canonicalPersonId, personId), eq(requestShareLinks.operationId, check.operationId))).limit(2);
          if (operations.length > 1) fail("temporarily_unavailable");
          if (operations[0]) return replayOrConflict(tx, check, link(operations[0]), now);
          const result = await eligibility(tx, { mode: "owner", userId: check.userId, requestId: check.requestId }, personId);
          const facts = prepareRequestShare(result.publication);
          const currentDigest = requestSharePublicationDigest(result);
          if (currentDigest !== check.publicationDigest) fail("preview_changed");
          const stale = links.filter(row => row.state === "active" && !live(row, now));
          if (stale.length) await tx.update(requestShareLinks).set({ state: "expired", activeRequestKey: null })
            .where(inArray(requestShareLinks.id, stale.map(row => row.id)));
          if (links.some(row => live(row, now))) fail("link_active");
          const window = await windowRows(tx, personId, now);
          if (window.length >= REQUEST_SHARE_WEEKLY_CAP) {
            const oldest = window[0];
            if (!oldest) fail("temporarily_unavailable");
            capFail(new Date(Date.parse(oldest.createdAt) + REQUEST_SHARE_WEEKLY_WINDOW_MS).toISOString());
          }
          const token = requestShareTokenSchema.parse(randomBytes(REQUEST_SHARE_TOKEN_BYTES).toString("base64url"));
          const expiresAt = new Date(now.getTime() + REQUEST_SHARE_TTL_MS);
          const inserted = await tx.insert(requestShareLinks).values({
            requestId: check.requestId, canonicalPersonId: personId, operationId: check.operationId,
            tokenHash: hashToken(token), activeRequestKey: requestShareActiveRequestKey(check.requestId),
            state: "active", createdAt: now, expiresAt, revokedAt: null,
          });
          const linkId = Number(inserted[0]?.insertId);
          if (!Number.isSafeInteger(linkId) || linkId <= 0) throw new Error("Missing link id");
          await tx.insert(requestSharePublications).values({
            linkId, companyId: result.companyId, publicationDigest: currentDigest, createdAt: now,
          });
          return requestShareCreateResponseSchema.parse({ state: "created", ...facts,
            url: `https://skipwait.me/request-share/${token}`, expiresAt: expiresAt.toISOString() });
        }, { isolationLevel: "read committed" });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        // The failed transaction rolled back. Read the committed winner in a new transaction; never insert again.
        return db.transaction(async tx => {
          const personId = await identity(tx, check.userId);
          if (await owner(tx, check, false) !== personId) fail("not_available");
          const now = time();
          const links = await rowsForRequest(tx, check.requestId, false);
          sameOwner(links, personId);
          const operations = await tx.select().from(requestShareLinks)
            .where(and(eq(requestShareLinks.canonicalPersonId, personId), eq(requestShareLinks.operationId, check.operationId))).limit(2);
          if (operations.length > 1) fail("temporarily_unavailable");
          if (operations[0]) return replayOrConflict(tx, check, link(operations[0]), now);
          if (links.some(row => live(row, now))) fail("link_active");
          fail("temporarily_unavailable");
        }, { isolationLevel: "read committed", accessMode: "read only" });
      }
    });
  }

  async function metadata(input: OwnerInput): Promise<RequestShareOwnerMetadata> {
    const check = parseInput(ownerInput, input);
    return sanitized(() => db.transaction(async tx => {
      const personId = await owner(tx, check, false);
      const now = time();
      const links = sortByIdDesc(await rowsForRequest(tx, check.requestId, false));
      sameOwner(links, personId);
      const result = await readEligibility(tx, { mode: "owner", userId: check.userId, requestId: check.requestId });
      if (result.state === "eligible") {
        if (result.requestId !== check.requestId || result.canonicalPersonId !== personId) fail("not_available");
        prepareRequestShare(result.publication);
      }
      const window = await windowRows(tx, personId, now);
      const canCreate = result.state === "eligible" && window.length < REQUEST_SHARE_WEEKLY_CAP;
      const latest = links[0];
      const state = latest === undefined ? "none" : live(latest, now) ? "active" : latest.state === "active" ? "expired" : latest.state;
      if (state === "active" && latest) {
        const publications = await tx.select(publicationFields).from(requestSharePublications)
          .where(eq(requestSharePublications.linkId, latest.id)).limit(2);
        if (publications.length > 1) throw new Error("Ambiguous publication receipt");
        let publicationCurrent = false;
        if (publications.length === 1 && result.state === "eligible") {
          const stored = publicationRow(publications[0]);
          publicationCurrent = stored.linkId === latest.id && stored.companyId === result.companyId
            && stored.publicationDigest === requestSharePublicationDigest(result);
        }
        return requestShareOwnerMetadataSchema.parse({ state: "active", expiresAt: latest.expiresAt,
          canCreate: false, publicationCurrent });
      }
      if (state === "none") return requestShareOwnerMetadataSchema.parse({ state: "none", expiresAt: null, canCreate });
      if (!latest) fail("temporarily_unavailable");
      return requestShareOwnerMetadataSchema.parse({ state, expiresAt: latest.expiresAt, canCreate });
    }, { isolationLevel: "repeatable read", accessMode: "read only" }));
  }

  async function revoke(input: OwnerInput): Promise<{ revoked: boolean }> {
    const check = parseInput(ownerInput, input);
    return sanitized(() => db.transaction(async tx => {
      const personId = await owner(tx, check, true);
      const links = await rowsForRequest(tx, check.requestId, true);
      sameOwner(links, personId);
      const active = links.filter(row => row.state === "active");
      if (active.length) {
        const stamp = time();
        const revokedAt = new Date(Math.max(stamp.getTime(), ...active.map(row => Date.parse(row.createdAt))));
        await tx.update(requestShareLinks).set({ state: "revoked", activeRequestKey: null, revokedAt })
          .where(inArray(requestShareLinks.id, active.map(row => row.id)));
      }
      return requestShareRevokeResponseSchema.parse({ revoked: active.length > 0 });
    }, { isolationLevel: "read committed" }));
  }

  async function publicRead(input: PublicInput) {
    if (!requestShareTokenSchema.safeParse(input.token).success) return null;
    const check = parseInput(publicInput, input);
    return sanitized(() => db.transaction(async tx => {
      const rows = await tx.select().from(requestShareLinks)
        .where(eq(requestShareLinks.tokenHash, hashToken(check.token))).limit(1);
      if (!rows[0]) return null;
      const stored = link(rows[0]);
      if (!live(stored, time())) return null;
      const result = await readEligibility(tx, { mode: "public", requestId: stored.requestId,
        ...(check.viewerUserId === undefined ? {} : { viewerUserId: check.viewerUserId }) });
      if (result.state !== "eligible" || result.requestId !== stored.requestId || result.canonicalPersonId !== stored.canonicalPersonId) return null;
      const publications = await tx.select(publicationFields).from(requestSharePublications)
        .where(eq(requestSharePublications.linkId, stored.id)).limit(2);
      if (publications.length !== 1) return null;
      const storedPublication = publicationRow(publications[0]);
      if (storedPublication.linkId !== stored.id || storedPublication.companyId !== result.companyId) return null;
      if (storedPublication.publicationDigest !== requestSharePublicationDigest(result)) return null;
      const facts = prepareRequestShare(result.publication);
      return { shareId: stored.id, publication: requestSharePublicSchema.parse({
        state: "open", companyName: facts.companyName, roleTitle: facts.roleTitle,
      }) };
    }, { isolationLevel: "repeatable read", accessMode: "read only" }));
  }

  async function resolve(input: ResolveInput): Promise<RequestShareResolveOutcome> {
    if (!requestShareTokenSchema.safeParse(input.token).success) {
      return { shareId: null, response: { state: "not_available" } };
    }
    const check = parseInput(resolveInput, input);
    return sanitized(() => db.transaction(async tx => {
      const rows = await tx.select().from(requestShareLinks)
        .where(eq(requestShareLinks.tokenHash, hashToken(check.token))).limit(1);
      if (!rows[0]) return { shareId: null, response: { state: "not_available" } };
      const stored = link(rows[0]);
      const now = time();
      if (!live(stored, now)) return { shareId: stored.id, response: { state: "not_available" } };
      const result = await readEligibility(tx, { mode: "public", requestId: stored.requestId, viewerUserId: check.viewerUserId });
      if (result.state !== "eligible" || result.requestId !== stored.requestId || result.canonicalPersonId !== stored.canonicalPersonId) {
        return { shareId: stored.id, response: { state: "not_available" } };
      }
      const publications = await tx.select(publicationFields).from(requestSharePublications)
        .where(eq(requestSharePublications.linkId, stored.id)).limit(2);
      if (publications.length !== 1) return { shareId: stored.id, response: { state: "not_available" } };
      const storedPublication = publicationRow(publications[0]);
      if (storedPublication.linkId !== stored.id || storedPublication.companyId !== result.companyId
        || storedPublication.publicationDigest !== requestSharePublicationDigest(result)) {
        return { shareId: stored.id, response: { state: "not_available" } };
      }
      const profileRows = await tx.select({ accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain,
        workEmailVerifiedAt: profiles.workEmailVerifiedAt, workEmailBouncedAt: profiles.workEmailBouncedAt }).from(profiles)
        .where(eq(profiles.userId, check.viewerUserId)).limit(2);
      if (profileRows.length > 1) throw new Error("Ambiguous employee profile");
      const profile = profileRows[0] ? z.object({ accountType: z.string().nullable(), workEmailDomain: z.string().nullable(),
        workEmailVerifiedAt: z.date().nullable(), workEmailBouncedAt: z.date().nullable() }).parse(profileRows[0]) : null;
      const viewerEmail = (await tx.select({ email: users.email }).from(users)
        .where(eq(users.id, check.viewerUserId)).limit(1))[0]?.email ?? null;
      const verified = (profile !== null && isVerifiedEmployeeOfCompany(profile, result.companyDomains)
        && isReferrerReverifyCurrent(profile.workEmailVerifiedAt, now.getTime(), profile.workEmailBouncedAt))
        || isSandboxReferrer(viewerEmail);
      if (!verified) return { shareId: stored.id, response: { state: "not_available" } };
      const requestRows = await tx.select({ waitingForCoverage: referralRequests.waitingForCoverage,
        coverageHeldAt: referralRequests.coverageHeldAt, createdAt: referralRequests.createdAt,
        referrerId: referralRequests.referrerId, firstLookReferrerId: referralRequests.firstLookReferrerId,
        firstLookUntil: referralRequests.firstLookUntil, askRulesVersion: referralRequests.askRulesVersion })
        .from(referralRequests).where(eq(referralRequests.id, stored.requestId)).limit(2);
      if (requestRows.length !== 1) return { shareId: stored.id, response: { state: "not_available" } };
      const request = z.object({ waitingForCoverage: z.boolean(), coverageHeldAt: z.date().nullable(),
        createdAt: z.date(), referrerId: id.nullable(), firstLookReferrerId: id.nullable(),
        firstLookUntil: z.union([z.date(), z.string()]).nullable(), askRulesVersion: z.string().nullable() }).parse(requestRows[0]);
      const response = (state: "waiting" | "awaiting_reconfirm" | "held" | "not_available"): RequestShareResolveResponse =>
        requestShareResolveResponseSchema.parse({ state });
      if (request.waitingForCoverage) {
        const events = await tx.select({ action: referralTransitionEvents.action }).from(referralTransitionEvents)
          .where(and(eq(referralTransitionEvents.referralRequestId, stored.requestId),
            inArray(referralTransitionEvents.action, ["reconfirm_requested", "reconfirmed"]))).limit(1000);
        const confirmed = events.some(event => event.action === "reconfirmed");
        const requested = events.some(event => event.action === "reconfirm_requested");
        const oldEnough = now.getTime() - request.createdAt.getTime() > RECONFIRM_AFTER_DAYS * 86_400_000;
        if (ASK_RECONFIRM_ENABLED && !confirmed && (requested || oldEnough)) {
          return { shareId: stored.id, response: response("awaiting_reconfirm") };
        }
        return { shareId: stored.id, response: response(request.coverageHeldAt === null ? "waiting" : "held") };
      }
      if (request.referrerId !== null && request.referrerId !== check.viewerUserId) {
        return { shareId: stored.id, response: response("waiting") };
      }
      const passed = await tx.select({ id: referralRequestPasses.id }).from(referralRequestPasses)
        .where(and(eq(referralRequestPasses.referralRequestId, stored.requestId),
          eq(referralRequestPasses.referrerId, check.viewerUserId))).limit(1);
      if (passed.length) return { shareId: stored.id, response: response("waiting") };
      if (firstLookExcludes(request, check.viewerUserId, now.getTime())) {
        return { shareId: stored.id, response: response("waiting") };
      }
      return { shareId: stored.id, response: requestShareResolveResponseSchema.parse({
        state: "review", nextHref: `/queue?request=${stored.requestId}`,
      }) };
    }, { isolationLevel: "repeatable read", accessMode: "read only" }));
  }

  return { preview, create, metadata, revoke, publicRead, resolve };
}
export type RequestShareStore = ReturnType<typeof createRequestShareStore>;

function firstLookExcludes(input: { firstLookReferrerId: number | null; firstLookUntil: Date | string | null;
  askRulesVersion: string | null }, viewerId: number, nowMs: number): boolean {
  if (typeof input.askRulesVersion === "string" && input.askRulesVersion.trim().length > 0) {
    return input.firstLookReferrerId !== null && input.firstLookReferrerId !== viewerId;
  }
  if (input.firstLookReferrerId === null || input.firstLookReferrerId === viewerId) return false;
  if (!input.firstLookUntil) return false;
  const ms = input.firstLookUntil instanceof Date ? input.firstLookUntil.getTime() : Date.parse(input.firstLookUntil);
  return Number.isFinite(ms) && ms > nowMs;
}
