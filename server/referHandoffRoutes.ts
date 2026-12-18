import { and, count, eq, isNull } from "drizzle-orm";
import type { Express, Request } from "express";
import { rateLimit } from "express-rate-limit";
import {
  canonicalPeople, jobs, notifications, profiles, referralAvailabilitySlots, referralRequestPasses,
  referralRequestSaves, referralRequests, referralTransitionEvents, referrerReviewEmailLinks, users,
  verifiedLoginAliases,
} from "../drizzle/schema";
import { isSandboxAccount, isSandboxSeeker } from "../shared/sandboxRequests";
import { workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import {
  REFER_HANDOFF_COLLEAGUE_CLAIM_LIMIT, REFER_HANDOFF_ENABLED,
  handoffNoticeEventKey, handoffOperationKey,
  referHandoffErrorCopy, referHandoffRequestSchema, referHandoffResultSchema, renderHandoffNotice,
  type ReferHandoffErrorCode, type ReferHandoffRequest, type ReferHandoffResult,
} from "../shared/referHandoff";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { selectBlockedCounterparts } from "./blockedPairs";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import { referrerEmploymentAllowsDomains, type ReferrerEmploymentEligibility } from "./coverageDelivery";
import { getDb, readReferrerCallerEmploymentTx } from "./db";
import type { LedgerTx } from "./creditLedger";
import { isVerifiedEmployeeOfCompany } from "./referrerAvailability";
import { ContinuityRefusalError } from "./referrerContinuityState";
import { defaultReferrerSessionGateDeps, referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
import { captureServerError } from "./sentry";

export const REFER_HANDOFF_RATE_LIMIT_PER_MINUTE = 60;

type Transaction = LedgerTx;
type AccountRow = { id: number; email: string | null; role: string; suspended: boolean; canonicalPersonId: number | null };
type ProfileRow = { accountType: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null };

/** A refusal the caller can act on; anything else is an honest 503, never a silent pass. */
export class ReferHandoffError extends Error {
  constructor(readonly code: ReferHandoffErrorCode) { super(code); this.name = "ReferHandoffError"; }
}

export interface ReferHandoffStore {
  handoff(userId: number, input: ReferHandoffRequest): Promise<ReferHandoffResult>;
}

function isoOf(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

/**
 * One transaction, decisions re-read under the request row lock:
 * - only the referrer who holds this pending claim may hand it on;
 * - the colleague is a currently verified employee of the same company (exact
 *   verified work-email alias, continuity employment authority, profile proof);
 * - the recipient's D-038-A claim cap, blocks and an earlier pass all refuse;
 * - no money moves: the request already reached a referrer, so its charge and
 *   every D-038/D-147 rule stay exactly as they were.
 * The recipient's pickup is written as the revision's one `claim` event (the
 * schema allows one event per revision), with the sender named in its
 * `referenceId`, so the existing 48-hour claim clock and its lapse sweep
 * measure from the hand-off, not the sender's older claim. The readable note
 * lives in the recipient's private notice; no money moves.
 */
export function createReferHandoffStore(database: NonNullable<Awaited<ReturnType<typeof getDb>>>): ReferHandoffStore {
  return {
    handoff: (userId, rawInput) => {
      const input = referHandoffRequestSchema.parse(rawInput);
      return database.transaction(async tx => {
        const now = new Date();
        // Read the request's company without the row lock, only to resolve its domain family for
        // the two employment authorities: D-057 requires those reads before the request lock.
        const [head] = await tx.select({ companyDomain: jobs.company }).from(referralRequests)
          .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
          .where(eq(referralRequests.id, input.requestId)).limit(1);
        if (!head) throw new ReferHandoffError("not_available");
        const { domains } = await resolveListedCompanyDomainFamily(tx, head.companyDomain);

        // Exact verified alias first (identity rule). Two accounts on one address are ambiguous, never merged.
        const aliases = await tx.select({ userId: verifiedLoginAliases.canonicalUserId }).from(verifiedLoginAliases)
          .where(and(eq(verifiedLoginAliases.normalizedVerifiedEmail, input.colleagueWorkEmail), isNull(verifiedLoginAliases.retiredAt)))
          .limit(2);
        const colleagueIds = Array.from(new Set(aliases.map(row => Number(row.userId)).filter(id => Number.isInteger(id) && id > 0)));
        if (!colleagueIds.length) throw new ReferHandoffError("colleague_not_found");
        if (colleagueIds.length > 1) throw new ReferHandoffError("not_available");
        const colleagueId = colleagueIds[0];
        if (colleagueId === userId) throw new ReferHandoffError("colleague_unavailable");

        // Both continuity owners are locked in ascending id order so two opposite hand-offs cannot deadlock.
        const ordered = [userId, colleagueId].sort((left, right) => left - right);
        const employment = new Map<number, ReferrerEmploymentEligibility>();
        for (const id of ordered) {
          try {
            employment.set(id, await readReferrerCallerEmploymentTx(tx, { userId: id, now }));
          } catch (error) {
            if (error instanceof ContinuityRefusalError) throw new ReferHandoffError(id === userId ? "not_available" : "colleague_unavailable");
            throw error;
          }
        }

        // Lock the request and re-decide everything on the locked row.
        const [locked] = await tx.select({ request: referralRequests, companyDomain: jobs.company })
          .from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
          .where(eq(referralRequests.id, input.requestId)).limit(1).for("update");
        if (!locked) throw new ReferHandoffError("not_available");

        // An already-committed hand-off replays its own operation; the same operation id with a
        // different note is a conflict, decided against the notice that was actually delivered.
        const operationKey = handoffOperationKey(input.requestId, input.operationId);
        const [prior] = await tx.select({
          referenceId: referralTransitionEvents.referenceId, resultingRevision: referralTransitionEvents.resultingRevision,
          createdAt: referralTransitionEvents.createdAt,
        }).from(referralTransitionEvents)
          .where(and(eq(referralTransitionEvents.referralRequestId, input.requestId), eq(referralTransitionEvents.operationKey, operationKey)))
          .limit(1).for("update");
        if (prior) {
          if (prior.referenceId !== String(userId)) throw new ReferHandoffError("already_handed");
          const [delivered] = await tx.select({ body: notifications.body }).from(notifications)
            .where(eq(notifications.eventKey, handoffNoticeEventKey(input.requestId, colleagueId, Number(prior.resultingRevision)))).limit(1);
          if (delivered && delivered.body !== renderHandoffNotice(input.note).body) throw new ReferHandoffError("already_handed");
          return referHandoffResultSchema.parse({ requestId: input.requestId, note: input.note, handedAt: isoOf(prior.createdAt), replayed: true });
        }

        const current = locked.request;
        if (current.status !== "pending" || current.waitingForCoverage || current.referrerId !== userId) throw new ReferHandoffError("not_available");
        if (!referrerEmploymentAllowsDomains(employment.get(userId) as ReferrerEmploymentEligibility, domains)) throw new ReferHandoffError("not_available");

        // Accounts and their profile proof; sandbox identities never mix with real ones (D-393).
        const accounts = new Map<number, AccountRow>();
        const profileRows = new Map<number, ProfileRow>();
        for (const id of ordered) {
          const [account] = await tx.select({ id: users.id, email: users.email, role: users.role, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId })
            .from(users).where(eq(users.id, id)).limit(1);
          if (!account) throw new ReferHandoffError(id === userId ? "not_available" : "colleague_unavailable");
          accounts.set(id, account);
          const [profile] = await tx.select({ accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt })
            .from(profiles).where(eq(profiles.userId, id)).limit(1);
          profileRows.set(id, profile ?? { accountType: null, workEmailDomain: null, workEmailVerifiedAt: null });
        }
        const sender = accounts.get(userId) as AccountRow;
        const colleague = accounts.get(colleagueId) as AccountRow;
        const [seeker] = await tx.select({ email: users.email }).from(users).where(eq(users.id, current.jobSeekerId)).limit(1);
        if (isSandboxSeeker(seeker?.email) || isSandboxAccount(sender.email) || isSandboxAccount(colleague.email)) throw new ReferHandoffError("not_available");
        if (colleague.role === "admin" || colleague.suspended) throw new ReferHandoffError("colleague_unavailable");
        if (colleague.canonicalPersonId !== null) {
          const [person] = await tx.select({ suspended: canonicalPeople.suspended }).from(canonicalPeople)
            .where(eq(canonicalPeople.id, colleague.canonicalPersonId)).limit(1);
          if (!person || person.suspended) throw new ReferHandoffError("colleague_unavailable");
        }
        if (!isVerifiedEmployeeOfCompany(profileRows.get(userId) as ProfileRow, domains)
          || !isVerifiedEmployeeOfCompany(profileRows.get(colleagueId) as ProfileRow, domains)
          || !referrerEmploymentAllowsDomains(employment.get(colleagueId) as ReferrerEmploymentEligibility, domains)) throw new ReferHandoffError("colleague_unavailable");

        // The recipient must be able to hold a new claim and must not already have passed this request.
        const [alreadyPassed] = await tx.select({ id: referralRequestPasses.id }).from(referralRequestPasses)
          .where(and(eq(referralRequestPasses.referralRequestId, input.requestId), eq(referralRequestPasses.referrerId, colleagueId))).limit(1);
        if (alreadyPassed) throw new ReferHandoffError("colleague_unavailable");
        if ((await selectBlockedCounterparts(tx, userId, [colleagueId])).size) throw new ReferHandoffError("colleague_unavailable");
        const [openClaims] = await tx.select({ total: count() }).from(referralTransitionEvents)
          .innerJoin(referralRequests, eq(referralTransitionEvents.referralRequestId, referralRequests.id))
          .where(and(
            eq(referralRequests.referrerId, colleagueId), eq(referralRequests.status, "pending"),
            eq(referralTransitionEvents.action, "claim"), eq(referralTransitionEvents.actorUserId, colleagueId),
          ));
        if (Number(openClaims?.total ?? 0) >= REFER_HANDOFF_COLLEAGUE_CLAIM_LIMIT) throw new ReferHandoffError("colleague_at_capacity");

        const nextRevision = current.revision + 1;
        const updated = await tx.update(referralRequests)
          .set({ referrerId: colleagueId, referrerMessage: null, firstLookReferrerId: null, firstLookUntil: null, revision: nextRevision, updatedAt: now })
          .where(and(eq(referralRequests.id, input.requestId), eq(referralRequests.status, "pending"), eq(referralRequests.revision, current.revision)));
        if (Number(updated[0]?.affectedRows ?? 0) !== 1) throw new ReferHandoffError("not_available");

        // The recipient's pickup, as the revision's single event: the existing claim clock (48 h,
        // D-038-A) and lapse sweep now measure from here; the sender is named in referenceId.
        await tx.insert(referralTransitionEvents).values({
          referralRequestId: input.requestId, operationKey,
          actorUserId: colleagueId, action: "claim", fromStatus: "pending", resultingStatus: "pending",
          resultingRevision: nextRevision, referenceId: String(userId), createdAt: now,
        });
        // The sender's own claim artifacts end with their hold, exactly as a pass or lapse ends them.
        await tx.delete(referralRequestSaves)
          .where(and(eq(referralRequestSaves.referralRequestId, input.requestId), eq(referralRequestSaves.referrerId, userId)));
        await tx.update(referrerReviewEmailLinks).set({ consumedAt: now })
          .where(and(eq(referrerReviewEmailLinks.referralRequestId, input.requestId), eq(referrerReviewEmailLinks.referrerId, userId), isNull(referrerReviewEmailLinks.consumedAt)));
        await tx.update(referralAvailabilitySlots).set({ status: "released", releasedAt: now })
          .where(and(eq(referralAvailabilitySlots.referralRequestId, input.requestId), eq(referralAvailabilitySlots.referrerId, userId), eq(referralAvailabilitySlots.status, "allocated")));

        // The colleague's private notice with the one-line note. The seeker is not notified: nothing
        // they can see changes and no money moves, so no extra D-060 message is sent.
        const notice = renderHandoffNotice(input.note);
        await tx.insert(notifications).values({
          userId: colleagueId, category: "referral", kind: "referrer_handoff", refId: input.requestId,
          title: notice.title, body: notice.body, eventKey: handoffNoticeEventKey(input.requestId, colleagueId, nextRevision), createdAt: now,
        });

        return referHandoffResultSchema.parse({ requestId: input.requestId, note: input.note, handedAt: now.toISOString(), replayed: false });
      });
    },
  };
}

export async function loadReferHandoffStore(): Promise<ReferHandoffStore | null> {
  const database = await getDb();
  return database ? createReferHandoffStore(database) : null;
}

export type ReferHandoffRouteDeps = {
  resolveIdentity(req: Request): Promise<GateIdentity | undefined>;
  enabled?: () => boolean;
  store?: () => Promise<ReferHandoffStore | null>;
  gate?: ReferrerSessionGateDeps;
};

export function registerReferHandoffRoutes(app: Express, deps: ReferHandoffRouteDeps): void {
  const enabled = deps.enabled ?? (() => REFER_HANDOFF_ENABLED);
  let gate: Promise<ReferrerSessionGateDeps> | undefined;
  const loadGate = () => gate ??= deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps();
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: REFER_HANDOFF_RATE_LIMIT_PER_MINUTE,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req: Request, res) => {
      res.set("Retry-After", "60");
      res.status(429).json({ code: "rate_limited", error: "Too many requests. Try again in a moment." });
    },
  });
  app.post("/api/referrer/handoff", limiter, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ code: "not_found", error: "Not found" });
    if (!isTrustedAuthPost(req)) return res.status(403).json({ code: "forbidden_origin", error: referHandoffErrorCopy("forbidden_origin") });
    const content = referHandoffRequestSchema.safeParse(req.body);
    if (!content.success) return res.status(400).json({ code: "invalid_input", error: referHandoffErrorCopy("invalid_input") });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ code: "sign_in_required", error: referHandoffErrorCopy("sign_in_required") });
      if (!await referrerSessionPasses(req, identity, await loadGate())) return res.status(403).json(workEmailCodeRequiredBody());
      const store = await (deps.store ?? loadReferHandoffStore)();
      if (!store) throw new Error("Hand-off store unavailable");
      const result = referHandoffResultSchema.parse(await store.handoff(identity.account.id, content.data));
      return res.status(result.replayed ? 200 : 201).json(result);
    } catch (error) {
      if (error instanceof ReferHandoffError) {
        const status = error.code === "not_available" || error.code === "colleague_not_found" ? 404 : 409;
        return res.status(status).json({ code: error.code, error: referHandoffErrorCopy(error.code) });
      }
      // Never forward driver SQL, the colleague's address, the note, identity or a resource URL.
      console.error("[ReferHandoff] unavailable", { reason: "operation_failed" });
      captureServerError(new Error("Referral hand-off unavailable"), { area: "refer_handoff", reason: "operation_failed" });
      res.locals.errorReported = true;
      return res.status(503).json({ code: "unavailable", error: referHandoffErrorCopy("unavailable") });
    }
  });
}
