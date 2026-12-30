import { describe, expect, it } from "vitest";
import { buildPerfReport, PERF_BUDGET_MODE, REAL_PAGE_BUDGET_MS, USABLE_BUDGET_MS, CONTROL_BUDGET_MS, CONTROL_CPU_BUDGET_MS, PERF_RUNS, judgeControl, medianOfTimes } from "./perf-budget.mjs";

const HOME = { id: "public-home", audience: "public", path: "/", readiness: "home-content" };
const REQUESTS = { id: "seeker-requests", audience: "seeker", path: "/requests", readiness: "requests-content" };
const QUEUE = { id: "referrer-queue", audience: "referrer", path: "/queue", readiness: "queue-content" };
const requiredRoutes = [HOME, REQUESTS, QUEUE];
const sourceSha = "eaf46daa6f4608a330c6efdd6c46fdcf1ef441b7";

function reading(route = HOME, overrides = {}) {
  return {
    ...route, status: "measured", realPageMs: 1200, lcpMs: 1000,
    responseStatus: 200, finalPath: route.path, ready: true, routeMatched: true,
    authMatched: true, identityMatched: true, setupComplete: true,
    screenshot: `screenshots/${route.id}.png`, ...overrides,
  };
}

function report(overrides = {}) {
  return buildPerfReport({ requiredRoutes, measurements: requiredRoutes.map(route => reading(route)), ...overrides });
}

function homeReport(overrides = {}, mode = "report") {
  return buildPerfReport({ requiredRoutes: [HOME], measurements: [reading(HOME, overrides)], mode });
}

function expectFailure(result: ReturnType<typeof buildPerfReport>, code: string) {
  expect(result.ok).toBe(false);
  expect(result.integrityFailures).toEqual(expect.arrayContaining([expect.objectContaining({ code })]));
}

describe("usable-ms beside the real-page budget (PERF-budget-usable)", () => {
  it("reports a usable budget of its own and leaves the real-page budget alone", () => {
    expect(USABLE_BUDGET_MS).toBe(1500);
    expect(REAL_PAGE_BUDGET_MS).toBe(2500);
    const result = homeReport({ realPageMs: 2900, usableMs: 503 });
    // The page finished its graph late and was usable early: the persisted budget still judges it, unchanged.
    expect(result.budgetMs).toBe(2500);
    expect(result.overruns).toEqual([expect.objectContaining({ id: HOME.id, realPageMs: 2900, budgetMs: 2500 })]);
    expect(result.usableOverruns).toEqual([]);
    expect(result.usableSummary).toContain("1500 ms budget");
  });

  it("flags a hero that only becomes usable after the graph, without touching the real-page verdict", () => {
    const result = homeReport({ realPageMs: 2400, usableMs: 2900 });
    expect(result.overruns).toEqual([]);
    expect(result.usableOverruns).toEqual([expect.objectContaining({ id: HOME.id, usableMs: 2900, budgetMs: 1500 })]);
    expect(result.usableSummary).toContain("1 overruns");
    // Nothing goes green by deletion: the real-page verdict is exactly what it was before this reading existed.
    expect(result.ok).toBe(true);
  });

  it("prints both numbers per route so one cannot be read as the other", () => {
    const result = report();
    expect(result.markdown).toContain("| Route | Audience | Path | Real page (ms) | Usable (ms) |");
    expect(result.markdown.split("\n")[0]).toContain(`${REAL_PAGE_BUDGET_MS} ms real-page budget`);
    expect(result.markdown.split("\n")[1]).toContain(`${USABLE_BUDGET_MS} ms budget`);
  });

  it("reports a route with no usable reading as a dash rather than inventing one", () => {
    const result = homeReport({ realPageMs: 2400 });
    expect(result.routes[0].usableMs).toBeNull();
    expect(result.usableOverruns).toEqual([]);
  });
});

