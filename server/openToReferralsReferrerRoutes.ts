// OPEN-referrer-cards (D-425, D-471, D-531): the three referrer routes behind
// OPEN_TO_REFERRALS_ENABLED. Every route answers 404 before identity, schema or storage work while
// the switch is off (and while the pilot list is empty only listed companies are considered, per
// D-497). The verified work-email access check and the D-057/D-408 session gate run before any
// card, role or interest data is read. Shapes come only from the shared contracts; failures are
// fixed plain bodies with scrubbed server errors, never provider or SQL text.
import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import {
  OPEN_REFERRAL_CARDS_PATH, OPEN_REFERRAL_INTEREST_PATH, OPEN_REFERRAL_ROLES_PATH,
  openReferralCardsQuerySchema, openReferralRolesQuerySchema,
} from "../shared/openReferralReferrer";
import { OPEN_REFERRAL_LIMITS, OPEN_TO_REFERRALS_ENABLED, openReferralInterestInputSchema } from "../shared/openToReferrals";
import { workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import { ENV } from "./_core/env";
import { getDb, getVerifiedWorkEmailAccess } from "./db";
import {
  defaultReferrerSessionGateDeps, referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps,
} from "./referrerSessionGate";
import { createOpenToReferralsReferrerService, type OpenReferralReferrerService } from "./openToReferralsReferrerService";
import { createDrizzleOpenReferralReferrerStore } from "./openToReferralsReferrerStore";
import { captureServerError } from "./sentry";

export type OpenReferralReferrerRouteDeps = {
  resolveIdentity: (req: Request) => Promise<GateIdentity | undefined>;
  enabled?: () => boolean;
  getAccess?: (userId: number) => Promise<{ workEmailDomain: string } | undefined>;
  service?: OpenReferralReferrerService;
  gate?: ReferrerSessionGateDeps | (() => Promise<ReferrerSessionGateDeps>);
  now?: () => Date;
  cursorSecret?: string;
  /** Test overrides only; production uses 60 requests a minute per route. */
  rateWindowMs?: number;
  rateLimitMax?: number;
};

const SIGN_IN_REQUIRED = "Sign in with your work email to continue.";
const VERIFY_REQUIRED = "Verify your work email to see open referrals.";
const UNAVAILABLE = "We could not load open referrals. Try again.";
const INVALID_CURSOR = "This list changed. Refresh it to see candidates.";
const CARD_UNAVAILABLE = "This card is no longer available. Refresh the list.";

function reportUnavailable(res: Response): void {
  // Fixed metadata only: driver failures can carry SQL, identities and tokens.
  console.error("[OpenReferralsReferrer] request failed", { reason: "request_failed" });
  captureServerError(new Error("Open referrals referrer service unavailable"), { area: "open_referrals_referrer", reason: "request_failed" });
  res.locals.errorReported = true;
}

export function registerOpenToReferralsReferrerRoutes(app: Express, deps: OpenReferralReferrerRouteDeps): void {
  const enabled = deps.enabled ?? (() => OPEN_TO_REFERRALS_ENABLED);
  const getAccess = deps.getAccess ?? (async (userId: number) => {
    if (!await getDb()) throw new Error("Open referrals database unavailable");
    return getVerifiedWorkEmailAccess(userId);
  });
  let gate: Promise<ReferrerSessionGateDeps> | undefined;
  const loadGate = (): Promise<ReferrerSessionGateDeps> => gate ??= (
    typeof deps.gate === "function" ? deps.gate() : deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps());
  let created: OpenReferralReferrerService | undefined;
  const service = (): OpenReferralReferrerService => created ??= deps.service ?? createOpenToReferralsReferrerService({
    store: createDrizzleOpenReferralReferrerStore(),
    cursorSecret: deps.cursorSecret ?? ENV.cookieSecret,
    ...(deps.now ? { now: deps.now } : {}),
  });

  /** Off switch first, before any body parser, identity or storage work. */
  const offSwitch: RequestHandler = (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) { res.status(404).json({ error: "Not found" }); return; }
    next();
  };

  const windowMs = deps.rateWindowMs ?? 60_000;
  const tooMany = (_req: Request, res: Response) => {
    res.set("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000))));
    res.status(429).json({ error: "Too many requests. Wait a minute and try again." });
  };
  /** One per-client 60/minute budget for each route, spent before identity or storage work. */
  const limitOptions = { windowMs, limit: deps.rateLimitMax ?? 60, standardHeaders: "draft-7" as const, legacyHeaders: false, handler: tooMany };
  const cardsRateLimit = rateLimit(limitOptions);
  const rolesRateLimit = rateLimit(limitOptions);
  const interestRateLimit = rateLimit(limitOptions);

  /** Identity, verified access and the referrer session gate, in that order. Null means the response is sent. */
  async function authorize(req: Request, res: Response): Promise<GateIdentity | null> {
    const identity = await deps.resolveIdentity(req);
    if (!identity) { res.status(401).json({ error: SIGN_IN_REQUIRED }); return null; }
    const access = await getAccess(identity.account.id);
    if (!access) { res.status(403).json({ error: VERIFY_REQUIRED }); return null; }
    if (!await referrerSessionPasses(req, identity, await loadGate())) {
      res.status(403).json(workEmailCodeRequiredBody());
      return null;
    }
    return identity;
  }

  app.get(OPEN_REFERRAL_CARDS_PATH, offSwitch, cardsRateLimit, async (req, res) => {
    try {
      const identity = await authorize(req, res);
      if (!identity) return;
      const parsed = openReferralCardsQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ error: "Use the card list link from this page." });
      const result = await service().cards({ userId: identity.account.id, sessionPassed: true }, parsed.data);
      if (result.state === "denied") return res.status(403).json({ error: VERIFY_REQUIRED });
      if (result.state === "invalid_cursor") return res.status(400).json({ error: INVALID_CURSOR });
      return res.json(result.response);
    } catch {
      reportUnavailable(res);
      return res.status(503).json({ error: UNAVAILABLE });
    }
  });

  app.get(OPEN_REFERRAL_ROLES_PATH, offSwitch, rolesRateLimit, async (req, res) => {
    try {
      const identity = await authorize(req, res);
      if (!identity) return;
      const parsed = openReferralRolesQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ error: "Search open roles with a shorter term." });
      const result = await service().roles({ userId: identity.account.id, sessionPassed: true }, parsed.data);
      if (result.state === "denied") return res.status(403).json({ error: VERIFY_REQUIRED });
      return res.json(result.response);
    } catch {
      reportUnavailable(res);
      return res.status(503).json({ error: UNAVAILABLE });
    }
  });

  app.post(OPEN_REFERRAL_INTEREST_PATH, offSwitch, interestRateLimit, express.json(), async (req, res) => {
    try {
      const identity = await authorize(req, res);
      if (!identity) return;
      const parsed = openReferralInterestInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Choose one open role and try again." });
      const result = await service().createInterest({ userId: identity.account.id, sessionPassed: true }, parsed.data);
      switch (result.state) {
        case "created": return res.status(201).json(result.receipt);
        case "replayed": return res.status(200).json(result.receipt);
        case "denied": return res.status(409).json({ error: CARD_UNAVAILABLE });
        case "idempotency_conflict": return res.status(409).json({ error: "This action conflicts with an earlier one. Refresh and try again." });
        case "quota_exhausted": return res.status(429).json({
          error: `You reached this week's limit of ${OPEN_REFERRAL_LIMITS.interestsPerWeek} interests. Try again next week.`,
        });
        case "pair_exists": return res.status(409).json({ error: "You already have an open interest with this candidate." });
        case "role_unavailable": return res.status(409).json({ error: "This role is no longer open at your company. Pick another role." });
      }
    } catch {
      reportUnavailable(res);
      return res.status(503).json({ error: UNAVAILABLE });
    }
  });
}
