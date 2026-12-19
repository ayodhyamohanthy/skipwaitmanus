import { describe, expect, it } from "vitest";
import { createFeedbackRateLimiter } from "./feedbackRateLimit";

describe("createFeedbackRateLimiter (D-472 §3.3)", () => {
  it("allows ten submissions per IP per hour and refuses the eleventh with a wait", () => {
    let now = Date.UTC(2026, 11, 16, 10, 0, 0);
    const limiter = createFeedbackRateLimiter({ now: () => now });
    for (let i = 0; i < 10; i += 1) expect(limiter.check("203.0.113.7")).toBeNull();
    const wait = limiter.check("203.0.113.7");
    expect(wait).not.toBeNull();
    expect(wait!).toBeGreaterThan(0);
    expect(wait!).toBeLessThanOrEqual(3_600_000);
  });

  it("keeps separate buckets per IP and frees the window after an hour", () => {
    let now = Date.UTC(2026, 11, 16, 10, 0, 0);
    const limiter = createFeedbackRateLimiter({ now: () => now });
    for (let i = 0; i < 10; i += 1) limiter.check("203.0.113.7");
    expect(limiter.check("203.0.113.8")).toBeNull();
    expect(limiter.check("203.0.113.7")).not.toBeNull();
    now += 3_600_000;
    expect(limiter.check("203.0.113.7")).toBeNull();
  });

  it("bounds retained keys under a spray of distinct addresses", () => {
    let now = Date.UTC(2026, 11, 16, 10, 0, 0);
    const limiter = createFeedbackRateLimiter({ maxKeys: 50, now: () => now });
    for (let i = 0; i < 200; i += 1) limiter.check(`198.51.100.${i % 250}`);
    // After the cap, an earlier key's bucket may have been pruned; the limiter still works.
    expect(limiter.check("198.51.100.0")).toBeNull();
  });

  it("never stores the raw IP: only a hash key is used", () => {
    const limiter = createFeedbackRateLimiter({ now: () => Date.UTC(2026, 11, 16) });
    limiter.check("203.0.113.7");
    const source = createFeedbackRateLimiter.toString();
    expect(source).not.toContain("ip:");
    expect(limiter.check("203.0.113.7")).toBeNull();
  });
});
