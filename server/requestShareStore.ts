import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { canonicalPeople, referralRequests, requestShareLinks, requestShareQuotas, users, verifiedLoginAliases } from "../drizzle/schema";
import {
  prepareRequestShare, requestShareActiveRequestKey, requestShareCreateResponseSchema, requestShareErrorSchema,
  requestShareOperationIdSchema, requestShareOwnerMetadataSchema, requestSharePublicSchema, requestShareQuotaSchema,
  requestShareRevokeResponseSchema, requestShareStoredLinkSchema, requestShareTokenSchema, requestShareUtcTimestampSchema,
  REQUEST_SHARE_TOKEN_BYTES, REQUEST_SHARE_TTL_MS, REQUEST_SHARE_WEEKLY_CAP, REQUEST_SHARE_WEEKLY_WINDOW_MS,
  type RequestShareCreateResponse, type RequestShareError, type RequestShareOwnerMetadata, type RequestShareStoredLink,
} from "../shared/requestSharing";
import type { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { readRequestShareEligibility, type RequestShareEligibilityInput, type RequestShareEligibility } from "./requestShareEligibility";

export type RequestShareDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type RequestShareTx = Parameters<Parameters<RequestShareDb["transaction"]>[0]>[0];
export type RequestShareStoreDependencies = {
  clock?: () => Date;
  /** Real reader by default; injection changes eligibility only, never persistence or ownership. */
  readEligibility?: (tx: RequestShareTx, input: RequestShareEligibilityInput) => Promise<RequestShareEligibility>;
};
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
    this.status = response.error === "temporarily_unavailable" ? 503 : response.error === "weekly_link_cap" ? 429
      : response.error === "not_available" ? 404 : response.error === "invalid_input" ? 400 : 409;
  }
}
const id = requestShareQuotaSchema.shape.canonicalPersonId;
const ownerInput = z.strictObject({ userId: id, requestId: id });
const createInput = ownerInput.extend({ operationId: requestShareOperationIdSchema });
const publicInput = z.strictObject({ token: requestShareTokenSchema, viewerUserId: id.optional() });
type OwnerInput = z.infer<typeof ownerInput>;
type CreateInput = z.infer<typeof createInput>;
const identitySchema = z.object({ userId: id, canonicalPersonId: id.nullable(), suspended: z.boolean() });
const personSchema = z.object({ id, suspended: z.boolean(), reviewReason: z.string().nullable() });
const isoDate = z.date().transform(date => requestShareUtcTimestampSchema.parse(date.toISOString()));
function link(row: typeof requestShareLinks.$inferSelect): RequestShareStoredLink {
  return requestShareStoredLinkSchema.parse({ ...row, createdAt: isoDate.parse(row.createdAt),
    expiresAt: isoDate.parse(row.expiresAt), revokedAt: row.revokedAt === null ? null : isoDate.parse(row.revokedAt) });
}
function fail(error: RequestShareError["error"]): never {
  if (error === "weekly_link_cap") throw new RequestShareStoreError({ error: "temporarily_unavailable" });
  throw new RequestShareStoreError({ error });
}
function parseInput<S extends z.ZodType>(schema: S, value: z.input<S>): z.output<S> {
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
  const aliases = z.array(z.object({ canonicalPersonId: id })).max(1000).parse(await tx.select({ canonicalPersonId: verifiedLoginAliases.canonicalPersonId })
    .from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, userId)).limit(1001));
  if (aliases.some(alias => alias.canonicalPersonId !== person.id)) fail("temporarily_unavailable");
  return person.id;
}
async function owner(tx: RequestShareTx, input: OwnerInput, lock: boolean): Promise<number> {
  const query = tx.select({ ownerUserId: referralRequests.jobSeekerId }).from(referralRequests).where(eq(referralRequests.id, input.requestId)).limit(1);
  const rows = await (lock ? query.for("update") : query);
  if (!rows[0]) fail("not_available");
  const ownerUserId = id.parse(rows[0].ownerUserId);
  const personId = await identity(tx, input.userId);
  if (await identity(tx, ownerUserId) !== personId) fail("not_available");
  return personId;
}
function sameOwner(rows: RequestShareStoredLink[], personId: number) {
  if (rows.some(row => row.canonicalPersonId !== personId)) fail("not_available");
}
function live(row: RequestShareStoredLink, now: Date) { return row.state === "active" && Date.parse(row.expiresAt) > now.getTime(); }

