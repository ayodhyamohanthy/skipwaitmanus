// OPEN-seeker-optin routes (D-425, D-471). Every path starts with the switch: while
// OPEN_TO_REFERRALS_ENABLED is false it answers 404 before identity, body or database work.
// No route accepts a seeker, actor or company identity from the body: the session owns consent.
import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { OPEN_TO_REFERRALS_ENABLED } from "../shared/openToReferrals";
import {
  openReferralOptionsQuerySchema, openReferralOptionsSchema, openReferralPreviewInputSchema,
  openReferralPreviewSchema, openReferralSeekerStateSchema,
} from "../shared/openReferralSeeker";
import { openReferralConsentInputSchema } from "../shared/openToReferrals";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { getDb } from "./db";
import {
  createOpenReferralStore, OpenReferralsError, type OpenReferralDatabase,
  type OpenReferralSeekerStore, type OpenReferralStoreOptions,
} from "./openToReferralsStore";
import { captureServerError } from "./sentry";

export const OPEN_REFERRALS_SEEKER_STATE_PATH = "/api/open-referrals/seeker/state";
export const OPEN_REFERRALS_SEEKER_OPTIONS_PATH = "/api/open-referrals/seeker/options";
export const OPEN_REFERRALS_SEEKER_PREVIEW_PATH = "/api/open-referrals/seeker/preview";
export const OPEN_REFERRALS_SEEKER_CONSENT_PATH = "/api/open-referrals/seeker/consent";

const PRIVATE = "private, no-store";
const DEFAULT_RATE_LIMIT = 120;
const DEFAULT_RATE_WINDOW_MS = 60_000;
const INVALID = { code: "invalid_request", error: "Check your choices and try again." } as const;

export type OpenReferralSeekerRouteDeps = {
  resolveIdentity(req: Request): Promise<{ account: { id: number } } | undefined>;
  /** Tests may inject a store; production builds one from the app database. */
  store?: OpenReferralSeekerStore;
  getStore?: () => Promise<OpenReferralSeekerStore | null>;
  enabled?: () => boolean;
  pilotCompanies?: () => readonly string[];
  now?: () => Date;
  rateLimit?: { limit: number; windowMs: number };
};

function storeErrorResponse(res: Response, error: OpenReferralsError): Response {
  if (error.code === "storage_unavailable") return unavailable(res);
  if (error.code === "identity_unavailable") return res.status(403).json({ code: error.code, error: error.message });
  if (error.code === "consent_conflict" || error.code === "selection_unavailable" || error.code === "own_employer") {
    return res.status(409).json({ code: error.code, error: error.message });
  }
  if (error.code === "company_unavailable") return res.status(404).json({ code: error.code, error: error.message });
  return unavailable(res);
}

function unavailable(res: Response): Response {
  console.error("[OpenReferrals] storage unavailable", { reason: "storage_unavailable" });
  captureServerError(new Error("Open referrals unavailable"), { area: "open_referrals_seeker", reason: "storage_unavailable" });
  res.locals.errorReported = true;
  return res.status(503).json({ code: "storage_unavailable", error: "Open to referrals is unavailable right now. Try again." });
}

/** The shared response shape for every unexpected failure: fixed metadata only, never driver text. */
function internalFailure(res: Response): Response {
  console.error("[OpenReferrals] unexpected failure", { reason: "request_failed" });
  captureServerError(new Error("Open referrals request failed"), { area: "open_referrals_seeker", reason: "request_failed" });
  res.locals.errorReported = true;
  return res.status(503).json({ code: "storage_unavailable", error: "Open to referrals is unavailable right now. Try again." });
}

export function registerOpenToReferralsSeekerRoutes(app: Express, deps: OpenReferralSeekerRouteDeps): void {
  const enabled = deps.enabled ?? (() => OPEN_TO_REFERRALS_ENABLED);
  const limit = deps.rateLimit ?? { limit: DEFAULT_RATE_LIMIT, windowMs: DEFAULT_RATE_WINDOW_MS };
  const tooMany = (_req: Request, res: Response) => {
    res.set("Retry-After", String(Math.max(1, Math.ceil(limit.windowMs / 1000))));
    res.status(429).json({ code: "rate_limited", error: "Too many requests. Wait a minute and try again." });
  };
  const limiter = rateLimit({ windowMs: limit.windowMs, limit: limit.limit, standardHeaders: "draft-7", legacyHeaders: false, handler: tooMany });
  const storeOptions: OpenReferralStoreOptions = {};
  if (deps.pilotCompanies) storeOptions.pilotCompanies = deps.pilotCompanies;
  if (deps.now) storeOptions.now = deps.now;
  const getStore = deps.getStore ?? (async () => {
    const database = await getDb();
    if (!database) return null;
    return createOpenReferralStore(database as unknown as OpenReferralDatabase, storeOptions);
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
  const resolveStore = async (res: Response): Promise<OpenReferralSeekerStore | null> => {
    const store = deps.store ?? await getStore();
    if (!store) { unavailable(res); return null; }
    return store;
  };

  app.get(OPEN_REFERRALS_SEEKER_STATE_PATH, limiter, async (req, res) => {
    res.set("Cache-Control", PRIVATE);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const userId = await authenticated(req, res);
      if (userId === null) return;
      const store = await resolveStore(res);
      if (!store) return;
      return res.json(openReferralSeekerStateSchema.parse(await store.state(userId)));
    } catch (error) {
      if (error instanceof OpenReferralsError) return storeErrorResponse(res, error);
      return internalFailure(res);
    }
  });

  app.get(OPEN_REFERRALS_SEEKER_OPTIONS_PATH, limiter, async (req, res) => {
    res.set("Cache-Control", PRIVATE);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const userId = await authenticated(req, res);
      if (userId === null) return;
      const parsed = openReferralOptionsQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json(INVALID);
      const store = await resolveStore(res);
      if (!store) return;
      return res.json(openReferralOptionsSchema.parse(await store.options({ userId, query: parsed.data })));
    } catch (error) {
      if (error instanceof OpenReferralsError) return storeErrorResponse(res, error);
      return internalFailure(res);
    }
  });

  app.post(OPEN_REFERRALS_SEEKER_PREVIEW_PATH, limiter, async (req, res) => {
    res.set("Cache-Control", PRIVATE);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      if (!isTrustedAuthPost(req)) return res.status(403).json({ code: "forbidden", error: "This request must come from SkipWait." });
      const userId = await authenticated(req, res);
      if (userId === null) return;
      const parsed = openReferralPreviewInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID);
      const store = await resolveStore(res);
      if (!store) return;
      return res.json(openReferralPreviewSchema.parse(await store.preview(userId, parsed.data)));
    } catch (error) {
      if (error instanceof OpenReferralsError) return storeErrorResponse(res, error);
      return internalFailure(res);
    }
  });

  app.post(OPEN_REFERRALS_SEEKER_CONSENT_PATH, limiter, async (req, res) => {
    res.set("Cache-Control", PRIVATE);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      if (!isTrustedAuthPost(req)) return res.status(403).json({ code: "forbidden", error: "This request must come from SkipWait." });
      const userId = await authenticated(req, res);
      if (userId === null) return;
      const parsed = openReferralConsentInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID);
      const store = await resolveStore(res);
      if (!store) return;
      return res.json(openReferralSeekerStateSchema.parse(await store.consent(userId, parsed.data)));
    } catch (error) {
      if (error instanceof OpenReferralsError) return storeErrorResponse(res, error);
      return internalFailure(res);
    }
  });
}
