// GIVING-card (D-557, packet docs/plans/FEATURE-map-gaps.md): the referrer's opt-in public giving card.
//   GET  /api/giving-card/me                 owner settings + preview counts
//   PUT  /api/giving-card/me                 opt in/out and choose where the card shows
//   GET  /api/giving-card/link/:linkCode     public card on the referrer's /fast/ link
//   GET  /api/giving-card/vanity/:slug/:alias public card on the referrer's /refer/ link
//   GET  /api/giving-card/profile/:handle    public card on a shareable /p/ profile
//   GET  /api/giving-card/request/:id        signed-in seeker's card beside their accepted referrer
// Off by default and revocable at any time. Public responses carry only counts and an as-of day:
// no user id, email, name, rank, sort key or badge. A non-opted-in referrer answers 404 and is never
// shown or compared. Every count says verified (ATS receipt D-179 or both-side reports) or reported.
import type { Express, Request, Response } from "express";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  accountPreferences, atsReferralProofs, profiles, referralOutcomeReports, referralRequests,
  referralTransitionEvents, referrerFastTrackLinks,
} from "../drizzle/schema";
import { companySlugFromDomain } from "../shared/companies";
import { referralOutcomeValueSchema } from "../shared/referralOutcomes";
import {
  GIVING_CARD_DEFAULT_SETTINGS, GIVING_CARD_LOAD_ERROR, GIVING_CARD_SIGN_IN_ERROR, GIVING_CARD_UNVERIFIED_ERROR,
  buildGivingCard, givingCardOwnerResponseSchema, givingCardPublicResponseSchema, givingCardSettingsSchema,
  givingCardVisibleAt, givingCardWriteSchema, type GivingCard, type GivingCardReferralFact, type GivingCardSettings,
} from "../shared/givingCard";
import { isPostApprovalReferralStatus } from "../shared/referral";
import { isSafeFastTrackAlias } from "../shared/requestInboxLink";
import { publicOutboundOrigin } from "./_core/authPostGuard";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import { getDb, getVerifiedWorkEmailAccess, isVerifiedEmployeeOfCompany, normalizeProfileHandle } from "./db";
import { hasReferralOutcomeReferredProof, resolveReferralOutcomeEpoch } from "./referralOutcomeEligibility";

type ActivityInput = {
  actorUserId?: number; action: string; outcome: "success" | "failure" | "denied";
  resourceType?: string; resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined>;
};

export type GivingCardEventRow = {
  id: number; action: string; resultingStatus: string; actorUserId: number; createdAt: Date | string;
};
export type GivingCardRequestRow = {
  id: number; status: string; referrerId: number | null; events: readonly GivingCardEventRow[];
};
export type GivingCardOutcomeRow = {
  id: number; requestId: number; acceptEventId: number; reporterRole: string;
  value: string | null; shareWithPartner: boolean;
};

/** The current-epoch referred requests for one referrer; same D-038 rule as My referral record. */
export function referredRequestsForGivingCard(userId: number, requests: readonly GivingCardRequestRow[]): Array<{ requestId: number; acceptEventId: number }> {
  const out: Array<{ requestId: number; acceptEventId: number }> = [];
  for (const request of requests) {
    const events = [...request.events].sort((left, right) => left.id - right.id);
    const epoch = resolveReferralOutcomeEpoch(events);
    if (!epoch || epoch.acceptedReferrerUserId !== userId) continue;
    if (!hasReferralOutcomeReferredProof(events, epoch.acceptEventId)) continue;
    out.push({ requestId: request.id, acceptEventId: epoch.acceptEventId });
  }
  return out;
}

