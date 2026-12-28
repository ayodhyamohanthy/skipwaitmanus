// @vitest-environment jsdom
// PERF-jobs-script-budget: the SDK init moved to idle, so a capture can now arrive before it. The capture path
// holds those and delivers them on init - without that, deferring the init would have dropped every boot error,
// which is the class of error the deferral was most likely to create.
import { beforeEach, describe, expect, it, vi } from "vitest";

const init = vi.fn();
const captureException = vi.fn();
vi.mock("@sentry/react", () => ({
  init: (...args: unknown[]) => init(...args),
  captureException: (...args: unknown[]) => captureException(...args),
  captureMessage: vi.fn(),
}));

describe("a capture made before Sentry initialises", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    init.mockClear();
    captureException.mockClear();
    vi.stubEnv("VITE_SENTRY_DSN", "https://key@example.invalid/1");
    delete (window as { __swQaTraffic?: boolean }).__swQaTraffic;
  });

  it("is delivered once the SDK initialises, with its context", async () => {
    const { captureClientError, initClientSentry } = await import("./sentry");
    const bootError = new Error("boom before init");
    captureClientError(bootError, { source: "window.onerror" });
    expect(captureException).not.toHaveBeenCalled();

    expect(await initClientSentry()).toBe(true);
    expect(captureException).toHaveBeenCalledTimes(1);
    expect(captureException.mock.calls[0][0]).toBe(bootError);
    expect(captureException.mock.calls[0][1]).toEqual({ extra: { source: "window.onerror" } });
  });

  it("is delivered in the order it happened", async () => {
    const { captureClientError, initClientSentry } = await import("./sentry");
    const first = new Error("first");
    const second = new Error("second");
    captureClientError(first);
    captureClientError(second);
    await initClientSentry();
    expect(captureException.mock.calls.map(call => call[0])).toEqual([first, second]);
  });

  // Review correction: as first written this case proved only that nothing is captured, which is true whether the
  // queue is discarded or merely held. What the code actually does is bound it, so the case says that, and the next
  // one proves the bound and its direction.
  it("captures nothing when the SDK never initialises, and holds no more than the cap", async () => {
    vi.stubEnv("VITE_SENTRY_DSN", "");
    const { captureClientError, initClientSentry } = await import("./sentry");
    for (let i = 0; i < 40; i++) captureClientError(new Error(`e${i}`));
    expect(await initClientSentry()).toBe(false);
    expect(captureException).not.toHaveBeenCalled();
  });

  // PERF-jobs-script-budget: the cap keeps the FIRST captures, because on a boot that raises hundreds the first ones
  // are the cause and the rest are the cascade. Dropping the newest is the whole point of the direction.
  it("keeps the first 25 and drops the cascade, then delivers them in order", async () => {
    const { captureClientError, initClientSentry } = await import("./sentry");
    for (let i = 0; i < 40; i++) captureClientError(new Error(`e${i}`));
    expect(await initClientSentry()).toBe(true);
    expect(captureException).toHaveBeenCalledTimes(25);
    expect(captureException.mock.calls.map(call => (call[0] as Error).message)).toEqual(
      Array.from({ length: 25 }, (_, i) => `e${i}`),
    );
  });

  it("goes straight out once the SDK is up, as before", async () => {
    const { captureClientError, initClientSentry } = await import("./sentry");
    await initClientSentry();
    const later = new Error("after init");
    captureClientError(later);
    expect(captureException).toHaveBeenCalledTimes(1);
    expect(captureException.mock.calls[0][0]).toBe(later);
  });
});
