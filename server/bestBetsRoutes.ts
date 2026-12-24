// MATCH-best-bets route (D-456, D-539): GET /api/best-bets. Private and
// uncached; 404 while BEST_BETS_ENABLED is off, before identity or any read;
// 401 signed out; the strict profile-only response when on, 503 on failure.
import type { Express, Request } from "express";
import { BEST_BETS_ENABLED, BEST_BETS_PATH, bestBetsQuerySchema, bestBetsResponseSchema } from "../shared/bestBets";
import { getBestBets } from "./bestBets";
import { captureServerError } from "./sentry";

export type BestBetsRouteDeps = {
  resolveIdentity(req: Request): Promise<{ account: { id: number; role?: string } } | undefined>;
  enabled?: () => boolean;
  getBestBets?: typeof getBestBets;
};

export function registerBestBetsRoutes(app: Express, deps: BestBetsRouteDeps): void {
  const enabled = deps.enabled ?? (() => BEST_BETS_ENABLED);
  const load = deps.getBestBets ?? getBestBets;
  app.get(BEST_BETS_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to see your best bets." });
      if (!bestBetsQuerySchema.safeParse(req.query).success) return res.status(400).json({ error: "Best bets takes no filters." });
      return res.json(bestBetsResponseSchema.parse(await load(identity.account.id)));
    } catch {
      // Fixed metadata only: driver failures can carry SQL, identities and tokens.
      console.error("[BestBets] load failed", { reason: "load_failed" });
      captureServerError(new Error("Best bets unavailable"), { area: "best_bets", reason: "load_failed" });
      res.locals.errorReported = true;
      return res.status(503).json({ error: "We could not load your best bets. Try again." });
    }
  });
}
