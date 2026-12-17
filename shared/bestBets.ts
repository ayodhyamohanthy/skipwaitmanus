import { z } from "zod";
import { classifyJobFunction } from "./jobFunctionClassifier";
import { JOB_FUNCTIONS, jobFunctionSchema, parseJobFunction, type JobFunction } from "./jobFunctions";
import { REFERRAL_LEVELS, referralLevelForJobLevel, type JobLevelNumber, type ReferralLevel } from "./planFamily";
import { LEVELS } from "./seekerSetup";

// MATCH-best-bets (D-456, D-475, D-539): deterministic "Your best bets" from the
// saved seeker profile. Dark build: BEST_BETS_ENABLED stays false as the shared
// source constant until MATCH-best-bets-release flips it after its own proof.
// No paid AI call (D-031) and no invented referral likelihood (D-153).
export const BEST_BETS_ENABLED = false;
export const BEST_BETS_PATH = "/api/best-bets";
/** At most ten open jobs, ranked by fit, then by a verified employee who can see requests now. */
export const BEST_BETS_LIMIT = 10;
/** Open catalog jobs one request may scan, bounded for a deterministic read. */
export const BEST_BETS_SCAN_LIMIT = 500;
/** Distinct companies whose current referrer capacity is read for the tie-break. */
export const BEST_BETS_CAPACITY_CANDIDATES = 50;
export const BEST_BETS_REASON_MAX = 240;
export const BEST_BETS_TEXT_MAX = 180;

/** Fit weights, in the packet's order: title, function, level within one band, location. */
export const BEST_BETS_WEIGHTS = Object.freeze({ title: 4, function: 3, level: 2, location: 1 } as const);

const TITLE_STOP_WORDS = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "for", "by", "with", "as", "from", "this", "that", "your", "you", "are"]);

/** Lowercase word tokens, without one-letter words or joining words. */
export function bestBetsTokens(value: string | null | undefined): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  for (const raw of value.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length <= 1 || TITLE_STOP_WORDS.has(raw)) continue;
    seen.add(raw);
  }
  return Array.from(seen);
}

/** The seeker setup's level answer as a job level; null when unset or unknown. */
export const BEST_BETS_LEVEL_BY_SETUP: Readonly<Record<(typeof LEVELS)[number], JobLevelNumber>> = {
  "Student / intern": 1, "Early career": 2, "Mid-level": 4, "Senior": 5, "Lead / manager": 7, "Director+": 9,
};

export function bestBetsLevelForSetup(level: string | null | undefined): JobLevelNumber | null {
  if (typeof level !== "string") return null;
  return (LEVELS as readonly string[]).includes(level) ? BEST_BETS_LEVEL_BY_SETUP[level as (typeof LEVELS)[number]] : null;
}

export const bestBetsProfileSchema = z.strictObject({
  title: z.string().trim().min(1).max(BEST_BETS_TEXT_MAX).nullable(),
  level: z.number().int().min(1).max(10).nullable(),
  functions: z.array(jobFunctionSchema).max(JOB_FUNCTIONS.length),
  city: z.string().trim().max(120).nullable(),
  countries: z.string().trim().max(240).nullable(),
  remote: z.boolean(),
});
export type BestBetsProfile = z.infer<typeof bestBetsProfileSchema>;

export const bestBetsJobSchema = z.strictObject({
  jobId: z.number().int().min(1).max(2_147_483_647),
  title: z.string().trim().min(1).max(BEST_BETS_TEXT_MAX),
  companyId: z.number().int().min(1).max(2_147_483_647),
  companyName: z.string().trim().min(1).max(160),
  companySlug: z.string().trim().min(1).max(48),
  location: z.string().max(200).nullable(),
  locations: z.array(z.string().max(160)).max(100),
  workMode: z.enum(["onsite", "hybrid", "remote", "unknown"]),
  jobFunction: jobFunctionSchema.nullable(),
  level: z.number().int().min(1).max(10),
  applyUrl: z.string().url().max(2048),
  publishedAt: z.string().datetime().nullable(),
});
export type BestBetsJob = z.infer<typeof bestBetsJobSchema>;

