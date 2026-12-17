import type { Express, Request } from "express";
import { EDGE_COUNTRY_HEADER, regionFromHeader } from "../shared/billingRegion";
import { planCatalogResponse, sellableItemPrices } from "../shared/billingCatalog";
import { priceAvailability, type AvailabilityDeps } from "./billingAvailability";
import { indiaGstRegistered, humanReviewersStaffed, usdRecurringConfirmed } from "./billingSettings";
import { resolveChargebeeRuntime } from "./chargebeeEnvironment";

/**
 * GET /api/plans/catalog — the public price book, in the caller's region.
 *
 * Public and unauthenticated: the Prices page renders real prices before
 * sign-in, and no personal data is involved. The region comes from the
 * Worker-set `CF-IPCountry` header (src/worker.ts rewrites it from the edge's
 * own request.cf.country, so a caller cannot pick a region by sending the
 * header); anything other than IN reads as the one global USD price.
 *
 * `available` answers whether the owner has already created that Chargebee item
 * price at the catalog amount. Checkout re-checks the same question before it
 * opens a hosted page, so a stale "true" here can never charge the wrong price.
 *
 * When a whole probe round fails (the provider did not answer for any price),
 * the route serves the last round it could resolve instead of an error: the
 * Prices page keeps rendering during a Chargebee slowdown, and the 8s+ outage
 * windows become a stale availability hint, never a wrong charge. Only a
 * server that has never resolved a round answers 503.
 */

export type PlansCatalogDeps = {
  /** Chargebee credentials for the current request, or null when billing is not configured. */
  credentials?: (req: Request) => AvailabilityDeps["credentials"];
  /** Overridable for tests: which item price ids are live. */
  availableFor?: (req: Request) => Promise<(itemPriceId: string) => boolean> | ((itemPriceId: string) => boolean);
  /** Overridable for tests: how the provider is asked about one item price. */
  lookup?: AvailabilityDeps["lookup"];
  /** Overridable for tests: the budget for one probe. */
  probeTimeoutMs?: number;
  indiaGstRegistered?: () => boolean;
  usdRecurringConfirmed?: () => boolean;
  humanReviewersStaffed?: () => boolean;
  /** Cache seconds for the public response; prices change only when the owner edits Chargebee. */
  maxAgeSeconds?: number;
  /** How long a public request waits for the provider before answering with the last round it knows. */
  responseDeadlineMs?: number;
};

const DEFAULT_MAX_AGE_SECONDS = 300;
/**
 * How long a public price request waits on the provider before it stops waiting.
 *
 * The probe itself is bounded at PROBE_DEADLINE_MS (15s) because a live cold
 * resolve of the whole catalog measured 7.0-7.6s, but a visitor must not stand
 * in that queue: an unanswered provider is answered from the last round this
 * server resolved, and only a server that has never resolved one says so. The
 * probe keeps running either way, so the next request (the page retries) is warm.
 */
const DEFAULT_RESPONSE_DEADLINE_MS = 5_000;
const UNREACHABLE_BODY = { error: "Prices are unavailable right now. Try again in a moment." } as const;

type ResolvedAvailability = { available: (itemPriceId: string) => boolean; unreachable: boolean; stale: boolean };

/** Last-known-good availability for one registered route: the available ids from the most recent round the provider answered. */
export type LastGoodAvailability = { current: ReadonlySet<string> | null };

