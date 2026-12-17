import { describe, expect, it } from "vitest";
import { drainPushNotifications, planDeliveryCompletion, PUSH_DRAIN_BATCH_SIZE, PUSH_DRAIN_CONCURRENCY } from "./pushNotificationDelivery";

const now = new Date("2026-12-16T12:00:00.000Z");

describe("push delivery completion plan", () => {
  it("treats provider acceptance as terminal accepted", () => {
    expect(planDeliveryCompletion({ attemptCount: 1, result: { kind: "accepted" }, now }))
      .toEqual({ state: "accepted", providerOutcome: "accepted", terminal: true });
  });

  it("never resends an ambiguous submission: unknown is terminal", () => {
    for (const attemptCount of [1, 2, 3]) {
      const plan = planDeliveryCompletion({ attemptCount, result: { kind: "unknown" }, now });
      expect(plan).toEqual({ state: "unknown", providerOutcome: "unknown", terminal: true });
      expect(plan.retryDelayMs).toBeUndefined();
    }
  });

  it("retires only its own binding on endpoint-gone", () => {
    expect(planDeliveryCompletion({ attemptCount: 1, result: { kind: "endpoint_gone" }, now }))
      .toEqual({ state: "rejected", providerOutcome: "endpoint_gone", terminal: true, retireSubscription: true });
  });

  it("keeps definite retryable rejections below three attempts and honors bounded Retry-After", () => {
    expect(planDeliveryCompletion({ attemptCount: 1, result: { kind: "retryable_rejection", retryAfterMs: 30_000 }, now }))
      .toEqual({ state: "rejected", providerOutcome: "retryable_rejection", terminal: false, retryDelayMs: 30_000 });
    expect(planDeliveryCompletion({ attemptCount: 2, result: { kind: "retryable_rejection", retryAfterMs: 48 * 60 * 60_000 }, now }))
      .toEqual({ state: "rejected", providerOutcome: "retryable_rejection", terminal: false, retryDelayMs: 24 * 60 * 60_000 });
    expect(planDeliveryCompletion({ attemptCount: 3, result: { kind: "retryable_rejection", retryAfterMs: 5_000 }, now }))
      .toEqual({ state: "rejected", providerOutcome: "retryable_rejection", terminal: true });
  });

  it("treats a definitive rejection as terminal and configuration errors as a pausing retry", () => {
    expect(planDeliveryCompletion({ attemptCount: 1, result: { kind: "rejected" }, now }))
      .toEqual({ state: "rejected", providerOutcome: "rejected", terminal: true });
    const retry = planDeliveryCompletion({ attemptCount: 1, result: { kind: "configuration_error", status: 401 }, now });
    expect(retry).toMatchObject({ state: "rejected", providerOutcome: "retryable_rejection", terminal: false, pauseDispatch: true });
    const last = planDeliveryCompletion({ attemptCount: 3, result: { kind: "configuration_error", status: 403 }, now });
    expect(last).toMatchObject({ state: "rejected", providerOutcome: "retryable_rejection", terminal: true, pauseDispatch: true });
  });
});

describe("push drain off baseline", () => {
  it("does no database or provider work while the switch is off", async () => {
    const result = await drainPushNotifications({ now, config: { state: "unavailable", reason: "disabled" } });
    expect(result).toEqual({ admitted: 0, suppressed: 0, expired: 0, accepted: 0, unknown: 0, rejected: 0, retried: 0, failed: 0 });
  });

  it("pins the bounded batch and replica-safe concurrency limits", () => {
    expect(PUSH_DRAIN_BATCH_SIZE).toBe(50);
    expect(PUSH_DRAIN_CONCURRENCY).toBe(2);
  });
});
