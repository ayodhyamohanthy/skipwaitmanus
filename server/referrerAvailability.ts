// One availability predicate for D-034/D-047/D-062, usable inside db.ts
// transactions and by the company directory. No db.ts or companyDirectory.ts
// import (db.ts imports this; the directory keeps deriving its public boolean
// from the same rule), so there is no import cycle. db.ts and
// companyDirectory.ts re-export these names for their existing callers.
//
// "Available" is stronger than "verified": the employee must have a verified
// work email for the company, not be paused or suspended (account or canonical
// person), and be under their monthly referral capacity. D-062 makes exactly
// this predicate govern whether an ask can reach a referrer (D-034/D-047) and
// whether a poster can take a first look (D-022).

// FIRSTVISIT-preference-routing: the saved profile preferences are plain JSON lists of the shared
// taxonomy values. Reads are lenient (stored JSON may predate validation or be corrupt) and never
// throw; an empty saved axis is "no preference" and an empty saved pair never counts as a match.
import { JOB_LEVELS, REFERRER_AREAS, parseJobFunction, type JobLevel as ReferrerLevel } from "../shared/jobFunctions";
import { isReferrerReverifyCurrent } from "../shared/reverify";

export type ReferrerPreferenceProfile = { preferAreas?: unknown; preferLevels?: unknown };
export type ReferrerPreferenceRequest = { jobFunction?: string | null; level?: number | null };

export function referrerLevelBandForJobLevel(level: number | null | undefined): ReferrerLevel | null {
  if (typeof level !== "number" || !Number.isInteger(level) || level < 1 || level > 10) return null;
  if (level === 1) return "Intern";
  if (level <= 3) return "Early career";
  if (level === 4) return "Mid-level";
  if (level <= 6) return "Senior";
  return "Lead+";
}

function parsePreferenceList(raw: unknown, options: readonly string[]): string[] | null {
  if (raw === null || raw === undefined || raw === "") return [];
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try { parsed = JSON.parse(raw); } catch { return null; }
  }
  if (!Array.isArray(parsed)) return null;
  return parsed.filter((item): item is string => typeof item === "string" && options.includes(item));
}

/** Every saved axis must match the ask; an empty saved axis is unbounded, both empty never matches and corrupt prefs never match. */
export function referrerPreferencesMatch(profile: ReferrerPreferenceProfile | null | undefined, request: ReferrerPreferenceRequest | null | undefined): boolean {
  const areas = parsePreferenceList(profile?.preferAreas, REFERRER_AREAS);
  const levels = parsePreferenceList(profile?.preferLevels, JOB_LEVELS);
  if (areas === null || levels === null || (areas.length === 0 && levels.length === 0)) return false;
  const jobFunction = parseJobFunction(request?.jobFunction ?? null);
  const band = referrerLevelBandForJobLevel(request?.level);
  const areaMatches = areas.length === 0 || (jobFunction !== null && jobFunction !== "Other" && areas.includes(jobFunction));
  const levelMatches = levels.length === 0 || (band !== null && levels.includes(band));
  return areaMatches && levelMatches;
}

export const DEFAULT_REFERRAL_CAPACITY = 3;

/** The fields every availability check reads. Structural, so any profile-shaped row works. */
export type ReferrerAvailability = {
  accountType?: string | null;
  workEmailDomain?: string | null;
  workEmailVerifiedAt?: Date | null;
  workEmailBouncedAt?: Date | string | null;
  paused?: boolean | null;
  referralCapacity?: number | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
};

export type ReferrerCandidate = ReferrerAvailability & { userId: number };

export function isVerifiedEmployeeOfCompany(profile: { accountType?: string | null; workEmailDomain?: string | null; workEmailVerifiedAt?: Date | null }, companyDomain: string | readonly string[]): boolean {
  if (profile.accountType !== "referrer" || !profile.workEmailVerifiedAt) return false;
  const workDomain = profile.workEmailDomain?.trim().toLowerCase();
  const domains = typeof companyDomain === "string" ? [companyDomain] : companyDomain;
  return domains.some(domain => domain.trim().toLowerCase() === workDomain);
}

/**
 * D-062: the employee may receive new asks right now. `allocatedSlots` is their current allocated referral
 * availability. D-494/D-724: while REVERIFY_ENFORCE is on, a work email older than 30 days or bounced is not
 * open supply and cannot receive an ask.
 */
export function isOpenReferrer(candidate: ReferrerAvailability, companyDomain: string | readonly string[], allocatedSlots: number, nowMs: number = Date.now()): boolean {
  if (!isVerifiedEmployeeOfCompany(candidate, companyDomain)) return false;
  if (!isReferrerReverifyCurrent(candidate.workEmailVerifiedAt, nowMs, candidate.workEmailBouncedAt)) return false;
  if (candidate.paused || candidate.userSuspended || candidate.personSuspended === true) return false;
  return allocatedSlots < (candidate.referralCapacity ?? DEFAULT_REFERRAL_CAPACITY);
}

/** D-062: how many more waiting asks this employee may be handed right now. */
export function referralCapacityRemaining(candidate: Pick<ReferrerAvailability, "referralCapacity">, allocatedSlots: number): number {
  return Math.max(0, (candidate.referralCapacity ?? DEFAULT_REFERRAL_CAPACITY) - Math.max(0, allocatedSlots));
}
