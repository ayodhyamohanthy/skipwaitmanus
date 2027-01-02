// RSEARCH-api (D-460/D-475): HTTP surface for referrer candidate search behind REFERRER_SEARCH_ENABLED.
// Every route answers 404 before identity, parse or storage work while the switch is off.
// Referrer routes require a verified work-email employee plus the D-057/D-408 session gate.
// Seeker routes require a signed-in session (or a D-141 agent grant on the agent routes) and
// never reveal the interested referrer's identity. Shapes come only from the shared contracts.
import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import {
  referrerSearchDecisionInputSchema, referrerSearchFiltersSchema, referrerSearchJobSchema,
  referrerSearchSendInputSchema, referrerSearchVisibilityInputSchema, referrerSearchWithdrawInputSchema,
  REFERRER_SEARCH_LIMITS, REFERRER_SEARCH_ENABLED, REFERRER_SEARCH_POLICY_VERSION,
  type ReferrerSearchFilters,
} from "../shared/referrerSearch";
import { gateUnavailableBody, workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import { AGENT_ERROR } from "../shared/seekerAgents";
import { AGENT_BEARER_RE } from "./agentGrantAuth";
import { ENV } from "./_core/env";
import { getDb, getVerifiedWorkEmailAccess } from "./db";
import {
  defaultReferrerSessionGateDeps, referrerSessionVerdict, type GateIdentity, type ReferrerSessionGateDeps,
} from "./referrerSessionGate";
import {
  createDrizzleReferrerSearchStore, decideSeekerReferrerSearchInterest, disableReferrerSearchWeeklyNote,
  getReferrerSearchVisibility, listReferrerSearchSentInterests, listSeekerReferrerSearchInterests,
  quoteSeekerReferrerSearchInterest, referrerSearchAggregate, runReferrerSearchWeeklyNote, searchReferrerCandidates,
  sendReferrerSearchInterest, setReferrerSearchVisibility, withdrawReferrerSearchInterest, expireDueReferrerSearchInterests,
  type ReferrerSearchServiceOptions,
} from "./referrerSearch";
import { captureServerError } from "./sentry";

export const REFERRER_SEARCH_PATHS = {
  referrerSearch: "/api/referrer-search/candidates",
  referrerAggregate: "/api/referrer-search/aggregate",
  referrerInterests: "/api/referrer-search/interests",
  referrerInterestWithdraw: "/api/referrer-search/interests/:interestRef/withdraw",
  seekerVisibility: "/api/referrer-search/visibility",
  seekerInterests: "/api/referrer-search/interests/mine",
  seekerInterestQuote: "/api/referrer-search/interests/:interestRef/quote",
  seekerInterestDecision: "/api/referrer-search/interests/:interestRef/decision",
  weeklyNoteOff: "/api/referrer-search/weekly-note/off",
} as const;

export type ReferrerSearchAgentAuth =
  | { ok: true; userId: number; grant: { grantId: number; canDraft: boolean; canSend: boolean } }
  | { ok: false; status: number; error: string };

export type ReferrerSearchRouteDeps = {
  resolveIdentity: (req: Request) => Promise<GateIdentity | undefined>;
  /** Optional D-141 agent-grant bearer resolution for the seeker's agent paths (D-443). */
  resolveAgentBearer?: (req: Request) => Promise<ReferrerSearchAgentAuth | undefined>;
  enabled?: () => boolean;
  getAccess?: (userId: number) => Promise<{ workEmailDomain: string } | undefined>;
  gate?: ReferrerSessionGateDeps | (() => Promise<ReferrerSessionGateDeps>);
  now?: () => Date;
  cursorSecret?: string;
  tokenSecret?: string;
  serviceOptions?: Partial<ReferrerSearchServiceOptions>;
  recordActivity?: (entry: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined> }) => unknown;
  runWeeklyNote?: () => Promise<{ processed: number; failed: number }>;
};

