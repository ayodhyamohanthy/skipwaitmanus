// GET /api/referrer/impact-card: aggregate-only stats for the signed-in
// referrer's shareable impact card. Behind SHARE_IMPACT_CARD_ENABLED ("true" in wrangler.jsonc; false is the one-line rollback).
import type { Express, Request, Response } from "express";
import { impactCardEnabled, loadImpactCard, type ImpactCardPayload } from "./impactCard";
import { captureServerError } from "./sentry";

type ResolveIdentity = (req: Request) => Promise<{ account: { id: number } } | null | undefined>;
type RecordActivity = (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined> }) => Promise<void>;

export type ImpactCardReader = {
  enabled: () => boolean;
  read: (referrerId: number) => Promise<ImpactCardPayload>;
};

/**
 * D-443 (2), AGENT-ACT-impact-card (D-9400): one shared reader over the same `loadImpactCard` and
 * `impactCardEnabled()` switch, used by the person's own `/api/referrer/impact-card` route and
 * the grant owner's `/api/agent/v1/impact-card` route. The flag is read on every call.
 */
export function createImpactCardReader(options: {
  load?: (referrerId: number) => Promise<ImpactCardPayload>;
  enabled?: () => boolean;
} = {}): ImpactCardReader {
  const load = options.load ?? loadImpactCard;
  const enabled = options.enabled ?? impactCardEnabled;
  return { enabled: () => enabled(), read: (referrerId: number) => load(referrerId) };
}

export function registerImpactCardRoutes(app: Express, deps: { resolveIdentity: ResolveIdentity; loadImpactCard?: (referrerId: number) => Promise<ImpactCardPayload>; recordActivity?: RecordActivity }) {
  const reader = createImpactCardReader({ load: deps.loadImpactCard });
  const record = (input: Parameters<RecordActivity>[0]) => { void deps.recordActivity?.(input).catch(() => undefined); };
  app.get("/api/referrer/impact-card", async (req, res: Response) => {
    // This payload is one referrer's published data: never let a shared cache
    // store it for another user (F4; same header as every per-user endpoint).
    res.set("Cache-Control", "private, no-store");
    if (!reader.enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your impact card" });
      const card = await reader.read(identity.account.id);
      record({ actorUserId: identity.account.id, action: "referrer_impact_card.viewed", outcome: "success", resourceType: "referrer_impact_card", metadata: { state: card.state } });
      return res.json(card);
    } catch {
      // Discard exception metadata: either diagnostic sink may itself fail.
      try {
        console.error("[ImpactCard] load failed", { reason: "load_failed" });
      } catch {
        // Still attempt the independent scrubbed report and answer the request.
      }
      try {
        captureServerError(new Error("Impact card unavailable"), { area: "impact_card", reason: "load_failed" });
        res.locals.errorReported = true;
      } catch {
        // Leave the safe generic 5xx finish-hook fallback available.
      }
      return res.status(503).json({ error: "Impact card unavailable" });
    }
  });
}