/** Pure facts for the public card from plain rows; never carries identity, company or role. */
export function composeGivingCardFacts(input: {
  userId: number;
  requests: readonly GivingCardRequestRow[];
  outcomes: readonly GivingCardOutcomeRow[];
  atsVerifiedRequestIds: ReadonlySet<number>;
}): GivingCardReferralFact[] {
  const referred = referredRequestsForGivingCard(input.userId, input.requests);
  const latestByRequestRole = new Map<string, GivingCardOutcomeRow>();
  for (const row of input.outcomes) {
    const key = `${row.requestId}:${row.acceptEventId}:${row.reporterRole}`;
    const prior = latestByRequestRole.get(key);
    if (!prior || row.id > prior.id) latestByRequestRole.set(key, row);
  }
  return referred.map(({ requestId, acceptEventId }) => {
    const referrer = latestByRequestRole.get(`${requestId}:${acceptEventId}:referrer`) ?? null;
    const seeker = latestByRequestRole.get(`${requestId}:${acceptEventId}:seeker`) ?? null;
    return {
      requestId,
      atsReceiptVerified: input.atsVerifiedRequestIds.has(requestId),
      referrerReport: referrer ? { value: (referrer.value ?? null) as z.infer<typeof referralOutcomeValueSchema> | null } : null,
      seekerReport: seeker ? {
        value: (seeker.value ?? null) as z.infer<typeof referralOutcomeValueSchema> | null,
        shareWithPartner: Boolean(seeker.shareWithPartner),
      } : null,
    };
  });
}

export type GivingCardRouteDeps = {
  resolveIdentity: (req: Request) => Promise<{ account: { id: number } } | undefined | null>;
  now?: () => Date;
  origin?: (req: Request) => string;
  recordActivity?: (input: ActivityInput) => void | Promise<void>;
  hasVerifiedWorkEmail?: (userId: number) => Promise<boolean>;
  loadSettings?: (userId: number) => Promise<GivingCardSettings>;
  saveSettings?: (userId: number, settings: GivingCardSettings) => Promise<GivingCardSettings>;
  loadCard?: (userId: number, now: Date) => Promise<GivingCard>;
  resolveShareUrl?: (userId: number, origin: string) => Promise<string | null>;
  resolveLinkReferrer?: (linkCode: string) => Promise<number | null>;
  resolveVanityReferrer?: (companySlug: string, vanityAlias: string) => Promise<number | null>;
  resolveHandleReferrer?: (handle: string) => Promise<number | null>;
  resolveRequestReferrer?: (requestId: number, viewerUserId: number) => Promise<number | null>;
};

async function loadSettingsFromDb(userId: number): Promise<GivingCardSettings> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [row] = await db.select({
    enabled: accountPreferences.givingCardEnabled, showOnLink: accountPreferences.givingCardShowOnLink,
    showOnLinkedIn: accountPreferences.givingCardShowOnLinkedIn, showBesideName: accountPreferences.givingCardShowBesideName,
  }).from(accountPreferences).where(eq(accountPreferences.userId, userId)).limit(1);
  if (!row) return { ...GIVING_CARD_DEFAULT_SETTINGS };
  return givingCardSettingsSchema.parse({
    enabled: Boolean(row.enabled), showOnLink: Boolean(row.showOnLink),
    showOnLinkedIn: Boolean(row.showOnLinkedIn), showBesideName: Boolean(row.showBesideName),
  });
}

async function saveSettingsToDb(userId: number, settings: GivingCardSettings): Promise<GivingCardSettings> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const parsed = givingCardSettingsSchema.parse(settings);
  const row = {
    givingCardEnabled: parsed.enabled, givingCardShowOnLink: parsed.showOnLink,
    givingCardShowOnLinkedIn: parsed.showOnLinkedIn, givingCardShowBesideName: parsed.showBesideName,
  };
  await db.insert(accountPreferences).values({ userId, ...row }).onDuplicateKeyUpdate({ set: row });
  return loadSettingsFromDb(userId);
}

