// WARM-ui (D-475): GET /api/account/own-employer-domains. Read-only and private: the verified work-email domains of
// the signed-in canonical person (every linked login, PRIVACY-own-employer-guard's reads), so /warm-paths can leave
// the person's own employer out of their matches. Domains only, never an address; answers 404 while the switch is off.
import type { Express, Request } from "express";
import { normalizeEmployerDomain, type PersonWorkEmail } from "../shared/ownEmployer";
import { WARM_PATH_FINDER_ENABLED } from "../shared/warmPathFinder";
import { WARM_OWN_DOMAINS_PATH, type WarmOwnDomainsResponse } from "../shared/warmPathDomains";
import { drizzleOwnEmployerStore, type OwnEmployerStore } from "./ownEmployerGuard";
import { captureServerError } from "./sentry";

export type WarmOwnDomainsStore = Pick<OwnEmployerStore, "personUserIds" | "verifiedWorkEmails">;

/** Verified rows only, normalized, once each, in a stable order. An unverified work email never counts. */
export function ownEmployerDomainsOf(workEmails: readonly PersonWorkEmail[]): string[] {
  const domains = new Set<string>();
  for (const { workEmailDomain, workEmailVerifiedAt } of workEmails) {
    if (workEmailVerifiedAt === null || workEmailDomain === null) continue;
    const domain = normalizeEmployerDomain(workEmailDomain);
    if (domain.includes(".")) domains.add(domain);
  }
  return Array.from(domains).sort();
}

/** The verified employer domains of a user's whole canonical person, from the store's own
 * person and work-email reads. Shared by the person's `/api/account/own-employer-domains`
 * route and the agent dep so verification, normalization, dedupe and ordering stay one path
 * (D-475, D-121000). */
export async function loadOwnEmployerDomains(userId: number, store: WarmOwnDomainsStore): Promise<string[]> {
  return ownEmployerDomainsOf(await store.verifiedWorkEmails(await store.personUserIds(userId)));
}

export type WarmPathDomainsRouteDeps = {
  resolveIdentity(req: Request): Promise<{ account: { id: number } } | undefined>;
  enabled?: () => boolean;
  store?: () => Promise<WarmOwnDomainsStore | null>;
};

async function defaultStore(): Promise<WarmOwnDomainsStore | null> {
  const { getDb } = await import("./db");
  const db = await getDb();
  return db ? drizzleOwnEmployerStore(db) : null;
}

export function registerWarmPathDomainsRoute(app: Express, deps: WarmPathDomainsRouteDeps): void {
  const enabled = deps.enabled ?? (() => WARM_PATH_FINDER_ENABLED);
  const loadStore = deps.store ?? defaultStore;
  app.get(WARM_OWN_DOMAINS_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in to continue" });
      const store = await loadStore();
      if (!store) return res.status(503).json({ error: "We could not check your employer right now. Try again." });
      const body: WarmOwnDomainsResponse = { domains: await loadOwnEmployerDomains(identity.account.id, store) };
      return res.json(body);
    } catch (error) {
      captureServerError(error, { area: "warm_path_domains" });
      return res.status(500).json({ error: "We could not check your employer right now. Try again." });
    }
  });
}