const SIGN_IN_REQUIRED = "Sign in with your work email to continue.";
const VERIFY_REQUIRED = "Verify your work email to see candidates.";
// Two different refusals used to answer with this one body: a viewer whose work email is not verified
// (authorizeReferrer's access check) and a viewer the candidate-search gate refused (suspended account or
// alias, unlinked canonical person, profile that is not a verified referrer, unlisted company, sandbox or
// operator). A trace could not tell them apart, so each carries its own code now. Same status, same copy,
// nothing loosened.
const WORK_EMAIL_UNVERIFIED = "work_email_unverified";
const VIEWER_NOT_ELIGIBLE = "viewer_not_eligible";
const UNAVAILABLE = "Referrer candidate search is unavailable right now. Try again.";
const INVALID_CURSOR = "This list changed. Refresh it to see candidates.";
const NOT_FOUND = { error: "Not found" };

const queryList = (value: unknown): string[] | undefined => {
  if (typeof value === "string") return value.split(",").map(item => item.trim()).filter(Boolean);
  if (Array.isArray(value)) return value.flatMap(queryList).filter((item): item is string => Boolean(item));
  return undefined;
};

const queryNumber = (value: unknown): number | undefined => {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
};

/** Builds the strict filter contract from query parameters; unknown or malformed input returns null. */
const ALLOWED_QUERY_KEYS = new Set(["role", "jobFunction", "levelBand", "minYearsExperience", "maxYearsExperience", "skills", "locationKind", "locationLabel", "maxNoticePeriodDays", "cursor", "limit"]);

export function parseReferrerSearchQuery(query: Request["query"]): { filters: ReferrerSearchFilters; cursor: string | null; limit: number } | null {
  if (Object.keys(query).some(key => !ALLOWED_QUERY_KEYS.has(key))) return null;
  const candidate: Record<string, unknown> = {};
  if (typeof query.role === "string" && query.role.trim()) candidate.role = query.role;
  if (typeof query.jobFunction === "string" && query.jobFunction.trim()) candidate.jobFunction = query.jobFunction;
  if (typeof query.levelBand === "string" && query.levelBand.trim()) candidate.levelBand = query.levelBand;
  const minYears = queryNumber(query.minYearsExperience);
  if (minYears !== undefined) candidate.minYearsExperience = minYears;
  const maxYears = queryNumber(query.maxYearsExperience);
  if (maxYears !== undefined) candidate.maxYearsExperience = maxYears;
  const skills = queryList(query.skills);
  if (skills?.length) candidate.skills = skills;
  if (query.locationKind === "remote") candidate.location = { kind: "remote" };
  else if (query.locationKind === "place" && typeof query.locationLabel === "string" && query.locationLabel.trim()) {
    candidate.location = { kind: "place", label: query.locationLabel };
  } else if (query.locationKind !== undefined) return null;
  const maxNotice = queryNumber(query.maxNoticePeriodDays);
  if (maxNotice !== undefined) candidate.maxNoticePeriodDays = maxNotice;
  const filters = referrerSearchFiltersSchema.safeParse(candidate);
  if (!filters.success) return null;
  const cursor = typeof query.cursor === "string" && query.cursor ? query.cursor : null;
  const rawLimit = queryNumber(query.limit);
  const limit = rawLimit === undefined ? REFERRER_SEARCH_LIMITS.pageSize : rawLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > REFERRER_SEARCH_LIMITS.pageSize) return null;
  const queryCheck = referrerSearchQuerySchemaSafeParse({ cursor, limit });
  if (!queryCheck || (cursor !== null && !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(cursor))) return null;
  return { filters: filters.data, cursor, limit };
}

function referrerSearchQuerySchemaSafeParse(value: { cursor: string | null; limit: number }): boolean {
  if (value.cursor !== null && !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value.cursor)) return false;
  return Number.isInteger(value.limit) && value.limit >= 1 && value.limit <= REFERRER_SEARCH_LIMITS.pageSize;
}

function parseFiltersQuery(query: Request["query"]): ReferrerSearchFilters | null {
  const parsed = parseReferrerSearchQuery({ ...query, limit: "50", cursor: undefined });
  return parsed ? parsed.filters : null;
}