async function loadCardFromDb(userId: number, now: Date): Promise<GivingCard> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const requestRows = await db.select({
    id: referralRequests.id, status: referralRequests.status, referrerId: referralRequests.referrerId,
  }).from(referralRequests).where(eq(referralRequests.referrerId, userId))
    .orderBy(desc(referralRequests.updatedAt)).limit(500);
  const ids = requestRows.map(row => row.id);
  const eventRows = ids.length === 0 ? [] : await db.select({
    id: referralTransitionEvents.id, referralRequestId: referralTransitionEvents.referralRequestId,
    action: referralTransitionEvents.action, resultingStatus: referralTransitionEvents.resultingStatus,
    actorUserId: referralTransitionEvents.actorUserId, createdAt: referralTransitionEvents.createdAt,
  }).from(referralTransitionEvents).where(inArray(referralTransitionEvents.referralRequestId, ids))
    .orderBy(asc(referralTransitionEvents.id));
  const eventsByRequest = new Map<number, GivingCardEventRow[]>();
  for (const event of eventRows) {
    const list = eventsByRequest.get(event.referralRequestId) ?? [];
    list.push({ id: event.id, action: event.action, resultingStatus: event.resultingStatus, actorUserId: event.actorUserId, createdAt: event.createdAt });
    eventsByRequest.set(event.referralRequestId, list);
  }
  const requests: GivingCardRequestRow[] = requestRows.map(row => ({
    ...row, events: eventsByRequest.get(row.id) ?? [],
  }));
  const referredIds = referredRequestsForGivingCard(userId, requests).map(row => row.requestId);
  const outcomeRows = referredIds.length === 0 ? [] : await db.select({
    id: referralOutcomeReports.id, requestId: referralOutcomeReports.requestId,
    acceptEventId: referralOutcomeReports.acceptEventId, reporterRole: referralOutcomeReports.reporterRole,
    value: referralOutcomeReports.value, shareWithPartner: referralOutcomeReports.shareWithPartner,
  }).from(referralOutcomeReports).where(inArray(referralOutcomeReports.requestId, referredIds))
    .orderBy(asc(referralOutcomeReports.id));
  const proofRows = referredIds.length === 0 ? [] : await db.select({ requestId: atsReferralProofs.referralRequestId })
    .from(atsReferralProofs).where(and(inArray(atsReferralProofs.referralRequestId, referredIds), eq(atsReferralProofs.verified, true)));
  const facts = composeGivingCardFacts({
    userId, requests, outcomes: outcomeRows,
    atsVerifiedRequestIds: new Set(proofRows.map(row => row.requestId)),
  });
  return buildGivingCard(facts, now);
}

async function resolveShareUrlFromDb(userId: number, origin: string): Promise<string | null> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const base = origin.replace(/\/+$/, "");
  const [link] = await db.select({
    companyDomain: referrerFastTrackLinks.companyDomain, vanityAlias: referrerFastTrackLinks.vanityAlias,
  }).from(referrerFastTrackLinks).where(and(eq(referrerFastTrackLinks.referrerId, userId), eq(referrerFastTrackLinks.isActive, true))).limit(1);
  if (link?.vanityAlias) {
    return `${base}/refer/${encodeURIComponent(companySlugFromDomain(link.companyDomain))}/${encodeURIComponent(link.vanityAlias)}`;
  }
  const [profile] = await db.select({ handle: profiles.handle, visibility: profiles.profileVisibility })
    .from(profiles).where(eq(profiles.userId, userId)).limit(1);
  if (profile?.handle && profile.visibility !== "private") return `${base}/p/${encodeURIComponent(profile.handle)}`;
  return null;
}

async function verifyFastTrackReferrer(link: {
  referrerId: number; companyDomain: string; accountType: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null;
}): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const family = await resolveListedCompanyDomainFamily(db, link.companyDomain);
  return isVerifiedEmployeeOfCompany(link, family.domains);
}

