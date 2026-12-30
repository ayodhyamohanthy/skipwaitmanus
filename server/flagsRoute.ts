import type { Express, Request, Response } from "express";
import { runtimeFlagReadings } from "../shared/flagReport";
import { demoTestBillingEnabled } from "./demoTestBilling";
import { freeCreditsRequireCardValidation } from "./billingSettings";

/**
 * FLAGS-endpoint (29 Dec 2026): a read-only answer to "which switches is the served build actually running with".
 *
 * Two switches are read through the code that consumes them rather than from a list, so the answer cannot drift from
 * behaviour: `DEMO_TEST_BILLING_ENABLED` (server/demoTestBilling.ts) and `FREE_CREDITS_REQUIRE_CARD_VALIDATION`
 * (server/billingSettings.ts). Their source is "env" when the variable parses to a boolean, otherwise "constant" -
 * the value their own reader falls back to.
 *
 * Admin only, behind the same session `/api/admin/users` uses. The 28 Dec draft mounted this publicly with the comment
 * "No auth: these are switches about features, not user data", and that reasoning does not hold: on a public route it
 * hands anyone the complete switch state of the product plus the release commit, which is reconnaissance rather than a
 * feature. The reader is an admin checking production without opening the database. No token, no dev-only path and no
 * second gate: the admin session that already exists.
 *
 * Booleans and source strings only - no wrangler literals, no secret values, no config dump.
 */
const COMPILE_TIME_FLAGS = [
  { name: "DEMO_TEST_BILLING_ENABLED", read: (env: NodeJS.ProcessEnv) => demoTestBillingEnabled(env) },
  { name: "FREE_CREDITS_REQUIRE_CARD_VALIDATION", read: (env: NodeJS.ProcessEnv) => freeCreditsRequireCardValidation(env) },
] as const;

export type FlagReading = { value: boolean; source: "env" | "build" | "constant" };

export function readFlags(env: NodeJS.ProcessEnv = process.env): Record<string, FlagReading> {
  const flags: Record<string, FlagReading> = runtimeFlagReadings();
  for (const flag of COMPILE_TIME_FLAGS) {
    const raw = (env[flag.name] ?? "").trim().toLowerCase();
    const parsed = raw === "true" || raw === "1" || raw === "on" ? true : raw === "false" || raw === "0" || raw === "off" ? false : undefined;
    flags[flag.name] = { value: flag.read(env), source: parsed === undefined ? "constant" : "env" };
  }
  return flags;
}

/** The identity shape this route needs: the same resolver every other private route takes. */
export type FlagsRouteDeps = {
  resolveIdentity: (req: Request) => Promise<{ account?: { role?: string | null } | null } | null | undefined>;
  /** The commit the served build reports, from the same file the health route reads. */
  releaseCommit: () => Promise<string>;
};

export function registerFlagsRoute(app: Express, deps: FlagsRouteDeps): void {
  app.get("/api/flags", async (req: Request, res: Response) => {
    // Same check as server/adminSupportRoutes.ts: no identity and a non-admin are both refused, and neither learns
    // whether the route would have had anything to say.
    const identity = await deps.resolveIdentity(req);
    if (!identity || identity.account?.role !== "admin") {
      res.status(403).json({ error: "Administrator access is required" });
      return;
    }
    const commit = await deps.releaseCommit();
    res.set("Cache-Control", "no-store");
    res.json({ flags: readFlags(), commit: commit || "legacy" });
  });
}