export const bestBetSchema = z.strictObject({
  jobId: z.number().int().positive(),
  title: z.string().min(1).max(BEST_BETS_TEXT_MAX),
  companyName: z.string().min(1).max(160),
  companySlug: z.string().min(1).max(48),
  location: z.string().max(200).nullable(),
  workMode: z.enum(["onsite", "hybrid", "remote", "unknown"]),
  applyUrl: z.string().url().max(2048),
  reason: z.string().min(1).max(BEST_BETS_REASON_MAX),
  canReferNow: z.boolean(),
});
export type BestBet = z.infer<typeof bestBetSchema>;

export const bestBetsResponseSchema = z.strictObject({
  profilePrompt: z.boolean(),
  bets: z.array(bestBetSchema).max(BEST_BETS_LIMIT),
});
export type BestBetsResponse = z.infer<typeof bestBetsResponseSchema>;

/** GET /api/best-bets takes no filters: the saved profile alone decides the list. */
export const bestBetsQuerySchema = z.strictObject({});

/** The profile fields the seeker already keeps, shaped into the matching input. */
export function bestBetsProfileFromAnswers(input: {
  title: string | null | undefined; roles: readonly string[]; experienceLevel: string | null | undefined;
  city: string | null | undefined; countries: string | null | undefined; remote: boolean | null | undefined;
}): BestBetsProfile {
  const title = input.title?.trim() ? input.title.trim().slice(0, BEST_BETS_TEXT_MAX) : null;
  const functions = new Set<JobFunction>();
  for (const role of input.roles) {
    if (!role.trim()) continue;
    const fn = classifyJobFunction(role);
    if (fn) functions.add(fn);
  }
  if (functions.size === 0 && title) {
    const fn = classifyJobFunction(title);
    if (fn) functions.add(fn);
  }
  return bestBetsProfileSchema.parse({
    title,
    level: bestBetsLevelForSetup(input.experienceLevel ?? null),
    functions: Array.from(functions),
    city: input.city?.trim() ? input.city.trim() : null,
    countries: input.countries?.trim() ? input.countries.trim() : null,
    remote: input.remote ?? true,
  });
}

/** True when the seeker has at least one saved preference a bet can match (remote alone does not count). */
export function bestBetsHasProfile(profile: BestBetsProfile): boolean {
  return profile.title !== null || profile.functions.length > 0 || profile.level !== null || profile.city !== null || profile.countries !== null;
}

const BAND_ORDER = REFERRAL_LEVELS;

/** Same band or one band apart (early↔mid, mid↔senior, senior↔executive). */
export function bestBetsLevelMatches(seekerLevel: number | null, jobLevel: number): boolean {
  if (seekerLevel === null || !Number.isInteger(seekerLevel) || seekerLevel < 1 || seekerLevel > 10) return false;
  if (!Number.isInteger(jobLevel) || jobLevel < 1 || jobLevel > 10) return false;
  const seekerBand: ReferralLevel = referralLevelForJobLevel(seekerLevel as JobLevelNumber);
  const jobBand: ReferralLevel = referralLevelForJobLevel(jobLevel as JobLevelNumber);
  return Math.abs(BAND_ORDER.indexOf(seekerBand) - BAND_ORDER.indexOf(jobBand)) <= 1;
}

export type BestBetsLocationMatch = "city" | "location" | "remote" | null;

/** A city match (the saved city appears in a job location), a country match, or remote work. */
export function bestBetsLocationMatch(profile: BestBetsProfile, locations: readonly string[], workMode: BestBetsJob["workMode"]): BestBetsLocationMatch {
  const jobTokens = new Set(locations.flatMap(location => bestBetsTokens(location)));
  if (profile.remote && (workMode === "remote" || jobTokens.has("remote"))) return "remote";
  const city = bestBetsTokens(profile.city);
  if (city.some(token => jobTokens.has(token))) return "city";
  const countries = bestBetsTokens(profile.countries);
  if (countries.some(token => jobTokens.has(token))) return "location";
  return null;
}

export type BestBetsFit = { score: number; title: boolean; function: boolean; level: boolean; location: BestBetsLocationMatch };

