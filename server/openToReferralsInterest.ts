// OPEN-interest-inbox (D-425, D-471, D-480, D-531): the seeker's interest inbox and
// decision endpoints. Off means 404 before identity, body or storage work; identity
// and ownership always come from the session. Accept runs the ordinary request
// creator, banded debit, interest transition and events in ONE MySQL transaction,
// routed directly to the verified referrer bound from the locked interest.
import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { z } from "zod";
import {
  canonicalPeople, catalogJobs, companies, companyDomains, openReferralConsents,
  openReferralInterests, openReferralOutbox, openReferralTargets, profiles,
  referralAttachments, userBlocks, users,
} from "../drizzle/schema";
import {
  OPEN_REFERRAL_PILOT_COMPANIES, OPEN_REFERRAL_POLICY_VERSION, OPEN_REFERRAL_SEEKER_INBOX_LIMITS,
  OPEN_REFERRAL_SEEKER_INTERESTS_PATH, OPEN_TO_REFERRALS_ENABLED, openReferralDecisionInputSchema,
  openReferralDecisionResultSchema, openReferralInterestSchema, openReferralOwnedResumeSchema,
  openReferralSeekerInboxSchema, openReferralSeekerInterestDecisionPath, type OpenReferralDecisionInput,
  type OpenReferralDecisionResult, type OpenReferralSeekerInbox,
} from "../shared/openToReferrals";
import { isOwnEmployer, type PersonWorkEmail } from "../shared/ownEmployer";
import type { AcceptedAskCost } from "../shared/acceptedAskCost";
import { AskPriceChangedError } from "./planGates";
import { CreditSpendConflictError, InsufficientCreditsError, type LedgerTx } from "./creditLedger";
import { ReferralIdempotencyConflictError, createCompanyReferralRequestInTx } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { BlockedPersonalLinkError } from "./blockedPairs";
import { isVerifiedEmployeeOfCompany } from "./referrerAvailability";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { captureServerError } from "./sentry";

export type OpenReferralInterestDatabase = MySql2Database;
export type OpenReferralInterestErrorCode =
  | "not_found" | "identity_unavailable" | "interest_closed" | "consent_revoked" | "role_closed"
  | "access_lost" | "own_employer" | "price_changed" | "insufficient_credits" | "invalid_attachment"
  | "request_refused" | "request_conflict" | "storage_unavailable";

export class OpenReferralInterestError extends Error {
  readonly currentCost?: AcceptedAskCost;
  constructor(readonly code: OpenReferralInterestErrorCode, message: string, currentCost?: AcceptedAskCost) {
    super(message);
    this.name = "OpenReferralInterestError";
    this.currentCost = currentCost;
  }
}

export type OpenReferralInterestStore = {
  inbox(userId: number): Promise<OpenReferralSeekerInbox>;
  decide(userId: number, interestRef: string, input: OpenReferralDecisionInput): Promise<OpenReferralDecisionResult>;
};
export type OpenReferralInterestStoreOptions = {
  readonly now?: () => Date;
  readonly pilotCompanies?: () => readonly string[];
  /** Test seam: production runs the ordinary request creator inside the acceptance transaction. */
  readonly createReferralRequest?: typeof createCompanyReferralRequestInTx;
};

const PRIVATE = "private, no-store";
const DEFAULT_RATE_LIMIT = 120;
const DEFAULT_RATE_WINDOW_MS = 60_000;
const INVALID = { code: "invalid_request", error: "Check your choices and try again." } as const;
const STORAGE_MESSAGE = "Open to referrals is unavailable right now. Try again.";
const REQUEST_FAILED_MESSAGE = "We couldn't send your request right now. Nothing was charged. Try again.";
const EXPIRED_MESSAGE = "This interest has expired.";
const CLOSED_MESSAGE = "This interest has closed.";
const REFERRER_LOST_MESSAGE = "This interest is no longer available.";
const CONSENT_MESSAGE = "Your Open to referrals consent is no longer active for this interest.";
const ROLE_CLOSED_MESSAGE = "This role is no longer available.";
const OWN_EMPLOYER_MESSAGE = "People at your own employer never see you in Open to referrals.";
const INTEREST_REF_SCHEMA = z.uuid();
const titleSchema = openReferralInterestSchema.shape.targetRole.shape.title;

