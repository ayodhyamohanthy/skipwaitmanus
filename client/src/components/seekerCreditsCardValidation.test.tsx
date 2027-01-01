// @vitest-environment jsdom
// D-1126 (FREE-credits-card-build): the card-validation entry point is restored behind
// FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD (false until the owner's yes); when enabled, a locked
// free seeker sees one plain action that opens the provider-hosted page and nothing is charged.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardValidationAction, SeekerCreditsCard, type SeekerCredits } from "./SeekerCreditsCard";

const flags = vi.hoisted(() => ({ requireCard: false }));
vi.mock("@shared/planFamily", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/planFamily")>()),
  get FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD() { return flags.requireCard; },
}));

const credits = (overrides: Partial<SeekerCredits> = {}): SeekerCredits => ({
  plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: 3, purchasedCreditsRemaining: 0, totalAvailable: 3,
  cycleKey: "2026-12", subscriptionStatus: null, subscriptionCurrentTermEnd: null, ...overrides,
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); flags.requireCard = false; });

describe("SeekerCreditsCard card-validation entry point (D-1126)", () => {
  it("keeps the D-127 ordinary card while the switch is off", () => {
    render(<SeekerCreditsCard credits={credits({ monthlyAllowance: 0, monthlyCreditsRemaining: 0, totalAvailable: 0, freeCreditsLocked: true, cardValidated: false })} />);
    expect(screen.queryByRole("button", { name: /Validate your card/ })).toBeNull();
    expect(screen.getByRole("progressbar")).toBeTruthy();
  });

  it.each([
    { plan: "land_focus", freeCreditsLocked: true, cardValidated: false },
    { plan: "free", freeCreditsLocked: true, cardValidated: true },
    { plan: "free", freeCreditsLocked: true },
    { plan: "free", cardValidated: false },
    { plan: "free", freeCreditsLocked: false, cardValidated: false },
    { plan: "free" },
  ])("preserves the ordinary card for an ineligible wallet: %o", wallet => {
    render(<SeekerCreditsCard cardValidationEnabled credits={credits(wallet)} />);
    expect(screen.queryByRole("button", { name: /Validate your card/ })).toBeNull();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Ask another referral/ })).toBeTruthy();
  });

  it("shows the validate action when enabled and opens the provider-hosted page", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ url: "https://acme.chargebee.com/manage-payment-sources" }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<SeekerCreditsCard cardValidationEnabled credits={credits({ monthlyAllowance: 0, monthlyCreditsRemaining: 0, totalAvailable: 0, freeCreditsLocked: true, cardValidated: false })} />);
    const button = screen.getByRole("button", { name: /Validate your card/ });
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText("Validate your card to unlock your 3 free referrals this month. The card check is free and nothing is charged.")).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://acme.chargebee.com/manage-payment-sources"));
    expect(fetchMock).toHaveBeenCalledWith("/api/chargebee/card-validation", { method: "POST", credentials: "include" });
  });

  it("opens the approved billing host without rewriting the hosted page", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const url = "https://billing.skipwait.me/pages/v4/synthetic/manage-payment-sources?locale=en";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ url })));
    render(<SeekerCreditsCard cardValidationEnabled credits={credits({ freeCreditsLocked: true, cardValidated: false })} />);
    fireEvent.click(screen.getByRole("button", { name: "Validate your card" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(url));
  });

  it.each([
    {},
    { url: 3 },
    { url: "not a URL" },
    { url: "custom://acme.chargebee.com/manage-payment-sources" },
    { url: "http://acme.chargebee.com/manage-payment-sources" },
    { url: "https://chargebee.com/" },
    { url: "https://nested.acme.chargebee.com/" },
    { url: "https://acme.chargebee.com:8443/" },
    { url: "https://acme.chargebee.com/#fragment" },
    { url: "https://acme.chargebee.com.example.org/manage-payment-sources" },
    { url: "https://acme.chargebee.com@other.example.org/" },
    { url: "https://user@acme.chargebee.com/" },
    { url: "https://billing.skipwait.me.example.org/?detail=private" },
    { url: "https://nested.billing.skipwait.me/" },
    { url: "https://user@billing.skipwait.me/" },
    { url: "https://billing.skipwait.me:8443/" },
    { url: "https://acme.chargebee.com/", unexpected: true },
  ])("rejects an invalid hosted page without navigating: %o", async body => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => body })));
    render(<SeekerCreditsCard cardValidationEnabled credits={credits({ freeCreditsLocked: true, cardValidated: false })} />);
    fireEvent.click(screen.getByRole("button", { name: "Validate your card" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Card validation is unavailable right now. Nothing has been charged.");
    expect(assign).not.toHaveBeenCalled();
  });

  it("guards same-tick and pending clicks, keeps focus, and allows a retry after a network error", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const url = "https://acme.chargebee.com/manage-payment-sources";
    const fetchMock = vi.fn().mockImplementationOnce(async () => {
      // Click again before React has rendered the busy button.
      button.click();
      throw new TypeError("offline");
    }).mockResolvedValue({ ok: true, json: async () => ({ url }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<SeekerCreditsCard cardValidationEnabled credits={credits({ freeCreditsLocked: true, cardValidated: false })} />);
    const button = screen.getByRole("button", { name: "Validate your card" });
    button.focus();
    fireEvent.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.textContent).toBe("Opening card validation…");
    expect(Array.from(button.classList)).toEqual(expect.arrayContaining(["h-auto", "max-gdesk:h-auto", "min-h-11", "whitespace-normal", "focus-visible:shadow-g-focus"]));
    fireEvent.click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await screen.findByRole("alert")).textContent).toBe("Card validation is unavailable right now. Nothing has been charged.");
    expect(document.activeElement).toBe(button);
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(assign).toHaveBeenCalledWith(url));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("keeps the Plans outline action compact with a 44px target and space before its alert", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
    render(<CardValidationAction variant="outline" />);
    const button = screen.getByRole("button", { name: "Validate your card" });
    expect(button.querySelector("svg")).toBeNull();
    expect(Array.from(button.classList)).toEqual(expect.arrayContaining([
      "min-h-11", "max-gdesk:px-1.5", "max-gdesk:text-[12px]", "max-gdesk:leading-4", "whitespace-normal", "max-gdesk:[&>svg]:hidden",
    ]));
    fireEvent.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.textContent).toBe("Opening card validation…");
    const alert = await screen.findByRole("alert");
    expect(alert.parentElement).toBe(button.parentElement);
    expect(alert.parentElement?.matches(".grid.gap-2")).toBe(true);
  });

  it("shows the honest error when the provider page is unavailable and nothing is charged", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: "Card validation is not available. Nothing has been charged." }) })));
    render(<SeekerCreditsCard cardValidationEnabled credits={credits({ freeCreditsLocked: true, cardValidated: false })} />);
    fireEvent.click(screen.getByRole("button", { name: /Validate your card/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("Card validation is unavailable right now. Nothing has been charged.");
  });
});
