// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReferrerRewardBadge } from "./ReferrerRewardBadge";

afterEach(cleanup);

describe("ReferrerRewardBadge: the referrer sees what they delivered", () => {
  it("shows the badge, the recorded count and what moves it next", () => {
    render(<ReferrerRewardBadge impact={{ reviewed: 4, approved: 2, introductions: 1, interviews: 0, offers: 0 }} />);
    expect(screen.getByTestId("referrer-reward-level").textContent).toBe("Introduction");
    expect(screen.getByTestId("referrer-reward-status").textContent).toBe("1 introduction delivered.");
    expect(screen.getByText("A recorded interview moves your badge to Interview.")).toBeTruthy();
    expect(screen.getByLabelText("Your referral record")).toBeTruthy();
  });

  it("shows nothing when the impact summary is missing or malformed", () => {
    const { container: empty } = render(<ReferrerRewardBadge impact={null} />);
    expect(empty.querySelector('[data-testid="referrer-reward-badge"]')).toBeNull();
    cleanup();
    const { container: bad } = render(<ReferrerRewardBadge impact={{ reviewed: Number.NaN, approved: 0, introductions: 0, interviews: 0, offers: 0 }} />);
    expect(bad.querySelector('[data-testid="referrer-reward-badge"]')).toBeNull();
  });
});
