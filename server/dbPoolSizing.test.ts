import { describe, expect, it } from "vitest";
import { CONCURRENT_CALLS_PER_PAGE_LOAD, CONTAINER_MAX_INSTANCES, JOB_CONNECTIONS_PER_INSTANCE, MEASURED_DB_CEILING, PAGE_LOADS_PER_INSTANCE, planPoolBudget, poolPlanFromEnv, poolPlanLogLine } from "./dbPoolSizing";

// POOL-sizing (2 Jan 2027): the pool is sized from the measured load - one page load makes 17 API calls with about five
// in flight - and the server's ceiling is a check on the result rather than the source of it. These tests pin both
// halves: the numbers the measurements produce, and the refusal to fill the ceiling.

describe("pool sizing", () => {
  it("sizes the request path from the measured load, not from the ceiling", () => {
    const plan = planPoolBudget({});
    expect(plan.requestConnections).toBe(PAGE_LOADS_PER_INSTANCE * CONCURRENT_CALLS_PER_PAGE_LOAD);
    expect(plan.requestConnections).toBe(20);
    expect(plan.jobConnections).toBe(JOB_CONNECTIONS_PER_INSTANCE);
    expect(plan.requestQueue).toBe(40);
    expect(plan.jobQueue).toBe(16);
    expect(plan.perInstanceConnections).toBe(28);
    expect(plan.totalConnections).toBe(168);
    expect(plan.source).toBe("measured");
  });

  it("leaves most of the server's ceiling unused instead of filling it", () => {
    const plan = planPoolBudget({});
    // 683 - 10 - 168 = 505 connections left. A pool sized up to the ceiling would saturate the server and leave the
    // queue with nothing to refuse, which is the failure this work exists to leave behind.
    expect(plan.headroom).toBe(MEASURED_DB_CEILING - 10 - 168);
    expect(plan.headroom).toBeGreaterThan(plan.totalConnections);
    expect(plan.fits).toBe(true);
    expect(plan.ceilingBound).toBe(false);
  });

  it("serves the burst it was sized for, and sheds past it", () => {
    const plan = planPoolBudget({});
    // Four page loads of five concurrent calls fit in the connections alone; the queue carries eight more page loads.
    expect(plan.requestConnections).toBe(4 * 5);
    expect((plan.requestConnections + plan.requestQueue) / CONCURRENT_CALLS_PER_PAGE_LOAD).toBe(12);
  });

  it("says when the ceiling is what limits the plan", () => {
    // The old guess of 151 could not have held this plan at six containers: 168 + 10 > 151.
    const tight = planPoolBudget({ dbCeiling: 151 });
    expect(tight.fits).toBe(false);
    expect(tight.ceilingBound).toBe(true);
    expect(poolPlanLogLine(tight)).toContain("OVER ceiling_bound=true");
  });

  it("states whether the ceiling was measured or configured", () => {
    expect(poolPlanLogLine(planPoolBudget({}))).toContain(`ceiling=${MEASURED_DB_CEILING}(measured)`);
    expect(poolPlanLogLine(planPoolBudget({ dbCeiling: 900 }))).toContain("ceiling=900(configured)");
  });

  it("reads the deployment's own numbers from the environment", () => {
    expect(poolPlanFromEnv({}).dbCeiling).toBe(MEASURED_DB_CEILING);
    const configured = poolPlanFromEnv({ POOL_DB_CEILING: "900", CONTAINER_MAX_INSTANCES: "3", POOL_PAGE_LOADS_PER_INSTANCE: "2" });
    expect(configured.source).toBe("configured");
    expect(configured.instances).toBe(3);
    expect(configured.requestConnections).toBe(2 * CONCURRENT_CALLS_PER_PAGE_LOAD);
    expect(configured.totalConnections).toBe((2 * CONCURRENT_CALLS_PER_PAGE_LOAD + JOB_CONNECTIONS_PER_INSTANCE) * 3);
    // An unreadable value falls back to the measured default rather than to zero.
    expect(poolPlanFromEnv({ POOL_DB_CEILING: "not-a-number" }).dbCeiling).toBe(MEASURED_DB_CEILING);
    expect(poolPlanFromEnv({}).instances).toBe(CONTAINER_MAX_INSTANCES);
  });

  it("prints one line a reader can check the plan against", () => {
    expect(poolPlanLogLine(planPoolBudget({}))).toBe(
      `[pool-sizing] ceiling=683(measured) instances=6 reserve=10 page_loads=4 calls_per_page=5 request=20 request_queue=40 job=8 job_queue=16 per_instance=28 total=168 headroom=505 fits`,
    );
  });
});