describe("phone real-page performance report", () => {
  it("persists report mode and the unchanged 2500 ms budget", () => {
    expect(REAL_PAGE_BUDGET_MS).toBe(2500);
    expect(PERF_BUDGET_MODE).toBe("report");
    expect(report()).toMatchObject({ ok: true, mode: "report", budgetMs: 2500, integrityFailures: [], overruns: [] });
  });

  it.each([2499.99, 2500])("accepts a valid %s ms real page in enforce mode", realPageMs => {
    expect(homeReport({ realPageMs }, "enforce")).toMatchObject({ ok: true, overruns: [], integrityFailures: [] });
  });

  it("reports the exact overrun without rounding, rebasing or hiding it", () => {
    const result = homeReport({ realPageMs: 2500.01, lcpMs: 3200.02 });
    expect(result).toMatchObject({ ok: true, mode: "report", budgetMs: 2500, integrityFailures: [] });
    expect(result.overruns).toEqual([{ id: HOME.id, realPageMs: 2500.01, budgetMs: 2500 }]);
    expect(result.routes[0]).toMatchObject({ realPageMs: 2500.01, lcpMs: 3200.02, status: "overrun" });
    expect(result.markdown).toContain("2500.01");
  });

  it("fails the same valid overrun only when explicitly promoted to enforce", () => {
    const result = homeReport({ realPageMs: 2500.01 }, "enforce");
    expect(result).toMatchObject({ ok: false, mode: "enforce", budgetMs: 2500, integrityFailures: [] });
    expect(result.overruns).toHaveLength(1);
  });

  it("never promotes or relaxes the persisted mode from the current samples", () => {
    expect(homeReport({ realPageMs: 1 }).mode).toBe("report");
    expect(homeReport({ realPageMs: 99_999 }).mode).toBe("report");
    expect(homeReport({ realPageMs: 99_999 }).ok).toBe(true);
  });

  it("retains every audience's exact reading and screenshot in descriptor order", () => {
    const measurements = requiredRoutes.map((route, i) => reading(route, { realPageMs: 1000 + i / 10 }));
    const result = report({ measurements: [...measurements].reverse(), sourceSha });
    expect(result.ok).toBe(true);
    expect(result.sourceSha).toBe(sourceSha);
    expect(result.routes.map(route => route.id)).toEqual(requiredRoutes.map(route => route.id));
    expect(result.routes.map(route => route.realPageMs)).toEqual([1000, 1000.1, 1000.2]);
    expect(result.routes.map(route => route.screenshot)).toEqual(requiredRoutes.map(route => `screenshots/${route.id}.png`));
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(result).toEqual(report({ measurements, sourceSha }));
  });

  it("does not require optional LCP and does not make it the real-page budget", () => {
    expect(homeReport({ lcpMs: undefined }, "enforce").ok).toBe(true);
    expect(homeReport({ lcpMs: 9000 }, "enforce").ok).toBe(true);
  });

  it.each(["report", "enforce"])("requires exactly one result for every expected id in %s mode", mode => {
    const missing = report({ mode, measurements: [reading(HOME), reading(REQUESTS)] });
    expectFailure(missing, "missing_route");
    expect(missing.integrityFailures).toContainEqual({ id: QUEUE.id, code: "missing_route" });
    expectFailure(report({ mode, measurements: [...requiredRoutes.map(route => reading(route)), reading(HOME)] }), "duplicate_route");
    expectFailure(report({ mode, measurements: [] }), "missing_route");
    const extra = reading({ ...HOME, id: "untrusted-extra" });
    const result = report({ mode, measurements: [...requiredRoutes.map(route => reading(route)), extra] });
    expectFailure(result, "unexpected_route");
    expect(JSON.stringify(result)).not.toContain("untrusted-extra");
  });

  it.each([
    { audience: "seeker" }, { path: "/requests" }, { readiness: "other-content" },
  ])("rejects mismatched descriptor identity %#", mismatch => {
    expectFailure(homeReport(mismatch), "route_identity_mismatch");
  });

  it.each(["report", "enforce"])("refuses malformed or missing times in %s mode", mode => {
    for (const realPageMs of [NaN, Infinity, -Infinity, -1, 0, "1200", null]) {
      expectFailure(homeReport({ realPageMs }, mode), "invalid_measurement");
    }
    expectFailure(homeReport({ realPageMs: undefined }, mode), "missing_timing");
    for (const lcpMs of [NaN, Infinity, -Infinity, -1, 0, "1000", null]) {
      expectFailure(homeReport({ lcpMs }, mode), "invalid_measurement");
    }
  });

  it.each(["report", "enforce"])("rejects non-2xx responses in %s mode", mode => {
    for (const responseStatus of [199, 300, 302, 401, 404, 500, 599, undefined]) {
      expectFailure(homeReport({ responseStatus }, mode), "http_error");
    }
  });

  it.each([
    [{ finalPath: "/sign-in" }, "wrong_route"],
    [{ finalPath: undefined }, "wrong_route"],
    [{ routeMatched: false }, "wrong_route"],
    [{ ready: false }, "not_ready"],
    [{ authMatched: false }, "auth_failed"],
    [{ identityMatched: false }, "identity_failed"],
    [{ setupComplete: false }, "setup_failed"],
    [{ status: "error" }, "measurement_failed"],
    [{ status: "setup_failed" }, "setup_failed"],
    [{ screenshot: undefined }, "missing_screenshot"],
    [{ screenshot: "screenshots/other-route.png" }, "screenshot_mismatch"],
  ])("never counts a failed page or its timing as a valid overrun %#", (overrides, code) => {
    for (const mode of ["report", "enforce"]) {
      const result = homeReport({ realPageMs: 3000, ...overrides }, mode);
      expectFailure(result, code);
      expect(result.overruns).toEqual([]);
    }
  });

  it("refuses absent readiness, identity and setup evidence", () => {
    for (const field of ["ready", "authMatched", "identityMatched", "setupComplete", "readiness"]) {
      const measurement = Object.fromEntries(Object.entries(reading()).filter(([key]) => key !== field));
      expectFailure(report({ requiredRoutes: [HOME], measurements: [measurement] }), "invalid_measurement");
    }
  });

  it.each(["auto", "REPORT", "", false, null, 2500])("fails closed on invalid mode %#", mode => {
    expectFailure(report({ mode }), "invalid_mode");
  });

  it("rejects empty, duplicate, malformed and extended route descriptors", () => {
    for (const routes of [[], [HOME, HOME], [{ ...HOME, path: "/?token=private" }], [{ ...HOME, extra: true }]]) {
      expectFailure(report({ requiredRoutes: routes }), "invalid_required_routes");
    }
  });

  it("refuses arbitrary input fields and threshold overrides", () => {
    for (const extra of [{ budgetMs: 99_999 }, { threshold: 99_999 }, { metadata: { private: "text" } }]) {
      expectFailure(report(extra), "invalid_input");
    }
    expectFailure(homeReport({ rawError: "a caught provider error" }), "invalid_measurement");
    expectFailure(report({ sourceSha: "not-a-sha" }), "invalid_source_sha");
  });

  it("does not reflect private strings or Zod issue paths into any report output", () => {
    const secret = "private@example.invalid?token=do-not-echo\n| injected |";
    const fixtures = [
      { mode: secret }, { sourceSha: secret }, { [secret]: secret },
      { requiredRoutes: [{ ...HOME, id: secret }] },
      { measurements: [reading(HOME, { realPageMs: secret })] },
      { measurements: [reading(HOME, { finalPath: secret })] },
      { measurements: [reading(HOME, { screenshot: secret })] },
      { measurements: [reading(HOME, { [secret]: secret })] },
    ];
    for (const fixture of fixtures) {
      const result = report(fixture);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain(secret);
      expect(JSON.stringify(result)).not.toContain("private@example.invalid");
    }
  });

  it("produces stable actionable summaries and keeps integrity separate from overruns", () => {
    const result = report({ measurements: [reading(HOME, { realPageMs: 2700 }), reading(REQUESTS)] });
    expectFailure(result, "missing_route");
    expect(result.overruns).toEqual([{ id: HOME.id, realPageMs: 2700, budgetMs: 2500 }]);
    expect(result.summary).toContain("FAIL");
    expect(result.summary).toContain("report");
    expect(result.summary).toContain("2500 ms");
    expect(result.markdown).toContain("missing_route");
    expect(result.markdown).toContain(QUEUE.id);
    expect(result.markdown).toContain("2700");
  });
});

