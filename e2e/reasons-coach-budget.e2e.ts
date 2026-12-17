import { expect, test } from "playwright/test";
import { createReasonsCoachBudgetStore } from "../server/reasonsCoachBudgetStore";
import { validateReasonsCoachSchema } from "../server/reasonsCoachSchemaValidation";
import { input, isolatedDatabase, options, provision } from "./reasons-coach-budget.fixture";

// The boot reconcile runs this exact validator wherever the coach tables exist (production has 0138), and a
// mismatch keeps /api/health/ready at 503, so the shipped migration must pass it on real MySQL, on or off.
test("migration 0138 as shipped passes the boot-time exact-schema validator", async () => {
  await isolatedDatabase(async (_pool, database) => {
    for (const enabled of [true, false]) {
      const checks = await validateReasonsCoachSchema(database, enabled);
      expect(checks.length).toBeGreaterThan(0);
      expect(checks.filter(check => !check.ok)).toEqual([]);
    }
  });
});

test("durable admission serializes the last liability and preserves replay state", async () => {
  await isolatedDatabase(async (_pool, database) => {
    const store = await provision(database);
    const keys = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
    const attempts = await Promise.all(keys.map(key => store.admit({ accountId: 1, key, input })));
    expect(attempts.filter(result => result.state === "admitted")).toHaveLength(1);
    expect(attempts.filter(result => result.state === "exhausted")).toHaveLength(1);
    const admitted = attempts.find(result => result.state === "admitted");
    if (!admitted || admitted.state !== "admitted") throw new Error("missing admitted attempt");
    const winningKey = keys[attempts.findIndex(result => result.state === "admitted")];
    if (!winningKey) throw new Error("missing winning key");
    expect(await store.admit({ accountId: 1, key: winningKey, input })).toEqual({ state: "replay" });
  });
});

test("a committed capability dispatches once and response loss cannot redispatch", async () => {
  await isolatedDatabase(async (_pool, database) => {
    const store = await provision(database);
    const admission = await store.admit({ accountId: 1, key: "00000000-0000-4000-8000-000000000003", input });
    expect(admission.state).toBe("admitted");
    if (admission.state !== "admitted") throw new Error("admission failed");
    let calls = 0;
    const result = await store.dispatch({ capability: admission.capability, accountId: 1, input }, async () => {
      calls += 1;
      return { state: "succeeded" as const, value: "bounded" };
    });
    expect(result).toEqual({ state: "completed", outcome: "succeeded", value: "bounded" });
    expect(calls).toBe(1);
    const replay = await store.dispatch({ capability: admission.capability, accountId: 1, input }, async () => {
      calls += 1;
      return { state: "succeeded" as const, value: "should-not-run" };
    });
    expect(replay).toEqual({ state: "unavailable" });
    expect(calls).toBe(1);
  });
});

test("disabled coach performs no storage admission", async () => {
  await isolatedDatabase(async (_pool, database) => {
    const store = createReasonsCoachBudgetStore(options(database, { enabled: false }));
    expect(await store.admit({ accountId: 1, key: "00000000-0000-4000-8000-000000000004", input })).toEqual({ state: "unavailable", reason: "disabled" });
  });
});

