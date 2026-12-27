// PERF-phone-budget-2500-next: sw-prefetch.js starts two credit-summary reads; each consumer takes one once.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CREDITS_PREFETCH_MAX_AGE_MS, takePrefetchedCredits, takePrefetchedCreditsForBalance } from "./creditsPrefetch";

const holder = globalThis as unknown as { __swCredits?: { at: number; responses: Array<Promise<Response>> }; __swCreditsBalanceTaken?: boolean };
const reply = (status: number) => Promise.resolve({ ok: status >= 200 && status < 300, status } as unknown as Response);

describe("takePrefetchedCredits", () => {
  beforeEach(() => { delete holder.__swCredits; delete holder.__swCreditsBalanceTaken; });
  afterEach(() => { delete holder.__swCredits; delete holder.__swCreditsBalanceTaken; });

  it("gives each of the two consumers one early answer and then clears the holder", async () => {
    holder.__swCredits = { at: Date.now(), responses: [reply(200), reply(200)] };
    await expect(takePrefetchedCredits()).resolves.toMatchObject({ status: 200 });
    expect(holder.__swCredits?.responses).toHaveLength(1);
    await expect(takePrefetchedCredits()).resolves.toMatchObject({ status: 200 });
    expect(holder.__swCredits).toBeUndefined();
    expect(takePrefetchedCredits()).toBeNull();
  });

  it("ignores early answers older than the window", () => {
    holder.__swCredits = { at: Date.now() - CREDITS_PREFETCH_MAX_AGE_MS - 1, responses: [reply(200)] };
    expect(takePrefetchedCredits()).toBeNull();
    expect(holder.__swCredits).toBeUndefined();
  });

  it("turns a failed early answer into null so the consumer asks the server normally", async () => {
    holder.__swCredits = { at: Date.now(), responses: [Promise.reject(new TypeError("Failed to fetch"))] };
    await expect(takePrefetchedCredits()).resolves.toBeNull();
  });

  it("takes an early answer for the balance query once per page and leaves the other for the claim offer", async () => {
    holder.__swCredits = { at: Date.now(), responses: [reply(200), reply(201)] };
    await expect(takePrefetchedCreditsForBalance()).resolves.toMatchObject({ status: 200 });
    // A refetch after an invalidation must ask the server, not consume the claim-offer answer.
    expect(takePrefetchedCreditsForBalance()).toBeNull();
    await expect(takePrefetchedCredits()).resolves.toMatchObject({ status: 201 });
  });

  it("remembers the balance read even when no early answer was waiting yet", () => {
    expect(takePrefetchedCreditsForBalance()).toBeNull();
    holder.__swCredits = { at: Date.now(), responses: [reply(200)] };
    expect(takePrefetchedCreditsForBalance()).toBeNull();
    expect(holder.__swCredits.responses).toHaveLength(1);
  });
});
