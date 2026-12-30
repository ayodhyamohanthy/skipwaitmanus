// @vitest-environment jsdom
// RSEARCH-referrer-ui (D-460): a candidate count that cannot be read is shown as a failure with a retry,
// never as the descriptive sentence that used to stand in for it and read like an answer.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as ReferrerSearchContract from "@shared/referrerSearch";
import { FindCandidatesEntry } from "./FindCandidates";

const { state } = vi.hoisted(() => ({ state: { searchOn: true } }));
vi.mock("@shared/referrerSearch", async importOriginal => ({
  ...await importOriginal<typeof ReferrerSearchContract>(),
  get REFERRER_SEARCH_ENABLED() { return state.searchOn; },
}));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const REFUSED = { ok: false, status: 403, json: async () => ({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }) };
const COUNTED = { ok: true, status: 200, json: async () => ({ aggregate: { state: "count", count: 4 } }) };
/** The two answers the entry has to tell apart; the mock is typed over both so the retry can return the other one. */
type FetchResult = typeof REFUSED | typeof COUNTED;

describe("find-candidates entry count", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("shows a retryable failure instead of the fallback sentence when the count is refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => REFUSED));
    render(<FindCandidatesEntry getToken={async () => "test-token"} />);
    await waitFor(() => expect(screen.getByTestId("find-candidates-entry").textContent).toContain("could not load the candidate count"));
    expect(screen.getByTestId("find-candidates-entry").textContent).not.toContain("Opted-in people chose to be found");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("recovers the count on retry", async () => {
    const fetchMock = vi.fn(async (): Promise<FetchResult> => REFUSED);
    vi.stubGlobal("fetch", fetchMock);
    render(<FindCandidatesEntry getToken={async () => "test-token"} />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    fetchMock.mockImplementation(async () => COUNTED);
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByTestId("find-candidates-entry").textContent).toContain("4 people want to work at your company"));
  });
});
