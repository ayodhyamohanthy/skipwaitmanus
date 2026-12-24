// VERIFIED-history (D-553, packet docs/plans/DESK-strategy.md): the person's verified work
// history and its share link, built on D-057 continuity.
//   GET  /api/verified-history/me                 signed-in owner's entries + share state
//   POST /api/verified-history/share              create (or keep) one active link with a chosen expiry
//   POST /api/verified-history/share/revoke       revoke it at once
//   GET  /api/verified-history/public/:token      public read: employer names + verified date ranges only
// Private by default. The public read never carries an email, domain, person, colleague,
// request, outcome or count; revoked, expired, unknown and unavailable-account links answer 404.
import { randomBytes } from "node:crypto";
import express, { type Express, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, asc, eq } from "drizzle-orm";
import {
  canonicalPeople, companies, companyDomains, profiles, referrerEmploymentEvents, users,
  verifiedHistoryLinks, verifiedLoginAliases,
} from "../drizzle/schema";
import {
  VERIFIED_HISTORY_PATHS, composeVerifiedHistory, isVerifiedHistoryToken, toVerifiedHistoryEntries,
  verifiedHistoryErrorSchema, verifiedHistoryMeSchema, verifiedHistoryPublicSchema,
  verifiedHistoryRevokeSchema, verifiedHistoryShareCreateSchema, verifiedHistoryShareExpiry,
  verifiedHistoryShareView, type VerifiedHistoryAliasInput, type VerifiedHistoryEntry,
  type VerifiedHistoryErrorCode,
} from "../shared/verifiedHistory";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import { getDb } from "./db";
import { captureServerError } from "./sentry";

export type StoredVerifiedHistoryShare = { token: string; createdAt: Date; expiresAt: Date; revokedAt: Date | null };
export type VerifiedHistoryStore = {
  /** The owner's entries, or null when the account is missing, suspended or under identity review. */
  loadHistory(userId: number): Promise<VerifiedHistoryEntry[] | null>;
  getShare(userId: number): Promise<StoredVerifiedHistoryShare | null>;
  /** Idempotent create: an active link is returned unchanged; expired/revoked/none gets a fresh token. */
  obtainShare(userId: number, input: { now: Date; expiresAt: Date; token: string }): Promise<{ share: StoredVerifiedHistoryShare; created: boolean }>;
  revokeShare(userId: number, now: Date): Promise<StoredVerifiedHistoryShare | null>;
  findShareByToken(token: string): Promise<(StoredVerifiedHistoryShare & { userId: number }) | null>;
};

export type VerifiedHistoryActivity = {
  actorUserId?: number; action: string; outcome: "success" | "failure" | "denied";
  resourceType?: string; resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined>;
};

export type VerifiedHistoryRouteDeps = {
  resolveIdentity: (req: Request) => Promise<{ account: { id: number } } | undefined | null>;
  store?: VerifiedHistoryStore;
  now?: () => Date;
  newToken?: () => string;
  rateWindowMs?: number;
  rateLimitMax?: number;
  recordActivity?: (input: VerifiedHistoryActivity) => void | Promise<void>;
};

const defaultToken = () => randomBytes(16).toString("hex");

function fail(res: Response, status: number, code: VerifiedHistoryErrorCode): void {
  res.status(status).json(verifiedHistoryErrorSchema.parse({ error: code }));
}

function isoOf(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function shareOf(row: {
  token: string; createdAt: Date | string; expiresAt: Date | string; revokedAt: Date | string | null;
}): StoredVerifiedHistoryShare {
  return {
    token: row.token,
    createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
    expiresAt: row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt),
    revokedAt: row.revokedAt === null ? null : row.revokedAt instanceof Date ? row.revokedAt : new Date(row.revokedAt),
  };
}

/** The default durable store: reads D-057 continuity rows, work-email aliases and the profile,
 * and writes only the one share-link row for the session's own account. */
