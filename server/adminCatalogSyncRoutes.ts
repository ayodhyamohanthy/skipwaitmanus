// Admin-only Chargebee catalog sync (D-069): GET a read-only dry run, POST one
// apply of the reviewed plan. Signed-out and non-admin callers get nothing and
// no provider call is made; the apply body must be JSON and confirm the site.
//
// CATALOG-sync-test-site (27 Dec 2026): both routes take an optional
// ?environment=test selector, because the demo path sells on the TEST site and
// the process pair in production is live. It widens an admin billing route, so
// the widening is one direction only and it is checked before any provider call:
// a live process may reach the test pair, a test-configured process may reach
// nothing but its own, and the apply still refuses unless the operator typed the
// name of the site that was actually resolved.
import type { Express, Request, Response } from "express";
import { catalogSyncApplyRequestSchema } from "../shared/catalogSync";
import { clearPriceAvailabilityCache } from "./billingAvailability";
import { currentChargebeeSite, isChargebeeNotConfiguredError, type ChargebeeSite } from "./chargebeeApi";
import { resolveBillingEnvironment } from "./chargebeeEnvironment";
import { applyCatalogSync, buildCatalogSyncDryRun, type CatalogSyncActivity } from "./catalogSyncApply";
import { createChargebeeCatalogApi, type CatalogApi } from "./chargebeeCatalogApi";

export type AdminCatalogSyncDeps = {
  resolveIdentity(req: Request): Promise<{ account: { id: number; role?: string } } | undefined>;
  recordActivity(entry: CatalogSyncActivity): Promise<void>;
  site?: () => ChargebeeSite;
  api?: (site: ChargebeeSite) => CatalogApi;
  reportError(error: unknown, context?: Record<string, unknown>): void;
};

const DRY_RUN_PATH = "/api/admin/billing/catalog-sync";
const APPLY_PATH = "/api/admin/billing/catalog-sync/apply";
const NOT_CONFIGURED = { error: "Chargebee is not configured", code: "not_configured" } as const;
const UNREADABLE = { error: "Chargebee could not be read. Nothing was changed.", code: "provider_unreadable" } as const;

/** A request for an environment this process may not reach. Answered as 403 before any provider call. */
class CatalogSyncEnvironmentRefused extends Error {}

type CatalogSyncEnvironment = "test" | "live";

export function registerAdminCatalogSyncRoutes(app: Express, deps: AdminCatalogSyncDeps): void {
  /** One apply at a time in this process; the run is short and audited. */
  let applying = false;

  const adminIdentity = async (req: Request) => {
    const identity = await deps.resolveIdentity(req);
    return identity && identity.account.role === "admin" ? identity : undefined;
  };

  const resolveSite = (): ChargebeeSite => (deps.site ? deps.site() : currentChargebeeSite());

  /**
   * The pair this request targets. The process pair is the default, and a test-configured process can
   * reach nothing else. The test pair is reachable from a live process only, because that is the only
   * process holding both credential sets, and only when the caller names it. Everything here runs before
   * a provider call, so a refused environment costs nothing and touches nothing.
   */
  const resolveSiteFor = (requested: CatalogSyncEnvironment | undefined): ChargebeeSite => {
    const processEnvironment = resolveBillingEnvironment();
    const wanted = requested ?? processEnvironment;
    if (wanted === processEnvironment) return resolveSite();
    if (processEnvironment !== "live" || wanted !== "test") {
      throw new CatalogSyncEnvironmentRefused(`A ${processEnvironment} process cannot run the catalog sync against the ${wanted} site.`);
    }
    const site = (process.env.CHARGEBEE_SITE ?? "").trim();
    const apiKey = process.env.CHARGEBEE_API_KEY;
    if (!site || !apiKey) throw new Error("Chargebee API key/site is not configured");
    return { site, apiKey, environment: "test" };
  };

  /** The environment the caller named: undefined when they named none, null when the name is not one we have. */
  const requestedEnvironment = (req: Request): CatalogSyncEnvironment | null | undefined => {
    const raw = req.query.environment;
    if (raw === undefined) return undefined;
    if (raw === "test" || raw === "live") return raw;
    return null;
  };
  const apiFor = (site: ChargebeeSite): CatalogApi => (deps.api ? deps.api(site) : createChargebeeCatalogApi({ site: site.site, apiKey: site.apiKey }));

  /** The resolved site, or a response body the caller sends back unchanged. */
  const configuredSite = (res: Response, requested?: CatalogSyncEnvironment): ChargebeeSite | undefined => {
    try {
      return resolveSiteFor(requested);
    } catch (error) {
      if (error instanceof CatalogSyncEnvironmentRefused) {
        res.status(403).json({ error: error.message, code: "environment_not_allowed" });
        return undefined;
      }
      if (isChargebeeNotConfiguredError(error)) {
        res.status(503).json(NOT_CONFIGURED);
        return undefined;
      }
      deps.reportError(error, { step: "catalog_sync_site" });
      res.status(502).json(UNREADABLE);
      return undefined;
    }
  };

  app.get(DRY_RUN_PATH, async (req, res) => {
    const identity = await adminIdentity(req);
    if (!identity) return res.status(403).json({ error: "Administrator access is required" });
    const requested = requestedEnvironment(req);
    if (requested === null) return res.status(400).json({ error: "environment must be test or live", code: "invalid_environment" });
    const site = configuredSite(res, requested);
    if (!site) return;
    try {
      const dryRun = await buildCatalogSyncDryRun({ api: apiFor(site), site });
      res.set("Cache-Control", "no-store").json(dryRun);
    } catch (error) {
      deps.reportError(error, { step: "catalog_sync_dry_run" });
      res.status(502).json(UNREADABLE);
    }
  });

  app.post(APPLY_PATH, async (req, res) => {
    const identity = await adminIdentity(req);
    if (!identity) return res.status(403).json({ error: "Administrator access is required" });
    const requested = requestedEnvironment(req);
    if (requested === null) return res.status(400).json({ error: "environment must be test or live", code: "invalid_environment" });
    const site = configuredSite(res, requested);
    if (!site) return;
    if (!req.is("application/json")) return res.status(415).json({ error: "Send the apply request as JSON.", code: "invalid_request" });
    const parsed = catalogSyncApplyRequestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "The apply request is not valid.", code: "invalid_request" });
    if (applying) return res.status(409).json({ error: "Another catalog sync is running. Wait for it to finish.", code: "apply_in_progress" });

    applying = true;
    try {
      const result = await applyCatalogSync(parsed.data, {
        api: apiFor(site),
        site,
        actorUserId: identity.account.id,
        // Both facts, side by side: what was asked for, and what the apply resolved to and wrote to.
        record: (entry) => deps.recordActivity({
          ...entry,
          metadata: { ...entry.metadata, requestedEnvironment: requested ?? resolveBillingEnvironment() },
        }),
        reportError: deps.reportError,
      });
      if (result.status === "refused") {
        if (result.code === "site_mismatch") return res.status(400).json({ error: result.message, code: result.code });
        if (result.code === "stale_plan") return res.status(409).json({ error: result.message, code: result.code, currentHash: result.currentHash });
        return res.status(503).json({ error: result.message, code: result.code });
      }
      // The public catalog caches availability for minutes; a fresh apply invalidates it.
      clearPriceAvailabilityCache();
      res.set("Cache-Control", "no-store").json(result.report);
    } finally {
      applying = false;
    }
  });
}
