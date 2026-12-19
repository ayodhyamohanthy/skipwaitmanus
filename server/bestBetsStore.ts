// MATCH-best-bets store (D-456, D-539): reads the saved seeker profile, the open
// catalog job index and current referrer capacity from MySQL. No paid AI call,
// no resume/provider read, and no write to any row.
import { and, asc, count, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { catalogJobs, canonicalPeople, companies, companyDomains, profiles, referralAvailabilitySlots, users } from "../drizzle/schema";
import { BEST_BETS_SCAN_LIMIT, bestBetsProfileFromAnswers, type BestBetsJob, type BestBetsProfile } from "../shared/bestBets";
import { parseJobFunction } from "../shared/jobFunctions";
import { isOpenReferrer, type ReferrerCandidate } from "./referrerAvailability";

export type StoredSeekerProfile = {
  currentTitle: string | null;
  headline: string | null;
  experienceLevel: string | null;
  openTo: string | null;
  searchCity: string | null;
  searchCountries: string | null;
  searchRemote: boolean | null;
};

export type StoredBestBetsJob = {
  jobId: number;
  title: string;
  companyId: number;
  companyName: string;
  companySlug: string;
  locations: string;
  rawLocation: string | null;
  workMode: "onsite" | "hybrid" | "remote" | "unknown";
  jobFunction: string | null;
  level: number;
  applyUrl: string;
  publishedAt: Date | null;
};

export type BestBetsStore = {
  loadSeekerProfile(userId: number): Promise<StoredSeekerProfile | null>;
  loadOpenJobs(): Promise<StoredBestBetsJob[]>;
  loadOpenCompanyIds(companyIds: readonly number[]): Promise<Set<number>>;
};

/** Stored JSON lists read defensively: a bad value is an empty list, never a crash. */
export function parseBestBetsList(raw: string | null | undefined, max: number, maxLength: number): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string").map(item => item.trim()).filter(item => item.length > 0 && item.length <= maxLength).filter((item, index, all) => all.indexOf(item) === index).slice(0, max);
  } catch { return []; }
}

/** The saved openTo roles; a bad value reads as no roles. */
export function parseBestBetsRoles(raw: string | null | undefined): string[] {
  return parseBestBetsList(raw, 30, 80);
}

/** Shape the stored profile fields into the matching input; missing fields stay null. */
export function bestBetsProfileFromStored(row: StoredSeekerProfile | null | undefined): BestBetsProfile {
  return bestBetsProfileFromAnswers({
    title: row?.currentTitle?.trim() || row?.headline?.trim() || null,
    roles: parseBestBetsRoles(row?.openTo),
    experienceLevel: row?.experienceLevel ?? null,
    city: row?.searchCity ?? null,
    countries: row?.searchCountries ?? null,
    remote: row?.searchRemote ?? true,
  });
}

/** One open catalog job as the ranking input; locations come from the stored JSON list only. */
export function bestBetsJobFromStored(row: StoredBestBetsJob): BestBetsJob {
  const locations = parseBestBetsList(row.locations, 100, 160);
  const rawLocation = row.rawLocation?.trim() ? row.rawLocation.trim() : null;
  const location = locations[0] ?? rawLocation;
  return {
    jobId: row.jobId, title: row.title.trim().slice(0, 180), companyId: row.companyId,
    companyName: row.companyName.trim().slice(0, 160), companySlug: row.companySlug.trim().slice(0, 48),
    location: location ? location.slice(0, 200) : null, locations,
    workMode: row.workMode, jobFunction: parseJobFunction(row.jobFunction), level: row.level,
    applyUrl: row.applyUrl,
    publishedAt: row.publishedAt && Number.isFinite(row.publishedAt.getTime()) ? row.publishedAt.toISOString() : null,
  };
}

type BestBetsDb = Pick<MySql2Database<Record<string, unknown>>, "select">;

export function drizzleBestBetsStore(db: BestBetsDb): BestBetsStore {
  return {
    async loadSeekerProfile(userId) {
      const row = (await db.select({
        currentTitle: profiles.currentTitle, headline: profiles.headline, experienceLevel: profiles.experienceLevel,
        openTo: profiles.openTo, searchCity: profiles.searchCity, searchCountries: profiles.searchCountries, searchRemote: profiles.searchRemote,
      }).from(profiles).where(eq(profiles.userId, userId)).limit(1))[0];
      return row ?? null;
    },
    async loadOpenJobs() {
      const rows = await db.select({
        jobId: catalogJobs.id, title: catalogJobs.title, companyId: catalogJobs.companyId,
        companyName: companies.name, companySlug: companies.slug, locations: catalogJobs.locations,
        rawLocation: catalogJobs.rawLocation, workMode: catalogJobs.workMode, jobFunction: catalogJobs.jobFunction,
        level: catalogJobs.level, applyUrl: catalogJobs.applyUrl, publishedAt: catalogJobs.publishedAt,
      }).from(catalogJobs).innerJoin(companies, eq(companies.id, catalogJobs.companyId))
        .where(and(isNull(catalogJobs.closedAt), eq(companies.status, "listed")))
        .orderBy(desc(catalogJobs.lastSeenAt), asc(catalogJobs.id)).limit(BEST_BETS_SCAN_LIMIT);
      return rows as StoredBestBetsJob[];
    },
    async loadOpenCompanyIds(companyIds) {
      if (companyIds.length === 0) return new Set<number>();
      const domains = await db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain }).from(companyDomains)
        .where(inArray(companyDomains.companyId, [...companyIds]));
      if (domains.length === 0) return new Set<number>();
      const domainList = Array.from(new Set(domains.map(row => row.domain.trim().toLowerCase()).filter(Boolean)));
      if (domainList.length === 0) return new Set<number>();
      const candidates = await db.select({
        userId: profiles.userId, accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain,
        workEmailVerifiedAt: profiles.workEmailVerifiedAt, workEmailBouncedAt: profiles.workEmailBouncedAt, paused: profiles.paused, referralCapacity: profiles.referralCapacity,
        userSuspended: users.suspended, personSuspended: canonicalPeople.suspended,
      }).from(profiles).innerJoin(users, eq(users.id, profiles.userId))
        .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
        .where(and(eq(profiles.accountType, "referrer"), isNotNull(profiles.workEmailVerifiedAt), inArray(profiles.workEmailDomain, domainList)));
      if (candidates.length === 0) return new Set<number>();
      const userIds = Array.from(new Set(candidates.map(candidate => candidate.userId)));
      const allocatedRows = await db.select({ referrerId: referralAvailabilitySlots.referrerId, allocated: count() }).from(referralAvailabilitySlots)
        .where(and(eq(referralAvailabilitySlots.status, "allocated"), inArray(referralAvailabilitySlots.referrerId, userIds)))
        .groupBy(referralAvailabilitySlots.referrerId);
      const allocated = new Map(allocatedRows.map(row => [row.referrerId, Number(row.allocated)]));
      const open = new Set<number>();
      for (const row of domains) {
        if (open.has(row.companyId)) continue;
        const domain = row.domain.trim().toLowerCase();
        if (candidates.some(candidate => isOpenReferrer(candidate as ReferrerCandidate, domain, allocated.get(candidate.userId) ?? 0))) open.add(row.companyId);
      }
      return open;
    },
  };
}
