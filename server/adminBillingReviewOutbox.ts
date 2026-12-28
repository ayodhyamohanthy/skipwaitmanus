import type { Express, Request } from "express";
import type { BillingReviewOutboxRow } from "./billingReviewOutbox";

/**
 * Admin billing-review outbox read: GET /api/admin/billing/review-outbox (D-1090).
 *
 * Read-only, admin-gated. Returns the newest outbox rows with id, status, attemptCount, lastError,
 * nextAttemptAt, providerMessageId, submissionState, createdAt and updatedAt, so an operator can tell a row
 * that was never attempted from one that failed and what the provider answered. It never returns a subject,
 * body, recipient address or provider payload, and it writes nothing.
 */

export type AdminBillingReviewOutboxDeps = {
  resolveIdentity: (req: Request) => Promise<{ account: { id: number; role?: string } } | undefined>;
  loadRows: (limit: number) => Promise<BillingReviewOutboxRow[] | undefined>;
};

export const REVIEW_OUTBOX_DEFAULT_LIMIT = 50;
export const REVIEW_OUTBOX_MAX_LIMIT = 100;

/** The nine fields the read may expose; anything else on a row is dropped before it leaves the server. */
export function reviewOutboxRowView(row: BillingReviewOutboxRow) {
  return {
    id: row.id,
    status: row.status,
    attemptCount: row.attemptCount,
    lastError: row.lastError,
    nextAttemptAt: row.nextAttemptAt,
    providerMessageId: row.providerMessageId,
    submissionState: row.submissionState,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function registerAdminBillingReviewOutboxRoutes(app: Express, deps: AdminBillingReviewOutboxDeps): void {
  app.get("/api/admin/billing/review-outbox", async (req, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity || identity.account.role !== "admin") return res.status(403).json({ error: "Administrator access is required" });
      const limitRaw = req.query.limit === undefined ? REVIEW_OUTBOX_DEFAULT_LIMIT : Number(req.query.limit);
      if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > REVIEW_OUTBOX_MAX_LIMIT) {
        return res.status(400).json({ error: `limit must be an integer from 1 to ${REVIEW_OUTBOX_MAX_LIMIT}` });
      }
      const rows = await deps.loadRows(limitRaw);
      if (!rows) return res.status(503).json({ error: "Database unavailable" });
      res.json({ generatedAt: new Date().toISOString(), rows: rows.map(reviewOutboxRowView) });
    } catch {
      res.status(500).json({ error: "Review outbox query failed" });
    }
  });
}
