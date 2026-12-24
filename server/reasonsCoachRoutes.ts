import express, { type Express, type Request } from "express";
import { REASONS_COACH_LIMIT_MESSAGE, reasonsCoachInputSchema, reasonsCoachRequestKeySchema } from "../shared/reasonsCoach";
import type { CoachAttempt } from "./reasonsCoachBudgetReservation";
import type { ReasonsCoachService } from "./reasonsCoachProvider";
import { captureServerError } from "./sentry";
import { setRetryAfter } from "./retryAfter";

export type ReasonsCoachRouteDeps = {
  resolveIdentity(req: Request): Promise<{ account: { id: number; canonicalPersonId?: number | null } } | undefined>;
  service: ReasonsCoachService;
};

const BODY_LIMIT = 4096;
const UNAVAILABLE = "Coaching is unavailable right now. Your reasons have not changed.";
const CONFLICT = "This request conflicts with an earlier coaching attempt.";

export function registerReasonsCoachRoutes(app: Express, deps: ReasonsCoachRouteDeps): void {
  app.post("/api/ask/reasons-coach", (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!deps.service.enabled()) { res.status(404).json({ error: "Not found" }); return; }
    next();
  }, (req, res, next) => {
    express.json({ limit: BODY_LIMIT })(req, res, error => {
      if (error) {
        const oversized = typeof error === "object" && "type" in error && error.type === "entity.too.large";
        res.status(oversized ? 413 : 400).json({ error: oversized ? "Request body is too large" : "Send three reasons as JSON." });
        return;
      }
      next();
    });
  }, (req, res) => {
    void (async () => {
      const identity = await deps.resolveIdentity(req);
      if (!identity) { res.status(401).json({ error: "Sign in to use coaching." }); return; }
      // Also enforce the limit when an upstream application parser ran first.
      if (Buffer.byteLength(JSON.stringify(req.body ?? {})) > BODY_LIMIT) {
        res.status(413).json({ error: "Request body is too large" }); return;
      }
      const parsed = reasonsCoachInputSchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: "Send three reasons of up to 140 characters each, with only an optional role and company." }); return; }
      const rawKey = req.headers["idempotency-key"];
      if (rawKey !== undefined && typeof rawKey !== "string") {
        res.status(400).json({ error: "Send a valid Idempotency-Key header." }); return;
      }
      const key = reasonsCoachRequestKeySchema.safeParse(rawKey);
      if (!key.success) { res.status(400).json({ error: "Send a valid Idempotency-Key header." }); return; }
      // Old clients have no key: help-only, with no admission, storage or provider call.
      if (key.data.state === "legacy") { res.json({ questions: [] }); return; }
      if (!deps.service.ready()) { res.status(503).json({ error: UNAVAILABLE }); return; }
      const attempt: CoachAttempt = { accountId: identity.account.id, key: key.data.key, input: parsed.data };
      const admission = await deps.service.admit(attempt);
      if (admission.state === "replay") { res.json({ questions: [] }); return; }
      if (admission.state === "key_conflict") { res.status(409).json({ error: CONFLICT }); return; }
      if (admission.state === "exhausted") {
        setRetryAfter(res, admission.retryAfterSeconds);
        res.status(429).json({ error: REASONS_COACH_LIMIT_MESSAGE }); return;
      }
      if (admission.state === "unavailable") { res.status(503).json({ error: UNAVAILABLE }); return; }
      const result = await deps.service.call({ capability: admission.capability, accountId: identity.account.id, input: parsed.data });
      if (result.state !== "completed" || result.outcome !== "succeeded") {
        res.status(503).json({ error: UNAVAILABLE }); return;
      }
      res.json({ questions: result.questions });
    })().catch(() => {
      captureServerError(new Error("Reasons coach request failed"), { route: "/api/ask/reasons-coach" });
      res.status(503).json({ error: UNAVAILABLE });
    });
  });
}
