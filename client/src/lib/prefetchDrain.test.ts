// PERF-phone-budget-2500-next: an unconsumed prefetched fetch keeps the connection open; the drain cancels it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { drainUnusedPrefetch } from "./prefetchDrain";

const holder = globalThis as unknown as Record<string, unknown>;
const response = () => ({ body: { cancel: vi.fn().mockResolvedValue(undefined) } }) as unknown as Response;

describe("drainUnusedPrefetch", () => {
  afterEach(() => { for (const key of ["__swCredits", "__swTrust", "__swQueue", "__swRequests", "__swExplore", "__swHomeBundle", "__swInboxBundle", "__swInboxMine", "__swEmployerBilling", "__swAuthMe"]) delete holder[key]; });

  it("clears every waiting holder and cancels its unread response body", async () => {
    const first = response();
    const second = response();
    holder.__swCredits = { at: Date.now(), responses: [Promise.resolve(first), Promise.resolve(second)] };
    const trust = response();
    holder.__swTrust = { at: Date.now(), response: Promise.resolve(trust) };
    const mine = response();
    holder.__swRequests = { at: Date.now(), mine: Promise.resolve(mine) };
    drainUnusedPrefetch();
    await Promise.resolve();
    expect(holder.__swCredits).toBeUndefined();
    expect(holder.__swTrust).toBeUndefined();
    expect(holder.__swRequests).toBeUndefined();
    expect((first.body as unknown as { cancel: ReturnType<typeof vi.fn> }).cancel).toHaveBeenCalled();
    expect((second.body as unknown as { cancel: ReturnType<typeof vi.fn> }).cancel).toHaveBeenCalled();
    expect((trust.body as unknown as { cancel: ReturnType<typeof vi.fn> }).cancel).toHaveBeenCalled();
    expect((mine.body as unknown as { cancel: ReturnType<typeof vi.fn> }).cancel).toHaveBeenCalled();
  });

  it("leaves nothing to do when the page already took its answers", () => {
    expect(() => drainUnusedPrefetch()).not.toThrow();
  });
});
