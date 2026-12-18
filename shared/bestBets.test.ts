import { describe, expect, it } from "vitest";
import {
  BEST_BETS_ENABLED, BEST_BETS_LIMIT, BEST_BETS_PATH, BEST_BETS_WEIGHTS,
  bestBetsCapacityCompanyIds, bestBetsHasProfile, bestBetsLevelMatches, bestBetsLocationMatch, bestBetsProfileFromAnswers,
  bestBetsReason, bestBetsTokens, rankBestBets, type BestBetsJob, type BestBetsProfile,
} from "./bestBets";

const profile = (extra: Partial<BestBetsProfile> = {}): BestBetsProfile => ({
  title: "Product Designer", level: 5, functions: ["Design"], city: "Bengaluru", countries: "India", remote: false, ...extra,
});
const job = (jobId: number, extra: Partial<BestBetsJob> = {}): BestBetsJob => ({
  jobId, title: "Senior Product Designer", companyId: 100 + jobId, companyName: `Company ${jobId}`, companySlug: `company-${jobId}`,
  location: "Bengaluru, India", locations: ["Bengaluru, India"], workMode: "onsite", jobFunction: "Design", level: 5,
  applyUrl: `https://example.com/jobs/${jobId}`, publishedAt: "2026-12-10T00:00:00.000Z", ...extra,
});

