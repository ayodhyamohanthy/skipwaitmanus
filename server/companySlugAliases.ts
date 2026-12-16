// EXPLORE-clean-slugs (0149): a company page's address is its name, not a machine hash. Every address
// that was public before the rename keeps working through a 301, so search results and shared links do
// not dead-end. The alias table is written only by the migration; this module reads it.
import { eq } from "drizzle-orm";
import type { Express, NextFunction, Request, Response } from "express";
import { companies, companySlugAliases } from "../drizzle/schema";
import { getDb } from "./db";

const CACHE_TTL_MS = 60_000;

let cached: { loadedAt: number; aliases: Map<string, string> } | null = null;

/** Retired slug -> current slug. Cached briefly: aliases change only when a migration runs. */
export async function retiredCompanySlugMap(now = Date.now()): Promise<Map<string, string>> {
  if (cached && now - cached.loadedAt < CACHE_TTL_MS) return cached.aliases;
  const db = await getDb();
  if (!db) return cached?.aliases ?? new Map();
  const rows = await db.select({ retired: companySlugAliases.retiredSlug, current: companies.slug })
    .from(companySlugAliases)
    .innerJoin(companies, eq(companies.id, companySlugAliases.companyId));
  const aliases = new Map(rows.map(row => [row.retired, row.current]));
  cached = { loadedAt: now, aliases };
  return aliases;
}

/** The company a retired slug now belongs to, or undefined when the slug was never retired. */
export async function retiredCompanySlugTarget(slug: string): Promise<string | undefined> {
  try {
    return (await retiredCompanySlugMap()).get(slug.toLowerCase());
  } catch {
    return undefined;
  }
}

/** Test seam: forget the cached map. */
export function resetCompanySlugAliasCache(): void {
  cached = null;
}

const wantsDocument = (req: Request): boolean => String(req.headers.accept ?? "").toLowerCase().includes("text/html");

/**
 * A GET on a retired slug answers 301 to the company's current address, before the SPA is served.
 * Only document requests redirect: an API or JSON caller gets the ordinary route result, and a
 * lookup failure falls through rather than turning a page view into an error.
 */
export function createCompanySlugRedirect(lookup: (slug: string) => Promise<string | undefined>) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!wantsDocument(req)) return next();
      const requested = String(req.params.slug ?? "").toLowerCase();
      if (!requested) return next();
      const target = await lookup(requested);
      if (!target || target === requested) return next();
      const queryStart = req.originalUrl.indexOf("?");
      const query = queryStart === -1 ? "" : req.originalUrl.slice(queryStart);
      res.redirect(301, `/explore/${encodeURIComponent(target)}${query}`);
    } catch {
      next();
    }
  };
}

export function registerCompanySlugRedirects(app: Express): void {
  app.get("/explore/:slug", createCompanySlugRedirect(async slug => (await retiredCompanySlugMap()).get(slug)));
}