async function resolveLinkReferrerFromDb(linkCode: string): Promise<number | null> {
  const normalized = linkCode.trim().slice(0, 64);
  if (!normalized) return null;
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [link] = await db.select({
    referrerId: referrerFastTrackLinks.referrerId, companyDomain: referrerFastTrackLinks.companyDomain,
    accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt,
  }).from(referrerFastTrackLinks).innerJoin(profiles, eq(referrerFastTrackLinks.referrerId, profiles.userId))
    .where(and(eq(referrerFastTrackLinks.linkCode, normalized), eq(referrerFastTrackLinks.isActive, true))).limit(1);
  return link && await verifyFastTrackReferrer(link) ? link.referrerId : null;
}

async function resolveVanityReferrerFromDb(companySlug: string, vanityAlias: string): Promise<number | null> {
  const slug = companySlug.trim().toLowerCase();
  const alias = vanityAlias.trim().toLowerCase();
  if (!slug || !isSafeFastTrackAlias(alias)) return null;
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [link] = await db.select({
    referrerId: referrerFastTrackLinks.referrerId, companyDomain: referrerFastTrackLinks.companyDomain,
    accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt,
  }).from(referrerFastTrackLinks).innerJoin(profiles, eq(referrerFastTrackLinks.referrerId, profiles.userId))
    .where(and(eq(referrerFastTrackLinks.vanityAlias, alias), eq(referrerFastTrackLinks.isActive, true))).limit(1);
  if (!link || companySlugFromDomain(link.companyDomain) !== slug) return null;
  return await verifyFastTrackReferrer(link) ? link.referrerId : null;
}

async function resolveHandleReferrerFromDb(handle: string): Promise<number | null> {
  const normalized = normalizeProfileHandle(handle);
  if (!normalized) return null;
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [profile] = await db.select({
    userId: profiles.userId, accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain,
    workEmailVerifiedAt: profiles.workEmailVerifiedAt, visibility: profiles.profileVisibility,
  }).from(profiles).where(eq(profiles.handle, normalized)).limit(1);
  if (!profile || profile.visibility === "private") return null;
  if (!isVerifiedEmployeeOfCompany(profile, profile.workEmailDomain ?? "")) return null;
  return profile.userId;
}

async function resolveRequestReferrerFromDb(requestId: number, viewerUserId: number): Promise<number | null> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const [request] = await db.select({
    status: referralRequests.status, jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId,
  }).from(referralRequests).where(eq(referralRequests.id, requestId)).limit(1);
  if (!request || request.jobSeekerId !== viewerUserId || request.referrerId === null) return null;
  if (!isPostApprovalReferralStatus(request.status)) return null;
  return request.referrerId;
}

const positiveId = (raw: string): number | null => {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value <= 2147483647 ? value : null;
};

function defaultOrigin(req: Request): string {
  return publicOutboundOrigin(req);
}

