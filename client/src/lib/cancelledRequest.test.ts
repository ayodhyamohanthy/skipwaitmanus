import { afterEach, describe, expect, it, vi } from "vitest";
import { isCancelledRequest, notePageTeardown, resetPageTeardownForTest } from "./cancelledRequest";

const safariCancelled = () => new TypeError("Load failed");
const chromeCancelled = () => new TypeError("Failed to fetch");

afterEach(() => {
  vi.useRealTimers();
  resetPageTeardownForTest();
});

describe("isCancelledRequest", () => {
  it("accepts an AbortError, which is the signal path saying so itself", () => {
    expect(isCancelledRequest(new DOMException("The operation was aborted.", "AbortError"))).toBe(true);
    const named = new Error("aborted");
    named.name = "AbortError";
    expect(isCancelledRequest(named)).toBe(true);
  });

  it("rejects the same message a dead network produces when nothing was cancelled", () => {
    // The whole point: the text is identical, so it cannot be the test. With no teardown and no AbortError these
    // still report, because a failed fetch with no cancellation behind it is a real failure.
    expect(isCancelledRequest(safariCancelled())).toBe(false);
    expect(isCancelledRequest(chromeCancelled())).toBe(false);
    expect(isCancelledRequest(new Error("timeout"))).toBe(false);
  });

  it("accepts a rejection delivered in the task turn a teardown started", () => {
    vi.useFakeTimers();
    notePageTeardown();
    expect(isCancelledRequest(safariCancelled())).toBe(true);
    // The next task turn is a different matter: a failure that arrives after the teardown turn is not this one.
    vi.runAllTimers();
    expect(isCancelledRequest(safariCancelled())).toBe(false);
  });

  it("never accepts a string or null on their own, which carry no evidence either way", () => {
    // The rule is evidence of a cancellation, and a bare value is not evidence of one. Note the difference from the
    // case above: WITH a teardown in this turn any rejection is cancelled, including a string, because the turn is the
    // evidence and the value is not. This test is the without-evidence case, and it was the one failing before it was
    // written this way - it noted a teardown first and then expected the value alone to be refused.
    resetPageTeardownForTest();
    expect(isCancelledRequest(null)).toBe(false);
    expect(isCancelledRequest("Load failed")).toBe(false);
  });

  it("accepts any rejection in a teardown turn, because the turn is the evidence and the value is not", () => {
    notePageTeardown();
    expect(isCancelledRequest("Load failed")).toBe(true);
    expect(isCancelledRequest(null)).toBe(true);
    // The real timer this schedules is cleared by afterEach's reset; no fake timers are needed here.
  });
});