type Queryable = Pick<OpenReferralInterestDatabase, "select" | "insert" | "update">;
type Actor = {
  readonly userId: number;
  readonly canonicalPersonId: number;
  readonly aliasIds: readonly number[];
  readonly workEmails: readonly PersonWorkEmail[];
};
type InterestRow = typeof openReferralInterests.$inferSelect;
type DecisionOutcome = { readonly ok: true; readonly result: OpenReferralDecisionResult } | { readonly ok: false; readonly error: OpenReferralInterestError };
type OutboxEventName = "interest_accepted" | "interest_closed" | "request_created";

function hasActivePerson(person: { readonly suspended: boolean; readonly reviewReason: string | null }): boolean {
  return !person.suspended && person.reviewReason === null;
}

function errorCodeOf(error: unknown): string | undefined {
  const source = error as { code?: unknown; cause?: unknown } | null;
  if (typeof source?.code === "string") return source.code;
  return source?.cause ? errorCodeOf(source.cause) : undefined;
}

function isRetryableConflict(error: unknown): boolean {
  if (isDuplicateKeyError(error)) return true;
  const code = errorCodeOf(error);
  return code === "ER_LOCK_DEADLOCK" || code === "ER_LOCK_WAIT_TIMEOUT";
}

async function readActor(db: Queryable, userId: number): Promise<Actor> {
  const [user] = await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.suspended || user.canonicalPersonId === null) {
    throw new OpenReferralInterestError("identity_unavailable", "Your account is not available for this right now.");
  }
  const [person] = await db.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, user.canonicalPersonId)).limit(1);
  if (!person || !hasActivePerson(person)) {
    throw new OpenReferralInterestError("identity_unavailable", "Your account is not available for this right now.");
  }
  const aliases = await db.select({ id: users.id, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(eq(users.canonicalPersonId, person.id));
  if (aliases.length === 0 || aliases.some(alias => alias.suspended || alias.canonicalPersonId !== person.id)
    || !aliases.some(alias => alias.id === userId)) {
    throw new OpenReferralInterestError("identity_unavailable", "Your account is not available for this right now.");
  }
  const aliasIds = aliases.map(alias => alias.id).sort((a, b) => a - b);
  const verified = await db.select({ workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt })
    .from(profiles).where(and(inArray(profiles.userId, aliasIds), isNotNull(profiles.workEmailVerifiedAt)));
  return { userId, canonicalPersonId: person.id, aliasIds, workEmails: verified };
}

async function lockActor(tx: LedgerTx, userId: number): Promise<Actor> {
  const [observed] = await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (!observed || observed.canonicalPersonId === null) throw new OpenReferralInterestError("identity_unavailable", "Your account is not available for this right now.");
  const [person] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
    .from(canonicalPeople).where(eq(canonicalPeople.id, observed.canonicalPersonId)).limit(1).for("update");
  if (!person || !hasActivePerson(person)) throw new OpenReferralInterestError("identity_unavailable", "Your account is not available for this right now.");
  const aliases = await tx.select({ id: users.id, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(eq(users.canonicalPersonId, person.id)).orderBy(asc(users.id)).for("update");
  if (aliases.length === 0 || aliases.some(alias => alias.suspended || alias.canonicalPersonId !== person.id)
    || !aliases.some(alias => alias.id === userId)) {
    throw new OpenReferralInterestError("identity_unavailable", "Your account is not available for this right now.");
  }
  const aliasIds = aliases.map(alias => alias.id).sort((a, b) => a - b);
  const verified = await tx.select({ workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt })
    .from(profiles).where(and(inArray(profiles.userId, aliasIds), isNotNull(profiles.workEmailVerifiedAt))).for("update");
  return { userId, canonicalPersonId: person.id, aliasIds, workEmails: verified };
}

async function insertEventTx(
  tx: LedgerTx, eventKey: string, eventName: OutboxEventName, consentId: number, interestId: number, createdAt: Date,
): Promise<void> {
  const existing = await tx.select({ id: openReferralOutbox.id }).from(openReferralOutbox).where(eq(openReferralOutbox.eventKey, eventKey)).limit(1);
  if (existing.length > 0) return;
  await tx.insert(openReferralOutbox).values({ eventKey, eventName, consentId, interestId, createdAt, deliveredAt: null });
}

async function closeInterestTx(
  tx: LedgerTx, interest: { readonly id: number; readonly consentId: number; readonly publicRef: string },
  reason: "declined" | "expired" | "revoked" | "role_closed" | "access_lost", now: Date,
): Promise<void> {
  const updated = await tx.update(openReferralInterests)
    .set({ state: "closed", closedReason: reason, decidedAt: now })
    .where(and(eq(openReferralInterests.id, interest.id), eq(openReferralInterests.state, "open")));
  if (Number(updated[0]?.affectedRows ?? 0) !== 1) {
    throw new OpenReferralInterestError("request_conflict", "This interest changed at the same time. Reload and try again.");
  }
  await insertEventTx(tx, `open_referrals.interest_closed:${interest.publicRef}`, "interest_closed", interest.consentId, interest.id, now);
}

function mapCreatorFailure(error: unknown): OpenReferralInterestError {
  if (error instanceof OpenReferralInterestError) return error;
  if (error instanceof AskPriceChangedError) {
    return new OpenReferralInterestError("price_changed", error.message, error.currentCost);
  }
  if (error instanceof InsufficientCreditsError) {
    return new OpenReferralInterestError("insufficient_credits", "This request costs 1 referral and you don't have one available right now. Nothing was sent or charged.");
  }
  if (error instanceof ReferralIdempotencyConflictError) {
    return new OpenReferralInterestError("request_conflict", "This interest was already used for a different request. Reload and try again.");
  }
  if (error instanceof CreditSpendConflictError) {
    return new OpenReferralInterestError("request_conflict", "Your referral balance just changed. Nothing was sent or charged. Try again.");
  }
  if (error instanceof BlockedPersonalLinkError) return new OpenReferralInterestError("access_lost", REFERRER_LOST_MESSAGE);
  const message = error instanceof Error ? error.message : "";
  if (message === "OPEN_REFERRAL_ACCESS_LOST") return new OpenReferralInterestError("access_lost", REFERRER_LOST_MESSAGE);
  if (/^One or more resume documents/.test(message)) {
    return new OpenReferralInterestError("invalid_attachment", "One of your chosen resumes is no longer available. Pick another and try again.");
  }
  if (/^This opening is no longer available/.test(message)) return new OpenReferralInterestError("role_closed", ROLE_CLOSED_MESSAGE);
  if (/^This ask costs|^You have no referral credits/.test(message)) return new OpenReferralInterestError("insufficient_credits", message);
  if (/slot|plan puts|company/i.test(message) && error instanceof Error && (error.name === "OpenAskSlotCapError" || error.name === "CompanyCapReachedError" || error.name === "CoverageOpenedUpError" || error.name === "PlanLimitError")) {
    return new OpenReferralInterestError("request_refused", message);
  }
  return new OpenReferralInterestError("storage_unavailable", REQUEST_FAILED_MESSAGE);
}

export function createOpenReferralInterestStore(
  db: OpenReferralInterestDatabase,
  options: OpenReferralInterestStoreOptions = {},
): OpenReferralInterestStore {
  const pilot = options.pilotCompanies ?? (() => OPEN_REFERRAL_PILOT_COMPANIES);
  const now = options.now ?? (() => new Date());
  const createReferralRequest = options.createReferralRequest ?? createCompanyReferralRequestInTx;
  const clock = () => {
    const value = now();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new OpenReferralInterestError("storage_unavailable", STORAGE_MESSAGE);
    }
    return value;
  };

  async function withRetry<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await run();
      } catch (error) {
        if (isRetryableConflict(error) && attempt < 2) continue;
        if (isRetryableConflict(error)) {
          throw new OpenReferralInterestError("request_conflict", "This interest changed at the same time. Reload and try again.");
        }
        throw error;
      }
    }
    throw new OpenReferralInterestError("storage_unavailable", STORAGE_MESSAGE);
  }

  return {
    async inbox(userId) {
      const at = clock();
      const actor = await readActor(db, userId);
      return db.transaction(async tx => {
        const expired = await tx.select({
          id: openReferralInterests.id, consentId: openReferralInterests.consentId, publicRef: openReferralInterests.publicRef,
        }).from(openReferralInterests).where(and(
          eq(openReferralInterests.seekerPersonId, actor.canonicalPersonId),
          eq(openReferralInterests.state, "open"),
          lte(openReferralInterests.expiresAt, at),
        )).for("update");
        for (const row of expired) await closeInterestTx(tx as LedgerTx, row, "expired", at);
        const rows = await tx.select({
          id: openReferralInterests.id, publicRef: openReferralInterests.publicRef, state: openReferralInterests.state,
          createdAt: openReferralInterests.createdAt, expiresAt: openReferralInterests.expiresAt,
          referralRequestId: openReferralInterests.referralRequestId, companyId: openReferralInterests.companyId,
          catalogJobId: openReferralInterests.catalogJobId, companySlug: companies.slug, companyName: companies.name,
          roleTitle: catalogJobs.title,
        }).from(openReferralInterests)
          .innerJoin(companies, eq(companies.id, openReferralInterests.companyId))
          .innerJoin(catalogJobs, eq(catalogJobs.id, openReferralInterests.catalogJobId))
          .where(eq(openReferralInterests.seekerPersonId, actor.canonicalPersonId))
          .orderBy(desc(openReferralInterests.createdAt), desc(openReferralInterests.id))
          .limit(OPEN_REFERRAL_SEEKER_INBOX_LIMITS.interests);
        const interests = rows
          .slice()
          .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime() || right.id - left.id)
          .map(row => openReferralInterestSchema.parse({
            interestRef: row.publicRef, companySlug: row.companySlug, companyName: row.companyName,
            targetRole: { catalogJobId: row.catalogJobId, title: titleSchema.parse(row.roleTitle) },
            state: row.state, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
            referralRequestId: row.referralRequestId,
          }));
        const resumeRows = await tx.select({ id: referralAttachments.id, fileName: referralAttachments.fileName })
          .from(referralAttachments)
          .where(and(eq(referralAttachments.ownerId, userId), isNull(referralAttachments.referralRequestId)))
          .limit(OPEN_REFERRAL_SEEKER_INBOX_LIMITS.resumes);
        const resumes = resumeRows.map(row => openReferralOwnedResumeSchema.parse(row));
        return openReferralSeekerInboxSchema.parse({ interests, resumes });
      }, { isolationLevel: "serializable" });
    },

    async decide(userId, interestRef, rawInput) {
      const input = openReferralDecisionInputSchema.parse(rawInput);
      const ref = INTEREST_REF_SCHEMA.parse(interestRef);
      const at = clock();
      let outcome: DecisionOutcome;
      try {
        outcome = await withRetry(() => db.transaction(async txRaw => {
          const tx = txRaw as LedgerTx;
          const actor = await lockActor(tx, userId);
          const [interest] = await tx.select().from(openReferralInterests).where(and(
            eq(openReferralInterests.publicRef, ref), eq(openReferralInterests.seekerPersonId, actor.canonicalPersonId),
          )).limit(1).for("update");
          if (!interest) throw new OpenReferralInterestError("not_found", "We couldn't find that interest.");
          const meta = { id: interest.id, consentId: interest.consentId, publicRef: interest.publicRef };
          const fail = async (code: OpenReferralInterestErrorCode, message: string, closeReason?: "revoked" | "role_closed" | "access_lost"): Promise<DecisionOutcome> => {
            if (closeReason) await closeInterestTx(tx, meta, closeReason, at);
            return { ok: false, error: new OpenReferralInterestError(code, message) };
          };
          if (interest.state === "accepted") {
            if (input.decision === "decline") return { ok: false, error: new OpenReferralInterestError("interest_closed", "This interest was already accepted.") };
            if (interest.referralRequestId === null) throw new OpenReferralInterestError("storage_unavailable", STORAGE_MESSAGE);
            return { ok: true, result: openReferralDecisionResultSchema.parse({ state: "accepted", requestId: interest.referralRequestId, replayed: true }) };
          }
          if (interest.state === "closed") {
            if (input.decision === "decline") return { ok: true, result: openReferralDecisionResultSchema.parse({ state: "closed", requestId: null }) };
            return { ok: false, error: new OpenReferralInterestError("interest_closed", CLOSED_MESSAGE) };
          }
          if (interest.expiresAt.getTime() <= at.getTime()) {
            await closeInterestTx(tx, meta, "expired", at);
            if (input.decision === "decline") return { ok: true, result: openReferralDecisionResultSchema.parse({ state: "closed", requestId: null }) };
            return { ok: false, error: new OpenReferralInterestError("interest_closed", EXPIRED_MESSAGE) };
          }
          if (input.decision === "decline") {
            await closeInterestTx(tx, meta, "declined", at);
            return { ok: true, result: openReferralDecisionResultSchema.parse({ state: "closed", requestId: null }) };
          }

          const [company] = await tx.select({ id: companies.id, slug: companies.slug, status: companies.status })
            .from(companies).where(eq(companies.id, interest.companyId)).limit(1).for("share");
          if (!company || company.status !== "listed") return fail("role_closed", ROLE_CLOSED_MESSAGE, "role_closed");
          const allowlist = new Set(pilot().map(entry => entry.trim().toLowerCase()).filter(Boolean));
          if (allowlist.size > 0 && !allowlist.has(company.slug.toLowerCase())) return fail("access_lost", REFERRER_LOST_MESSAGE, "access_lost");
          const domainRows = await tx.select({ domain: companyDomains.domain }).from(companyDomains)
            .where(eq(companyDomains.companyId, company.id)).for("share");
          const domains = domainRows.map(row => row.domain);
          if (domains.length === 0) return fail("access_lost", REFERRER_LOST_MESSAGE, "access_lost");

          const consentRows = await tx.select({ id: openReferralConsents.id, consent: openReferralConsents.consent, policyVersion: openReferralConsents.policyVersion })
            .from(openReferralConsents).where(eq(openReferralConsents.canonicalPersonId, actor.canonicalPersonId)).for("share");
          let latest: (typeof consentRows)[number] | undefined;
          for (const row of consentRows) if (!latest || row.id > latest.id) latest = row;
          if (!latest || !latest.consent || latest.policyVersion !== OPEN_REFERRAL_POLICY_VERSION || latest.id !== interest.consentId) {
            return fail("consent_revoked", CONSENT_MESSAGE, "revoked");
          }
          const target = await tx.select({ consentId: openReferralTargets.consentId }).from(openReferralTargets).where(and(
            eq(openReferralTargets.consentId, latest.id), eq(openReferralTargets.companyId, interest.companyId),
            eq(openReferralTargets.catalogJobId, interest.catalogJobId),
          )).limit(1).for("share");
          if (target.length === 0) return fail("consent_revoked", CONSENT_MESSAGE, "revoked");

          const [role] = await tx.select({ id: catalogJobs.id, companyId: catalogJobs.companyId, title: catalogJobs.title, closedAt: catalogJobs.closedAt })
            .from(catalogJobs).where(eq(catalogJobs.id, interest.catalogJobId)).limit(1).for("share");
          if (!role || role.companyId !== interest.companyId || role.closedAt !== null || !titleSchema.safeParse(role.title).success) {
            return fail("role_closed", ROLE_CLOSED_MESSAGE, "role_closed");
          }
          if (isOwnEmployer(actor.workEmails, domains)) return fail("own_employer", OWN_EMPLOYER_MESSAGE, "access_lost");

          const referrerAliases = await tx.select({ id: users.id, suspended: users.suspended }).from(users)
            .where(eq(users.canonicalPersonId, interest.referrerPersonId)).for("share");
          const activeReferrerIds = referrerAliases.filter(alias => !alias.suspended).map(alias => alias.id).sort((a, b) => a - b);
          const [referrerPerson] = await tx.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason })
            .from(canonicalPeople).where(eq(canonicalPeople.id, interest.referrerPersonId)).limit(1).for("share");
          if (activeReferrerIds.length === 0 || !referrerPerson || !hasActivePerson(referrerPerson)) {
            return fail("access_lost", REFERRER_LOST_MESSAGE, "access_lost");
          }
          const referrerProfiles = await tx.select({
            userId: profiles.userId, accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain,
            workEmailVerifiedAt: profiles.workEmailVerifiedAt, workEmailBouncedAt: profiles.workEmailBouncedAt,
          }).from(profiles).where(inArray(profiles.userId, activeReferrerIds)).for("share");
          const verified = referrerProfiles.filter(profile =>
            isVerifiedEmployeeOfCompany(profile, domains)
            && isReferrerReverifyCurrent(profile.workEmailVerifiedAt, at.getTime(), profile.workEmailBouncedAt),
          ).sort((a, b) => a.userId - b.userId);
          const referrer = verified[0];
          if (!referrer) return fail("access_lost", REFERRER_LOST_MESSAGE, "access_lost");

          const blocked = await tx.select({ id: userBlocks.id }).from(userBlocks).where(or(
            and(inArray(userBlocks.blockerUserId, actor.aliasIds), inArray(userBlocks.blockedUserId, activeReferrerIds)),
            and(inArray(userBlocks.blockerUserId, activeReferrerIds), inArray(userBlocks.blockedUserId, actor.aliasIds)),
          )).limit(1).for("share");
          if (blocked.length > 0) return fail("access_lost", REFERRER_LOST_MESSAGE, "access_lost");

          const created = await createReferralRequest(tx, userId, {
            catalogJobId: interest.catalogJobId,
            personalPitch: input.personalPitch,
            attachmentIds: input.attachmentIds,
            expectedCost: input.acceptedCost,
            idempotencyKey: `open-referral-interest:${interest.id}`,
            directReferrerId: referrer.userId,
          });
          const updated = await tx.update(openReferralInterests)
            .set({ state: "accepted", referralRequestId: created.requestId, decidedAt: at })
            .where(and(eq(openReferralInterests.id, interest.id), eq(openReferralInterests.state, "open")));
          if (Number(updated[0]?.affectedRows ?? 0) !== 1) {
            throw new OpenReferralInterestError("request_conflict", "This interest changed at the same time. Reload and try again.");
          }
          await insertEventTx(tx, `open_referrals.interest_accepted:${interest.publicRef}`, "interest_accepted", interest.consentId, interest.id, at);
          await insertEventTx(tx, `open_referrals.request_created:${interest.publicRef}`, "request_created", interest.consentId, interest.id, at);
          return { ok: true, result: openReferralDecisionResultSchema.parse({ state: "accepted", requestId: created.requestId, replayed: false }) };
        }, { isolationLevel: "serializable" }));
      } catch (error) {
        throw mapCreatorFailure(error);
      }
      if (!outcome.ok) throw outcome.error;
      return outcome.result;
    },
  };
}

