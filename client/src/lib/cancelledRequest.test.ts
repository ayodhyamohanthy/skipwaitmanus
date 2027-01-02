import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { afterOneTurn, cancelledRequestEvidence, isCancelledRequest, notePageTeardown, noteTabHidden, resetPageTeardownForTest, teardownMark } from "./cancelledRequest";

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
  });

  it("accepts a rejection delivered one task turn after a teardown, which is when an unload delivers it", () => {
    // The measured case: a document going away kills its fetches and their rejections arrive in the following
    // turn. The same-turn rule rejected exactly this, which is why 8X and 68 kept reporting after it shipped.
    vi.useFakeTimers();
    notePageTeardown();
    vi.runOnlyPendingTimers();
    expect(isCancelledRequest(safariCancelled())).toBe(true);
    expect(cancelledRequestEvidence(chromeCancelled())).toBe("teardown");
  });

  it("rejects a rejection delivered two task turns after a teardown: that is not the unload", () => {
    vi.useFakeTimers();
    notePageTeardown();
    vi.runOnlyPendingTimers();
    vi.runOnlyPendingTimers();
    expect(isCancelledRequest(safariCancelled())).toBe(false);
    expect(cancelledRequestEvidence(safariCancelled())).toBe(null);
  });

  it("treats a hidden tab as this turn only: a rejection one turn later still reports", () => {
    // The hole in the unload window, pinned so it cannot come back. A hidden tab is alive and its timers are
    // throttled, so "this turn and the next" would be minutes there and would suppress real failures. Hidden earns
    // the same turn and nothing more.
    vi.useFakeTimers();
    noteTabHidden();
    expect(isCancelledRequest(safariCancelled())).toBe(true);
    vi.runOnlyPendingTimers();
    expect(isCancelledRequest(safariCancelled())).toBe(false);
    expect(cancelledRequestEvidence(safariCancelled())).toBe(null);
  });

  it("does not let a hide shorten the window an unload already opened", () => {
    vi.useFakeTimers();
    notePageTeardown();
    noteTabHidden();
    vi.runOnlyPendingTimers();
    expect(isCancelledRequest(safariCancelled())).toBe(true);
  });

  it("reports a rejection with no teardown and no AbortError however late it arrives", () => {
    // The test that matters most: a dead radio is not a cancellation. No teardown fired, so nothing suppresses.
    vi.useFakeTimers();
    vi.runOnlyPendingTimers();
    expect(isCancelledRequest(chromeCancelled())).toBe(false);
    expect(cancelledRequestEvidence(chromeCancelled())).toBe(null);
  });

  it("drops a rejection whose teardown arrives AFTER it, which is the ordering the turn window missed", () => {
    // Measured on 1 Jan 2027: the events were still firing on the build that carried the one-turn rule, with the
    // fetches dying 6ms into a fresh document. A browser kills the fetches as it starts tearing down and dispatches
    // pagehide after that, so no window measured from the teardown can catch them. This is the ordering fix.
    vi.useFakeTimers();
    let dropped = false;
    let reported = false;
    afterOneTurn(teardownMark(), () => { dropped = true; }, () => { reported = true; });
    notePageTeardown();
    vi.runOnlyPendingTimers();
    expect(dropped).toBe(true);
    expect(reported).toBe(false);
  });

  it("reports a rejection whose teardown arrives after the one-turn window has closed", () => {
    // One turn is the whole grace. A teardown one turn later than that is not the cause of this rejection.
    vi.useFakeTimers();
    let dropped = false;
    let reported = false;
    afterOneTurn(teardownMark(), () => { dropped = true; }, () => { reported = true; });
    vi.runOnlyPendingTimers();
    notePageTeardown();
    expect(reported).toBe(true);
    expect(dropped).toBe(false);
  });

  it("reports a rejection with no teardown at all through the same buffered path", () => {
    vi.useFakeTimers();
    let dropped = false;
    let reported = false;
    afterOneTurn(teardownMark(), () => { dropped = true; }, () => { reported = true; });
    vi.runOnlyPendingTimers();
    expect(reported).toBe(true);
    expect(dropped).toBe(false);
  });

  it("names the branch that suppressed it, so the dashboard can count which one is doing the work", () => {
    expect(cancelledRequestEvidence(new DOMException("aborted", "AbortError"))).toBe("abort");
    vi.useFakeTimers();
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
