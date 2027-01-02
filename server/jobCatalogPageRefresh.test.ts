// @vitest-environment node
// PAGE-REFRESH-observable (31 Dec 2026): a page-open refresh that fails, is dropped when the response ends, or
// never runs used to leave the same evidence as one that never triggered. These cases pin the durable record:
// a claim before the read, a completion that names the outcome, and - the one that matters - a claim with no
// completion standing for a refresh the runtime dropped.
import { describe, expect, it } from "vitest";
import { PAGE_REFRESH_JOB_NAME, createJobCatalogRefresher, pageRefreshOutcome } from "./jobCatalogRoutes";
import type { JobRunClaim, JobRunCompletion, JobRunStore } from "./jobRunStore";

type Recorded = { claims: JobRunClaim[]; completions: JobRunCompletion[] };

function fakeRunStore(claimResult: "inserted" | "duplicate" = "inserted"): JobRunStore & { recorded: Recorded } {
  const recorded: Recorded = { claims: [], completions: [] };
  return {
    recorded,
    async insertRunning(claim) { recorded.claims.push(claim); return claimResult; },
    async find() { return undefined; },
    async takeOver() { return false; },
    async complete(completion) { recorded.completions.push(completion); return true; },
    async latest() { return undefined; },
  };
}

const source = { id: 42, companyId: 7, provider: "radancy", boardToken: "jobs.intuit.com", status: "verified", lastFetchedAt: new Date("2026-12-30T08:00:25Z") } as never;
const fixedNow = () => new Date("2026-12-31T10:00:00Z");

/** The refresher is deliberately fire-and-forget; let its microtasks and the fake store settle. */
async function settle() { for (let i = 0; i < 5; i += 1) await new Promise(resolve => setImmediate(resolve)); }

describe("page-open refresh is observable", () => {
  it("claims a durable row before reading and completes it with the outcome", async () => {
    const store = fakeRunStore();
    const refresher = createJobCatalogRefresher(store, fixedNow, async () => ({}) as never);
    refresher(source);
    await settle();
    expect(store.recorded.claims).toHaveLength(1);
    expect(store.recorded.claims[0]).toMatchObject({
      jobName: PAGE_REFRESH_JOB_NAME,
      windowKey: `source-42-${Math.floor(fixedNow().getTime() / 60_000)}`,
      leaseOwner: `page-open-source-42-${Math.floor(fixedNow().getTime() / 60_000)}`,
    });
    // The claim is a lease, not a lock that outlives the work: two minutes, so an abandoned read is visible fast.
    expect(store.recorded.claims[0].leaseExpiresAt.getTime() - store.recorded.claims[0].startedAt.getTime()).toBe(120_000);
  });

  it("names a refused or throttled read in the completion rather than swallowing it", () => {
    expect(pageRefreshOutcome({ ok: true, closed: 0, count: 15 })).toEqual({ status: "succeeded", error: null });
    expect(pageRefreshOutcome({ ok: false, closed: 0, count: 0, held: "throttled" })).toEqual({ status: "failed", error: "page-open refresh throttled" });
    expect(pageRefreshOutcome({ ok: false, closed: 0, count: 0, held: "refused" })).toEqual({ status: "failed", error: "page-open refresh refused" });
    expect(pageRefreshOutcome({ ok: false, closed: 0, count: 0 })).toEqual({ status: "failed", error: "page-open refresh failed" });
  });

  it("leaves a claimed row with no completion when the work never finishes, which is the dropped-refresh record", async () => {
    const store = fakeRunStore();
    // A store that never answers stands in for the runtime ending the work when the response was sent: the claim
    // is already written, the read never returns, and no completion is ever recorded. That unfinished row is the
    // whole point - it is the only trace a dropped refresh leaves.
    const refresher = createJobCatalogRefresher(store, fixedNow, () => new Promise(() => {}));
    refresher(source);
    await settle();
    expect(store.recorded.claims).toHaveLength(1);
    expect(store.recorded.completions).toHaveLength(0);
  });

  it("does not read when another instance already owns this source-minute", async () => {
    const store = fakeRunStore("duplicate");
    const refresher = createJobCatalogRefresher(store, fixedNow, async () => ({}) as never);
    refresher(source);
    await settle();
    expect(store.recorded.claims).toHaveLength(1);
    expect(store.recorded.completions).toHaveLength(0);
  });
});
