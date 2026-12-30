// WALL-referrer-link (D-568 (3)(c), (4)): one opt-in, revocable public link per referrer listing their
// open posts. Off by default; revoking breaks the link at once and a later opt-in mints a fresh token.
// The public page shows "a verified employee at <Company>" unless the referrer chose a first name, and
// carries no counts, no referrer id, no email, no seeker and no outcome. Nothing is posted for them: the
// LinkedIn share line is their own editable words. Read-only against production; only the referrer's own
// row is ever written, and the user always comes from the session.
import { randomBytes } from "node:crypto";
import express, { type Express, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, desc, eq } from "drizzle-orm";
import { companies, companyDomains, companyOpportunities, users, wallReferrerLinks } from "../drizzle/schema";
import { isOpportunityExpired, OPPORTUNITY_TTL_MS } from "../shared/companyOpportunities";
import {
  WALL_REFERRER_LINK_MAX_POSTS,
  defaultWallReferrerShareLine,
  isWallReferrerLinkToken,
  wallReferrerLinkManageSchema,
  wallReferrerLinkPublicSchema,
  wallReferrerLinkUpdateSchema,
  wallReferrerLinkUrl,
  wallReferrerPoster,
  type WallReferrerLinkManage,
  type WallReferrerLinkPost,
  type WallReferrerLinkPublic,
  type WallReferrerLinkUpdate,
} from "../shared/wallReferrerLink";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import { getDb, getVerifiedWorkEmailAccess } from "./db";
import { captureServerError } from "./sentry";

export type StoredWallReferrerLink = { token: string; isActive: boolean; showFirstName: boolean; shareLine: string | null };
export type WallReferrerPostRow = {
  id: number;
  companyDomain: string;
  roleTitle: string;
  targetRoleUrl: string | null;
  location: string | null;
  createdAt: Date | string;
  expiresAt: Date | string | null;
  isActive: boolean;
  askRules: unknown;
};

export type WallReferrerLinkStore = {
  getByReferrer(userId: number): Promise<StoredWallReferrerLink | null>;
  enable(userId: number, input: { token: string; showFirstName: boolean; shareLine: string | null }): Promise<StoredWallReferrerLink>;
  saveDetails(userId: number, input: { showFirstName: boolean; shareLine: string | null }): Promise<StoredWallReferrerLink | null>;
  revoke(userId: number, now: Date): Promise<boolean>;
  getActiveByToken(token: string): Promise<{ referrerId: number; showFirstName: boolean } | null>;
  listOwnActivePosts(referrerId: number): Promise<WallReferrerPostRow[]>;
  companyForDomain(domain: string): Promise<{ companyName: string; domains: readonly string[] }>;
  displayNameOf(userId: number): Promise<string | null>;
};

export type WallReferrerLinkDeps = {
  resolveIdentity: (req: Request) => Promise<{ account: { id: number } } | undefined>;
  getAccess?: (userId: number) => Promise<{ workEmailDomain: string } | undefined>;
  store?: WallReferrerLinkStore;
  now?: () => Date;
  newToken?: () => string;
  rateWindowMs?: number;
  rateLimitMax?: number;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number }) => Promise<void> | void;
};

const defaultToken = () => randomBytes(16).toString("hex");
const toDate = (value: Date | string | null | undefined): Date | null => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};
const postExpiresAt = (post: Pick<WallReferrerPostRow, "expiresAt" | "createdAt">) => toDate(post.expiresAt) ?? new Date((toDate(post.createdAt) ?? new Date(0)).getTime() + OPPORTUNITY_TTL_MS);
const hasRules = (raw: unknown): boolean => {
  if (raw === null || raw === undefined) return false;
  try { const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw; return Array.isArray(parsed) && parsed.length > 0; } catch { return false; }
};

