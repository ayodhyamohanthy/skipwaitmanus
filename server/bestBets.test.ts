import { describe, expect, it, vi } from "vitest";
import type { BestBetsStore, StoredBestBetsJob, StoredSeekerProfile } from "./bestBetsStore";
import { BestBetsUnavailableError, getBestBets } from "./bestBets";

const profile = (extra: Partial<StoredSeekerProfile> = {}): StoredSeekerProfile => ({
  currentTitle: "Senior Product Designer", headline: null, experienceLevel: "Senior",
  openTo: JSON.stringify(["Product Designer"]), searchCity: "Bengaluru", searchCountries: "India", searchRemote: false, ...extra,
});
const job = (jobId: number, extra: Partial<StoredBestBetsJob> = {}): StoredBestBetsJob => ({
  jobId, title: "Senior Product Designer", companyId: 100 + jobId, companyName: `Company ${jobId}`, companySlug: `company-${jobId}`,
  locations: JSON.stringify(["Bengaluru, India"]), rawLocation: null, workMode: "onsite", jobFunction: "Design", level: 5,
  applyUrl: `https://example.com/jobs/${jobId}`, publishedAt: new Date("2026-12-10T00:00:00.000Z"), ...extra,
});
function fakeStore(rows: { profile?: StoredSeekerProfile | null; jobs?: StoredBestBetsJob[]; open?: number[] }) {
  const loadSeekerProfile = vi.fn(async () => rows.profile ?? null);
  const loadOpenJobs = vi.fn(async () => rows.jobs ?? []);
  const loadOpenCompanyIds = vi.fn(async () => new Set(rows.open ?? []));
  const store: BestBetsStore = { loadSeekerProfile, loadOpenJobs, loadOpenCompanyIds };
  return { store, loadSeekerProfile, loadOpenJobs, loadOpenCompanyIds };
}

describe("best bets read (D-456, D-475)", () => {
  it("gives a seeker with no saved profile one prompt and reads no jobs", async () => {
    const store = fakeStore({ profile: null });
    expect(await getBestBets(7, { store: store.store })).toEqual({ profilePrompt: true, bets: [] });
    expect(store.loadOpenJobs).not.toHaveBeenCalled();
    const blank = fakeStore({ profile: { currentTitle: null, headline: null, experienceLevel: null, openTo: null, searchCity: null, searchCountries: null, searchRemote: true } });
    expect(await getBestBets(7, { store: blank.store })).toEqual({ profilePrompt: true, bets: [] });
    expect(blank.loadOpenCompanyIds).not.toHaveBeenCalled();
  });

  it("returns an honest empty list when the index has no open jobs", async () => {
    const store = fakeStore({ profile: profile(), jobs: [] });
    expect(await getBestBets(7, { store: store.store })).toEqual({ profilePrompt: false, bets: [] });
    expect(store.loadOpenCompanyIds).not.toHaveBeenCalled();
  });

  it("ranks up to ten saved-profile bets and uses current capacity only as a tie-break", async () => {
    const rows = Array.from({ length: 12 }, (_, index) => job(index + 1));
    const store = fakeStore({ profile: profile(), jobs: rows, open: [105] });
    const response = await getBestBets(7, { store: store.store });
    expect(response.profilePrompt).toBe(false);
    expect(response.bets).toHaveLength(10);
    expect(response.bets.every(bet => bet.reason.length > 0 && bet.reason.length <= 240)).toBe(true);
    expect(response.bets[0]).toMatchObject({ jobId: 5, canReferNow: true, reason: "Matches your title, function, level and city · a verified employee can see requests" });
    expect(response.bets[1]).toMatchObject({ jobId: 1, canReferNow: false, reason: "Matches your title, function, level and city · no verified employee can see requests yet" });
    expect(store.loadOpenCompanyIds).toHaveBeenCalledWith(expect.arrayContaining([101, 105]));
  });

  it("never calls another person's profile or accepts a client-supplied filter", async () => {
    const store = fakeStore({ profile: profile(), jobs: [job(1)] });
    await getBestBets(42, { store: store.store });
    expect(store.loadSeekerProfile).toHaveBeenCalledWith(42);
    expect(store.loadSeekerProfile).toHaveBeenCalledTimes(1);
  });

  it("refuses a missing database or invalid account with an honest error", async () => {
    await expect(getBestBets(7, { database: null })).rejects.toBeInstanceOf(BestBetsUnavailableError);
    const store = fakeStore({ profile: profile() });
    await expect(getBestBets(0, { store: store.store })).rejects.toThrow(/Signed-in/);
    expect(store.loadSeekerProfile).not.toHaveBeenCalled();
  });
});
