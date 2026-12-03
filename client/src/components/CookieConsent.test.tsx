// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CookieConsent from "./CookieConsent";

const { consentV2, clarity } = vi.hoisted(() => ({ consentV2: vi.fn(), clarity: { active: false } }));

vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@microsoft/clarity", () => ({ default: { consentV2 } }));
vi.mock("@/lib/clarity", () => ({ isClarityActive: () => clarity.active }));

beforeEach(() => { window.localStorage.clear(); consentV2.mockReset(); clarity.active = false; });
afterEach(() => {
  cleanup();
  window.localStorage.removeItem("skipwait:cookie-consent");
});

describe("CookieConsent", () => {
  it("pins the open phone notice edge-to-edge at the bottom and above shell navigation", () => {
    render(<CookieConsent />);
    const banner = screen.getByRole("dialog", { name: "Cookie choices" });
    expect(banner.className).toContain("max-gdesk:inset-x-0");
    expect(banner.className).toContain("max-gdesk:bottom-0");
    expect(banner.className).toContain("max-gdesk:[body:has([data-goal-bottom-bar])_&]:bottom-14");
    expect(banner.className).toContain("gdesk:bottom-[max(1.5rem,env(safe-area-inset-bottom))]");
    expect(banner.className).toContain("max-gdesk:shadow-none");
  });
  it("never covers an open referral composer: hidden behind a modal phone sheet, beside a docked desktop drawer (BUG-1948)", () => {
    render(<CookieConsent />);
    const banner = screen.getByRole("dialog", { name: "Cookie choices" });
    // A modal sheet marks the page aria-hidden and traps focus and taps, so the notice could not be answered while
    // it sat over the sheet's cost lines and Send; it steps aside until the sheet closes.
    expect(banner.className).toContain("[[aria-hidden=true]_&]:hidden");
    // The docked desktop drawer is not modal: the card stays answerable, centred in the column beside it.
    expect(banner.className).toContain("gdesk:[body:has([data-testid=goal-drawer][data-state=open])_&]:right-[calc(var(--g-drawer-w)+0.75rem)]");
  });

  it("shows on first visit and stores an essential-only choice", () => {
    render(<CookieConsent />);
    expect(screen.getByRole("dialog", { name: "Cookie choices" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("essential");
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
  });

  it("stores accept-all and stays hidden on return visits", () => {
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("all");
    cleanup();
    render(<CookieConsent />);
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
  });

  it("treats an unknown stored value as no choice yet", () => {
    window.localStorage.setItem("skipwait:cookie-consent", "maybe");
    render(<CookieConsent />);
    expect(screen.getByRole("dialog", { name: "Cookie choices" })).toBeTruthy();
  });

  it("keeps Clarity analytics storage denied until the visitor accepts all", () => {
    clarity.active = true;
    render(<CookieConsent />);
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "denied" });
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "granted" });
  });

  it("denies Clarity analytics storage on essential only and re-applies the stored choice on return", () => {
    clarity.active = true;
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "denied" });
    cleanup();
    window.localStorage.setItem("skipwait:cookie-consent", "all");
    consentV2.mockReset();
    render(<CookieConsent />);
    expect(consentV2).toHaveBeenCalledWith({ ad_Storage: "denied", analytics_Storage: "granted" });
  });

  it("does not touch Clarity when it is not configured", () => {
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(consentV2).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("all");
  });

  it("hides for this visit when storage is blocked", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
    setItem.mockRestore();
  });
});
