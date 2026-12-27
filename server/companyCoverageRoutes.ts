import type { Express } from "express";
import {
  COMPANY_COVERAGE_DOMAIN_PATTERN, COMPANY_COVERAGE_LIMIT, COMPANY_COVERAGE_PATH,
  COMPANY_COVERAGE_WINDOW_MS, companyCoverageResponseSchema, normalizeCoverageDomain,
  type CompanyCoverageResponse,
} from "../shared/companyCoverage";
import { getDomainReferrerPresence, resolveCompanyIdentities } from "./companyDirectory";
import { captureServerError } from "./sentry";

export interface CompanyCoverageRouteDeps {
  /** The directory's presence for one domain (same rule as /api/companies/:slug). */
  presence?: (domain: string) => Promise<"present" | "none">;
  /** Display name for a registered domain, when the directory knows it. */
  companyName?: (domain: string) => Promise<string | undefined>;
  /** Directory slug for a registered domain, when the directory knows it. */
  companySlug?: (domain: string) => Promise<string | undefined>;
  now?: () => number;
}

/** SELECT-only: presence, a display name and a slug. No person, email, count or request is read (D-174). */
export async function readCompanyCoverage(domain: string, deps: CompanyCoverageRouteDeps = {}): Promise<CompanyCoverageResponse> {
  const presence = deps.presence ?? getDomainReferrerPresence;
  const identityOf = async (value: string) => {
    try { return (await resolveCompanyIdentities([value])).get(value); } catch { return undefined; }
  };
  const [state, identity] = await Promise.all([
    presence(domain),
    deps.companyName || deps.companySlug ? Promise.resolve(undefined) : identityOf(domain),
  ]);
  const name = deps.companyName ? await deps.companyName(domain).catch(() => undefined) : identity?.name;
  const slug = deps.companySlug ? await deps.companySlug(domain).catch(() => undefined) : identity?.slug;
  const companyName = typeof name === "string" && name.trim() ? name.trim() : undefined;
  const companySlug = typeof slug === "string" && slug.trim() ? slug.trim() : undefined;
  return companyCoverageResponseSchema.parse({
    domain,
    state: state === "present" ? "covered" : "waiting",
    ...(companyName ? { companyName } : {}),
    ...(companySlug ? { companySlug } : {}),
  });
}

/**
 * ACTIVATION-coverage-before-resume (#99): the coarse coverage answer the /start step shows
 * before the resume, so a seeker never spends a resume and a sign-in on a company nobody can
 * review yet. Read-only, public, rate limited per client, and it exposes no personal data.
 */
export function registerCompanyCoverageRoutes(app: Express, deps: CompanyCoverageRouteDeps = {}): void {
  const now = deps.now ?? Date.now;
  const hits = new Map<string, { start: number; count: number }>();
  const maxClients = 5_000;
  let requests = 0;

  app.get(`${COMPANY_COVERAGE_PATH}/:domain`, async (req, res) => {
    res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });

    const at = now();
    if (++requests % 100 === 0 || hits.size >= maxClients) {
      hits.forEach((hit, key) => { if (at - hit.start >= COMPANY_COVERAGE_WINDOW_MS) hits.delete(key); });
    }
    const client = req.ip || req.socket.remoteAddress || "unidentified";
    const hit = hits.get(client);
    if ((hit && at - hit.start < COMPANY_COVERAGE_WINDOW_MS && hit.count >= COMPANY_COVERAGE_LIMIT) || (!hit && hits.size >= maxClients)) {
      const until = hit ? hit.start + COMPANY_COVERAGE_WINDOW_MS : at + COMPANY_COVERAGE_WINDOW_MS;
      res.set("Retry-After", String(Math.max(1, Math.ceil((until - at) / 1_000))));
      return res.status(429).json({ error: "Too many checks. Wait a moment, then try again." });
    }
    hits.set(client, !hit || at - hit.start >= COMPANY_COVERAGE_WINDOW_MS ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });

    const domain = normalizeCoverageDomain(String(req.params.domain ?? ""));
    if (domain.length > 253 || !COMPANY_COVERAGE_DOMAIN_PATTERN.test(domain)) {
      return res.status(400).json({ error: "That is not a company domain" });
    }
    try {
      return res.json(await readCompanyCoverage(domain, deps));
    } catch {
      captureServerError(new Error("Company coverage lookup failed"), { area: "company_coverage", reason: "lookup_failed" });
      return res.status(503).json({ error: "We could not check this company right now" });
    }
  });
}