/** Deterministic fit: title, function, level within one band, location (weighted in that order). */
export function bestBetsFit(profile: BestBetsProfile, job: BestBetsJob): BestBetsFit {
  const profileTitleTokens = new Set(bestBetsTokens(profile.title));
  const jobTitleTokens = bestBetsTokens(job.title);
  const title = profileTitleTokens.size > 0 && jobTitleTokens.some(token => profileTitleTokens.has(token));
  const jobFunction = parseJobFunction(job.jobFunction);
  const fn = jobFunction !== null && profile.functions.includes(jobFunction);
  const level = bestBetsLevelMatches(profile.level, job.level);
  const location = bestBetsLocationMatch(profile, job.locations, job.workMode);
  const score = (title ? BEST_BETS_WEIGHTS.title : 0) + (fn ? BEST_BETS_WEIGHTS.function : 0) + (level ? BEST_BETS_WEIGHTS.level : 0) + (location ? BEST_BETS_WEIGHTS.location : 0);
  return { score, title, function: fn, level, location };
}

/** One-line reason: only what matched, then the current visibility fact (never a likely referral). */
export function bestBetsReason(matches: Omit<BestBetsFit, "score">, canReferNow: boolean, remoteOnly = false): string {
  const parts: string[] = [];
  if (matches.title) parts.push("title");
  if (matches.function) parts.push("function");
  if (matches.level) parts.push("level");
  if (matches.location === "city") parts.push("city");
  else if (matches.location === "location") parts.push("location");
  else if (matches.location === "remote") parts.push("remote work");
  const list = parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  const matched = parts.length === 0 ? "Role from the job index" : remoteOnly && parts.length === 1 && parts[0] === "remote work" ? "Remote role" : `Matches your ${list}`;
  const clause = canReferNow ? "a verified employee can see requests" : "no verified employee can see requests yet";
  return `${matched} · ${clause}`.slice(0, BEST_BETS_REASON_MAX);
}

/** Jobs that fit the saved profile at all, ranked by fit only (used to bound the capacity read). */
export function bestBetsFitOrder(profile: BestBetsProfile, jobs: readonly BestBetsJob[]): Array<{ job: BestBetsJob; fit: BestBetsFit }> {
  return jobs.map(job => ({ job, fit: bestBetsFit(profile, job) })).filter(entry => entry.fit.score > 0)
    .sort((a, b) => b.fit.score - a.fit.score || a.job.jobId - b.job.jobId);
}

/** Distinct companies of the best-fitting jobs whose current capacity is worth reading. */
export function bestBetsCapacityCompanyIds(profile: BestBetsProfile, jobs: readonly BestBetsJob[], limit = BEST_BETS_CAPACITY_CANDIDATES): number[] {
  const companiesById = new Map<number, { companyId: number; score: number; jobId: number }>();
  for (const { job, fit } of bestBetsFitOrder(profile, jobs)) {
    const current = companiesById.get(job.companyId);
    if (!current || fit.score > current.score || (fit.score === current.score && job.jobId < current.jobId)) {
      companiesById.set(job.companyId, { companyId: job.companyId, score: fit.score, jobId: job.jobId });
    }
  }
  return Array.from(companiesById.values()).sort((a, b) => b.score - a.score || a.jobId - b.jobId).slice(0, limit).map(entry => entry.companyId);
}

/**
 * Rank up to ten bets: fit first, then whether a verified employee at the
 * company can see a request now, then the newest published job, then job id.
 * Deterministic; identical inputs always give the identical list.
 */
export function rankBestBets(profile: BestBetsProfile, jobs: readonly BestBetsJob[], openCompanyIds: ReadonlySet<number>): BestBet[] {
  return bestBetsFitOrder(profile, jobs).map(({ job, fit }) => ({ job, fit, canReferNow: openCompanyIds.has(job.companyId) }))
    .sort((a, b) => b.fit.score - a.fit.score || Number(b.canReferNow) - Number(a.canReferNow)
      || (b.job.publishedAt ? Date.parse(b.job.publishedAt) : -Infinity) - (a.job.publishedAt ? Date.parse(a.job.publishedAt) : -Infinity)
      || a.job.jobId - b.job.jobId)
    .slice(0, BEST_BETS_LIMIT)
    .map(({ job, fit, canReferNow }) => bestBetSchema.parse({
      jobId: job.jobId, title: job.title, companyName: job.companyName, companySlug: job.companySlug, location: job.location,
      workMode: job.workMode, applyUrl: job.applyUrl,
      reason: bestBetsReason(fit, canReferNow, fit.location === "remote"),
      canReferNow,
    }));
}
