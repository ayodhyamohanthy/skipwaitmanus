// @vitest-environment jsdom
// D-057-referrer-continuity.ui: the settings continuity block states the personal-login status and the
// private record, never fabricates a zero while checking/offline, and adds no second black action.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferrerContinuityPanel } from "./ReferrerContinuityPanel";
import type { ContinuityState } from "@shared/referrerContinuity";

const STATE: ContinuityState = {
  version: 1, personalLogin: "linked", employment: "verified", companyDomain: "acme.com",
  companyName: "Acme", companyInitials: "AC", employmentVersion: 2, canChangeEmployment: true,
  history: { acceptedCount: 5, referredCount: 2 },
};

afterEach(cleanup);

describe("ReferrerContinuityPanel", () => {
  it("shows personal-login status and real private totals with no primary action of its own", () => {
    render(<ReferrerContinuityPanel status={{ status: "ready", state: STATE, refreshing: false, retry: vi.fn() }} />);
    expect(screen.getByText("Personal login · Added")).toBeTruthy();
    expect(screen.getByText("5")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(document.querySelector("[data-g-primary]")).toBeNull();
  });

  it("offers an outline-free retry on error and a plain offline line", () => {
    const retry = vi.fn();
    const { rerender } = render(<ReferrerContinuityPanel status={{ status: "error", code: "provider_unavailable", retrying: false, retry }} />);
    expect(screen.getByRole("alert").textContent).toContain("could not load");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    rerender(<ReferrerContinuityPanel status={{ status: "offline" }} />);
    expect(screen.getByRole("status").textContent).toContain("offline");
    expect(screen.queryByText("0")).toBeNull();
  });

  it("renders nothing while the switch is off or signed out", () => {
    const { container, rerender } = render(<ReferrerContinuityPanel status={{ status: "disabled" }} />);
    expect(container.textContent).toBe("");
    rerender(<ReferrerContinuityPanel status={{ status: "signed-out" }} />);
    expect(container.textContent).toBe("");
  });
});
