// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CookieConsent from "./CookieConsent";

const { consentV2, clarity } = vi.hoisted(() => ({ consentV2: vi.fn(), clarity: { active: false } }));

vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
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

  it("gives the Privacy link a 44px phone hit area in every variant (SEEKER-touch-targets)", () => {
    for (const variant of ["card", "bar", "inline"] as const) {
      render(<CookieConsent variant={variant} />);
      expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Privacy" }).className).toContain("g-hit");
      cleanup();
      window.localStorage.removeItem("skipwait:cookie-consent");
    }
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

// CONSENT-visible (owner, 24 Dec 2026): there is one notice shape now. The in-flow inline notice and the slim
// bar both put the notice below the fold on a phone (the landing at 390 is 4,364 px tall and the bar sat at
// y 4271), so a first-time visitor never saw it and never chose. Every surface renders the card, which pins to
// the bottom edge on a phone. These cases assert that card's behaviour.
describe("CookieConsent on a phone (CONSENT-visible)", () => {
  it("keeps the card's exact words, the Privacy link and two equal choices", () => {
    render(<CookieConsent />);
    const notice = screen.getByRole("dialog", { name: "Cookie choices" });
    expect(within(notice).getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    // Refusing looks exactly as easy as accepting.
    expect(within(notice).getByRole("button", { name: "Essential only" }).className).toBe(within(notice).getByRole("button", { name: "Accept all" }).className);
  });

  it("is pinned to the bottom edge with its reserved space, not buried in the page", () => {
    render(<CookieConsent />);
    const notice = screen.getByRole("dialog", { name: "Cookie choices" });
    expect(notice.className).toMatch(/(^|[\s:])fixed([\s]|$)/);
    expect(notice.className).toContain("max-gdesk:bottom-0");
    expect(screen.getByTestId("cookie-consent-spacer")).toBeTruthy();
  });

  it("stores either choice and leaves the page", () => {
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("essential");
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
    cleanup();
    window.localStorage.removeItem("skipwait:cookie-consent");
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("all");
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
    cleanup();
    render(<CookieConsent />);
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
  });

  it("keeps Clarity analytics storage denied until the visitor accepts all", () => {
    clarity.active = true;
    render(<CookieConsent />);
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "denied" });
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "granted" });
  });
});

// D-490 A5: with no analytics project id built in, the banner says essential cookies only
// and offers an acknowledgement instead of a choice the site could not honour.
describe("CookieConsent without an analytics project id (D-490 A5)", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("shows the essential-cookies line and one acknowledgement, never an analytics choice", () => {
    vi.stubEnv("VITE_CLARITY_PROJECT_ID", "");
    render(<CookieConsent />);
    const notice = screen.getByRole("dialog", { name: "Cookie notice" });
    expect(notice.textContent).toContain("Cookies, honestly.");
    expect(notice.textContent).toContain("Essential cookies only: they keep you signed in and the site working.");
    expect(notice.textContent).not.toContain("Optional analytics help us improve");
    expect(within(notice).getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    expect(screen.queryByRole("button", { name: "Accept all" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Essential only" })).toBeNull();
    expect(consentV2).not.toHaveBeenCalled();
  });

  it("does not return for a visitor who already made a stored choice", () => {
    vi.stubEnv("VITE_CLARITY_PROJECT_ID", "");
    window.localStorage.setItem("skipwait:cookie-consent", "essential");
    render(<CookieConsent />);
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    window.localStorage.removeItem("skipwait:cookie-consent");
  });

  it("stores essential and hides on Got it", () => {
    vi.stubEnv("VITE_CLARITY_PROJECT_ID", "");
    render(<CookieConsent />);
    const notice = screen.getByRole("dialog", { name: "Cookie notice" });
    expect(within(notice).getByRole("button", { name: "Got it" })).toBeTruthy();
    fireEvent.click(within(notice).getByRole("button", { name: "Got it" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("essential");
    expect(screen.queryByRole("dialog", { name: "Cookie notice" })).toBeNull();
    window.localStorage.removeItem("skipwait:cookie-consent");
  });
});
