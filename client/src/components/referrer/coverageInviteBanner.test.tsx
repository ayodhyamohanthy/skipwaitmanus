// @vitest-environment jsdom
// REFER-coverage-invite-funnel-events (D-3500): the coverage invite banner counts that an invited
// colleague saw the invitation, once per mount, with no invite code or domain in the event.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { trackClarityEvent } from "@/lib/clarity";
import { ReferralCoverageInviteBanner } from "./CoverageInviteBanner";

vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("ReferralCoverageInviteBanner funnel events (REFER-coverage-invite-funnel-events)", () => {
  it("renders the existing sentence and emits the landed event once, with no identifier", () => {
    render(<ReferralCoverageInviteBanner companyDomain="acme.com" />);
    const banner = screen.getByRole("region", { name: "Strengthen private coverage at acme.com" });
    expect(banner.textContent).toContain("A colleague at acme.com invited you to verify your work email and choose whether to help. Your work email never appears to job seekers; they see your name and title only after you accept.");
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_landed"]]);
    expect(JSON.stringify(vi.mocked(trackClarityEvent).mock.calls)).not.toContain("acme.com");
  });

  it("states the after-accept name-and-title boundary and never promises absolute name privacy", () => {
    render(<ReferralCoverageInviteBanner companyDomain="acme.com" />);
    const banner = screen.getByRole("region", { name: "Strengthen private coverage at acme.com" });
    expect(banner.textContent).toMatch(/name and title only after you accept/i);
    expect(banner.textContent).not.toMatch(/name and work email stay private/i);
    expect(banner.textContent).not.toMatch(/name and work email stay hidden/i);
  });

  it("emits the same landed event with an invite code and never passes the code or domain", () => {
    render(<ReferralCoverageInviteBanner companyDomain="acme.com" inviteCode="invite-secret-123" />);
    expect(screen.getByRole("region", { name: "Strengthen private coverage at acme.com" })).toBeTruthy();
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_landed"]]);
    expect(JSON.stringify(vi.mocked(trackClarityEvent).mock.calls)).not.toContain("invite-secret-123");
    expect(JSON.stringify(vi.mocked(trackClarityEvent).mock.calls)).not.toContain("acme.com");
  });

  it("emits once per mount, not again on rerender", () => {
    const { rerender } = render(<ReferralCoverageInviteBanner companyDomain="acme.com" />);
    rerender(<ReferralCoverageInviteBanner companyDomain="acme.com" inviteCode="abc123" />);
    expect(vi.mocked(trackClarityEvent).mock.calls).toEqual([["journey_coverage_invite_landed"]]);
  });
});