const weeklyOffQuerySchema = z.strictObject({ token: z.string().min(10).max(4096).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/) });

export function registerReferrerSearchRoutes(app: Express, deps: ReferrerSearchRouteDeps): void {
  const enabled = deps.enabled ?? (() => REFERRER_SEARCH_ENABLED);
  const nowFn = deps.now ?? (() => new Date());
  const getAccess = deps.getAccess ?? (async (userId: number) => {
    if (!await getDb()) throw new Error("Referrer search database unavailable");
    return getVerifiedWorkEmailAccess(userId);
  });
  let gate: Promise<ReferrerSessionGateDeps> | undefined;
  const loadGate = (): Promise<ReferrerSessionGateDeps> => gate ??= (
    typeof deps.gate === "function" ? deps.gate() : deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps());

  // Lazily created service options; the store resolves the database per transaction.
  let serviceCache: ReferrerSearchServiceOptions | undefined;
  const serviceOptions = (): ReferrerSearchServiceOptions => {
    if (serviceCache) return serviceCache;
    const store = createDrizzleReferrerSearchStore(getDb);
    serviceCache = {
      store, cursorSecret: deps.cursorSecret ?? ENV.cookieSecret, now: () => nowFn(),
      enabled, ...deps.serviceOptions,
    };
    return serviceCache;
  };

  const record = (entry: Parameters<NonNullable<ReferrerSearchRouteDeps["recordActivity"]>>[0]) => {
    try { void Promise.resolve(deps.recordActivity?.(entry)).catch(() => undefined); } catch { /* auditing never breaks responses */ }
  };
  const reportUnavailable = (res: Response) => {
    console.error("[ReferrerSearch] request failed", { reason: "request_failed" });
    captureServerError(new Error("Referrer candidate search unavailable"), { area: "referrer_search", reason: "request_failed" });
    res.locals.errorReported = true;
  };

  /** Off switch first, before any body parser, identity or storage work. */
  const offSwitch: RequestHandler = (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) { res.status(404).json(NOT_FOUND); return; }
    next();
  };

  async function authorizeReferrer(req: Request, res: Response): Promise<GateIdentity | null> {
    const identity = await deps.resolveIdentity(req);
    if (!identity) { res.status(401).json({ error: SIGN_IN_REQUIRED }); return null; }
    const access = await getAccess(identity.account.id);
    // The refusal this line answers is "your work email is not verified"; the gate verdict below is a
    // different refusal and keeps workEmailCodeRequiredBody(). Same status, same copy, own code.
    if (!access) { res.status(403).json({ error: VERIFY_REQUIRED, code: WORK_EMAIL_UNVERIFIED }); return null; }
    const verdict = await referrerSessionVerdict(req, identity, await loadGate());
    // An unreadable session guard is retryable, not a work-email refusal: the person's code is confirmed.
    if (verdict === "unavailable") { reportUnavailable(res); res.status(503).json(gateUnavailableBody()); return null; }
    if (verdict !== "pass") {
      res.status(403).json(workEmailCodeRequiredBody());
      return null;
    }
    return identity;
  }

  /** Seeker session or a D-141 agent grant (same grant, same quote and spend path; D-443). */
  async function authorizeSeeker(req: Request, res: Response): Promise<{ userId: number; via: "session" | "agent"; canSend: boolean } | null> {
    const agent = deps.resolveAgentBearer ? await deps.resolveAgentBearer(req).catch(() => undefined) : undefined;
    if (agent) {
      if (!agent.ok) { res.status(agent.status).json({ error: agent.error }); return null; }
      return { userId: agent.userId, via: "agent", canSend: agent.grant.canSend };
    }
    const identity = await deps.resolveIdentity(req);
    if (!identity) { res.status(401).json({ error: "Sign in to continue" }); return null; }
    return { userId: identity.account.id, via: "session", canSend: true };
  }

  app.get(REFERRER_SEARCH_PATHS.referrerSearch, offSwitch, async (req, res) => {
    try {
      const identity = await authorizeReferrer(req, res);
      if (!identity) return;
      const parsed = parseReferrerSearchQuery(req.query);
      if (!parsed) return res.status(400).json({ error: "Use the job filters and page link from this page." });
      const result = await searchReferrerCandidates(serviceOptions(), { userId: identity.account.id }, parsed);
      if (result.state === "unavailable") { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
      if (result.state === "denied") return res.status(403).json({ error: VERIFY_REQUIRED, code: VIEWER_NOT_ELIGIBLE });
      if (result.state === "invalid_cursor") return res.status(400).json({ error: INVALID_CURSOR });
      record({ actorUserId: identity.account.id, action: "referrer_search.candidates_listed", outcome: "success", resourceType: "referrer_search", metadata: { cards: result.response.cards.length, aggregate: result.aggregate.state } });
      return res.json({ ...result.response, aggregate: result.aggregate });
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  app.get(REFERRER_SEARCH_PATHS.referrerAggregate, offSwitch, async (req, res) => {
    try {
      const identity = await authorizeReferrer(req, res);
      if (!identity) return;
      const result = await referrerSearchAggregate(serviceOptions(), { userId: identity.account.id });
      if (result.state === "unavailable") { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
      if (result.state === "denied") return res.status(403).json({ error: VERIFY_REQUIRED, code: VIEWER_NOT_ELIGIBLE });
      return res.json({ aggregate: result.aggregate });
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  app.post(REFERRER_SEARCH_PATHS.referrerInterests, offSwitch, express.json({ limit: "32kb" }), async (req, res) => {
    try {
      const identity = await authorizeReferrer(req, res);
      if (!identity) return;
      const parsed = referrerSearchSendInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Choose one job and add a short note." });
      const result = await sendReferrerSearchInterest(serviceOptions(), { userId: identity.account.id }, parsed.data);
      switch (result.state) {
        case "created":
          record({ actorUserId: identity.account.id, action: "referrer_search.interest_created", outcome: "success", resourceType: "referrer_search_interest", resourceId: result.response.interestRef });
          return res.status(201).json(result.response);
        case "replayed": return res.status(200).json(result.response);
        case "conflict": return res.status(409).json({ error: "This action conflicts with an earlier one. Refresh and try again." });
        case "denied": return res.status(409).json({ error: "This card is no longer available. Refresh the list." });
        case "quota_exhausted": return res.status(429).json({ error: `You reached today's limit of ${REFERRER_SEARCH_LIMITS.interestsPerDay} interests. Try again tomorrow.` });
        case "pair_exists": return res.status(409).json({ error: "You already have a live interest with this candidate." });
        case "declined_recently": return res.status(409).json({ error: "This candidate declined your interest before. Try someone else." });
        case "job_unavailable": return res.status(409).json({ error: "That job is not open at your company. Pick another role." });
        case "unavailable": reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE });
      }
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  app.get(REFERRER_SEARCH_PATHS.referrerInterests, offSwitch, async (req, res) => {
    try {
      const identity = await authorizeReferrer(req, res);
      if (!identity) return;
      const result = await listReferrerSearchSentInterests(serviceOptions(), { userId: identity.account.id });
      if (result.state === "unavailable") { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
      if (result.state === "denied") return res.status(403).json({ error: VERIFY_REQUIRED, code: VIEWER_NOT_ELIGIBLE });
      return res.json({ interests: result.interests });
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  app.post(REFERRER_SEARCH_PATHS.referrerInterestWithdraw, offSwitch, express.json({ limit: "16kb" }), async (req, res) => {
    try {
      const identity = await authorizeReferrer(req, res);
      if (!identity) return;
      const parsed = referrerSearchWithdrawInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "This withdrawal link is invalid. Refresh and try again." });
      const interestRef = z.uuid().safeParse(req.params.interestRef);
      if (!interestRef.success) return res.status(404).json({ error: "This interest was not found." });
      const result = await withdrawReferrerSearchInterest(serviceOptions(), { userId: identity.account.id }, interestRef.data, parsed.data.idempotencyKey);
      switch (result.state) {
        case "withdrawn": return res.status(200).json(result.response);
        case "replayed": return res.status(200).json(result.response);
        case "conflict": return res.status(409).json({ error: "This interest cannot be withdrawn now." });
        case "denied": return res.status(403).json({ error: VERIFY_REQUIRED, code: VIEWER_NOT_ELIGIBLE });
        case "not_found": return res.status(404).json({ error: "This interest was not found." });
        case "unavailable": reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE });
      }
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  // ---- Seeker surfaces (session or agent grant) ----

  app.get(REFERRER_SEARCH_PATHS.seekerVisibility, offSwitch, async (req, res) => {
    try {
      const actor = await authorizeSeeker(req, res);
      if (!actor) return;
      const result = await getReferrerSearchVisibility(serviceOptions(), actor.userId);
      if (result.state === "unavailable") { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
      return res.json({ visibility: result.view, policyVersion: REFERRER_SEARCH_POLICY_VERSION });
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  app.put(REFERRER_SEARCH_PATHS.seekerVisibility, offSwitch, express.json({ limit: "32kb" }), async (req, res) => {
    try {
      const actor = await authorizeSeeker(req, res);
      if (!actor) return;
      if (actor.via === "agent") return res.status(403).json({ error: "An agent cannot change who can find you. Change this in your own settings." });
      const parsed = referrerSearchVisibilityInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check what is shown and try again." });
      const result = await setReferrerSearchVisibility(serviceOptions(), actor.userId, parsed.data);
      switch (result.state) {
        case "updated":
          record({ actorUserId: actor.userId, action: parsed.data.consent ? "referrer_search.visibility_enabled" : "referrer_search.visibility_disabled", outcome: "success", resourceType: "referrer_search_consent" });
          return res.status(200).json(result.response);
        case "replayed": return res.status(200).json(result.response);
        case "conflict": return res.status(409).json({ error: "This action conflicts with an earlier one. Refresh and try again." });
        case "invalid": return res.status(400).json({ error: result.error });
        case "unavailable": reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE });
      }
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  app.get(REFERRER_SEARCH_PATHS.seekerInterests, offSwitch, async (req, res) => {
    try {
      const actor = await authorizeSeeker(req, res);
      if (!actor) return;
      const result = await listSeekerReferrerSearchInterests(serviceOptions(), actor.userId);
      if (result.state === "unavailable") { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
      return res.json({ interests: result.interests });
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  app.get(REFERRER_SEARCH_PATHS.seekerInterestQuote, offSwitch, async (req, res) => {
    try {
      const actor = await authorizeSeeker(req, res);
      if (!actor) return;
      const interestRef = z.uuid().safeParse(req.params.interestRef);
      if (!interestRef.success) return res.status(404).json({ error: "This interest was not found." });
      const result = await quoteSeekerReferrerSearchInterest(serviceOptions(), actor.userId, interestRef.data);
      if (result.state === "unavailable") { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
      if (result.state === "not_found") return res.status(404).json({ error: "This interest was not found." });
      if (result.state === "conflict") return res.status(409).json({ error: "This interest is no longer open." });
      return res.json({ quote: result.quote });
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  app.post(REFERRER_SEARCH_PATHS.seekerInterestDecision, offSwitch, express.json({ limit: "32kb" }), async (req, res) => {
    try {
      const actor = await authorizeSeeker(req, res);
      if (!actor) return;
      // Answering an interest creates a referral request and spends the seeker's referral; an agent bearer
      // (grant or legacy personal token) needs the `send` scope before body parsing or store work.
      if (actor.via === "agent" && !actor.canSend) return res.status(403).json({ error: AGENT_ERROR.interestScope });
      const interestRef = z.uuid().safeParse(req.params.interestRef);
      if (!interestRef.success) return res.status(404).json({ error: "This interest was not found." });
      const parsed = referrerSearchDecisionInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Review the interest and try again." });
      const result = await decideSeekerReferrerSearchInterest(serviceOptions(), actor.userId, interestRef.data, parsed.data);
      if (result.state === "declined") {
        record({ actorUserId: actor.userId, action: "referrer_search.interest_declined", outcome: "success", resourceType: "referrer_search_interest", resourceId: interestRef.data });
        return res.status(result.replayed ? 200 : 200).json({ declined: true });
      }
      switch (result.state) {
        case "accepted":
          record({ actorUserId: actor.userId, action: "referrer_search.interest_accepted", outcome: "success", resourceType: "referrer_search_interest", resourceId: interestRef.data, metadata: { requestId: result.requestId, replayed: result.replayed, via: actor.via } });
          return res.status(result.replayed ? 200 : 201).json({ requestId: result.requestId });
        case "conflict": {
          const reason = "reason" in result ? result.reason : undefined;
          const currentCost = "currentCost" in result ? result.currentCost : undefined;
          if (reason === "price_changed") return res.status(409).json({ error: "The referral cost changed. Nothing was sent or charged. Review the current cost and try again.", code: "ask_price_changed", ...(currentCost ? { currentCost } : {}) });
          if (reason === "expired") return res.status(409).json({ error: "This interest has expired." });
          if (reason === "referrer_unavailable") return res.status(409).json({ error: "This employee can no longer be reached for referrals." });
          if (reason === "idempotency") return res.status(409).json({ error: "This action conflicts with an earlier one. Refresh and try again." });
          return res.status(409).json({ error: "This interest was already answered." });
        }
        case "not_found": return res.status(404).json({ error: "This interest was not found." });
        case "refused": return res.status(result.status).json({ error: result.error });
        case "unavailable": reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE });
      }
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });

  // One-click off from the weekly note email (signed, expiring, no sign-in needed).
  app.get(REFERRER_SEARCH_PATHS.weeklyNoteOff, offSwitch, async (req, res) => {
    try {
      const parsed = weeklyOffQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ error: "This link is no longer valid." });
      const result = await disableReferrerSearchWeeklyNote(
        { ...serviceOptions(), tokenSecret: deps.tokenSecret } as ReferrerSearchServiceOptions, parsed.data.token, deps.tokenSecret,
      );
      if (result.state === "unavailable") { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
      if (result.state === "invalid") return res.status(400).json({ error: "This link is no longer valid." });
      return res.json({ weeklyNote: "off" });
    } catch { reportUnavailable(res); return res.status(503).json({ error: UNAVAILABLE }); }
  });
}

// Exports for the scheduled job and tests.
export const REFERRER_SEARCH_JOB_NAME = "referrer-search-weekly-note";
export const REFERRER_SEARCH_EXPIRY_JOB_NAME = "referrer-search-expiry";

/** Lazy production options for the scheduled jobs (the store connects per transaction; inert while off). */
export function defaultReferrerSearchJobOptions(): ReferrerSearchServiceOptions {
  return { store: createDrizzleReferrerSearchStore(getDb), cursorSecret: ENV.cookieSecret, enabled: () => REFERRER_SEARCH_ENABLED };
}

export function createReferrerSearchWeeklyNoteJob(options?: ReferrerSearchServiceOptions) {
  return async (): Promise<{ processed: number; failed: number }> => runReferrerSearchWeeklyNote(options ?? defaultReferrerSearchJobOptions());
}

export function createReferrerSearchExpiryJob(options?: ReferrerSearchServiceOptions) {
  return async (): Promise<{ processed: number; failed: number }> => {
    try { return { processed: await expireDueReferrerSearchInterests(options ?? defaultReferrerSearchJobOptions()), failed: 0 }; }
    catch (error) { captureServerError(error, { area: "referrer_search_expiry" }); return { processed: 0, failed: 1 }; }
  };
}

// Re-learn agent bearer shape here so malformed headers are rejected before any store read.
export function isAgentBearerHeader(req: Request): boolean {
  const header = req.header("authorization") ?? "";
  const match = /^Bearer (\S+)$/.exec(header);
  return Boolean(match && AGENT_BEARER_RE.test(match[1] ?? ""));
}

// Re-exported for tests that construct query shapes without the route module.
export { parseFiltersQuery, referrerSearchJobSchema };
