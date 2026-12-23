// P0-container-capacity / #4769: make a slow money path reproducible.
//
// A page that needs a server answer before it shows a purchase control is only
// safe if it still shows that control when the answer is late. Holding a route
// is the only way to produce that state on demand; a fast local server never
// will. The delay is per endpoint so the next slow-money-path regression reuses
// this instead of growing its own copy.
//
// Usage:
//   await holdRoutes(page, [{ path: "/api/chargebee/banded/offer", delayMs: 20_000 }]);
//   await page.goto("/plans");
//
// Defaults come from the environment so a CI job can stretch or shorten the
// hold without editing a spec:
//   E2E_SLOW_ROUTE_DELAY_MS  fallback delay for any route without its own value
//   E2E_SLOW_ROUTES          comma list of path prefixes to hold
import type { Page, Route } from "playwright/test";

export interface HeldRoute {
  /** Path prefix to hold, matched against the request pathname. */
  path: string;
  /** How long to hold the answer, in milliseconds. */
  delayMs?: number;
  /**
   * What the page finally receives:
   * - "delay" (default) holds the answer and then lets the real request through, so the
   *   page gets a late success;
   * - "abort" never lets it through and fails the request at the network layer, which is
   *   the other half of the reported failure: a fetch that never answers at all.
   */
  mode?: "delay" | "abort";
}

export const DEFAULT_SLOW_ROUTE_DELAY_MS = 20_000;

function delayFromEnv(): number {
  const raw = Number(process.env.E2E_SLOW_ROUTE_DELAY_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_SLOW_ROUTE_DELAY_MS;
}

/** Routes the environment asks to hold, as `{ path, delayMs }`. */
export function heldRoutesFromEnv(): HeldRoute[] {
  const list = (process.env.E2E_SLOW_ROUTES ?? "").split(",").map(entry => entry.trim()).filter(Boolean);
  return list.map(path => ({ path, delayMs: delayFromEnv() }));
}

/**
 * Hold each route's answer for its delay, then let the real request continue.
 * The request is not faked and no response is invented: the server's own answer
 * arrives late, which is exactly the production failure being reproduced.
 */
export async function holdRoutes(page: Page, routes: HeldRoute[]): Promise<void> {
  for (const route of routes) {
    const delayMs = route.delayMs ?? delayFromEnv();
    await page.route(`**${route.path}*`, async (handler: Route) => {
      await new Promise(resolve => setTimeout(resolve, delayMs));
      if (route.mode === "abort") {
        await handler.abort("failed").catch(() => undefined);
        return;
      }
      await handler.continue().catch(() => undefined);
    });
  }
}

/** True while a held route has not answered yet: used to assert the pending state. */
export async function offerStillPending(page: Page, path: string): Promise<boolean> {
  return await page.evaluate(prefix => {
    const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    return !entries.some(entry => entry.name.includes(prefix) && entry.responseEnd > 0);
  }, path);
}
