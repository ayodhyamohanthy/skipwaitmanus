// RADAR-seeker-home (D-552, packet docs/plans/STICKY-homes.md): the signed-in
// seeker's home at /radar. Composes data that already exists (no new schema):
// target companies from saved alerts, Open to referrals and requested companies;
// per company new open roles since the dated window, honest insider coverage
// (D-439), circle coverage only while circles are on, and the seeker's latest
// request state. No invented counts, no ranking, no badge (D-086, D-176).
import type { Express, Request, Response } from "express";
import { and, desc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { catalogJobs, jobs, openReferralConsents, openReferralTargets, referralRequests, seekerJobAlerts, users } from "../drizzle/schema";
import { OPEN_TO_REFERRALS_ENABLED } from "../shared/openToReferrals";
import { REFERRAL_CIRCLES_ENABLED } from "../shared/referralCircles";
import {
  SEEKER_RADAR_LOAD_ERROR, SEEKER_RADAR_MAX_ROLES_PER_COMPANY, SEEKER_RADAR_MAX_TARGETS, SEEKER_RADAR_PATH,
  SEEKER_RADAR_SIGN_IN_ERROR, radarRequestStateSchema, radarRoleSchema, radarTargetSchema,
  resolveRadarSince, seekerRadarQuerySchema, seekerRadarSchema,
  type RadarRequestState, type SeekerRadar,
} from "../shared/seekerRadar";
import { computePresentCompanyIds } from "./companyDirectory";
import { resolveCompanySource } from "./companyDirectorySource";
import { createReferralCircleStore } from "./referralCirclesStore";
import { getDb } from "./db";
import { captureServerError } from "./sentry";

type RadarSource = "saved_alert" | "open_to_referrals" | "requested";
const SOURCE_ORDER: readonly RadarSource[] = ["saved_alert", "open_to_referrals", "requested"];

export type RadarCompanyRow = { id: number; slug: string; name: string; status: string };
export type RadarDomainRow = { companyId: number; domain: string };

export type BuildSeekerRadarInput = {
  nowMs: number;
  since: string;
  companies: readonly RadarCompanyRow[];
  domains: readonly RadarDomainRow[];
  presentCompanyIds: ReadonlySet<number>;
  alertCompanySlugs: readonly string[];
  openCompanyIds: readonly number[];
  requests: ReadonlyArray<{ companyDomain: string; status: string; updatedAt: Date | string }>;
  roles: ReadonlyArray<{ id: number; companyId: number; title: string; rawLocation: string | null; applyUrl: string; publishedAt: Date | string | null }>;
  circleCompanySlugs: ReadonlySet<string> | null;
};

const normalizeDomain = (value: string) => value.trim().toLowerCase().replace(/^www\./, "");
const isoOf = (value: Date | string | null): string | null => {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};
const requestedState = (status: string): RadarRequestState | null => {
  const parsed = radarRequestStateSchema.safeParse(status);
  return parsed.success ? parsed.data : null;
};

/** Pure assembly of the strict radar payload from plain rows; the route validates it again at the wire. */
export function buildSeekerRadar(input: BuildSeekerRadarInput): SeekerRadar {
  const listed = input.companies.filter(company => company.status === "listed");
  const bySlug = new Map(listed.map(company => [company.slug, company]));
  const byId = new Map(listed.map(company => [company.id, company]));
  const domainToCompany = new Map<string, RadarCompanyRow>();
  const companyDomainsById = new Map<number, string[]>();
  for (const row of input.domains) {
    const company = byId.get(row.companyId);
    if (!company) continue;
    const domain = normalizeDomain(row.domain);
    if (domain && !domainToCompany.has(domain)) domainToCompany.set(domain, company);
    if (domain) companyDomainsById.set(company.id, [...(companyDomainsById.get(company.id) ?? []), domain]);
  }

  const sourcesByCompany = new Map<number, Set<RadarSource>>();
  const add = (companyId: number, source: RadarSource) => {
    const set = sourcesByCompany.get(companyId) ?? new Set<RadarSource>();
    set.add(source);
    sourcesByCompany.set(companyId, set);
  };
  for (const slug of input.alertCompanySlugs) {
    const company = bySlug.get(slug);
    if (company) add(company.id, "saved_alert");
  }
  for (const companyId of input.openCompanyIds) if (byId.has(companyId)) add(companyId, "open_to_referrals");
  for (const request of input.requests) {
    const company = domainToCompany.get(normalizeDomain(request.companyDomain));
    if (company) add(company.id, "requested");
  }

  const latestRequest = new Map<number, { status: string; updatedAt: number }>();
  for (const request of input.requests) {
    const company = domainToCompany.get(normalizeDomain(request.companyDomain));
    if (!company) continue;
    const time = Date.parse(isoOf(request.updatedAt) ?? "");
    if (!Number.isFinite(time)) continue;
    const current = latestRequest.get(company.id);
    if (!current || time > current.updatedAt) latestRequest.set(company.id, { status: request.status, updatedAt: time });
  }

  const rolesByCompany = new Map<number, Array<{ id: number; title: string; location: string | null; applyUrl: string; publishedAt: string | null }>>();
  for (const role of input.roles) {
    if (!byId.has(role.companyId)) continue;
    const rawLocation = role.rawLocation?.trim() ?? "";
    const parsed = radarRoleSchema.safeParse({
      id: role.id,
      title: role.title.trim(),
      location: rawLocation ? rawLocation.slice(0, 300) : null,
      applyUrl: role.applyUrl,
      publishedAt: isoOf(role.publishedAt),
    });
    if (!parsed.success) continue;
    const list = rolesByCompany.get(role.companyId) ?? [];
    list.push(parsed.data);
    rolesByCompany.set(role.companyId, list);
  }
  Array.from(rolesByCompany.entries()).forEach(([companyId, list]) => {
    list.sort((left, right) => (right.publishedAt ?? "").localeCompare(left.publishedAt ?? "") || right.id - left.id);
    rolesByCompany.set(companyId, list.slice(0, SEEKER_RADAR_MAX_ROLES_PER_COMPANY));
  });

  const targets = Array.from(sourcesByCompany.entries())
    .map(([companyId, sourceSet]) => {
      const company = byId.get(companyId);
      if (!company) return null;
      const request = latestRequest.get(companyId);
      const parsed = radarTargetSchema.safeParse({
        slug: company.slug,
        name: company.name,
        sources: SOURCE_ORDER.filter(source => sourceSet.has(source)),
        insiderCoverage: input.presentCompanyIds.has(companyId) ? "present" : "none",
        circleCoverage: input.circleCompanySlugs === null ? null : input.circleCompanySlugs.has(company.slug),
        requestState: request ? requestedState(request.status) : null,
        newRoles: rolesByCompany.get(companyId) ?? [],
        newRolesSince: input.since,
      });
      return parsed.success ? parsed.data : null;
    })
    .filter((target): target is NonNullable<typeof target> => target !== null)
    .sort((left, right) => left.name.localeCompare(right.name, "en") || left.slug.localeCompare(right.slug, "en"))
    .slice(0, SEEKER_RADAR_MAX_TARGETS);

  return seekerRadarSchema.parse({ generatedAt: new Date(Math.trunc(input.nowMs)).toISOString(), since: input.since, targets });
}

export type SeekerRadarLoader = (input: { userId: number; since: string; nowMs: number }) => Promise<SeekerRadar>;

/** Production read: one pass per source, bounded to the seeker's own rows and their target companies. */
export async function loadSeekerRadarFromDb({ userId, since, nowMs }: { userId: number; since: string; nowMs: number }): Promise<SeekerRadar> {
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  const [person] = await db.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, userId)).limit(1);
  const personId = person?.canonicalPersonId ?? null;

  const source = await resolveCompanySource();
  const [directory, domains, alerts, openRows] = await Promise.all([
    source.loadCompanies(),
    source.loadDomains(),
    personId === null ? Promise.resolve([]) : db.select({ companySlug: seekerJobAlerts.companySlug }).from(seekerJobAlerts)
      .where(and(eq(seekerJobAlerts.canonicalPersonId, personId), isNotNull(seekerJobAlerts.companySlug))),
    personId === null || !OPEN_TO_REFERRALS_ENABLED ? Promise.resolve([]) : db.selectDistinct({ companyId: openReferralTargets.companyId })
      .from(openReferralTargets).innerJoin(openReferralConsents, eq(openReferralConsents.id, openReferralTargets.consentId))
      .where(and(eq(openReferralConsents.canonicalPersonId, personId), eq(openReferralConsents.consent, true))),
  ]);
  const requestedRows = await db.select({ companyDomain: jobs.company, status: referralRequests.status, updatedAt: referralRequests.updatedAt })
    .from(referralRequests).innerJoin(jobs, eq(referralRequests.jobId, jobs.id))
    .where(eq(referralRequests.jobSeekerId, userId)).orderBy(desc(referralRequests.updatedAt));

  const directoryCompanies = directory.map(row => ({ id: row.id, slug: row.slug, name: row.name, status: row.status }));
  const listedIds = new Set(directoryCompanies.filter(row => row.status === "listed").map(row => row.id));
  const targetDomains = Array.from(new Set(domains.filter(row => listedIds.has(row.companyId)).map(row => normalizeDomain(row.domain)).filter(Boolean)));
  const candidates = await source.loadReferrerCandidates(targetDomains);
  const presentCompanyIds = computePresentCompanyIds(domains.map(row => ({ companyId: row.companyId, domain: row.domain, isPrimary: row.isPrimary })), candidates);
  const targetCompanyIds = directoryCompanies.filter(row => listedIds.has(row.id)).map(row => row.id);
  const sinceDate = new Date(since);
  const roles = targetCompanyIds.length === 0 ? [] : await db.select({
    id: catalogJobs.id, companyId: catalogJobs.companyId, title: catalogJobs.title,
    rawLocation: catalogJobs.rawLocation, applyUrl: catalogJobs.applyUrl, publishedAt: catalogJobs.publishedAt,
  }).from(catalogJobs).where(and(
    inArray(catalogJobs.companyId, targetCompanyIds), isNull(catalogJobs.closedAt), gte(catalogJobs.publishedAt, sinceDate),
  )).orderBy(desc(catalogJobs.publishedAt), desc(catalogJobs.id)).limit(Math.max(1, SEEKER_RADAR_MAX_TARGETS * SEEKER_RADAR_MAX_ROLES_PER_COMPANY * 4));

  let circleCompanySlugs: Set<string> | null = null;
  if (REFERRAL_CIRCLES_ENABLED) {
    try {
      const summaries = await createReferralCircleStore(db).summaries({ userId });
      if (summaries.ok) {
        circleCompanySlugs = new Set();
        for (const circle of summaries.circles) {
          for (const company of circle.companies) if (company.verifiedInsiders.state !== "none") circleCompanySlugs.add(company.companySlug);
        }
      }
    } catch { circleCompanySlugs = null; }
  }

  return buildSeekerRadar({
    nowMs, since, companies: directoryCompanies, domains,
    presentCompanyIds,
    alertCompanySlugs: alerts.map(row => row.companySlug).filter((slug): slug is string => typeof slug === "string" && slug.length > 0),
    openCompanyIds: openRows.map(row => row.companyId),
    requests: requestedRows.map(row => ({ companyDomain: String(row.companyDomain ?? ""), status: row.status, updatedAt: row.updatedAt })),
    roles, circleCompanySlugs,
  });
}