export function createVerifiedHistoryStore(): VerifiedHistoryStore {
  const database = async () => {
    const db = await getDb();
    if (!db) throw new Error("Database unavailable");
    return db;
  };
  return {
    async loadHistory(userId) {
      const db = await database();
      const user = (await db.select({ id: users.id, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId })
        .from(users).where(eq(users.id, userId)).limit(1))[0];
      if (!user || user.suspended) return null;
      if (user.canonicalPersonId !== null) {
        const person = (await db.select({ suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
          .from(canonicalPeople).where(eq(canonicalPeople.id, user.canonicalPersonId)).limit(1))[0];
        if (!person || person.suspended || person.reviewReason) return null;
      }
      const eventRows = user.canonicalPersonId === null ? [] : await db.select({
        kind: referrerEmploymentEvents.kind, previousCompanyDomain: referrerEmploymentEvents.previousCompanyDomain,
        nextCompanyDomain: referrerEmploymentEvents.nextCompanyDomain,
        previousVerifiedAt: referrerEmploymentEvents.previousVerifiedAt, verifiedAt: referrerEmploymentEvents.verifiedAt,
        endedAt: referrerEmploymentEvents.endedAt, createdAt: referrerEmploymentEvents.createdAt,
      }).from(referrerEmploymentEvents).where(and(
        eq(referrerEmploymentEvents.canonicalPersonId, user.canonicalPersonId),
        eq(referrerEmploymentEvents.canonicalUserId, userId),
      )).orderBy(asc(referrerEmploymentEvents.employmentVersion));
      const aliasRows = await db.select({
        normalizedVerifiedEmail: verifiedLoginAliases.normalizedVerifiedEmail, subject: verifiedLoginAliases.subject,
        verifiedAt: verifiedLoginAliases.verifiedAt, retiredAt: verifiedLoginAliases.retiredAt,
      }).from(verifiedLoginAliases).where(and(
        eq(verifiedLoginAliases.canonicalUserId, userId), eq(verifiedLoginAliases.provider, "work_email_otp"),
      ));
      const profile = (await db.select({ workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt })
        .from(profiles).where(eq(profiles.userId, userId)).limit(1))[0];

      const events = eventRows.map(row => ({
        kind: row.kind,
        previousCompanyDomain: row.previousCompanyDomain,
        nextCompanyDomain: row.nextCompanyDomain,
        previousVerifiedAt: isoOf(row.previousVerifiedAt),
        verifiedAt: isoOf(row.verifiedAt),
        endedAt: isoOf(row.endedAt),
        createdAt: isoOf(row.createdAt) ?? "",
      }));
      const aliases: VerifiedHistoryAliasInput[] = [];
      for (const row of aliasRows) {
        const email = (row.normalizedVerifiedEmail ?? row.subject ?? "").trim().toLowerCase();
        const at = email.lastIndexOf("@");
        if (at <= 0) continue;
        const verifiedAt = isoOf(row.verifiedAt);
        if (verifiedAt === null) continue;
        aliases.push({ companyDomain: email.slice(at + 1), verifiedAt, retiredAt: isoOf(row.retiredAt) });
      }
      const profileDomain = profile?.workEmailDomain?.trim().toLowerCase() ?? null;
      const periods = composeVerifiedHistory({
        events, aliases,
        profile: { companyDomain: profileDomain, verifiedAt: isoOf(profile?.workEmailVerifiedAt) },
      });
      const names = new Map<string, string>();
      for (const domain of Array.from(new Set(periods.map(period => period.companyDomain)))) {
        try {
          const family = await resolveListedCompanyDomainFamily(db, domain);
          const row = (await db.select({ name: companies.name }).from(companies)
            .innerJoin(companyDomains, eq(companyDomains.companyId, companies.id))
            .where(and(eq(companyDomains.domain, family.primaryDomain), eq(companies.status, "listed"))).limit(1))[0];
          const name = row?.name?.trim();
          if (name) names.set(domain, name);
        } catch { /* fall back to the domain name, never hide a verified proof */ }
      }
      return toVerifiedHistoryEntries(periods, names);
    },
    async getShare(userId) {
      const row = (await (await database()).select().from(verifiedHistoryLinks)
        .where(eq(verifiedHistoryLinks.userId, userId)).limit(1))[0];
      return row ? shareOf(row) : null;
    },
    async obtainShare(userId, input) {
      const db = await database();
      return db.transaction(async tx => {
        await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
        const existing = (await tx.select().from(verifiedHistoryLinks)
          .where(eq(verifiedHistoryLinks.userId, userId)).limit(1).for("update"))[0];
        if (existing) {
          const mapped = shareOf(existing);
          if (mapped.revokedAt === null && mapped.expiresAt.getTime() > input.now.getTime()) {
            return { share: mapped, created: false };
          }
          await tx.update(verifiedHistoryLinks).set({
            token: input.token, createdAt: input.now, expiresAt: input.expiresAt, revokedAt: null,
          }).where(eq(verifiedHistoryLinks.id, existing.id));
          return { share: { token: input.token, createdAt: input.now, expiresAt: input.expiresAt, revokedAt: null }, created: true };
        }
        await tx.insert(verifiedHistoryLinks).values({
          userId, token: input.token, createdAt: input.now, expiresAt: input.expiresAt, revokedAt: null,
        });
        return { share: { token: input.token, createdAt: input.now, expiresAt: input.expiresAt, revokedAt: null }, created: true };
      });
    },
    async revokeShare(userId, now) {
      const db = await database();
      return db.transaction(async tx => {
        const existing = (await tx.select().from(verifiedHistoryLinks)
          .where(eq(verifiedHistoryLinks.userId, userId)).limit(1).for("update"))[0];
        if (!existing) return null;
        const mapped = shareOf(existing);
        if (mapped.revokedAt !== null) return mapped;
        await tx.update(verifiedHistoryLinks).set({ revokedAt: now }).where(eq(verifiedHistoryLinks.id, existing.id));
        return { ...mapped, revokedAt: now };
      });
    },
    async findShareByToken(token) {
      const row = (await (await database()).select().from(verifiedHistoryLinks)
        .where(eq(verifiedHistoryLinks.token, token)).limit(1))[0];
      return row ? { ...shareOf(row), userId: row.userId } : null;
    },
  };
}

export function registerVerifiedHistoryRoutes(app: Express, deps: VerifiedHistoryRouteDeps): void {
  const store = deps.store ?? createVerifiedHistoryStore();
  const now = deps.now ?? (() => new Date());
  const newToken = deps.newToken ?? defaultToken;
  const windowMs = deps.rateWindowMs ?? 60_000;
  const limited = (_req: Request, res: Response) => {
    res.set("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000))));
    fail(res, 429, "rate_limited");
  };
  const limit = () => rateLimit({ windowMs, limit: deps.rateLimitMax ?? 60, standardHeaders: "draft-7" as const, legacyHeaders: false, handler: limited });
  const record = (entry: VerifiedHistoryActivity) => {
    try { void Promise.resolve(deps.recordActivity?.(entry)).catch(() => undefined); } catch { /* logging never breaks the route */ }
  };
  const report = (error: unknown, stage: string) => {
    captureServerError(error instanceof Error ? error : new Error(`VERIFIED_HISTORY_${stage}_FAILED`), { area: "verified_history", stage });
  };

  async function signedInUser(req: Request, res: Response): Promise<number | null> {
    let identity: { account: { id: number } } | undefined | null;
    try { identity = await deps.resolveIdentity(req); }
    catch { fail(res, 503, "temporarily_unavailable"); return null; }
    if (!identity) { fail(res, 401, "sign_in_required"); return null; }
    const userId = identity.account?.id;
    if (!Number.isInteger(userId) || userId <= 0) { fail(res, 401, "sign_in_required"); return null; }
    return userId;
  }

  app.get(VERIFIED_HISTORY_PATHS.me, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const userId = await signedInUser(req, res);
      if (userId === null) return;
      const entries = await store.loadHistory(userId);
      if (entries === null) return fail(res, 403, "account_unavailable");
      const share = await store.getShare(userId);
      return res.json(verifiedHistoryMeSchema.parse({ entries, share: verifiedHistoryShareView(share, now()) }));
    } catch (error) {
      report(error, "load");
      return fail(res, 500, "temporarily_unavailable");
    }
  });

  app.post(VERIFIED_HISTORY_PATHS.share, limit(), express.json(), async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!isTrustedAuthPost(req)) return fail(res, 403, "invalid_input");
    try {
      const userId = await signedInUser(req, res);
      if (userId === null) return;
      const parsed = verifiedHistoryShareCreateSchema.safeParse(req.body ?? {});
      if (!parsed.success) return fail(res, 400, "invalid_input");
      const entries = await store.loadHistory(userId);
      if (entries === null) return fail(res, 403, "account_unavailable");
      if (entries.length === 0) return fail(res, 409, "no_verified_history");
      const at = now();
      const token = newToken();
      if (!isVerifiedHistoryToken(token)) throw new Error("Could not mint a verified history token");
      const { share, created } = await store.obtainShare(userId, {
        now: at, expiresAt: verifiedHistoryShareExpiry(at, parsed.data.expiresInDays), token,
      });
      if (created) record({ actorUserId: userId, action: "verified_history.share_created", outcome: "success", resourceType: "verified_history_link" });
      return res.json(verifiedHistoryMeSchema.parse({ entries, share: verifiedHistoryShareView(share, at) }));
    } catch (error) {
      report(error, "share");
      return fail(res, 500, "temporarily_unavailable");
    }
  });

  app.post(VERIFIED_HISTORY_PATHS.revoke, limit(), express.json(), async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!isTrustedAuthPost(req)) return fail(res, 403, "invalid_input");
    try {
      const userId = await signedInUser(req, res);
      if (userId === null) return;
      if (!verifiedHistoryRevokeSchema.safeParse(req.body ?? {}).success) return fail(res, 400, "invalid_input");
      const entries = await store.loadHistory(userId);
      if (entries === null) return fail(res, 403, "account_unavailable");
      const at = now();
      const share = await store.revokeShare(userId, at);
      if (share) record({ actorUserId: userId, action: "verified_history.share_revoked", outcome: "success", resourceType: "verified_history_link" });
      return res.json(verifiedHistoryMeSchema.parse({ entries, share: verifiedHistoryShareView(share, at) }));
    } catch (error) {
      report(error, "revoke");
      return fail(res, 500, "temporarily_unavailable");
    }
  });

  // Public: plain GET, no identity or cookie required; strict JSON facts for people and agents (D-443).
  app.get("/api/verified-history/public/:token", async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    const token = req.params.token ?? "";
    if (!isVerifiedHistoryToken(token)) return fail(res, 404, "not_available");
    try {
      const share = await store.findShareByToken(token);
      const at = now();
      if (!share || share.revokedAt !== null || share.expiresAt.getTime() <= at.getTime()) return fail(res, 404, "not_available");
      const entries = await store.loadHistory(share.userId);
      if (entries === null || entries.length === 0) return fail(res, 404, "not_available");
      return res.json(verifiedHistoryPublicSchema.parse({ entries }));
    } catch (error) {
      report(error, "public");
      return fail(res, 500, "temporarily_unavailable");
    }
  });
}