/** The default durable store: drizzle reads/writes on the one table only. */
export function createWallReferrerLinkStore(): WallReferrerLinkStore {
  const db = async () => { const database = await getDb(); if (!database) throw new Error("Database unavailable"); return database; };
  return {
    async getByReferrer(userId) {
      const rows = await (await db()).select({ token: wallReferrerLinks.token, isActive: wallReferrerLinks.isActive, showFirstName: wallReferrerLinks.showFirstName, shareLine: wallReferrerLinks.shareLine }).from(wallReferrerLinks).where(eq(wallReferrerLinks.referrerId, userId)).limit(1);
      return rows[0] ?? null;
    },
    async enable(userId, input) {
      const database = await db();
      const existing = (await database.select({ id: wallReferrerLinks.id }).from(wallReferrerLinks).where(eq(wallReferrerLinks.referrerId, userId)).limit(1))[0];
      if (existing) await database.update(wallReferrerLinks).set({ token: input.token, isActive: true, showFirstName: input.showFirstName, shareLine: input.shareLine, revokedAt: null }).where(eq(wallReferrerLinks.id, existing.id));
      else await database.insert(wallReferrerLinks).values({ referrerId: userId, token: input.token, isActive: true, showFirstName: input.showFirstName, shareLine: input.shareLine });
      return { token: input.token, isActive: true, showFirstName: input.showFirstName, shareLine: input.shareLine };
    },
    async saveDetails(userId, input) {
      const database = await db();
      await database.update(wallReferrerLinks).set({ showFirstName: input.showFirstName, shareLine: input.shareLine }).where(eq(wallReferrerLinks.referrerId, userId));
      return (await database.select({ token: wallReferrerLinks.token, isActive: wallReferrerLinks.isActive, showFirstName: wallReferrerLinks.showFirstName, shareLine: wallReferrerLinks.shareLine }).from(wallReferrerLinks).where(eq(wallReferrerLinks.referrerId, userId)).limit(1))[0] ?? null;
    },
    async revoke(userId, now) {
      const result = await (await db()).update(wallReferrerLinks).set({ isActive: false, revokedAt: now }).where(and(eq(wallReferrerLinks.referrerId, userId), eq(wallReferrerLinks.isActive, true)));
      return Number(result[0]?.affectedRows ?? 0) === 1;
    },
    async getActiveByToken(token) {
      const rows = await (await db()).select({ referrerId: wallReferrerLinks.referrerId, showFirstName: wallReferrerLinks.showFirstName }).from(wallReferrerLinks).where(and(eq(wallReferrerLinks.token, token), eq(wallReferrerLinks.isActive, true))).limit(1);
      return rows[0] ?? null;
    },
    async listOwnActivePosts(referrerId) {
      return (await db()).select({ id: companyOpportunities.id, companyDomain: companyOpportunities.companyDomain, roleTitle: companyOpportunities.roleTitle, targetRoleUrl: companyOpportunities.targetRoleUrl, location: companyOpportunities.location, createdAt: companyOpportunities.createdAt, expiresAt: companyOpportunities.expiresAt, isActive: companyOpportunities.isActive, askRules: companyOpportunities.askRules }).from(companyOpportunities).where(and(eq(companyOpportunities.ownerId, referrerId), eq(companyOpportunities.isActive, true))).orderBy(desc(companyOpportunities.createdAt), desc(companyOpportunities.id));
    },
    async companyForDomain(domain) {
      const database = await db();
      const family = await resolveListedCompanyDomainFamily(database, domain);
      const row = (await database.select({ name: companies.name }).from(companies).innerJoin(companyDomains, eq(companyDomains.companyId, companies.id)).where(eq(companyDomains.domain, family.primaryDomain)).limit(1))[0];
      return { companyName: row?.name?.trim() || family.primaryDomain, domains: family.domains };
    },
    async displayNameOf(userId) {
      const row = (await (await db()).select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1))[0];
      return row?.name ?? null;
    },
  };
}

