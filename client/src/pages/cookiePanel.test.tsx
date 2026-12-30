// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// D-048-K-kit: ported from the deleted kit PrivacyPanels to the released goal
// Settings > Privacy cookie panel; every assertion is unchanged.
import { CookiePanel } from "./goal/settings/privacyPanels";
import { readCookieConsent } from "../components/CookieConsent";

const { consentV2 } = vi.hoisted(() => ({ consentV2: vi.fn() }));
vi.mock("@microsoft/clarity", () => ({ default: { consentV2 } }));
vi.mock("@/lib/clarity", () => ({ isClarityActive: () => true }));
vi.mock("wouter", () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/trpc", () => ({ trpc: {} }));

beforeEach(() => {
  window.localStorage.clear(); consentV2.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ export: null }), text: async () => "{}" })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderPanel = () => render(<CookiePanel />);

describe("Cookies & analytics panel", () => {
  it("starts off, keeps Essential locked, and drives the same stored choice and Clarity as the banner", () => {
    renderPanel();
    const toggle = screen.getByRole("switch", { name: "Product analytics" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Keeps you signed in and the site working. Always on.")).toBeTruthy();
    fireEvent.click(toggle);
    expect(readCookieConsent()).toBe("all");
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "granted" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(readCookieConsent()).toBe("essential");
    expect(consentV2).toHaveBeenLastCalledWith({ ad_Storage: "denied", analytics_Storage: "denied" });
  });
  // ONE-TAP-cookie-first (30 Dec 2026): the prompt re-arms on skipwait:cookie-consent-change, so every surface that
  // stores the choice must emit it. The banner does; this proves the Settings > Privacy panel does too, because a
  // visitor who answers there instead of on the notice must not be left with a prompt that never starts.
  it("emits the consent-change event the One Tap prompt re-arms on", () => {
    const seen: string[] = [];
    const listener = (event: Event) => { seen.push(event.type); };
    window.addEventListener("skipwait:cookie-consent-change", listener);
    try {
      renderPanel();
      fireEvent.click(screen.getByRole("switch", { name: "Product analytics" }));
    } finally {
      window.removeEventListener("skipwait:cookie-consent-change", listener);
    }
    expect(seen).toEqual(["skipwait:cookie-consent-change"]);
  });
  it("reflects a choice already made on the banner", () => {
    window.localStorage.setItem("skipwait:cookie-consent", "all");
    renderPanel();
    expect(screen.getByRole("switch", { name: "Product analytics" }).getAttribute("aria-checked")).toBe("true");
  });
});