describe("best bets contract (D-456, D-475, D-539)", () => {
  it("is on since MATCH-best-bets-release (one-line rollback: the shared source switch) with the packet's limits", () => {
    expect(BEST_BETS_ENABLED).toBe(true);
    expect(BEST_BETS_PATH).toBe("/api/best-bets");
    expect(BEST_BETS_LIMIT).toBe(10);
    expect(BEST_BETS_WEIGHTS).toEqual({ title: 4, function: 3, level: 2, location: 1 });
    expect(Object.isFrozen(BEST_BETS_WEIGHTS)).toBe(true);
  });

  it("shapes the saved answers into the profile and ignores joining words", () => {
    const shaped = bestBetsProfileFromAnswers({ title: "Senior Product Designer", roles: ["Product Designer"], experienceLevel: "Senior", city: " Bengaluru ", countries: "India", remote: null });
    expect(shaped).toEqual({ title: "Senior Product Designer", level: 5, functions: ["Design"], city: "Bengaluru", countries: "India", remote: true });
    expect(bestBetsProfileFromAnswers({ title: null, roles: ["Software Engineer"], experienceLevel: "Early career", city: "", countries: "", remote: false })).toMatchObject({ title: null, level: 2, functions: ["Engineering"], remote: false });
    expect(bestBetsProfileFromAnswers({ title: null, roles: [], experienceLevel: "Unknown", city: null, countries: null, remote: true })).toEqual({ title: null, level: null, functions: [], city: null, countries: null, remote: true });
    expect(bestBetsTokens("Senior Product Designer and the Team")).toEqual(["senior", "product", "designer", "team"]);
  });

  it("prompts only when no saved preference can be matched (remote alone does not count)", () => {
    expect(bestBetsHasProfile(profile({ title: null, level: null, functions: [], city: null, countries: null, remote: true }))).toBe(false);
    expect(bestBetsHasProfile(profile({ title: null, functions: [], city: "Pune" }))).toBe(true);
    expect(bestBetsHasProfile(profile({ title: "Designer", functions: [], level: null, city: null, countries: null }))).toBe(true);
  });

  it("matches a level only in the same band or one band away", () => {
    expect(bestBetsLevelMatches(5, 5)).toBe(true);
    expect(bestBetsLevelMatches(5, 4)).toBe(true);
    expect(bestBetsLevelMatches(5, 9)).toBe(true);
    expect(bestBetsLevelMatches(2, 4)).toBe(true);
    expect(bestBetsLevelMatches(2, 5)).toBe(false);
    expect(bestBetsLevelMatches(2, 10)).toBe(false);
    expect(bestBetsLevelMatches(null, 5)).toBe(false);
    expect(bestBetsLevelMatches(5, 11)).toBe(false);
  });

  it("matches the saved city, country or remote preference only", () => {
    expect(bestBetsLocationMatch(profile(), ["Bengaluru, India"], "onsite")).toBe("city");
    expect(bestBetsLocationMatch(profile({ city: "Pune", countries: "India" }), ["Mumbai, India"], "onsite")).toBe("location");
    expect(bestBetsLocationMatch(profile({ remote: true }), ["Anywhere"], "remote")).toBe("remote");
    expect(bestBetsLocationMatch(profile(), ["London, UK"], "onsite")).toBeNull();
    expect(bestBetsLocationMatch(profile({ remote: false }), ["Remote"], "remote")).toBeNull();
  });

  it("ranks title over function over level over location, then caps and current visibility", () => {
    const jobs = [
      job(1, { title: "Accountant", jobFunction: null, level: 9, locations: ["London"], location: "London" }),
      job(2, { title: "Accountant", jobFunction: "Design", level: 1, locations: ["London"], location: "London" }),
      job(3, { title: "Accountant", jobFunction: "Design", level: 5, locations: ["London"], location: "London" }),
      job(4, { title: "Product Designer", jobFunction: "Design", level: 5, locations: ["Bengaluru"], location: "Bengaluru" }),
      job(5, { title: "Accountant", jobFunction: null, level: 5, locations: ["London"], location: "London" }),
    ];
    const ranked = rankBestBets(profile(), jobs, new Set([102, 103, 104]));
    expect(ranked.map(bet => bet.jobId)).toEqual([4, 3, 2, 1, 5]);
    expect(ranked[0]).toMatchObject({ canReferNow: true, reason: "Matches your title, function, level and city · a verified employee can see requests" });
    expect(ranked[4]).toMatchObject({ canReferNow: false, reason: "Matches your level · no verified employee can see requests yet" });
  });

  it("uses visibility only as a tie-break: it never outranks a better fit", () => {
    const strong = job(1, { title: "Product Designer", jobFunction: "Design", level: 1, locations: ["London"], location: "London" });
    const weaker = job(2, { title: "Accountant", jobFunction: "Design", level: 5, locations: ["Bengaluru"], location: "Bengaluru" });
    expect(rankBestBets(profile(), [strong, weaker], new Set([weaker.companyId])).map(bet => bet.jobId)).toEqual([1, 2]);
    const equalA = job(3, { title: "Accountant", jobFunction: "Design", level: 1, locations: ["London"], location: "London" });
    const equalB = job(4, { title: "Accountant", jobFunction: "Design", level: 1, locations: ["London"], location: "London" });
    expect(rankBestBets(profile(), [equalA, equalB], new Set([equalB.companyId])).map(bet => bet.jobId)).toEqual([4, 3]);
  });

  it("returns at most ten, newest first on an exact tie, then by job id", () => {
    const many = Array.from({ length: 12 }, (_, index) => job(index + 1, { publishedAt: index === 10 ? "2026-12-12T00:00:00.000Z" : "2026-12-10T00:00:00.000Z" }));
    const ranked = rankBestBets(profile(), many, new Set());
    expect(ranked).toHaveLength(10);
    expect(ranked[0].jobId).toBe(11);
    expect(ranked.slice(1).map(bet => bet.jobId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(rankBestBets(profile(), many, new Set())).toEqual(ranked);
  });

  it("never implies a likely referral in its one-line reason", () => {
    const reason = bestBetsReason({ title: true, function: false, level: false, location: "city" }, true, false);
    expect(reason).toBe("Matches your title and city · a verified employee can see requests");
    expect(bestBetsReason({ title: false, function: false, level: false, location: "remote" }, false, true)).toBe("Remote role · no verified employee can see requests yet");
    expect(bestBetsReason({ title: false, function: true, level: true, location: null }, false, false)).toBe("Matches your function and level · no verified employee can see requests yet");
    for (const line of [reason, bestBetsReason({ title: true, function: true, level: true, location: "location" }, true, false)]) {
      expect(line.length).toBeLessThanOrEqual(240);
      expect(line.toLowerCase()).not.toMatch(/likely|guaranteed|sure|promise/);
    }
  });

  it("bounds the distinct companies whose current capacity is read", () => {
    const jobs = Array.from({ length: 5 }, (_, index) => job(index + 1, { companyId: 500 + index }));
    expect(bestBetsCapacityCompanyIds(profile(), jobs, 3)).toEqual([500, 501, 502]);
    const unmatched = [job(1, { title: "Accountant", jobFunction: null, level: 1, locations: ["London"], location: "London" })];
    expect(bestBetsCapacityCompanyIds(profile(), unmatched)).toEqual([]);
  });
});