function manageOf(input: { enabled: boolean; token: string | null; showFirstName: boolean; shareLine: string | null; companyName: string | null }): WallReferrerLinkManage {
  const companyName = input.companyName;
  return wallReferrerLinkManageSchema.parse({
    enabled: input.enabled,
    url: input.enabled && input.token ? wallReferrerLinkUrl(input.token) : null,
    shareLine: input.shareLine ?? (companyName ? defaultWallReferrerShareLine(companyName) : ""),
    showFirstName: input.enabled ? input.showFirstName : false,
    companyName,
  });
}

/** The verified-work-email lookup: the person's domain, or undefined when no work email is verified. */
export type WallReferrerLinkAccess = (userId: number) => Promise<{ workEmailDomain?: string | null } | undefined>;

export type WallReferrerLinkSettings = {
  /** The person's manage view, or null when they have no verified work email. */
  read(userId: number): Promise<WallReferrerLinkManage | null>;
  save(userId: number, input: WallReferrerLinkUpdate): Promise<WallReferrerLinkManage | null>;
  revoke(userId: number): Promise<WallReferrerLinkManage | null>;
  /** For callers that already read the verified domain (the person's own routes). */
  readForDomain(userId: number, workEmailDomain: string): Promise<WallReferrerLinkManage>;
  saveForDomain(userId: number, workEmailDomain: string, input: WallReferrerLinkUpdate): Promise<WallReferrerLinkManage>;
  revokeForDomain(userId: number, workEmailDomain: string): Promise<WallReferrerLinkManage>;
};

/**
 * D-568, D-443 (2), AGENT-ACT-wall-link (D-5000): the one public-referrals-link settings rule —
 * the same store, verified work email check, token rule (a fresh token only when the link is not
 * active, an active token kept on edit), share-line collapse/trim, company lookup and `manageOf`
 * response the person's `/api/wall/referrer-link*` routes use. `read/save/revoke` answer null when
 * the person has no verified work email; the `*ForDomain` forms are for the person's routes whose
 * context already checked it.
 */
export function createWallReferrerLinkSettings(options: {
  store?: WallReferrerLinkStore;
  getAccess?: WallReferrerLinkAccess;
  now?: () => Date;
  newToken?: () => string;
} = {}): WallReferrerLinkSettings {
  const store = options.store ?? createWallReferrerLinkStore();
  const now = options.now ?? (() => new Date());
  const newToken = options.newToken ?? defaultToken;
  const getAccess = options.getAccess ?? ((userId: number) => getVerifiedWorkEmailAccess(userId));
  const companyOf = async (workEmailDomain: string): Promise<{ companyName: string; domains: readonly string[] }> => {
    try { return await store.companyForDomain(workEmailDomain); } catch { return { companyName: workEmailDomain, domains: [workEmailDomain] }; }
  };
  const view = (row: StoredWallReferrerLink | null, companyName: string) =>
    manageOf({ enabled: row?.isActive === true, token: row?.token ?? null, showFirstName: row?.showFirstName === true, shareLine: row?.shareLine ?? null, companyName });
  const domainOf = async (userId: number): Promise<string | null> => {
    const access = await getAccess(userId);
    const domain = access?.workEmailDomain?.trim().toLowerCase();
    return domain ? domain : null;
  };

  const settings: WallReferrerLinkSettings = {
    async readForDomain(userId, workEmailDomain) {
      const domain = workEmailDomain.trim().toLowerCase();
      const [row, company] = await Promise.all([store.getByReferrer(userId), companyOf(domain)]);
      return view(row, company.companyName);
    },
    async saveForDomain(userId, workEmailDomain, input) {
      const domain = workEmailDomain.trim().toLowerCase();
      const company = await companyOf(domain);
      const existing = await store.getByReferrer(userId);
      const shareLine = input.shareLine !== undefined ? (input.shareLine.replace(/[\r\n]+/g, " ").trim() || null) : existing?.shareLine ?? null;
      let row: StoredWallReferrerLink | null;
      if (input.enabled) {
        // Off by default; a revoked or never-enabled link gets a fresh token, an active one keeps its link.
        const token = existing?.isActive && isWallReferrerLinkToken(existing.token) ? existing.token : newToken();
        if (!isWallReferrerLinkToken(token)) throw new Error("Could not mint a public link");
        row = await store.enable(userId, { token, showFirstName: input.showFirstName ?? existing?.showFirstName === true, shareLine });
      } else {
        await store.revoke(userId, now());
        row = existing ? { ...existing, isActive: false } : null;
      }
      return view(row, company.companyName);
    },
    async revokeForDomain(userId, workEmailDomain) {
      const domain = workEmailDomain.trim().toLowerCase();
      const company = await companyOf(domain);
      await store.revoke(userId, now());
      return manageOf({ enabled: false, token: null, showFirstName: false, shareLine: null, companyName: company.companyName });
    },
    async read(userId) {
      const domain = await domainOf(userId);
      return domain ? settings.readForDomain(userId, domain) : null;
    },
    async save(userId, input) {
      const domain = await domainOf(userId);
      return domain ? settings.saveForDomain(userId, domain, input) : null;
    },
    async revoke(userId) {
      const domain = await domainOf(userId);
      return domain ? settings.revokeForDomain(userId, domain) : null;
    },
  };
  return settings;
}

