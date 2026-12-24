import type { Express, Request } from "express";
import { readOtpSendRows, type OtpSendRow } from "./workEmailOtp";

/**
 * Admin sign-in send record: GET /api/admin/otp-sends.
 *
 * P0-email-code-server closes on a readback, and until this route existed the record had no surface:
 * `recordOtpSend` wrote a row and only a test could read it, so "proven by a query" was something nobody
 * could actually run. Read-only and admin-gated, like the billing ledger.
 *
 * What it returns is what the table holds, and the table holds no address, code or link: an event name, the
 * plane that asked (`s` seeker, `r` referrer work-email, `w` work-email code inside the portal), the send's
 * latency, its outcome, the request id when the sender returned one, and the OTP tables' own one-way
 * address fingerprint. `Cache-Control: no-store`, because it is a live operational record.
 */
export type AdminOtpSendDeps = {
  resolveIdentity: (req: Request) => Promise<{ account: { id: number; role?: string } } | undefined>;
  readRows?: (options: { limit?: number }) => Promise<OtpSendRow[]>;
};

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export function registerAdminOtpSendRoutes(app: Express, deps: AdminOtpSendDeps) {
  const readRows = deps.readRows ?? readOtpSendRows;
  app.get("/api/admin/otp-sends", async (req: Request, res) => {
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in required" });
      if (identity.account.role !== "admin") return res.status(403).json({ error: "Admin only" });
      const raw = typeof req.query.limit === "string" ? Number(req.query.limit) : NaN;
      const limit = Number.isFinite(raw) ? Math.min(Math.max(Math.trunc(raw), 1), MAX_LIMIT) : DEFAULT_LIMIT;
      const rows = await readRows({ limit });
      res.set("Cache-Control", "no-store");
      return res.json({
        rows: rows.map(row => ({
          id: row.id, event: row.event, plane: row.plane, latencyMs: row.latencyMs, outcome: row.outcome,
          requestId: row.requestId, addressHash: row.addressHash,
          createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
        })),
      });
    } catch {
      return res.status(500).json({ error: "The send record could not be read" });
    }
  });
}