export type SeekerRadarRouteIdentity = { account: { id: number } };
export type SeekerRadarRouteDeps = {
  resolveIdentity: (req: Request) => Promise<SeekerRadarRouteIdentity | undefined | null>;
  loadRadar?: SeekerRadarLoader;
  now?: () => number;
};


export function registerSeekerRadarRoutes(app: Express, deps: SeekerRadarRouteDeps): void {
  const loadRadar = deps.loadRadar ?? loadSeekerRadarFromDb;
  app.get(SEEKER_RADAR_PATH, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      const userId = identity?.account?.id;
      if (typeof userId !== "number" || !Number.isInteger(userId) || userId <= 0) return res.status(401).json({ error: SEEKER_RADAR_SIGN_IN_ERROR });
      const parsed = seekerRadarQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(400).json({ error: "Check the request and try again." });
      const nowMs = (deps.now ?? Date.now)();
      const since = resolveRadarSince(parsed.data.since, nowMs);
      const radar = await loadRadar({ userId, since, nowMs });
      return res.json(seekerRadarSchema.parse(radar));
    } catch (error) {
      captureServerError(error, { area: "seeker_radar", route: "read" });
      res.locals.errorReported = true;
      return res.status(503).json({ error: SEEKER_RADAR_LOAD_ERROR });
    }
  });
}
