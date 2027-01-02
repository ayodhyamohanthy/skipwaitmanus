// JOBS-seo-refresh-demand (owner, 29 Dec 2026): the refresher used to spend its 25-per-run capacity oldest-first, so the
// pages nobody opens were refreshed first and a 25/hour batch against 875 companies left a 35-hour cycle behind a
// 6-hour validity claim. Measured 29 Dec 2026: 10 of 29 live documents expired. These cases pin the new order and the
// two things that must not change with it - the batch size and the tiebreak.
import { describe, expect, it, vi } from "vitest";
import { COMPANY_SEO_REFRESH_BATCH, COMPANY_SEO_REFRESH_CANDIDATES, COMPANY_SEO_REFRESH_CONCURRENCY, createCompanySeoRefresh, orderRefreshQueue } from "./companySeoRefresh";

describe("orderRefreshQueue", () => {
  it("puts the demanded pages first and keeps oldest-first as the tiebreak", () => {
    const candidates = ["oldest.example", "quiet.example", "asked.example", "also-asked.example"];
    const demand = new Map([["asked.example", 7], ["also-asked.example", 3]]);
    expect(orderRefreshQueue(candidates, demand, 4)).toEqual(["asked.example", "also-asked.example", "oldest.example", "quiet.example"]);
  });

  it("keeps the store's order for pages with no demand at all", () => {
    expect(orderRefreshQueue(["a.example", "b.example", "c.example"], new Map(), 3)).toEqual(["a.example", "b.example", "c.example"]);
  });

  it("takes the batch from the window, not the window from the batch", () => {
    const candidates = Array.from({ length: COMPANY_SEO_REFRESH_CANDIDATES }, (_, index) => `d${index}.example`);
    const demand = new Map([["d199.example", 1]]);
    const picked = orderRefreshQueue(candidates, demand, COMPANY_SEO_REFRESH_BATCH);
    expect(picked).toHaveLength(COMPANY_SEO_REFRESH_BATCH);
    // The one page somebody asked about is in the batch even though it is the newest candidate in the window.
    expect(picked[0]).toBe("d199.example");
  });

  it("returns nothing for a non-positive limit rather than the whole window", () => {
    expect(orderRefreshQueue(["a.example"], new Map(), 0)).toEqual([]);
  });
});

type Calls = { reserved: string[]; inFlight: number; peak: number; candidatesAsked: number[] };

function harness(options: { candidates: string[]; demand?: Map<string, number>; withCandidates?: boolean }) {
  const calls: Calls = { reserved: [], inFlight: 0, peak: 0, candidatesAsked: [] };
  const store = {
    listRefreshDue: async (limit: number) => {
      calls.candidatesAsked.push(limit);
      return options.candidates.slice(0, limit);
    },
    ...(options.withCandidates === false ? {} : {
      listRefreshCandidates: async (limit: number) => {
        calls.candidatesAsked.push(limit);
        return options.candidates.slice(0, limit);
      },
    }),
    // A domain the directory does not know is reserved and counted, which lets the test observe the order without
    // standing up a directory, a resolver and a refresh service.
    reserveRefresh: async (domain: string) => {
      calls.inFlight += 1;
      calls.peak = Math.max(calls.peak, calls.inFlight);
      calls.reserved.push(domain);
      await new Promise(resolve => setTimeout(resolve, 1));
      calls.inFlight -= 1;
      return null as never;
    },
  };
  const job = createCompanySeoRefresh({
    store: () => store as never,
    service: () => ({ refresh: async () => "unproven" }) as never,
    loadDirectory: async () => ({ records: [], bySlug: new Map() }) as never,
    listUninventoried: async () => [],
    ...(options.demand ? { demandOf: async () => options.demand! } : {}),
  });
  return { calls, job };
}

describe("the refresher spends its batch on demand", () => {
  it("reads the wide window and refreshes the demanded page first", async () => {
    const candidates = Array.from({ length: 300 }, (_, index) => `d${index}.example`);
    const { calls, job } = harness({ candidates, demand: new Map([["d185.example", 9]]) });
    const out = await job({ nowMs: Date.now() } as never);
    expect(calls.candidatesAsked[0]).toBe(COMPANY_SEO_REFRESH_CANDIDATES);
    expect(calls.reserved[0]).toBe("d185.example");
    expect(calls.reserved).toHaveLength(COMPANY_SEO_REFRESH_BATCH);
    expect(out.processed).toBe(COMPANY_SEO_REFRESH_BATCH);
  });

  it("runs at most two at a time", async () => {
    const candidates = Array.from({ length: 20 }, (_, index) => `d${index}.example`);
    const { calls, job } = harness({ candidates });
    await job({ nowMs: Date.now() } as never);
    expect(calls.peak).toBeLessThanOrEqual(COMPANY_SEO_REFRESH_CONCURRENCY);
    expect(COMPANY_SEO_REFRESH_CONCURRENCY).toBe(2);
  });

  it("keeps the demanded page first when the store offers no wider window, with oldest-first behind it", async () => {
    const candidates = Array.from({ length: 40 }, (_, index) => `d${index}.example`);
    const { calls, job } = harness({ candidates, withCandidates: false, demand: new Map([["d30.example", 5]]) });
    await job({ nowMs: Date.now() } as never);
    // The fallback path is asked for a batch, not a window, and the demand ordering still applies to whatever it has:
    // the page somebody asked for leads, and the pages behind it keep the oldest-first order the store returned.
    expect(calls.candidatesAsked[0]).toBe(COMPANY_SEO_REFRESH_BATCH);
    expect(calls.reserved[0]).toBe("d30.example");
    expect(calls.reserved.slice(1, 4)).toEqual(["d0.example", "d1.example", "d2.example"]);
  });

  it("falls back to the store's order when the demand read fails", async () => {
    const candidates = Array.from({ length: 300 }, (_, index) => `d${index}.example`);
    const calls = { reserved: [] as string[] };
    const store = {
      listRefreshDue: async () => candidates,
      listRefreshCandidates: async () => candidates,
      reserveRefresh: async (domain: string) => { calls.reserved.push(domain); return null as never; },
    };
    const job = createCompanySeoRefresh({
      store: () => store as never,
      service: () => ({ refresh: async () => "unproven" }) as never,
      loadDirectory: async () => ({ records: [], bySlug: new Map() }) as never,
      listUninventoried: async () => [],
      demandOf: async () => { throw new Error("demand read down"); },
    });
    const out = await job({ nowMs: Date.now() } as never);
    expect(calls.reserved[0]).toBe("d0.example");
    expect(out.processed).toBe(COMPANY_SEO_REFRESH_BATCH);
  });
});
