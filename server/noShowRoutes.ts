// NO-SHOW-ban (D-1141): the HTTP surface for agreeing a call, reporting a missed one, and
// deciding the report. Reachable by both sides on purpose: a seeker and a referrer call the same
// endpoints, and the service decides who is who from the referral rather than from the URL.
//
// Nothing here suspends or bans anything directly; every consequence goes through
// server/noShowService.ts, so the rules proved in its test are the rules that run.

import express, { type Express, type Request } from "express";
import { decideNoShowReport, fileNoShow, lapseUnreviewedHolds, proposeCall, recordAttendance, respondToCall, type NoShowFiledNotice, type NoShowStore } from "./noShowService";
import { noShowBanEnabled } from "./noShowGate";

type Account = { id: number; openId: string; role?: "user" | "admin" };
type Identity = { account: Account };

export type NoShowRouteDeps = {
  resolveIdentity: (req: Request) => Promise<Identity | undefined>;
  store: () => Promise<NoShowStore>;
  recordActivity?: (input: { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number }) => void;
  /** The operational notice for a filed report; the runtime supplies the mailer. */
  notifyOperator?: (notice: NoShowFiledNotice) => Promise<unknown> | unknown;
  /** The participant's calls, for the referral thread. */
  listCalls?: (requestId: number) => Promise<Array<{ id: number; startsAt: string; minutes: number; status: string; proposedByUserId: number; seekerAttendance: string; referrerAttendance: string }>>;
};

const statusFor = (message: string) => (/could not be found/i.test(message) ? 404 : /administrator/i.test(message) ? 403 : 400);

export function registerNoShowRoutes(app: Express, deps: NoShowRouteDeps) {
  // D-1141: the one answer the client is allowed to ask for while the ladder is dark. The warning a
  // person reads and the rule that suspends them come from the same read of the same switch, so they
  // cannot disagree: if this says true the endpoints below exist, and if it says false they do not.
  // Read-only and public on purpose - it discloses nothing but whether a feature is on.
  app.get("/api/no-show/state", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ enabled: noShowBanEnabled() });
  });

  // D-1141: while the switch is off nothing else is registered, so no crafted call can start the
  // ladder. The test (server/noShowRoutes.test.ts) proves every path answers 404 in that state.
  if (!noShowBanEnabled()) return;
  const record = (input: Parameters<NonNullable<typeof deps.recordActivity>>[0]) => { void deps.recordActivity?.(input); };
  const requireUser = async (req: Request, res: express.Response) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) { res.status(401).json({ error: "Sign in to continue" }); return null; }
    return identity;
  };

  app.get("/api/referrals/:requestId/calls", async (req, res) => {
    const identity = await requireUser(req, res); if (!identity) return;
    try {
      const requestId = Number(req.params.requestId);
      if (!Number.isInteger(requestId) || requestId <= 0) return res.status(400).json({ error: "Invalid referral reference" });
      const store = await deps.store();
      const request = await store.loadRequest(requestId);
      if (!request) return res.status(404).json({ error: "That referral could not be found." });
      if (request.jobSeekerId !== identity.account.id && request.referrerId !== identity.account.id) return res.status(403).json({ error: "You can only see calls on your own referral." });
      const calls = deps.listCalls ? await deps.listCalls(requestId) : [];
      res.set("Cache-Control", "private, no-store");
      res.json({ calls });
    } catch { res.status(500).json({ error: "We could not load the calls" }); }
  });

  app.post("/api/referrals/:requestId/calls", express.json(), async (req, res) => {
    const identity = await requireUser(req, res); if (!identity) return;
    try {
      const requestId = Number(req.params.requestId);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const startsAt = new Date(String(body.startsAt ?? ""));
      if (Number.isNaN(startsAt.getTime())) return res.status(400).json({ error: "Pick the date and time of the call." });
      const result = await proposeCall({ store: await deps.store() }, identity.account.id, {
        referralRequestId: requestId,
        startsAt,
        minutes: Number(body.minutes ?? 15),
      });
      if (!result.ok) return res.status(statusFor(result.error)).json({ error: result.error });
      res.status(201).json(result.value);
    } catch (error) {
      const message = error instanceof Error ? error.message : "We could not propose that call";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/referral-calls/:callId/respond", express.json(), async (req, res) => {
    const identity = await requireUser(req, res); if (!identity) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await respondToCall({ store: await deps.store() }, identity.account.id, {
        callId: Number(req.params.callId),
        accept: Boolean(body.accept),
      });
      if (!result.ok) return res.status(statusFor(result.error)).json({ error: result.error });
      res.json(result.value);
    } catch { res.status(500).json({ error: "We could not record your answer" }); }
  });

  app.post("/api/referral-calls/:callId/attendance", express.json(), async (req, res) => {
    const identity = await requireUser(req, res); if (!identity) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await recordAttendance({ store: await deps.store() }, identity.account.id, {
        callId: Number(req.params.callId),
        attended: Boolean(body.attended),
      });
      if (!result.ok) return res.status(statusFor(result.error)).json({ error: result.error });
      res.json(result.value);
    } catch { res.status(500).json({ error: "We could not record that" }); }
  });

  app.post("/api/safety-reports/no-show", express.json(), async (req, res) => {
    const identity = await requireUser(req, res); if (!identity) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await fileNoShow({ store: await deps.store(), notifyOperator: deps.notifyOperator }, identity.account.id, {
        referralRequestId: Number(body.referralRequestId),
        callId: Number(body.callId),
        reporterWasThere: Boolean(body.reporterWasThere),
        details: typeof body.details === "string" ? body.details : null,
      });
      if (!result.ok) {
        record({ actorUserId: identity.account.id, action: "safety_report.no_show_refused", outcome: "denied", resourceType: "referral_call", resourceId: Number(body.callId) });
        return res.status(statusFor(result.error)).json({ error: result.error });
      }
      record({ actorUserId: identity.account.id, action: "safety_report.no_show_filed", outcome: "success", resourceType: "safety_report", resourceId: result.value.reportId });
      res.status(201).json(result.value);
    } catch { res.status(500).json({ error: "We could not file this report" }); }
  });

  app.post("/api/admin/safety-reports/:reportId/no-show-decision", express.json(), async (req, res) => {
    const identity = await requireUser(req, res); if (!identity) return;
    if (identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (body.outcome !== "upheld" && body.outcome !== "overturned") return res.status(400).json({ error: "Choose upheld or overturned." });
      const result = await decideNoShowReport({ store: await deps.store() }, identity.account.id, {
        reportId: Number(req.params.reportId),
        reportedUserId: Number(body.reportedUserId),
        reporterUserId: Number(body.reporterUserId),
        outcome: body.outcome,
        note: typeof body.note === "string" ? body.note : "",
      });
      if (!result.ok) return res.status(statusFor(result.error)).json({ error: result.error });
      res.json(result.value);
    } catch { res.status(500).json({ error: "We could not record this decision" }); }
  });

  /** The hourly sweep: a provisional hold nobody reviewed is lifted, so silence never punishes. */
  app.post("/api/admin/safety-reports/lapse-holds", async (req, res) => {
    const identity = await requireUser(req, res); if (!identity) return;
    if (identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
    try {
      const result = await lapseUnreviewedHolds({ store: await deps.store() });
      res.json(result);
    } catch { res.status(500).json({ error: "We could not lift the lapsed holds" }); }
  });
}
