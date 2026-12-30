// FUNNEL-drawer-open: the first production caller of the server-side aggregate counter.
//
// Why this exists: `incrementFunnelStep` (server/funnelCounter.ts) and the closed step set in
// shared/activationFunnel.ts were built for the activation funnel, and until now nothing in the
// app called them - activationFunnel.ts says so plainly ("not measured rather than invented").
// The drawer counter is the piece that was missing, and it cannot be derived from any request the
// drawer already makes: opening the drawer for a signed-out visitor produces no server call at all,
// and the quote route it does hit is refetched on retry and on every key change, so counting there
// would count refetches rather than people arriving.
//
// What is stored: one `funnelDaily` row per day, step, source and device, and nothing else. No
// person, no session, no cookie, no IP, no query text, no user agent. The rate-limit key is an
// in-memory bucket that is never written to the row and dies with the process.
//
// Why it is public: the cohort this measures is the one that signs up, opens the drawer and leaves.
// If the counter needed a session it would be blind for exactly that person - the same failure the
// consent-gated analytics had, arrived at from a different direction.
//
// Pollution is the real risk of a public write, so three things guard it: the step, source and
// device must all be closed-set labels, an obvious crawler or link preview is dropped before
// counting, and one client may write at most FUNNEL_STEP_MAX_PER_WINDOW rows per window. Every
// request answers 204, counted or not, so a rejected step is indistinguishable from a counted one.
import express, { type Express, type Request } from "express";
import { z } from "zod";
import type { FunnelCounterStep } from "../shared/activationFunnel";
import { JOURNEY_DEVICES, JOURNEY_SOURCES, isBotUserAgent, type JourneyDevice, type JourneySource } from "../shared/journeyDimensions";
import { incrementFunnelStep } from "./funnelCounter";

/**
 * The steps the client may report through this route. The two link-preview steps keep their own
 * path and are deliberately not accepted here: they carry a different meaning and their own guard.
 */
export const CLIENT_COUNTER_STEPS = ["ask_drawer_opened", "ask_drafted_from_search", "demand_saved"] as const;
export type ClientCounterStep = (typeof CLIENT_COUNTER_STEPS)[number];

/** Closed body: an unknown key, label or type is a rejection, never a default. */
export const clientCounterBodySchema = z.object({
  step: z.enum(CLIENT_COUNTER_STEPS),
  source: z.enum(JOURNEY_SOURCES),
  device: z.enum(JOURNEY_DEVICES),
}).strict();

export const FUNNEL_STEP_WINDOW_MS = 60_000;
export const FUNNEL_STEP_MAX_PER_WINDOW = 20;
/** Above this the bucket map is pruned, so a hostile caller cannot grow it without bound. */
export const FUNNEL_STEP_MAX_BUCKETS = 5_000;

export type FunnelStepWindow = {
  /** Counts one attempt against the client's window. True when this attempt is allowed. */
  allow(clientKey: string, nowMs: number): boolean;
};

/** In-memory only: no IP reaches a row, and the whole map dies with the process. */
export function createFunnelStepWindow(maxPerWindow: number = FUNNEL_STEP_MAX_PER_WINDOW): FunnelStepWindow {
  const buckets = new Map<string, { windowStart: number; count: number }>();
  return {
    allow(clientKey, nowMs) {
      if (buckets.size > FUNNEL_STEP_MAX_BUCKETS) {
        for (const [key, bucket] of Array.from(buckets)) {
          if (nowMs - bucket.windowStart >= FUNNEL_STEP_WINDOW_MS) buckets.delete(key);
        }
      }
      const bucket = buckets.get(clientKey);
      if (!bucket || nowMs - bucket.windowStart >= FUNNEL_STEP_WINDOW_MS) {
        buckets.set(clientKey, { windowStart: nowMs, count: 1 });
        return true;
      }
      if (bucket.count >= maxPerWindow) return false;
      bucket.count += 1;
      return true;
    },
  };
}

export type FunnelStepInput = {
  userAgent: string | null | undefined;
  /** Rate-limit key only. Never stored on the row and never logged. */
  clientKey: string | null;
  body: unknown;
};

export type FunnelStepDecision =
  | { count: false }
  | { count: true; step: ClientCounterStep; source: JourneySource; device: JourneyDevice };

/**
 * The whole decision, pure and IO-free, so every rejection and the anonymous acceptance are
 * unit-testable without a server: a crawler, an unknown label, a missing client key and a client
 * over its window all return `{ count: false }`, and a valid anonymous body returns exactly the
 * four fields the row needs - nothing that could identify who sent it.
 */
export function decideFunnelStep(input: FunnelStepInput, window: FunnelStepWindow, nowMs: number): FunnelStepDecision {
  if (isBotUserAgent(input.userAgent)) return { count: false };
  const parsed = clientCounterBodySchema.safeParse(input.body ?? {});
  if (!parsed.success) return { count: false };
  const clientKey = typeof input.clientKey === "string" && input.clientKey.trim() !== "" ? input.clientKey : "unknown";
  if (!window.allow(clientKey, nowMs)) return { count: false };
  return { count: true, step: parsed.data.step, source: parsed.data.source, device: parsed.data.device };
}

export type FunnelStepRouteDeps = {
  increment?: (step: FunnelCounterStep, source: JourneySource, device: JourneyDevice, nowMs?: number) => Promise<boolean>;
  now?: () => number;
  window?: FunnelStepWindow;
};

export function registerFunnelStepRoutes(app: Express, deps: FunnelStepRouteDeps = {}) {
  const increment = deps.increment ?? incrementFunnelStep;
  const now = deps.now ?? Date.now;
  const window = deps.window ?? createFunnelStepWindow();

  app.post("/api/funnel/step", express.json({ limit: "1kb" }), async (req: Request, res) => {
    const decision = decideFunnelStep({ userAgent: req.get("user-agent"), clientKey: req.ip ?? null, body: req.body }, window, now());
    if (decision.count) {
      // Best effort, like every other funnel write: a counter failure must never fail the request.
      try { await increment(decision.step, decision.source, decision.device, now()); } catch { /* swallowed on purpose */ }
    }
    res.status(204).end();
  });
}
