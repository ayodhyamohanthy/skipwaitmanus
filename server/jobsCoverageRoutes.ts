import type { Express, Request } from "express";
import { z } from "zod";
import { jobsCoverageReportSchema } from "../shared/jobsCoverage";
import { readJobsCoverage } from "./jobsCoverageStore";
import { reachIdentitySchema } from "./reachTelemetry";
import { captureServerError } from "./sentry";

const ROUTE = "/api/admin/jobs-coverage";
const querySchema = z.strictObject({});
const RATE_WINDOW_MS = 60_000;
const MAX_CLIENTS = 5_000;
export type JobsCoverageRouteFailure = "jobs_coverage_identity_failed" | "jobs_coverage_report_invalid" | "jobs_coverage_read_failed";
export interface JobsCoverageRouteDeps {
  resolveIdentity(req: Request): Promise<object | undefined>;
  readReport?(now?: Date): Promise<object>;
  now?(): number;
  capture?(code: JobsCoverageRouteFailure): void;
}

/** The same per-IP 60/minute budget and exact administrator role check as the reach report. */
export function registerJobsCoverageRoutes(app: Express, deps: JobsCoverageRouteDeps): void {
  const now = deps.now ?? (() => Date.now());
  const readReport = deps.readReport ?? readJobsCoverage;
  const capture = deps.capture ?? (code => captureServerError(new Error(code), { route: ROUTE, code }));
  const hits = new Map<string, { start: number; count: number }>();
  app.get(ROUTE, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const at = now();
    for (const [key, value] of Array.from(hits.entries())) if (at - value.start >= RATE_WINDOW_MS) hits.delete(key);
    const key = req.ip || "unknown";
    const hit = hits.get(key);
    if (hit && hit.count >= 60) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((hit.start + RATE_WINDOW_MS - at) / 1000))));
      return res.status(429).json({ error: "Too many requests. Wait a minute and try again." });
    }
    if (!hit && hits.size >= MAX_CLIENTS) {
      const oldest = hits.keys().next().value;
      if (oldest !== undefined) hits.delete(oldest);
    }
    hits.set(key, hit ? { ...hit, count: hit.count + 1 } : { start: at, count: 1 });
    const unavailable = (code: JobsCoverageRouteFailure) => {
      res.locals.errorReported = true;
      try { capture(code); } catch { /* Diagnostics never expose the original failure. */ }
      return res.status(503).json({ error: "The jobs coverage report is unavailable right now. Try again in a minute." });
    };
    let raw: object | undefined;
    try { raw = await deps.resolveIdentity(req); } catch { return unavailable("jobs_coverage_identity_failed"); }
    if (!raw) return res.status(401).json({ error: "Sign in as an administrator to see this report." });
    const identity = reachIdentitySchema.safeParse(raw);
    if (!identity.success || identity.data.account.role !== "admin") return res.status(403).json({ error: "Only administrators can see this report." });
    if (!querySchema.safeParse(req.query).success) return res.status(400).json({ error: "This report does not accept query parameters." });
    let result: object;
    try { result = await readReport(new Date(at)); } catch { return unavailable("jobs_coverage_read_failed"); }
    const report = jobsCoverageReportSchema.safeParse(result);
    if (!report.success) return unavailable("jobs_coverage_report_invalid");
    return res.status(200).json(report.data);
  });
}