async function resolveAvailable(req: Request, deps: PlansCatalogDeps, lastGood: LastGoodAvailability): Promise<ResolvedAvailability> {
  if (deps.availableFor) {
    const answer = await deps.availableFor(req);
    return { available: typeof answer === "function" ? answer : () => false, unreachable: false, stale: false };
  }
  let credentials: AvailabilityDeps["credentials"] = null;
  try {
    credentials = deps.credentials ? deps.credentials(req) : resolveChargebeeRuntime(req.hostname);
  } catch {
    credentials = null;
  }
  const prices = sellableItemPrices();
  const verdicts = await priceAvailability(prices, { credentials, lookup: deps.lookup, probeTimeoutMs: deps.probeTimeoutMs });
  // Every price unanswerable while billing is configured means the provider could
  // not be reached. Saying "not on sale yet" would be a false claim about the
  // owner's catalog, so the route falls back to the last round it could resolve,
  // and only says it cannot read prices right now when there is no such round.
  if (credentials && prices.length > 0 && verdicts.unknown.size === prices.length) {
    if (lastGood.current) return { available: itemPriceId => lastGood.current!.has(itemPriceId), unreachable: false, stale: true };
    return { available: () => false, unreachable: true, stale: false };
  }
  lastGood.current = new Set(verdicts.available);
  return { available: itemPriceId => verdicts.available.has(itemPriceId), unreachable: false, stale: false };
}

/** The work's answer, or null when it has not settled within `ms`; the work keeps running. */
function settleWithin<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>(resolve => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      value => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });
}

/**
 * Resolve one round at boot so a fresh container does not meet its first visitor
 * with nothing. It is the same probe the route runs, with the same credentials;
 * a failure here is the "unknown" the route already handles, so it changes no
 * answer, it only means the first request does not have to wait for one.
 */
async function warmAvailability(deps: PlansCatalogDeps, lastGood: LastGoodAvailability): Promise<void> {
  if (deps.availableFor || deps.credentials) return;
  const prices = sellableItemPrices();
  if (!prices.length) return;
  let credentials: AvailabilityDeps["credentials"] = null;
  try { credentials = resolveChargebeeRuntime(undefined); } catch { return; }
  if (!credentials) return;
  const verdicts = await priceAvailability(prices, { credentials, lookup: deps.lookup, probeTimeoutMs: deps.probeTimeoutMs });
  if (verdicts.unknown.size < prices.length) lastGood.current = new Set(verdicts.available);
}

export function registerPlansCatalogRoutes(app: Express, deps: PlansCatalogDeps = {}): void {
  const lastGood: LastGoodAvailability = { current: null };
  setTimeout(() => { void warmAvailability(deps, lastGood).catch(() => undefined); }, 0);
  app.get("/api/plans/catalog", async (req, res) => {
    try {
      const region = regionFromHeader(req.headers[EDGE_COUNTRY_HEADER]);
      const settled = await settleWithin(resolveAvailable(req, deps, lastGood), deps.responseDeadlineMs ?? DEFAULT_RESPONSE_DEADLINE_MS);
      // The provider has not answered within the deadline. Serve the last round this
      // server resolved rather than a claim about the owner's catalog, and say the
      // price book is unreadable only when there is no such round yet.
      const known = lastGood.current;
      const { available, unreachable, stale } = settled ?? (known
        ? { available: (itemPriceId: string) => known.has(itemPriceId), unreachable: false, stale: true }
        : { available: () => false, unreachable: true, stale: false });
      if (unreachable) {
        res.set("Cache-Control", "no-store").status(503).json(UNREACHABLE_BODY);
        return;
      }
      const catalog = planCatalogResponse({
        region,
        available,
        usdRecurringConfirmed: (deps.usdRecurringConfirmed ?? usdRecurringConfirmed)(),
        sessionsStaffed: (deps.humanReviewersStaffed ?? humanReviewersStaffed)(),
        indiaGstRegistered: (deps.indiaGstRegistered ?? indiaGstRegistered)(),
      });
      // Public prices, no personal data: shareable and cheap to cache. Availability
      // itself is cached in-process (server/billingAvailability.ts). A stale answer
      // is never cached, so recovery is visible as soon as the provider answers.
      res.set("Cache-Control", stale ? "no-store" : `public, max-age=${deps.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS}`);
      res.json(catalog);
    } catch {
      res.set("Cache-Control", "no-store").status(503).json(UNREACHABLE_BODY);
    }
  });
}
