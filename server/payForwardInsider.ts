import { and, eq, isNotNull, isNull, or } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import type { Express, Request } from "express";
import { canonicalPeople, landedJourney, referralRequests, users } from "../drizzle/schema";
import {
  PAY_FORWARD_INSIDER_ENABLED, PAY_FORWARD_INSIDER_PATH,
  payForwardInsiderQuerySchema, payForwardInsiderResponseSchema,
} from "../shared/payForwardInsider";
import { captureServerError } from "./sentry";

/** Exact owner and current consent in one bounded read; no identity or business writes. */
export function payForwardInsiderQuery(database: Pick<MySql2Database, "select">, userId: number, requestId: number) {
  return database.select({ id: referralRequests.id }).from(referralRequests)
    .innerJoin(landedJourney, eq(landedJourney.referralRequestId, referralRequests.id))
    .innerJoin(users, eq(users.id, referralRequests.jobSeekerId))
    .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
    .where(and(
      eq(referralRequests.id, requestId), eq(referralRequests.jobSeekerId, userId),
      eq(landedJourney.seekerUserId, userId), eq(referralRequests.status, "closed"),
      isNotNull(referralRequests.referrerId), eq(landedJourney.referrerUserId, referralRequests.referrerId),
      eq(landedJourney.payForwardChoice, "yes"), eq(users.suspended, false),
      or(isNull(users.canonicalPersonId), and(
        isNotNull(canonicalPeople.id), eq(canonicalPeople.suspended, false), isNull(canonicalPeople.reviewReason),
      )),
    )).limit(1);
}

export async function loadPayForwardInsiderEligibility(userId: number, requestId: number, databaseOverride?: MySql2Database | null): Promise<boolean> {
  const database = databaseOverride === undefined ? await (await import("./db")).getDb() : databaseOverride;
  if (!database) throw new Error("Pay-forward database unavailable");
  return (await payForwardInsiderQuery(database, userId, requestId)).length > 0;
}

export interface PayForwardInsiderRouteDeps {
  resolveIdentity(req: Request): Promise<{ account: { id: number } } | undefined>;
  enabled?: () => boolean;
  loadEligibility?: (userId: number, requestId: number) => Promise<boolean>;
}

/** D-476: this read grants no work-email proof, enrollment, reminder or milestone sharing. */
export function registerPayForwardInsiderRoutes(app: Express, deps: PayForwardInsiderRouteDeps): void {
  const enabled = deps.enabled ?? (() => PAY_FORWARD_INSIDER_ENABLED);
  const load = deps.loadEligibility ?? loadPayForwardInsiderEligibility;
  app.get(PAY_FORWARD_INSIDER_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to continue" });
      const query = payForwardInsiderQuerySchema.safeParse(req.query);
      if (!query.success) return res.status(400).json({ error: "Choose your own completed referral request" });
      const eligible = await load(identity.account.id, query.data.requestId);
      return res.json(payForwardInsiderResponseSchema.parse({ eligible }));
    } catch {
      // Driver/identity errors may contain SQL or personal data: report a fixed failure only.
      captureServerError(new Error("Pay-forward eligibility unavailable"), { area: "pay_forward_insider", reason: "load_failed" });
      res.locals.errorReported = true;
      return res.status(503).json({ error: "We could not load this option. Try again." });
    }
  });
}
