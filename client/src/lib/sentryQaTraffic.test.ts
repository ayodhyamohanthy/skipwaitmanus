// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const init = vi.fn();
vi.mock("@sentry/react", () => ({ init: (...args: unknown[]) => init(...args), captureMessage: vi.fn() }));

describe("client Sentry and our own QA traffic", () => {
  beforeEach(() => {
    vi.resetModules();
    init.mockClear();
    vi.stubEnv("VITE_SENTRY_DSN", "https://key@example.invalid/1");
    delete (window as { __swQaTraffic?: boolean }).__swQaTraffic;
  });

  it("never initializes when the page was opened by our own QA walk", async () => {
    (window as { __swQaTraffic?: boolean }).__swQaTraffic = true;
    const { initClientSentry } = await import("./sentry");
    expect(initClientSentry()).toBe(false);
    expect(init).not.toHaveBeenCalled();
  });

  it("initializes as before when the marker is absent, so a real user still reports", async () => {
    const { initClientSentry } = await import("./sentry");
    expect(initClientSentry()).toBe(true);
    expect(init).toHaveBeenCalledTimes(1);
  });
});