export type OpenReferralInterestRouteDeps = {
  resolveIdentity(req: Request): Promise<{ account: { id: number } } | undefined>;
  store?: OpenReferralInterestStore;
  getStore?: () => Promise<OpenReferralInterestStore | null>;
  enabled?: () => boolean;
  pilotCompanies?: () => readonly string[];
  now?: () => Date;
  createReferralRequest?: typeof createCompanyReferralRequestInTx;
  rateLimit?: { limit: number; windowMs: number };
};

function unavailable(res: Response): Response {
  console.error("[OpenReferrals] storage unavailable", { reason: "storage_unavailable" });
  captureServerError(new Error("Open referrals unavailable"), { area: "open_referrals_interest", reason: "storage_unavailable" });
  res.locals.errorReported = true;
  return res.status(503).json({ code: "storage_unavailable", error: STORAGE_MESSAGE });
}

function internalFailure(res: Response): Response {
  console.error("[OpenReferrals] unexpected failure", { reason: "request_failed" });
  captureServerError(new Error("Open referrals request failed"), { area: "open_referrals_interest", reason: "request_failed" });
  res.locals.errorReported = true;
  return res.status(503).json({ code: "storage_unavailable", error: STORAGE_MESSAGE });
}

function errorResponse(res: Response, error: OpenReferralInterestError): Response {
  if (error.code === "storage_unavailable") return unavailable(res);
  if (error.code === "identity_unavailable") return res.status(403).json({ code: error.code, error: error.message });
  if (error.code === "not_found") return res.status(404).json({ code: error.code, error: error.message });
  if (error.code === "insufficient_credits") return res.status(402).json({ code: error.code, error: error.message });
  return res.status(409).json({ code: error.code, error: error.message, ...(error.currentCost ? { currentCost: error.currentCost } : {}) });
}

