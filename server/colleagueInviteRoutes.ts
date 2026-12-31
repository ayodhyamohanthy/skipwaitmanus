import { and, count, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import type { MySql2Database } from "drizzle-orm/mysql2";
import type { Express, Request } from "express";
import { canonicalPeople, jobs, referralRequests, userBlocks, users } from "../drizzle/schema";
import { COLLEAGUE_INVITE_ENABLED, COLLEAGUE_INVITE_PATH, colleagueInviteQuerySchema, colleagueInviteResponseSchema } from "../shared/colleagueInvite";
import { companyDomainSchema } from "../shared/companies";
import { workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import { SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { getDb, getVerifiedWorkEmailAccess } from "./db";
import { resolveListedCompanyDomainFamily } from "./companyDomainRouting";
import { defaultReferrerSessionGateDeps, referrerSessionPasses } from "./referrerSessionGate";
import type { GateIdentity, ReferrerSessionGateDeps } from "./referrerSessionGate";
import { captureServerError } from "./sentry";

export type ColleagueInviteRouteDeps = {
  resolveIdentity(req: Request): Promise<GateIdentity | undefined>;
  enabled?: () => boolean;
  getAccess?: typeof getVerifiedWorkEmailAccess;
  loadCount?: (userId: number, companyDomain: string) => Promise<number>;
  gate?: ReferrerSessionGateDeps;
};

const blockedByViewer = alias(userBlocks, "colleague_blocked_by_viewer");
const blockedViewer = alias(userBlocks, "colleague_blocked_viewer");

/** Called only after verified-company/session checks. Aggregate in SQL; no request details leave the database. */
export async function countColleagueWaitingRequests(userId: number, companyDomain: string, databaseOverride?: MySql2Database | null): Promise<number> {
  const database = databaseOverride === undefined ? await getDb() : databaseOverride;
  if (!database) throw new Error("Colleague invite database unavailable");
  const [viewer] = await database.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1);
  if (!viewer) throw new Error("Colleague invite account unavailable");
  // D-828 / REFER-colleague-invite-count-family (D-20000000000000000000000): a listed company's exact registered
  // domains count as one company, matching the inbox waiting-pool count and the admin corridor lists.
  const { domains } = await resolveListedCompanyDomainFamily(database, companyDomain);
  const [result] = await database.select({ waitingCount: count(referralRequests.id) }).from(referralRequests)
    .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .innerJoin(users, eq(users.id, referralRequests.jobSeekerId))
    .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
    .leftJoin(blockedByViewer, and(eq(blockedByViewer.blockerUserId, userId), eq(blockedByViewer.blockedUserId, users.id)))
    .leftJoin(blockedViewer, and(eq(blockedViewer.blockedUserId, userId), eq(blockedViewer.blockerUserId, users.id)))
    .where(and(
      inArray(jobs.company, [...domains]), eq(referralRequests.status, "pending"),
      eq(referralRequests.waitingForCoverage, true), isNull(referralRequests.referrerId),
      ne(users.id, userId), ne(users.role, "admin"), eq(users.suspended, false),
      or(isNull(canonicalPeople.id), eq(canonicalPeople.suspended, false)),
      or(isNull(users.email), ne(users.email, SANDBOX_SEEKER_EMAIL)),
      viewer.canonicalPersonId === null ? undefined : or(isNull(users.canonicalPersonId), ne(users.canonicalPersonId, viewer.canonicalPersonId)),
      isNull(blockedByViewer.id), isNull(blockedViewer.id),
    ));
  if (!result) throw new Error("Colleague invite count unavailable");
  return colleagueInviteResponseSchema.shape.waitingCount.parse(Number(result.waitingCount));
}

export function registerColleagueInviteRoutes(app: Express, deps: ColleagueInviteRouteDeps): void {
  const enabled = deps.enabled ?? (() => COLLEAGUE_INVITE_ENABLED);
  const getAccess = deps.getAccess ?? (async (userId: number) => {
    if (!await getDb()) throw new Error("Colleague invite database unavailable");
    return getVerifiedWorkEmailAccess(userId);
  });
  const loadCount = deps.loadCount ?? countColleagueWaitingRequests;
  let gate: Promise<ReferrerSessionGateDeps> | undefined;
  const loadGate = () => gate ??= deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps();
  app.get(COLLEAGUE_INVITE_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your work email to continue." });
      if (!colleagueInviteQuerySchema.safeParse(req.query).success) return res.status(400).json({ error: "Use your own company’s colleague invite." });
      const access = await getAccess(identity.account.id);
      if (!access) return res.status(403).json({ error: "Verify your work email to see your colleague invite." });
      // The same D-057/D-408 proof as other referrer reads, after the off switch and before any private count.
      if (!await referrerSessionPasses(req, identity, await loadGate())) return res.status(403).json(workEmailCodeRequiredBody());
      const companyDomain = companyDomainSchema.parse(access.workEmailDomain);
      const waitingCount = await loadCount(identity.account.id, companyDomain);
      return res.json(colleagueInviteResponseSchema.parse({ companyDomain, waitingCount }));
    } catch {
      // Fixed metadata only: driver failures can carry SQL, identities and tokens.
      console.error("[ColleagueInvite] load failed", { reason: "load_failed" });
      captureServerError(new Error("Colleague invite unavailable"), { area: "colleague_invite", reason: "load_failed" });
      res.locals.errorReported = true;
      return res.status(503).json({ error: "We could not load the colleague invite. Try again." });
    }
  });
}
