// D-1406 (ADMIN-instrumentation-health-window): the flow-health instrumentation counts are real
// COUNT(*) queries over the last 30 days, not a filter over the newest 1,000 activity rows.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { operationalActivityLogs } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { countInstrumentationHealth, INSTRUMENTATION_WINDOW_DAYS } from "./flowHealthInstrumentation";

const DAY_MS = 24 * 60 * 60 * 1000;
const SINCE = new Date("2026-11-28T00:00:00.000Z");
const BEFORE_WINDOW = new Date(SINCE.getTime() - 1);

let nextId = 1;
function activity(action: string, outcome: "success" | "failure" | "denied", createdAt: Date): Row {
  return { id: nextId++, action, outcome, createdAt };
}

describe("countInstrumentationHealth (D-1406)", () => {
  const store = createInMemoryDrizzle();

  beforeEach(() => {
    nextId = 1;
    store.reset([]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("counts matching rows inside the 30-day window even behind more than 1,000 newer unrelated rows", async () => {
    const unrelated = Array.from({ length: 1200 }, () => activity("admin.view", "success", new Date(SINCE.getTime() + 5 * DAY_MS)));
    store.reset([
      [operationalActivityLogs, [
        // In-window matching rows (the unrelated rows are newer, so a newest-1,000 sample would miss them).
        activity("document.uploaded", "success", new Date(SINCE.getTime() + DAY_MS)),
        activity("document.uploaded", "success", SINCE),
        activity("document.uploaded", "failure", new Date(SINCE.getTime() + 2 * DAY_MS)),
        activity("sign_in.code", "denied", new Date(SINCE.getTime() + 3 * DAY_MS)),
        activity("admin.export", "denied", new Date(SINCE.getTime() + 3 * DAY_MS)),
        activity("sign_in.code", "failure", new Date(SINCE.getTime() + 4 * DAY_MS)),
        activity("chat.money_request_detected", "success", new Date(SINCE.getTime() + 4 * DAY_MS)),
        activity("chat.money_request_detected", "failure", new Date(SINCE.getTime() + 4 * DAY_MS)),
        ...unrelated,
        // Out-of-window rows carry the same predicates and must not count.
        activity("document.uploaded", "success", BEFORE_WINDOW),
        activity("document.uploaded", "success", new Date("2026-11-01T00:00:00.000Z")),
        activity("sign_in.code", "failure", new Date("2026-11-01T00:00:00.000Z")),
        activity("chat.money_request_detected", "success", new Date("2026-11-01T00:00:00.000Z")),
      ]],
    ]);

    const counts = await countInstrumentationHealth(store.db as unknown as Parameters<typeof countInstrumentationHealth>[0], SINCE);
    expect(counts).toEqual({ uploadedDocuments: 2, recordedFailures: 5, moneyRequestsDetected: 2 });
  });

  it("returns zeros when there are no matching rows", async () => {
    store.reset([[operationalActivityLogs, [activity("admin.view", "success", new Date(SINCE.getTime() + DAY_MS))]]]);
    const counts = await countInstrumentationHealth(store.db as unknown as Parameters<typeof countInstrumentationHealth>[0], SINCE);
    expect(counts).toEqual({ uploadedDocuments: 0, recordedFailures: 0, moneyRequestsDetected: 0 });
  });

  it("uses the 30-day window and keeps zeros plus the window in the no-database flow-health answer", async () => {
    expect(INSTRUMENTATION_WINDOW_DAYS).toBe(30);
    vi.stubEnv("DATABASE_URL", "");
    vi.resetModules();
    const { getReferralFlowHealth } = await import("./db");
    const health = await getReferralFlowHealth();
    expect(health.instrumentation).toEqual({ uploadedDocuments: 0, recordedFailures: 0, moneyRequestsDetected: 0, windowDays: 30 });
  });
});
