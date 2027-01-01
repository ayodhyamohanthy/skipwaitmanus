// POOL-headroom-facts (30 Dec 2026): the three numbers are the pair that decides whether the pool or MySQL is the
// constraint, so they are held in process, printed with the age of the read, and never published to an anonymous body.
import { afterEach, describe, expect, it } from "vitest";
import { lastPoolFacts, poolFactsFields, poolFactsLogLine, rememberPoolFacts, resetPoolFactsForTests } from "./poolFacts";

describe("pool facts", () => {
  afterEach(() => { resetPoolFactsForTests(); });

  it("keeps the three numbers, reading MySQL's strings as numbers, and holds nothing else from the row", () => {
    const facts = rememberPoolFacts({ v: 1, maxConnections: "151", threadsConnected: "9", maxUsedConnections: 44 }, 1_000);
    expect(facts).toEqual({ maxConnections: 151, threadsConnected: 9, maxUsedConnections: 44, readAt: 1_000 });
    expect(lastPoolFacts()).toEqual(facts);
    // A-11: the row's schema setting is never kept, so no later line can print it.
    expect(JSON.stringify(facts)).not.toMatch(/lower_case|\"v\"/);
  });

  it("says unknown rather than zero when the database reported nothing", () => {
    rememberPoolFacts({ maxConnections: null, threadsConnected: undefined }, 1_000);
    expect(poolFactsFields(lastPoolFacts(), 1_000)).toBe("max_connections=unknown threads_connected=unknown max_used_connections=unknown facts_age_ms=0");
  });

  it("carries the age of the read, so a stale number is never read as now", () => {
    rememberPoolFacts({ maxConnections: "151", threadsConnected: "41", maxUsedConnections: "44" }, 1_000);
    expect(poolFactsFields(lastPoolFacts(), 61_000)).toBe("max_connections=151 threads_connected=41 max_used_connections=44 facts_age_ms=60000");
  });

  it("prints one line with a stable prefix, and an unknown line before the first read", () => {
    expect(poolFactsLogLine(null, 5)).toBe("[pool-facts] max_connections=unknown threads_connected=unknown max_used_connections=unknown facts_age_ms=unknown");
    rememberPoolFacts({ maxConnections: "151", threadsConnected: "41", maxUsedConnections: "44" }, 5);
    expect(poolFactsLogLine(lastPoolFacts(), 5)).toBe("[pool-facts] max_connections=151 threads_connected=41 max_used_connections=44 facts_age_ms=0");
  });
});
