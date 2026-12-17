// ALERTS-backend (D-060, D-455, D-475): the saved job search CRUD envelope pinned in
// shared/seekerJobAlerts.ts and the unauthenticated RFC 8058 one-click unsubscribe.
// Every route answers 404 before body parsing, identity or storage work while
// ALERTS_DIGEST_ENABLED is false. The bearer unsubscribe token authorizes only an
// idempotent opt-out, never login or another account action.
import type { Express, Request, RequestHandler, Response } from "express";
import {
  ALERTS_DIGEST_ENABLED, SEEKER_ALERT_UNSUBSCRIBE_PATH, SEEKER_JOB_ALERTS_PATH,
  savedJobAlertDeleteResponseSchema, savedJobAlertInputSchema, savedJobAlertListResponseSchema,
  savedJobAlertPauseInputSchema, savedJobAlertResponseSchema,
  verifySeekerAlertUnsubscribeToken,
} from "../shared/seekerJobAlerts";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import { captureServerError } from "./sentry";
import {
  getSeekerJobAlertsStore, SeekerJobAlertsStoreError, type SeekerJobAlertsStore,
} from "./seekerJobAlertsStore";

const SEARCH_ID_PATH = new RegExp(`^${SEEKER_JOB_ALERTS_PATH.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[^/]+/?$`);
const JOB_ALERTS_ROUTE = new RegExp(`^${SEEKER_JOB_ALERTS_PATH.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:/[^/]+)?/?$`);
const UNSUBSCRIBE_ROUTE = new RegExp(`^${SEEKER_ALERT_UNSUBSCRIBE_PATH.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/?$`);

const OFFLINE_ERROR = "Saved job alerts are not available.";
const DELETE_PATH_SUFFIX = "/:id";
export const UNSUBSCRIBE_RATE_LIMIT_PER_MINUTE = 60;
export const UNSUBSCRIBE_RATE_LIMIT_MAX_ENTRIES = 5_000;

export type SeekerJobAlertsRateLimiter = {
  check(ip: string): { allowed: boolean; retryAfterSeconds?: number };
};

/** Bounded transient per-IP rail for the unauthenticated unsubscribe route: 60/minute, 5,000 clients, no stored IP. */
export function createSeekerJobAlertsRateLimiter(options: {
  limit?: number; windowMs?: number; maxEntries?: number; now?: () => number;
} = {}): SeekerJobAlertsRateLimiter {
  const limit = options.limit ?? UNSUBSCRIBE_RATE_LIMIT_PER_MINUTE;
  const windowMs = options.windowMs ?? 60_000;
  const maxEntries = options.maxEntries ?? UNSUBSCRIBE_RATE_LIMIT_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  const hits = new Map<string, { start: number; count: number }>();
  let calls = 0;
  return {
    check(ip) {
      const at = now();
      if (++calls % 100 === 0 || hits.size >= maxEntries) {
        hits.forEach((hit, key) => { if (at - hit.start >= windowMs) hits.delete(key); });
        while (hits.size > maxEntries) {
          const oldest = hits.keys().next().value;
          if (oldest === undefined) break;
          hits.delete(oldest);
        }
      }
      const key = ip.trim() || "unidentified";
      const hit = hits.get(key);
      if (hit && at - hit.start < windowMs && hit.count >= limit) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((hit.start + windowMs - at) / 1_000)) };
      }
      if (!hit && hits.size >= maxEntries) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1_000)) };
      }
      hits.set(key, !hit || at - hit.start >= windowMs ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });
      return { allowed: true };
    },
  };
}

function ipOf(req: Request): string {
  return req.ip || req.socket?.remoteAddress || "unidentified";
}

function privateNoStore(res: Response): void {
  res.set("Cache-Control", "private, no-store");
}