export function registerGivingCardRoutes(app: Express, deps: GivingCardRouteDeps): void {
  const now = deps.now ?? (() => new Date());
  const loadSettings = deps.loadSettings ?? loadSettingsFromDb;
  const saveSettings = deps.saveSettings ?? saveSettingsToDb;
  const loadCard = deps.loadCard ?? loadCardFromDb;
  const resolveShareUrl = deps.resolveShareUrl ?? resolveShareUrlFromDb;
  const resolveLink = deps.resolveLinkReferrer ?? resolveLinkReferrerFromDb;
  const resolveVanity = deps.resolveVanityReferrer ?? resolveVanityReferrerFromDb;
  const resolveHandle = deps.resolveHandleReferrer ?? resolveHandleReferrerFromDb;
  const resolveRequest = deps.resolveRequestReferrer ?? resolveRequestReferrerFromDb;
  const hasVerified = deps.hasVerifiedWorkEmail ?? (async (userId: number) => Boolean(await getVerifiedWorkEmailAccess(userId)));
  const originOf = deps.origin ?? defaultOrigin;
  const record = (input: ActivityInput) => {
    try { void Promise.resolve(deps.recordActivity?.(input)).catch(() => undefined); } catch { /* logging never breaks the route */ }
  };
  const fail = (res: Response, status: number, error: string) => { res.status(status).json({ error }); };

  app.get("/api/giving-card/me", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return fail(res, 401, GIVING_CARD_SIGN_IN_ERROR);
      if (!(await hasVerified(identity.account.id))) return fail(res, 403, GIVING_CARD_UNVERIFIED_ERROR);
      const at = now();
      const [settings, card, shareUrl] = await Promise.all([
        loadSettings(identity.account.id), loadCard(identity.account.id, at),
        resolveShareUrl(identity.account.id, originOf(req)),
      ]);
      res.json(givingCardOwnerResponseSchema.parse({ settings, card, shareUrl }));
    } catch {
      fail(res, 500, GIVING_CARD_LOAD_ERROR);
    }
  });

  app.put("/api/giving-card/me", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return fail(res, 401, GIVING_CARD_SIGN_IN_ERROR);
      if (!(await hasVerified(identity.account.id))) return fail(res, 403, GIVING_CARD_UNVERIFIED_ERROR);
      const parsed = givingCardWriteSchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Choose whether and where to show your giving card.");
      const settings = await saveSettings(identity.account.id, parsed.data);
      const at = now();
      const [card, shareUrl] = await Promise.all([
        loadCard(identity.account.id, at), resolveShareUrl(identity.account.id, originOf(req)),
      ]);
      record({
        actorUserId: identity.account.id, action: "giving_card.updated", outcome: "success", resourceType: "giving_card",
        metadata: { enabled: settings.enabled, showOnLink: settings.showOnLink, showOnLinkedIn: settings.showOnLinkedIn, showBesideName: settings.showBesideName },
      });
      res.json(givingCardOwnerResponseSchema.parse({ settings, card, shareUrl }));
    } catch {
      fail(res, 500, "We could not save your giving card.");
    }
  });

  async function publicCard(res: Response, referrerId: number | null, placement: "link" | "besideName"): Promise<void> {
    res.set("Cache-Control", placement === "besideName" ? "private, no-store" : "no-store");
    if (referrerId === null) return fail(res, 404, "This giving card is not available.");
    const settings = await loadSettings(referrerId);
    if (!givingCardVisibleAt(settings, placement)) return fail(res, 404, "This giving card is not available.");
    const card = await loadCard(referrerId, now());
    res.json(givingCardPublicResponseSchema.parse({ card }));
  }

  app.get("/api/giving-card/link/:linkCode", async (req, res) => {
    try {
      const referrerId = await resolveLink(String(req.params.linkCode ?? ""));
      await publicCard(res, referrerId, "link");
    } catch {
      res.set("Cache-Control", "no-store");
      fail(res, 503, "The giving card is unavailable right now.");
    }
  });

  app.get("/api/giving-card/vanity/:companySlug/:vanityAlias", async (req, res) => {
    try {
      const referrerId = await resolveVanity(String(req.params.companySlug ?? ""), String(req.params.vanityAlias ?? ""));
      await publicCard(res, referrerId, "link");
    } catch {
      res.set("Cache-Control", "no-store");
      fail(res, 503, "The giving card is unavailable right now.");
    }
  });

  app.get("/api/giving-card/profile/:handle", async (req, res) => {
    try {
      const referrerId = await resolveHandle(String(req.params.handle ?? ""));
      await publicCard(res, referrerId, "link");
    } catch {
      res.set("Cache-Control", "no-store");
      fail(res, 503, "The giving card is unavailable right now.");
    }
  });

  app.get("/api/giving-card/request/:requestId", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return fail(res, 401, GIVING_CARD_SIGN_IN_ERROR);
      const requestId = positiveId(String(req.params.requestId ?? ""));
      if (requestId === null) return fail(res, 400, "Invalid referral request.");
      const referrerId = await resolveRequest(requestId, identity.account.id);
      await publicCard(res, referrerId, "besideName");
    } catch {
      res.set("Cache-Control", "private, no-store");
      fail(res, 503, "The giving card is unavailable right now.");
    }
  });
}