export function registerOpenToReferralsInterestRoutes(app: Express, deps: OpenReferralInterestRouteDeps): void {
  const enabled = deps.enabled ?? (() => OPEN_TO_REFERRALS_ENABLED);
  const limit = deps.rateLimit ?? { limit: DEFAULT_RATE_LIMIT, windowMs: DEFAULT_RATE_WINDOW_MS };
  const tooMany = (_req: Request, res: Response) => {
    res.set("Retry-After", String(Math.max(1, Math.ceil(limit.windowMs / 1000))));
    res.status(429).json({ code: "rate_limited", error: "Too many requests. Wait a minute and try again." });
  };
  const limiter = rateLimit({ windowMs: limit.windowMs, limit: limit.limit, standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany });
  const storeOptions: OpenReferralInterestStoreOptions = {};
  if (deps.pilotCompanies) Object.assign(storeOptions, { pilotCompanies: deps.pilotCompanies });
  if (deps.now) Object.assign(storeOptions, { now: deps.now });
  if (deps.createReferralRequest) Object.assign(storeOptions, { createReferralRequest: deps.createReferralRequest });
  const getStore = deps.getStore ?? (async () => {
    const { getDb } = await import("./db");
    const database = await getDb();
    if (!database) return null;
    return createOpenReferralInterestStore(database as unknown as OpenReferralInterestDatabase, storeOptions);
  });
  const authenticated = async (req: Request, res: Response): Promise<number | null> => {
    const identity = await deps.resolveIdentity(req);
    const userId = identity?.account?.id;
    if (typeof userId !== "number" || !Number.isInteger(userId) || userId <= 0) {
      res.status(401).json({ code: "unauthenticated", error: "Sign in to continue." });
      return null;
    }
    return userId;
  };
  const resolveStore = async (res: Response): Promise<OpenReferralInterestStore | null> => {
    const store = deps.store ?? await getStore();
    if (!store) { unavailable(res); return null; }
    return store;
  };

  app.get(OPEN_REFERRAL_SEEKER_INTERESTS_PATH, limiter, async (req, res) => {
    res.set("Cache-Control", PRIVATE);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const userId = await authenticated(req, res);
      if (userId === null) return;
      const store = await resolveStore(res);
      if (!store) return;
      return res.json(openReferralSeekerInboxSchema.parse(await store.inbox(userId)));
    } catch (error) {
      if (error instanceof OpenReferralInterestError) return errorResponse(res, error);
      return internalFailure(res);
    }
  });

  app.post(`${OPEN_REFERRAL_SEEKER_INTERESTS_PATH}/:interestRef/decision`, limiter, async (req, res) => {
    res.set("Cache-Control", PRIVATE);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      if (!isTrustedAuthPost(req)) return res.status(403).json({ code: "forbidden", error: "This request must come from SkipWait." });
      const userId = await authenticated(req, res);
      if (userId === null) return;
      const interestRef = INTEREST_REF_SCHEMA.safeParse(req.params.interestRef);
      if (!interestRef.success) return res.status(400).json(INVALID);
      const parsed = openReferralDecisionInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID);
      openReferralSeekerInterestDecisionPath(interestRef.data);
      const store = await resolveStore(res);
      if (!store) return;
      return res.json(openReferralDecisionResultSchema.parse(await store.decide(userId, interestRef.data, parsed.data)));
    } catch (error) {
      if (error instanceof OpenReferralInterestError) return errorResponse(res, error);
      return internalFailure(res);
    }
  });
}
