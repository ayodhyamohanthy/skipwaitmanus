import { describe, expect, it } from "vitest";
import { EMPTY_READ_REASON, EMPTY_READ_RETIRE_AFTER, statusAfterEmptyReads, statusAfterSuccessfulFetch } from "./sourceStatus";

// JOBS-empty-boards (owner, 23 Dec 2026): three empty reads retire a source, and the threshold matches the watchdog's.
describe("empty source reads retire a board", () => {
  it("counts to three and then retires with a reason in words", () => {
    expect(EMPTY_READ_RETIRE_AFTER).toBe(3);
    expect(statusAfterEmptyReads(1)).toEqual({ retire: false, reason: null });
    expect(statusAfterEmptyReads(2)).toEqual({ retire: false, reason: null });
    expect(statusAfterEmptyReads(3)).toEqual({ retire: true, reason: EMPTY_READ_REASON });
    expect(EMPTY_READ_REASON).toBe("no postings in 3 consecutive reads");
  });

  it("keeps retiring on later empty reads rather than flickering", () => {
    expect(statusAfterEmptyReads(9).retire).toBe(true);
  });

  it("still restores a failing source on a successful read, so the two rules do not fight", () => {
    expect(statusAfterSuccessfulFetch("failing")).toBe("verified");
    expect(statusAfterSuccessfulFetch("verified")).toBe("verified");
    expect(statusAfterSuccessfulFetch("unverified")).toBe("unverified");
  });
});
