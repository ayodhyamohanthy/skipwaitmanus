import type { Express, Request, Response } from "express";
import { runtimeFlagReadings } from "../shared/flagReport";
import { demoTestBillingEnabled } from "./demoTestBilling";
import { freeCreditsRequireCardValidation } from "./billingSettings";

/**
 * FLAGS-endpoint (owner-requested): a read-only answer to "which switches is the served build actually running with".
 *
 * Two switches are read through the code that consumes them rather than from a list, so the answer cannot drift from
 * behaviour: `DEMO_TEST_BILLING_ENABLED` (server/demoTestBilling.ts) and `FREE_CREDITS_REQUIRE_CARD_VALIDATION`
 * (server/billingSettings.ts). Their source is "env" when the variable parses to a boolean, otherwise "constant" -
 * the value their own reader falls back to.
 *
 * No auth: these are switches about features, not user data. Booleans and source strings only - no wrangler literals,
 * no secret values, no config dump.
 */
const COMPILE_TIME_FLAGS = [
  { name: "DEMO_TEST_BILLING_ENABLED", read: (env: NodeJS.ProcessEnv) => demoTestBillingEnabled(env) },
  { name: "FREE_CREDITS_REQUIRE_CARD_VALIDATION", read: (env: NodeJS.ProcessEnv) => freeCreditsRequireCardValidation(env) },
] as const;

export function readFlags(env: NodeJS.ProcessEnv = process.env): Record<string, { value: boolean; source: "env" | "build" | "constant" }> {
  const flags: Record<string, { value: boolean; source: "env" | "build" | "constant" }> = runtimeFlagReadings();
  for (const flag of COMPILE_TIME_FLAGS) {
    const raw = (env[flag.name] ?? "").trim().toLowerCase();
    const parsed = raw === "true" || raw === "1" || raw === "on" ? true : raw === "false" || raw === "0" || raw === "off" ? false : undefined;
    flags[flag.name] = { value: flag.read(env), source: parsed === undefined ? "constant" : "env" };
  }
  return flags;
}

export function registerFlagsRoute(app: Express): void {
  app.get("/api/flags", (_req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    res.json({ flags: readFlags(), commit: (process.env.API_RELEASE ?? "").trim() || "legacy" });
  });
}
