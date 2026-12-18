// @vitest-environment jsdom
// D-057-referrer-continuity.ui: the private aggregate history renders real counts only, stays usable in a
// gap, and shows an honest error/retry and offline state instead of a fabricated zero.
import React from "react";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrivateReferrerHistory } from "./PrivateReferrerHistory";
import type { ContinuityState } from "@shared/referrerContinuity";

const STATE: ContinuityState = {
  version: 1, personalLogin: "linked", employment: "gap", companyDomain: null, companyName: null,
  companyInitials: null, employmentVersion: 4, canChangeEmployment: true, history: { acceptedCount: 7, referredCount: 3 },
};

afterEach(cleanup);

describe("PrivateReferrerHistory", () => {
  it("shows the owner's real aggregate counts during a gap, with no seeker, request or outcome detail", () => {
    render(<PrivateReferrerHistory status="ready" state={STATE} />);
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText(/between companies/)).toBeTruthy();
    const text = screen.getByTestId("private-referrer-history").textContent ?? "";
    expect(text).not.toMatch(/@|seeker|request #|resume|outcome|credit|ask/i);
  });

  it("shows checking, offline and error states without a zero count", () => {
    const { rerender } = render(<PrivateReferrerHistory status="checking" />);
    expect(screen.getByRole("status").textContent).toContain("Checking");
    rerender(<PrivateReferrerHistory status="offline" />);
    expect(screen.getByRole("status").textContent).toContain("offline");
    const retry = vi.fn();
    rerender(<PrivateReferrerHistory status="error" onRetry={retry} />);
    expect(screen.getByRole("alert").textContent).toContain("could not load");
    expect(screen.queryByText("0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
