// MATCH-best-bets (D-456, D-475, D-539): "Your best bets" from the seeker's
// saved profile. Pure, deterministic ranking from shared/bestBets; this file only
// reads the store and shapes the strict response. A profile-less seeker gets one
// prompt (no bets); an empty index is an honest empty list, never an error.
import { BEST_BETS_CAPACITY_CANDIDATES, bestBetsCapacityCompanyIds, bestBetsHasProfile, bestBetsResponseSchema, rankBestBets, type BestBetsResponse } from "../shared/bestBets";
import { getDb } from "./db";
import { bestBetsJobFromStored, bestBetsProfileFromStored, drizzleBestBetsStore, type BestBetsStore } from "./bestBetsStore";

export class BestBetsUnavailableError extends Error {
  constructor() { super("Best bets are unavailable right now"); this.name = "BestBetsUnavailableError"; }
}

export type BestBetsOptions = { store?: BestBetsStore; database?: Awaited<ReturnType<typeof getDb>> | null };

async function resolveStore(options: BestBetsOptions): Promise<BestBetsStore> {
  if (options.store) return options.store;
  const database = options.database === undefined ? await getDb() : options.database;
  if (!database) throw new BestBetsUnavailableError();
  return drizzleBestBetsStore(database);
}

/** The signed-in seeker's best bets; never another person's profile or a client-supplied filter. */
export async function getBestBets(userId: number, options: BestBetsOptions = {}): Promise<BestBetsResponse> {
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("Signed-in account is required");
  const store = await resolveStore(options);
  const profile = bestBetsProfileFromStored(await store.loadSeekerProfile(userId));
  if (!bestBetsHasProfile(profile)) return bestBetsResponseSchema.parse({ profilePrompt: true, bets: [] });
  const jobs = (await store.loadOpenJobs()).map(bestBetsJobFromStored);
  if (jobs.length === 0) return bestBetsResponseSchema.parse({ profilePrompt: false, bets: [] });
  const companyIds = bestBetsCapacityCompanyIds(profile, jobs, BEST_BETS_CAPACITY_CANDIDATES);
  const openCompanyIds = companyIds.length === 0 ? new Set<number>() : await store.loadOpenCompanyIds(companyIds);
  return bestBetsResponseSchema.parse({ profilePrompt: false, bets: rankBestBets(profile, jobs, openCompanyIds) });
}
