import express, { type Express, type Request } from "express";
import { createCompanySuggestion, createSafetyReport, listCompanySuggestionsAdmin, listMyCompanySuggestions, listMySafetyReports, listSafetyReportsAdmin, reviewCompanySuggestion, reviewSafetyReport, SAFETY_REPORT_REASONS } from "./db";

type Account = { id: number; openId: string; role?: "user" | "admin" };
type Identity = { account: Account };

export type SafetyRouteDeps = {
  resolveIdentity: (req: Request) => Promise<Identity | undefined>;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number }) => void;
  createSafetyReport?: typeof createSafetyReport;
  listMySafetyReports?: typeof listMySafetyReports;
  createCompanySuggestion?: typeof createCompanySuggestion;
  listMyCompanySuggestions?: typeof listMyCompanySuggestions;
  listSafetyReportsAdmin?: typeof listSafetyReportsAdmin;
  reviewSafetyReport?: typeof reviewSafetyReport;
  getSafetyReportForDecision?: (reportId: number) => Promise<{ reporterUserId: number; reportedUserId: number | null; callId: number | null; status: string } | null>;
  decideNoShowReport?: (input: { reportId: number; reportedUserId: number; reporterUserId: number; outcome: "upheld" | "overturned"; note: string; reviewerUserId: number }) => Promise<{ account: string; reporterConsequence: string }>;
  listCompanySuggestionsAdmin?: typeof listCompanySuggestionsAdmin;
  reviewCompanySuggestion?: typeof reviewCompanySuggestion;
  createNotification?: (userId: number, title: string, body: string) => Promise<unknown>;
};

