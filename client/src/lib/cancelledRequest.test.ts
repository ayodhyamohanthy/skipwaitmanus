import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TEARDOWN_WINDOW_MS, cancelledRequestEvidence, isCancelledRequest, notePageTeardown, noteTabHidden,
  resetPageTeardownForTest,
} from "./cancelledRequest";

const safariCancelled = () => new TypeError("Load failed");
const chromeCancelled = () => new TypeError("Failed to fetch");

/** A fixed clock, so "started before the teardown" is a number and not a race. */
const T0 = 1_700_000_000_000;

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

  it("accepts a rejection that arrives inside the window after a teardown", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    notePageTeardown();
    expect(isCancelledRequest(safariCancelled())).toBe(true);
  });

  it("accepts a rejection 60ms after a pagehide when the request started before it", () => {
    // The measured shape: a document going away kills its in-flight fetches and their rejections arrive just after
    // it - 2ms and 60ms in the events this rule was written for. The request had started first, so the unload is
    // what killed it.
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const requestStartedAt = T0 - 250;
    notePageTeardown();
    vi.advanceTimersByTime(60);
    expect(isCancelledRequest(safariCancelled(), requestStartedAt)).toBe(true);
    expect(cancelledRequestEvidence(chromeCancelled(), requestStartedAt)).toBe("teardown");
  });

  it("reports a rejection when the request started AFTER the pagehide", () => {
    // The hole the turn counter left: a request made after the teardown cannot have been cancelled by it, however
    // soon it fails. It is a real failure and it must be sent.
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    notePageTeardown();
    vi.advanceTimersByTime(60);
    const requestStartedAt = T0 + 30;
    expect(isCancelledRequest(safariCancelled(), requestStartedAt)).toBe(false);
    expect(cancelledRequestEvidence(safariCancelled(), requestStartedAt)).toBe(null);
  });

  it("rejects a rejection that arrives after the window has closed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    notePageTeardown();
    vi.advanceTimersByTime(TEARDOWN_WINDOW_MS + 1);
    expect(isCancelledRequest(safariCancelled(), T0 - 10)).toBe(false);
    expect(cancelledRequestEvidence(safariCancelled(), T0 - 10)).toBe(null);
  });

  it("treats a hidden tab the same way inside its own window, and reports after it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    noteTabHidden();
    expect(isCancelledRequest(safariCancelled())).toBe(true);
    vi.advanceTimersByTime(TEARDOWN_WINDOW_MS + 1);
    expect(isCancelledRequest(safariCancelled())).toBe(false);
    expect(cancelledRequestEvidence(safariCancelled())).toBe(null);
  });

  it("lets a hide after an unload's window open a window of its own", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    notePageTeardown();
    vi.advanceTimersByTime(TEARDOWN_WINDOW_MS + 1);
    expect(isCancelledRequest(safariCancelled())).toBe(false);
    noteTabHidden();
    expect(isCancelledRequest(safariCancelled())).toBe(true);
  });

  it("reports a rejection with no teardown and no AbortError however late it arrives", () => {
    // The test that matters most: a dead radio is not a cancellation. No teardown fired, so nothing suppresses.
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    vi.advanceTimersByTime(60_000);
    expect(isCancelledRequest(chromeCancelled())).toBe(false);
    expect(cancelledRequestEvidence(chromeCancelled())).toBe(null);
  });

  it("names the branch that suppressed it, so the dashboard can count which one is doing the work", () => {
    expect(cancelledRequestEvidence(new DOMException("aborted", "AbortError"))).toBe("abort");
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    notePageTeardown();
    expect(cancelledRequestEvidence(safariCancelled())).toBe("teardown");
  });

  it("stays keyed to the event and never to the URL (grep pin)", () => {
    // A URL list is the thing that would rot, and the thing that would hide the one occurrence that matters.
    // Comments are stripped first: the header names the endpoints the rule was written for, and naming them in
    // prose is not the same as branching on them. What must never appear is a URL in code.
    const code = readFileSync(join(__dirname, "cancelledRequest.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/\/api\//);
    expect(code).not.toMatch(/jobs\/results|referrals|score-summary|notifications/);
  });

  it("never accepts a string or null on their own, which carry no evidence either way", () => {
    // The rule is evidence of a cancellation, and a bare value is not evidence of one.
    resetPageTeardownForTest();
    expect(isCancelledRequest(null)).toBe(false);
    expect(isCancelledRequest("Load failed")).toBe(false);
  });

  it("accepts any rejection inside a teardown window, because the window is the evidence and the value is not", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    notePageTeardown();
    expect(isCancelledRequest("Load failed")).toBe(true);
    expect(isCancelledRequest(null)).toBe(true);
  });
});
