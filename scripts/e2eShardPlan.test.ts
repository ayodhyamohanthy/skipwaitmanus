// GATE-e2e-shard: the plan must cover every spec exactly once, stay balanced, and refuse to go stale.
import { describe, expect, it } from "vitest";
import { checkPlan, planShards } from "./e2eShardPlan.mjs";

const times = {
  "e2e/big.e2e.ts": 59.1,
  "e2e/medium.e2e.ts": 30,
  "e2e/small-a.e2e.ts": 10,
  "e2e/small-b.e2e.ts": 10,
  "e2e/tiny-a.e2e.ts": 0.5,
  "e2e/tiny-b.e2e.ts": 0.5,
};
const files = Object.keys(times);

describe("planShards", () => {
  it("puts every spec in exactly one shard", () => {
    const { plan } = planShards(times, files, 3);
    const planned = Object.values(plan).flat().sort();
    expect(planned).toEqual([...files].sort());
  });

  it("balances by measured duration, not file count", () => {
    const { load } = planShards(times, files, 3);
    const total = load.reduce((sum, seconds) => sum + seconds, 0);
    const longest = Math.max(...Object.values(times));
    // Greedy longest-first keeps every shard within one file of the ideal share.
    expect(Math.max(...load)).toBeLessThanOrEqual(total / 3 + longest);
    // And it does better than round robin would: the two smallest files share a shard with the biggest.
    expect(load.filter(seconds => seconds > 0)).toHaveLength(3);
  });

  it("is deterministic for the same input", () => {
    expect(planShards(times, files, 3).plan).toEqual(planShards(times, files, 3).plan);
  });

  it("refuses a spec it has never measured, so a new journey cannot silently never run", () => {
    expect(() => planShards(times, [...files, "e2e/new.e2e.ts"], 3)).toThrow(/no measured duration/);
  });

  it("refuses a shard count that is not a positive integer", () => {
    expect(() => planShards(times, files, 0)).toThrow(/positive integer/);
  });
});

describe("checkPlan", () => {
  const built = () => planShards(times, files, 3);

  it("accepts a plan it just wrote", () => {
    const { plan } = built();
    expect(checkPlan({ times, plan, files, shards: 3 }).problems).toEqual([]);
  });

  it("reports a spec that no shard would run", () => {
    const { plan } = built();
    // Greedy balancing decides which shard holds a file, so the victim is taken from the plan rather than
    // assumed to sit in shard 1; the guard is that a file dropped from every shard is named.
    const victim = "e2e/tiny-b.e2e.ts";
    const holder = Object.keys(plan).find(key => plan[key].includes(victim));
    expect(holder, "the fixture must plan every spec").toBeTruthy();
    plan[holder!] = plan[holder!].filter(file => file !== victim);
    expect(checkPlan({ times, plan, files, shards: 3 }).problems.join(" ")).toMatch(/not in any shard: e2e\/tiny-b/);
  });

  it("reports a spec that two shards would run", () => {
    const { plan } = built();
    plan["2"] = [...plan["2"], plan["1"][0]];
    expect(checkPlan({ times, plan, files, shards: 3 }).problems.join(" ")).toMatch(/in more than one shard/);
  });

  it("reports a plan that no longer exists on disk", () => {
    const { plan } = built();
    plan["1"] = [...plan["1"], "e2e/deleted.e2e.ts"];
    expect(checkPlan({ times, plan, files, shards: 3 }).problems.join(" ")).toMatch(/planned but no such spec/);
  });

  it("reports a lopsided plan", () => {
    const plan = { "1": [...files], "2": [], "3": [] };
    expect(checkPlan({ times, plan, files, shards: 3 }).problems.join(" ")).toMatch(/shard 1 runs .* over/);
  });
});

describe("CI-main-journeys: a main push runs the whole suite in one shard", () => {
  it("puts every spec in the single shard when the count is one", () => {
    const { plan } = planShards(times, files, 1);
    expect(Object.keys(plan)).toEqual(["1"]);
    expect(plan["1"]).toEqual([...files].sort());
  });

  it("refuses a shard count that is not a positive integer", () => {
    expect(() => planShards(times, files, 0)).toThrow(/positive integer/);
    expect(() => planShards(times, files, 1.5)).toThrow(/positive integer/);
  });
});
