// READ-DEADLINE: the company door's detail read is the surface that used to wait forever. A read
// that never answers now rejects, so ExploreCompany's isError branch (its own "We couldn't load this
// company." with Try again) is reachable instead of the skeleton staying up for good.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./sentry", () => ({ captureClientError: () => {} }));

import { READ_DEADLINE_MS, resetApiFetchReportsForTests } from "./apiFetch";
import { COMPANY_ERROR, fetchCompany } from "./companyDirectory";

describe("the company door's read is bounded (READ-DEADLINE)", () => {
  beforeEach(() => {
    resetApiFetchReportsForTests();
    vi.useFakeTimers();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("rejects with the door's own error message when the read never answers", async () => {
    vi.stubGlobal("fetch", (_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }));
    const pending = fetchCompany("wipro");
    const assertion = expect(pending).rejects.toThrow(COMPANY_ERROR);
    await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS);
    await assertion;
  });
});