export function registerSafetyRoutes(app: Express, deps: SafetyRouteDeps) {
  const record = (input: Parameters<NonNullable<typeof deps.recordActivity>>[0]) => { void deps.recordActivity?.(input); };
  const fileReport = deps.createSafetyReport ?? createSafetyReport;
  const myReports = deps.listMySafetyReports ?? listMySafetyReports;
  const suggestCompany = deps.createCompanySuggestion ?? createCompanySuggestion;
  const mySuggestions = deps.listMyCompanySuggestions ?? listMyCompanySuggestions;

  app.get("/api/safety-report-reasons", (_req, res) => {
    res.json({ reasons: SAFETY_REPORT_REASONS });
  });

  app.post("/api/safety-reports", express.json(), async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to file a report" });
      const body = (req.body ?? {}) as Record<string, unknown>;
      const report = await fileReport(identity.account.id, {
        reason: body.reason,
        details: body.details,
        referralRequestId: body.referralRequestId,
        reportedUserId: body.reportedUserId,
        messageId: body.messageId,
        urgent: body.urgent,
      });
      record({ actorUserId: identity.account.id, action: "safety_report.filed", outcome: "success", resourceType: "safety_report", resourceId: report.id });
      res.status(201).json({ report });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not file this report";
      res.status(/choose|invalid|yourself|only report|several reports|up to/i.test(message) ? 400 : 500).json({ error: message });
    }
  });

  app.get("/api/safety-reports/mine", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your reports" });
      res.set("Cache-Control", "private, no-store");
      res.json({ reports: await myReports(identity.account.id) });
    } catch { res.status(500).json({ error: "We could not load your reports" }); }
  });

  app.post("/api/company-suggestions", express.json(), async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to suggest a company" });
      const body = (req.body ?? {}) as Record<string, unknown>;
      const suggestion = await suggestCompany(identity.account.id, { companyName: body.companyName, website: body.website, role: body.role, jobFunction: body.jobFunction });
      record({ actorUserId: identity.account.id, action: "company_suggestion.filed", outcome: "success", resourceType: "company_suggestion", resourceId: suggestion.id });
      res.status(201).json({ suggestion });
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not save this suggestion";
      res.status(/name|website|choose|up to 3|seeker|employee/i.test(message) ? 400 : 500).json({ error: message });
    }
  });

  app.get("/api/company-suggestions/mine", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to view your suggestions" });
      res.set("Cache-Control", "private, no-store");
      res.json({ suggestions: await mySuggestions(identity.account.id) });
    } catch { res.status(500).json({ error: "We could not load your suggestions" }); }
  });

  const requireAdmin = async (req: { headers?: unknown } & Request) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) return "anonymous" as const;
    if ((identity.account as { role?: string }).role !== "admin") return undefined;
    return identity;
  };

  app.get("/api/admin/safety-reports", async (req, res) => {
    try {
      const identity = await requireAdmin(req);
      if (identity === "anonymous") return res.status(401).json({ error: "Sign in to continue" });
      if (!identity) return res.status(403).json({ error: "Administrator access is required" });
      const list = deps.listSafetyReportsAdmin ?? listSafetyReportsAdmin;
      res.set("Cache-Control", "private, no-store");
      res.json({ reports: await list(250) });
    } catch { res.status(500).json({ error: "We could not load safety reports" }); }
  });

  app.post("/api/admin/safety-reports/:reportId/decision", express.json(), async (req, res) => {
    try {
      const identity = await requireAdmin(req);
      if (identity === "anonymous") return res.status(401).json({ error: "Sign in to continue" });
      if (!identity) return res.status(403).json({ error: "Administrator access is required" });
      const id = Number(req.params.reportId);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid report reference" });
      const decide = deps.reviewSafetyReport ?? reviewSafetyReport;
      const notify = deps.createNotification;
      const body = (req.body ?? {}) as { status?: unknown; note?: unknown };
      const result = await decide(identity.account.id, id, { status: body.status, note: body.note }, notify);
      // D-1131: a no-show report is not only a report. Resolving it upholds the missed call
      // (permanent ban, email and mobile blocked); dismissing it overturns the report and counts
      // against the person who filed it. The same admin buttons now move the ladder.
      if (deps.getSafetyReportForDecision && deps.decideNoShowReport && (body.status === "resolved" || body.status === "dismissed")) {
        const report = await deps.getSafetyReportForDecision(id);
        if (report?.callId && report.reportedUserId !== null) {
          await deps.decideNoShowReport({
            reportId: id,
            reportedUserId: report.reportedUserId,
            reporterUserId: report.reporterUserId,
            outcome: body.status === "resolved" ? "upheld" : "overturned",
            note: typeof body.note === "string" ? body.note : "",
            reviewerUserId: identity.account.id,
          });
        }
      }
      record({ actorUserId: identity.account.id, action: "admin.safety_report_decided", outcome: "success", resourceType: "safety_report", resourceId: id });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not record this decision";
      res.status(/choose|note is required/i.test(message) ? 400 : /could not be found/i.test(message) ? 404 : /already resolved/i.test(message) ? 409 : 500).json({ error: message });
    }
  });

  app.get("/api/admin/company-suggestions", async (req, res) => {
    try {
      const identity = await requireAdmin(req);
      if (identity === "anonymous") return res.status(401).json({ error: "Sign in to continue" });
      if (!identity) return res.status(403).json({ error: "Administrator access is required" });
      const list = deps.listCompanySuggestionsAdmin ?? listCompanySuggestionsAdmin;
      res.set("Cache-Control", "private, no-store");
      res.json({ suggestions: await list(250) });
    } catch { res.status(500).json({ error: "We could not load company suggestions" }); }
  });

  app.post("/api/admin/company-suggestions/:suggestionId/decision", express.json(), async (req, res) => {
    try {
      const identity = await requireAdmin(req);
      if (identity === "anonymous") return res.status(401).json({ error: "Sign in to continue" });
      if (!identity) return res.status(403).json({ error: "Administrator access is required" });
      const id = Number(req.params.suggestionId);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid suggestion reference" });
      const decide = deps.reviewCompanySuggestion ?? reviewCompanySuggestion;
      const notify = deps.createNotification;
      const result = await decide(identity.account.id, id, { status: (req.body ?? {}).status, note: (req.body ?? {}).note }, notify);
      record({ actorUserId: identity.account.id, action: "admin.company_suggestion_decided", outcome: "success", resourceType: "company_suggestion", resourceId: id });
      res.json(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not record this decision";
      res.status(/choose|note is required/i.test(message) ? 400 : /could not be found/i.test(message) ? 404 : /already resolved/i.test(message) ? 409 : 500).json({ error: message });
    }
  });
}