/** Hash-only lifecycle transactions. No provider, routing, money, notification or token-recovery path. */
export function createRequestShareStore(db: RequestShareDb, deps: RequestShareStoreDependencies = {}) {
  const readEligibility = deps.readEligibility ?? readRequestShareEligibility;
  const time = () => new Date(requestShareUtcTimestampSchema.parse((deps.clock?.() ?? new Date()).toISOString()));
  const eligible = async (tx: RequestShareTx, input: RequestShareEligibilityInput, personId: number) => {
    const result = await readEligibility(tx, input);
    if (result.state !== "eligible") fail("not_shareable");
    if (result.requestId !== input.requestId || result.canonicalPersonId !== personId) fail("not_available");
    return prepareRequestShare(result.publication);
  };
  const rowsForRequest = async (tx: RequestShareTx, requestId: number, lock: boolean) => {
    const query = tx.select().from(requestShareLinks).where(eq(requestShareLinks.requestId, requestId)).orderBy(desc(requestShareLinks.id));
    return (await (lock ? query.for("update") : query)).map(link);
  };
  const operation = async (tx: RequestShareTx, input: CreateInput, personId: number, now: Date) => {
    const rows = await tx.select().from(requestShareLinks).where(and(eq(requestShareLinks.canonicalPersonId, personId),
      eq(requestShareLinks.operationId, input.operationId))).limit(1);
    if (!rows[0]) return null;
    const existing = link(rows[0]);
    if (existing.requestId !== input.requestId) fail("not_available");
    if (!live(existing, now)) fail("not_shareable");
    return requestShareCreateResponseSchema.parse({ state: "already_created", expiresAt: existing.expiresAt });
  };
  const windowRows = async (tx: RequestShareTx, personId: number, now: Date) => (await tx.select().from(requestShareLinks)
    .where(and(eq(requestShareLinks.canonicalPersonId, personId), gt(requestShareLinks.createdAt, new Date(now.getTime() - REQUEST_SHARE_WEEKLY_WINDOW_MS))))
    .orderBy(asc(requestShareLinks.createdAt), asc(requestShareLinks.id)).limit(REQUEST_SHARE_WEEKLY_CAP)).map(link);

  async function create(input: CreateInput): Promise<RequestShareCreateResponse> {
    const check = parseInput(createInput, input);
    return sanitized(async () => {
      try {
        return await db.transaction(async tx => {
          const personId = await identity(tx, check.userId);
          const quotaTime = time();
          await tx.insert(requestShareQuotas).values({ canonicalPersonId: personId, createdAt: quotaTime })
            .onDuplicateKeyUpdate({ set: { canonicalPersonId: personId } });
          const quotas = await tx.select().from(requestShareQuotas).where(eq(requestShareQuotas.canonicalPersonId, personId)).for("update");
          if (quotas.length !== 1 || !quotas[0]) fail("temporarily_unavailable");
          requestShareQuotaSchema.parse({ ...quotas[0], createdAt: isoDate.parse(quotas[0].createdAt) });
          if (await owner(tx, check, true) !== personId) fail("not_available");
          const now = time();
          const facts = await eligible(tx, { mode: "owner", userId: check.userId, requestId: check.requestId }, personId);
          const links = await rowsForRequest(tx, check.requestId, true);
          sameOwner(links, personId);
          const replay = await operation(tx, check, personId, now);
          if (replay) return replay;
          const stale = links.filter(row => row.state === "active" && !live(row, now));
          if (stale.length) await tx.update(requestShareLinks).set({ state: "expired", activeRequestKey: null })
            .where(inArray(requestShareLinks.id, stale.map(row => row.id)));
          if (links.some(row => live(row, now))) fail("link_active");
          const window = await windowRows(tx, personId, now);
          const oldest = window[0];
          if (window.length >= REQUEST_SHARE_WEEKLY_CAP && oldest) throw new RequestShareStoreError({ error: "weekly_link_cap",
            nextSlotAt: new Date(Date.parse(oldest.createdAt) + REQUEST_SHARE_WEEKLY_WINDOW_MS).toISOString() });
          const token = requestShareTokenSchema.parse(randomBytes(REQUEST_SHARE_TOKEN_BYTES).toString("base64url"));
          const expiresAt = new Date(now.getTime() + REQUEST_SHARE_TTL_MS);
          await tx.insert(requestShareLinks).values({ requestId: check.requestId, canonicalPersonId: personId, operationId: check.operationId,
            tokenHash: createHash("sha256").update(token).digest("hex"), activeRequestKey: requestShareActiveRequestKey(check.requestId),
            state: "active", createdAt: now, expiresAt, revokedAt: null });
          return requestShareCreateResponseSchema.parse({ state: "created", ...facts,
            url: `https://skipwait.me/request-share/${token}`, expiresAt: expiresAt.toISOString() });
        }, { isolationLevel: "read committed" });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        // The failed transaction has rolled back. Read the committed winner in a new transaction; never insert again.
        return db.transaction(async tx => {
          const personId = await owner(tx, check, false);
          const now = time();
          await eligible(tx, { mode: "owner", userId: check.userId, requestId: check.requestId }, personId);
          const links = await rowsForRequest(tx, check.requestId, false);
          sameOwner(links, personId);
          const replay = await operation(tx, check, personId, now);
          if (replay) return replay;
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
      const links = await rowsForRequest(tx, check.requestId, false);
      sameOwner(links, personId);
      const result = await readEligibility(tx, { mode: "owner", userId: check.userId, requestId: check.requestId });
      if (result.state === "eligible" && (result.canonicalPersonId !== personId || result.requestId !== check.requestId)) fail("not_available");
      if (result.state === "eligible") prepareRequestShare(result.publication);
      const canCreate = result.state === "eligible" && (await windowRows(tx, personId, now)).length < REQUEST_SHARE_WEEKLY_CAP;
      const latest = links[0];
      const state = latest ? live(latest, now) ? "active" : latest.state === "active" ? "expired" : latest.state : "none";
      return requestShareOwnerMetadataSchema.parse({ state, expiresAt: latest?.expiresAt ?? null, canCreate: state === "active" ? false : canCreate });
    }, { isolationLevel: "repeatable read", accessMode: "read only" }));
  }
  async function revoke(input: OwnerInput): Promise<{ revoked: boolean }> {
    const check = parseInput(ownerInput, input);
    return sanitized(() => db.transaction(async tx => {
      const personId = await owner(tx, check, true);
      const links = await rowsForRequest(tx, check.requestId, true);
      sameOwner(links, personId);
      const active = links.filter(row => row.state === "active");
      if (active.length) await tx.update(requestShareLinks).set({ state: "revoked", activeRequestKey: null, revokedAt: time() })
        .where(inArray(requestShareLinks.id, active.map(row => row.id)));
      return requestShareRevokeResponseSchema.parse({ revoked: active.length > 0 });
    }, { isolationLevel: "read committed" }));
  }
  async function publicRead(input: z.infer<typeof publicInput>) {
    if (!requestShareTokenSchema.safeParse(input.token).success) return null;
    const check = parseInput(publicInput, input);
    return sanitized(() => db.transaction(async tx => {
      const rows = await tx.select().from(requestShareLinks).where(eq(requestShareLinks.tokenHash,
        createHash("sha256").update(check.token).digest("hex"))).limit(1);
      if (!rows[0]) return null;
      const stored = link(rows[0]);
      if (!live(stored, time())) return null;
      const result = await readEligibility(tx, { mode: "public", requestId: stored.requestId,
        ...(check.viewerUserId === undefined ? {} : { viewerUserId: check.viewerUserId }) });
      if (result.state !== "eligible" || result.canonicalPersonId !== stored.canonicalPersonId || result.requestId !== stored.requestId) return null;
      if (await identity(tx, result.ownerUserId) !== stored.canonicalPersonId) return null;
      const facts = prepareRequestShare(result.publication);
      return { shareId: stored.id, publication: requestSharePublicSchema.parse({ state: "open", companyName: facts.companyName, roleTitle: facts.roleTitle }) };
    }, { isolationLevel: "repeatable read", accessMode: "read only" }));
  }
  return { create, metadata, revoke, publicRead };
}
export type RequestShareStore = ReturnType<typeof createRequestShareStore>;
