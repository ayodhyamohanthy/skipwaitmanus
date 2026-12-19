// OPEN-metrics (D-425, D-531): the private admin metrics route.
// Answers 404 before identity, parsing or reads while OPEN_TO_REFERRALS_ENABLED
// is false; administrators only; strict query; every answer is private,
// no-store; failures keep a closed code and never an empty success.
import type { Express, Request, Response } from "express";
import { ZodError } from "zod";
import { OPEN_TO_REFERRALS_ENABLED } from "../shared/openToReferrals";
import { openReferralMetricsQuerySchema, openReferralMetricsReportSchema, type OpenReferralMetricsQuery } from "../shared/openToReferralsMetrics";
import { getOpenReferralMetrics, type OpenReferralMetricsSource } from "./openToReferralsMetrics";
import { createDrizzleOpenReferralMetricsSource, OpenReferralMetricsUnavailableError } from "./openToReferralsMetricsReader";
import { captureServerError } from "./sentry";

export const OPEN_REFERRALS_METRICS_ROUTE = "/api/admin/open-referrals/metrics";
const PRIVATE = "private, no-store";
const UNAVAILABLE = "Open to referrals metrics are unavailable right now.";

export type OpenReferralMetricsFailure = "identity_failed" | "source_unavailable" | "read_failed" | "report_invalid";
export type OpenReferralMetricsIdentity = { account: { id: number; role?: string | null } };
export type OpenReferralMetricsRecord = {
  actorUserId: number; action: string; outcome: "success" | "failure"; resourceType: string;
  metadata: Record<string, string | number | boolean | null>;
};
export type OpenReferralMetricsRouteDeps = {
  resolveIdentity: (req: Request) => Promise<OpenReferralMetricsIdentity | null | undefined>;
  enabled?: () => boolean;
  source?: () => Promise<OpenReferralMetricsSource>;
  record?: (input: OpenReferralMetricsRecord) => void | Promise<unknown>;
  capture?: (code: OpenReferralMetricsFailure) => void;
};

/** Strict query parse: only the three keys, each once, 1 to 5 positive company ids. */
export function parseOpenReferralMetricsQuery(raw: Record<string, unknown>): OpenReferralMetricsQuery | null {
  if (Object.keys(raw).some(key => key !== "startAt" && key !== "endExclusive" && key !== "companyIds")) return null;
  if (typeof raw.startAt !== "string" || typeof raw.endExclusive !== "string" || typeof raw.companyIds !== "string") return null;
  const tokens = raw.companyIds.split(",").map(token => token.trim());
  if (tokens.length < 1 || tokens.length > 5 || tokens.some(token => !/^[1-9][0-9]{0,9}$/.test(token))) return null;
  const parsed = openReferralMetricsQuerySchema.safeParse({ startAt: raw.startAt, endExclusive: raw.endExclusive, companyIds: tokens.map(Number) });
  return parsed.success ? parsed.data : null;
}

export function registerOpenReferralMetricsRoutes(app: Express, deps: OpenReferralMetricsRouteDeps): void {
  const enabled = deps.enabled ?? (() => OPEN_TO_REFERRALS_ENABLED);

  app.get(OPEN_REFERRALS_METRICS_ROUTE, async (req: Request, res: Response) => {
    res.set("Cache-Control", PRIVATE);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    const fail = (code: OpenReferralMetricsFailure) => {
      res.locals.errorReported = true;
      try {
        if (deps.capture) deps.capture(code);
        else {
          console.error("[OpenReferralsMetrics] request failed", { route: OPEN_REFERRALS_METRICS_ROUTE, code });
          captureServerError(new Error("Open referrals metrics request failed"), { route: OPEN_REFERRALS_METRICS_ROUTE, code });
        }
      } catch { /* Diagnostics never expose the original failure. */ }
      return res.status(503).json({ error: UNAVAILABLE });
    };

    let raw: OpenReferralMetricsIdentity | null | undefined;
    try { raw = await deps.resolveIdentity(req); } catch { return fail("identity_failed"); }
    if (!raw) return res.status(401).json({ error: "Sign in as an administrator to see this report." });
    if (raw.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required." });

    const query = parseOpenReferralMetricsQuery(req.query);
    if (!query) return res.status(400).json({ error: "Choose a 14-day UTC period and 1 to 5 directory companies." });

    try {
      let source: OpenReferralMetricsSource;
      try { source = deps.source ? await deps.source() : createDrizzleOpenReferralMetricsSource(); }
      catch (error) { return fail(error instanceof OpenReferralMetricsUnavailableError ? "source_unavailable" : "read_failed"); }
      let report;
      try { report = await getOpenReferralMetrics(query, source); }
      catch (error) {
        if (error instanceof OpenReferralMetricsUnavailableError) return fail("source_unavailable");
        return fail(error instanceof ZodError ? "report_invalid" : "read_failed");
      }
      let validated;
      try { validated = openReferralMetricsReportSchema.parse(report); } catch { return fail("report_invalid"); }
      try {
        await deps.record?.({
          actorUserId: raw.account.id, action: "admin.open_referrals_metrics_viewed", outcome: "success",
          resourceType: "open_referrals_metrics",
          metadata: { companyCount: query.companyIds.length, startAt: query.startAt, endExclusive: query.endExclusive, verdict: validated.verdict },
        });
      } catch { /* An activity-log failure never hides a valid aggregate report. */ }
      return res.status(200).json(validated);
    } catch {
      return fail("read_failed");
    }
  });
}