describe("perf budget control", () => {
  const clean = { cpuMs: 12, healthMs: 120, healthStatus: 200, assetMs: 240, assetStatus: 200 };

  it("judges the run when the control is inside its own budget", () => {
    const verdict = judgeControl([clean]);
    expect(verdict.conclusive).toBe(true);
    expect(verdict.reason).toBeNull();
  });

  it("refuses to judge a loaded runner, names the control and prints its numbers", () => {
    const verdict = judgeControl([clean, { cpuMs: 12, healthMs: 2400, healthStatus: 200, assetMs: 300, assetStatus: 200 }]);
    expect(verdict.conclusive).toBe(false);
    expect(verdict.reason).toContain("inconclusive: runner under load");
    expect(verdict.reason).toContain("/api/health 2400ms");
    expect(verdict.worst.healthMs).toBe(2400);
  });

  it("treats a control that did not answer 200 as unjudgeable too", () => {
    const verdict = judgeControl([{ ...clean, assetStatus: 503 }]);
    expect(verdict.conclusive).toBe(false);
    expect(verdict.reason).toContain("answered 503");
  });

  it("refuses to judge a CPU-starved runner even when the I/O controls are fast", () => {
    const verdict = judgeControl([{ ...clean, cpuMs: 900 }]);
    expect(verdict.conclusive).toBe(false);
    expect(verdict.reason).toContain("cpu workload 900ms");
    expect(verdict.reason).toContain("inconclusive: runner under load");
  });

  it("keeps the absolute page budget where it is: no ratio, no raised number", () => {
    expect(REAL_PAGE_BUDGET_MS).toBe(2500);
    expect(CONTROL_BUDGET_MS).toBe(1500);
    expect(CONTROL_CPU_BUDGET_MS).toBe(150);
  });
});

describe("median of three", () => {
  it("takes the middle sample, so one slow run does not fail a page and one fast run does not save it", () => {
    expect(medianOfTimes([2400, 2600, 2500])).toBe(2500);
    expect(medianOfTimes([2600, 2700, 2650])).toBe(2650);
    expect(medianOfTimes([2400, 2450, 2400])).toBe(2400);
  });

  it("takes the upper of an even count, so a missing sample cannot make a page look faster", () => {
    expect(medianOfTimes([2400, null, 2600])).toBe(2600);
    expect(medianOfTimes([2600, 2400])).toBe(2600);
    expect(medianOfTimes([null, null, null])).toBeNull();
  });

  it("measures each route three times", () => {
    expect(PERF_RUNS).toBe(3);
  });
});