export function registerWallReferrerLinkRoutes(app: Express, deps: WallReferrerLinkDeps): void {
  const store = deps.store ?? createWallReferrerLinkStore();
  const now = deps.now ?? (() => new Date());
  const newToken = deps.newToken ?? defaultToken;
  const getAccess = deps.getAccess ?? ((userId: number) => getVerifiedWorkEmailAccess(userId));
  const record = (entry: Parameters<NonNullable<WallReferrerLinkDeps["recordActivity"]>>[0]) => { void Promise.resolve(deps.recordActivity?.(entry)).catch(() => undefined); };
  const windowMs = deps.rateWindowMs ?? 60_000;
  const tooMany = (_req: Request, res: Response) => { res.set("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000)))); res.status(429).json({ error: "Too many changes. Wait a minute and try again." }); };
  const limit = () => rateLimit({ windowMs, limit: deps.rateLimitMax ?? 60, standardHeaders: "draft-7" as const, legacyHeaders: false, handler: tooMany });
  const settings = createWallReferrerLinkSettings({ store, getAccess, now, newToken });

  async function context(req: Request, res: Response): Promise<{ userId: number; workEmailDomain: string } | null> {
    let identity: { account: { id: number } } | undefined;
    try { identity = await deps.resolveIdentity(req); } catch { res.status(503).json({ error: "Your public link is unavailable right now" }); return null; }
    if (!identity) { res.status(401).json({ error: "Sign in with your work email to manage your public link" }); return null; }
    let access: { workEmailDomain: string } | undefined;
    try { access = await getAccess(identity.account.id); } catch { res.status(503).json({ error: "Your public link is unavailable right now" }); return null; }
    if (!access?.workEmailDomain) { res.status(403).json({ error: "Verify your work email before sharing your public link" }); return null; }
    return { userId: identity.account.id, workEmailDomain: access.workEmailDomain.trim().toLowerCase() };
  }

  async function companyOf(workEmailDomain: string): Promise<{ companyName: string; domains: readonly string[] }> {
    try { return await store.companyForDomain(workEmailDomain); } catch { return { companyName: workEmailDomain, domains: [workEmailDomain] }; }
  }

  app.get("/api/wall/referrer-link/me", async (req, res) => {
    try {
      const who = await context(req, res);
      if (!who) return;
      const link = await settings.readForDomain(who.userId, who.workEmailDomain);
      res.set("Cache-Control", "private, no-store");
      return res.json(link);
    } catch (error) {
      captureServerError(error instanceof Error ? error : new Error("wall referrer link read failed"), { area: "wall_referrer_link" });
      return res.status(500).json({ error: "We could not load your public link" });
    }
  });

  app.put("/api/wall/referrer-link", limit(), express.json(), async (req, res) => {
    try {
      if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use SkipWait to change your public link" });
      const who = await context(req, res);
      if (!who) return;
      const parsed = wallReferrerLinkUpdateSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: "Check your public link settings and try again" });
      const link = await settings.saveForDomain(who.userId, who.workEmailDomain, parsed.data);
      record({ actorUserId: who.userId, action: parsed.data.enabled ? "wall_referrer_link.enabled" : "wall_referrer_link.revoked", outcome: "success", resourceType: "wall_referrer_link" });
      res.set("Cache-Control", "private, no-store");
      return res.json(link);
    } catch (error) {
      captureServerError(error instanceof Error ? error : new Error("wall referrer link update failed"), { area: "wall_referrer_link" });
      return res.status(500).json({ error: "We could not save your public link" });
    }
  });

  app.post("/api/wall/referrer-link/revoke", limit(), express.json(), async (req, res) => {
    try {
      if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "Use SkipWait to revoke your public link" });
      const who = await context(req, res);
      if (!who) return;
      const link = await settings.revokeForDomain(who.userId, who.workEmailDomain);
      record({ actorUserId: who.userId, action: "wall_referrer_link.revoked", outcome: "success", resourceType: "wall_referrer_link" });
      res.set("Cache-Control", "private, no-store");
      return res.json(link);
    } catch (error) {
      captureServerError(error instanceof Error ? error : new Error("wall referrer link revoke failed"), { area: "wall_referrer_link" });
      return res.status(500).json({ error: "We could not revoke your public link" });
    }
  });

  // Public: plain GET, no identity, no cookie required; strict JSON facts for people and agents (D-443).
  app.get("/api/wall/referrer-link/public/:token", async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex, nofollow");
    const token = req.params.token ?? "";
    if (!isWallReferrerLinkToken(token)) return res.status(404).json({ error: "This link isn't available" });
    try {
      const active = await store.getActiveByToken(token);
      if (!active) return res.status(404).json({ error: "This link isn't available" });
      // Re-check current verified employment on every public read: a lapsed verification hides the link.
      const access = await getAccess(active.referrerId);
      if (!access?.workEmailDomain) return res.status(404).json({ error: "This link isn't available" });
      const company = await companyOf(access.workEmailDomain.trim().toLowerCase());
      const [posts, name] = await Promise.all([store.listOwnActivePosts(active.referrerId), store.displayNameOf(active.referrerId)]);
      const nowMs = now().getTime();
      const live = posts
        .filter(post => post.isActive && company.domains.includes(post.companyDomain.trim().toLowerCase()))
        .filter(post => !isOpportunityExpired(postExpiresAt(post), nowMs))
        .slice(0, WALL_REFERRER_LINK_MAX_POSTS)
        .map((post): WallReferrerLinkPost => ({
          id: post.id,
          roleTitle: post.roleTitle.trim().slice(0, 180),
          location: post.location?.trim().slice(0, 180) || null,
          targetRoleUrl: post.targetRoleUrl,
          postedAt: (toDate(post.createdAt) ?? new Date(0)).toISOString(),
          expiresAt: postExpiresAt(post).toISOString(),
          hasRules: hasRules(post.askRules),
        }));
      const publicLink: WallReferrerLinkPublic = wallReferrerLinkPublicSchema.parse({
        companyName: company.companyName,
        poster: wallReferrerPoster(active.showFirstName, name),
        posts: live,
      });
      return res.json(publicLink);
    } catch (error) {
      captureServerError(error instanceof Error ? error : new Error("wall referrer link public read failed"), { area: "wall_referrer_link" });
      return res.status(500).json({ error: "This link isn't available right now" });
    }
  });
}