/** Token-bearing responses never leak the token through Referer, caches or crawlers, including on errors. */
function tokenHeaders(res: Response): void {
  res.set({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
  });
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function unsubscribePage(title: string, heading: string, body: string): string {
  const origin = configuredPublicOrigin() ?? "https://skipwait.me";
  const alertsUrl = new URL("/alerts", origin).href;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title></head><body style="margin:0;padding:24px;font-family:Arial,'Helvetica Neue',sans-serif;color:#0a0a0a;background:#ffffff"><main style="max-width:560px;margin:0 auto"><h1 style="font-size:24px;line-height:1.25">${escapeHtml(heading)}</h1><p style="font-size:16px;line-height:1.5;color:#3f3f46">${escapeHtml(body)}</p><p style="font-size:16px;line-height:1.5"><a href="${escapeHtml(alertsUrl)}" style="color:#0a0a0a">Manage your alerts</a></p></main></body></html>`;
}

/**
 * Early switch gate: off answers 404 before body parsers, session renewal, identity or store work.
 * Token routes carry the no-referrer/no-robots headers from this first boundary, success or error.
 */
export function createSeekerJobAlertsFeatureGate(enabled: () => boolean = () => ALERTS_DIGEST_ENABLED): RequestHandler {
  return (req, res, next) => {
    const jobAlerts = JOB_ALERTS_ROUTE.test(req.path);
    const unsubscribe = UNSUBSCRIBE_ROUTE.test(req.path);
    if (!jobAlerts && !unsubscribe) return next();
    if (unsubscribe) tokenHeaders(res);
    else privateNoStore(res);
    if (enabled()) return next();
    return res.status(404).json({ error: OFFLINE_ERROR });
  };
}

export const seekerJobAlertsFeatureGateMiddleware: RequestHandler = createSeekerJobAlertsFeatureGate();

export type SeekerJobAlertsRouteIdentity = { account: { id: number } };
export type SeekerJobAlertsActivity = {
  actorUserId?: number;
  action: string;
  outcome: "success" | "failure" | "denied";
  resourceType?: string;
  resourceId?: string | number;
  metadata?: Record<string, string | number | boolean | null | undefined>;
};
export type SeekerJobAlertsRouteDeps = {
  resolveIdentity: (req: Request) => Promise<SeekerJobAlertsRouteIdentity | undefined | null>;
  store?: () => Promise<SeekerJobAlertsStore> | SeekerJobAlertsStore;
  enabled?: () => boolean;
  secret?: () => string;
  now?: () => number;
  recordActivity?: (input: SeekerJobAlertsActivity) => Promise<void>;
  rateLimiter?: SeekerJobAlertsRateLimiter;
};

function parseSearchId(raw: unknown): number | undefined {
  if (typeof raw !== "string" || !/^[1-9]\d{0,9}$/.test(raw)) return undefined;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : undefined;
}

export function registerSeekerJobAlertsRoutes(app: Express, deps: SeekerJobAlertsRouteDeps): void {
  const storeOf = async (): Promise<SeekerJobAlertsStore> => (deps.store ? await deps.store() : await getSeekerJobAlertsStore());
  const secretOf = deps.secret ?? (() => process.env.JWT_SECRET ?? "");
  const nowOf = deps.now ?? Date.now;
  const limiter = deps.rateLimiter ?? createSeekerJobAlertsRateLimiter();
  const record = (input: SeekerJobAlertsActivity) => { void deps.recordActivity?.(input)?.catch?.(() => undefined); };

  function unavailable(res: Response, error: unknown, route: string, fallback: string): Response {
    if (error instanceof SeekerJobAlertsStoreError) return res.status(error.status).json({ error: error.message });
    try {
      console.error("[SeekerJobAlerts] request failed", { route });
      captureServerError(new Error("Seeker job alerts request failed"), { area: "seeker_job_alerts", route });
      res.locals.errorReported = true;
    } catch {
      // Reporting must never change the response.
    }
    return res.status(500).json({ error: fallback });
  }

  app.get(SEEKER_JOB_ALERTS_PATH, async (req, res) => {
    privateNoStore(res);
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your saved job searches." });
      const alerts = await (await storeOf()).list(identity.account.id);
      return res.json(savedJobAlertListResponseSchema.parse({ alerts }));
    } catch (error) {
      return unavailable(res, error, "list", "We could not load your saved job searches.");
    }
  });

  app.post(SEEKER_JOB_ALERTS_PATH, async (req, res) => {
    privateNoStore(res);
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to save a job search." });
      const parsed = savedJobAlertInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Check the job search and try again." });
      const result = await (await storeOf()).create(identity.account.id, parsed.data);
      record({ actorUserId: identity.account.id, action: "seeker_job_alert.created", outcome: "success", resourceType: "seeker_job_alert", resourceId: result.alert.id, metadata: { replayed: result.replayed } });
      return res.status(result.replayed ? 200 : 201).json(savedJobAlertResponseSchema.parse({ alert: result.alert }));
    } catch (error) {
      return unavailable(res, error, "create", "We could not save this alert.");
    }
  });

  app.patch(`${SEEKER_JOB_ALERTS_PATH}${DELETE_PATH_SUFFIX}`, async (req, res) => {
    privateNoStore(res);
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to change your saved job searches." });
      const alertId = parseSearchId(req.params.id);
      if (alertId === undefined) return res.status(400).json({ error: "Invalid saved search." });
      const body = savedJobAlertPauseInputSchema.safeParse(req.body);
      if (!body.success) return res.status(400).json({ error: "Choose pause or resume for this saved search." });
      const alert = await (await storeOf()).setPaused(identity.account.id, alertId, body.data);
      record({ actorUserId: identity.account.id, action: "seeker_job_alert.updated", outcome: "success", resourceType: "seeker_job_alert", resourceId: alertId, metadata: { paused: alert.paused } });
      return res.json(savedJobAlertResponseSchema.parse({ alert }));
    } catch (error) {
      return unavailable(res, error, "pause", "We could not update this alert.");
    }
  });

  app.delete(`${SEEKER_JOB_ALERTS_PATH}${DELETE_PATH_SUFFIX}`, async (req, res) => {
    privateNoStore(res);
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to remove a saved job search." });
      const alertId = parseSearchId(req.params.id);
      if (alertId === undefined) return res.status(400).json({ error: "Invalid saved search." });
      const result = await (await storeOf()).remove(identity.account.id, alertId);
      record({ actorUserId: identity.account.id, action: "seeker_job_alert.deleted", outcome: "success", resourceType: "seeker_job_alert", resourceId: alertId });
      return res.json(savedJobAlertDeleteResponseSchema.parse(result));
    } catch (error) {
      return unavailable(res, error, "delete", "We could not remove this alert.");
    }
  });

  async function handleUnsubscribe(req: Request, res: Response, method: "GET" | "POST"): Promise<Response> {
    tokenHeaders(res);
    const rawToken = req.query.token;
    const token = typeof rawToken === "string" ? rawToken : "";
    const now = nowOf();
    let payload: Awaited<ReturnType<typeof verifySeekerAlertUnsubscribeToken>> = null;
    try {
      payload = token ? await verifySeekerAlertUnsubscribeToken(secretOf(), token, now) : null;
    } catch {
      payload = null;
    }
    if (!payload) {
      if (method === "GET") {
        return res.status(400).type("html").send(unsubscribePage("Link not valid", "This unsubscribe link is not valid.",
          "Use the link from your latest SkipWait email, or manage your alerts on skipwait.me."));
      }
      return res.status(400).json({ error: "This unsubscribe link is not valid." });
    }
    try {
      await (await storeOf()).applyUnsubscribe(payload, now);
    } catch (error) {
      if (method === "GET") {
        return res.status(error instanceof SeekerJobAlertsStoreError ? error.status : 500).type("html").send(unsubscribePage("Could not unsubscribe", "We could not process this unsubscribe link.",
          "Try the link again in a moment, or manage your alerts on skipwait.me."));
      }
      if (error instanceof SeekerJobAlertsStoreError) return res.status(error.status).json({ error: error.message });
      try {
        console.error("[SeekerJobAlerts] request failed", { route: "unsubscribe" });
        captureServerError(new Error("Seeker job alerts unsubscribe failed"), { area: "seeker_job_alerts", route: "unsubscribe" });
        res.locals.errorReported = true;
      } catch { /* same */ }
      return res.status(500).json({ error: "We could not process this unsubscribe link. Try again." });
    }
    if (method === "GET") {
      const detail = payload.scope === "all"
        ? "You will no longer receive SkipWait job and company alerts."
        : payload.scope.alertKind === "job"
          ? "You will no longer receive alerts for that saved job search."
          : "You will no longer receive alerts for that watched company.";
      return res.status(200).type("html").send(unsubscribePage("Unsubscribed", "You're unsubscribed.", detail));
    }
    return res.status(200).json({ unsubscribed: true });
  }

  app.get(SEEKER_ALERT_UNSUBSCRIBE_PATH, (req, res) => {
    tokenHeaders(res);
    const limit = limiter.check(ipOf(req));
    if (!limit.allowed) {
      res.set("Retry-After", String(limit.retryAfterSeconds ?? 60));
      return res.status(429).type("html").send(unsubscribePage("Too many requests", "Too many requests.",
        "Wait a moment, then try this unsubscribe link again."));
    }
    return handleUnsubscribe(req, res, "GET");
  });
  app.post(SEEKER_ALERT_UNSUBSCRIBE_PATH, (req, res) => {
    tokenHeaders(res);
    const limit = limiter.check(ipOf(req));
    if (!limit.allowed) {
      res.set("Retry-After", String(limit.retryAfterSeconds ?? 60));
      return res.status(429).json({ error: "Too many requests. Try again in a moment." });
    }
    return handleUnsubscribe(req, res, "POST");
  });
}

/** Whether a path belongs to the saved job alert route family (kept beside the parser for tests). */
export function isSeekerJobAlertsPath(path: string): boolean {
  return JOB_ALERTS_ROUTE.test(path) || UNSUBSCRIBE_ROUTE.test(path) || SEARCH_ID_PATH.test(path);
}
