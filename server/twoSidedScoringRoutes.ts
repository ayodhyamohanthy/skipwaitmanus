// TRUST-scoring-backend (D-478 v1.1): private score summary and anonymized
// pre-accept readiness. Every route answers 404 before identity or storage work
// while TRUST_SCORING_ENABLED is false; private responses are always no-store.
import type { Express, Request, Response } from "express";
import {
  TRUST_SCORING_ENABLED,
  preAcceptReadinessProjectionSchema,
  twoSidedScoreSummaryResponseSchema,
} from "../shared/twoSidedScoring";
import { setRetryAfter } from "./retryAfter";
import { captureServerError } from "./sentry";
import {
  createTwoSidedScoringService,
  type TwoSidedScoringService,
} from "./twoSidedScoringService";

export type TrustScoringRouteIdentity = { account: { id: number } };

export type TwoSidedScoringRouteDeps = {
  resolveIdentity: (req: Request) => Promise<TrustScoringRouteIdentity | undefined | null>;
  service?: () => TwoSidedScoringService | Promise<TwoSidedScoringService>;
  enabled?: () => boolean;
  reportError?: (error: unknown, context?: Record<string, unknown>) => void;
};

const NO_STORE = "private, no-store";
const RETRY_SECONDS = 60;

function off(res: Response): Response {
  return res.status(404).set("Cache-Control", NO_STORE).json({ error: "Not found" });
}

function unavailable(res: Response): Response {
  setRetryAfter(res, RETRY_SECONDS);
  return res.status(503).set("Cache-Control", NO_STORE).json({
    error: "Your private score summary is unavailable right now. Try again in a minute.",
  });
}

function parseRequestId(raw: unknown): number | undefined {
  if (typeof raw !== "string" || !/^[1-9]\d{0,9}$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value <= 2_147_483_647 ? value : undefined;
}

export function registerTwoSidedScoringRoutes(app: Express, deps: TwoSidedScoringRouteDeps): void {
  const enabled = deps.enabled ?? (() => TRUST_SCORING_ENABLED);
  const report = deps.reportError ?? captureServerError;
  const service = async (): Promise<TwoSidedScoringService> =>
    deps.service ? deps.service() : createTwoSidedScoringService();

  app.get("/api/trust/score-summary", async (req, res) => {
    if (!enabled()) return off(res);
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).set("Cache-Control", NO_STORE).json({ error: "Sign in to view your private score summary" });
      const result = await (await service()).getScoreSummary(identity.account.id);
      if (!result.ok) return res.status(404).set("Cache-Control", NO_STORE).json({ error: "Your private score summary is not available" });
      const parsed = twoSidedScoreSummaryResponseSchema.parse({
        enabled: true, referrer: result.summary.referrer, seeker: result.summary.seeker,
      });
      res.status(200).set("Cache-Control", NO_STORE).json(parsed);
    } catch (error) {
      report(error, { route: "GET /api/trust/score-summary", area: "two_sided_scoring" });
      unavailable(res);
    }
  });

  app.get("/api/company-referrals/:requestId/readiness-tag", async (req, res) => {
    if (!enabled()) return off(res);
    const requestId = parseRequestId(req.params.requestId);
    if (!requestId) return res.status(400).set("Cache-Control", NO_STORE).json({ error: "Invalid referral request" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).set("Cache-Control", NO_STORE).json({ error: "Sign in to review this request" });
      const result = await (await service()).getPreAcceptReadiness(identity.account.id, requestId);
      if (!result.ok) return res.status(404).set("Cache-Control", NO_STORE).json({ error: "This private request is not available to your verified company account" });
      res.status(200).set("Cache-Control", NO_STORE).json(preAcceptReadinessProjectionSchema.parse(result.readiness));
    } catch (error) {
      report(error, { route: "GET /api/company-referrals/:requestId/readiness-tag", area: "two_sided_scoring" });
      setRetryAfter(res, RETRY_SECONDS);
      res.status(503).set("Cache-Control", NO_STORE).json({ error: "This readiness signal is unavailable right now. Try again in a minute." });
    }
  });
}
