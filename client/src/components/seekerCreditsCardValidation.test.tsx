// @vitest-environment jsdom
// D-939 (FREE-credits-card-release): the card-validation entry point is restored behind
// FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD (false until the owner's yes); when enabled, a locked
// free seeker sees one plain action that opens the provider-hosted page and nothing is charged.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SeekerCreditsCard, type SeekerCredits } from "./SeekerCreditsCard";

const credits = (overrides: Partial<SeekerCredits> = {}): SeekerCredits => ({
  plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: 3, purchasedCreditsRemaining: 0, totalAvailable: 3,
  cycleKey: "2026-12", subscriptionStatus: null, subscriptionCurrentTermEnd: null, ...overrides,
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SeekerCreditsCard card-validation entry point (D-939)", () => {
  it("keeps the D-127 ordinary card while the switch is off", () => {
    render(<SeekerCreditsCard credits={credits({ monthlyAllowance: 0, monthlyCreditsRemaining: 0, totalAvailable: 0, freeCreditsLocked: true, cardValidated: false })} />);
    expect(screen.queryByRole("button", { name: /Validate your card/ })).toBeNull();
    expect(screen.getByRole("progressbar")).toBeTruthy();
  });

  it("shows the validate action when enabled and opens the provider-hosted page", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ url: "https://acme.chargebee.com/manage-payment-sources" }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<SeekerCreditsCard cardValidationEnabled credits={credits({ monthlyAllowance: 0, monthlyCreditsRemaining: 0, totalAvailable: 0, freeCreditsLocked: true, cardValidated: false })} />);
    const button = screen.getByRole("button", { name: /Validate your card/ });
    expect(screen.queryByRole("progressbar")).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://acme.chargebee.com/manage-payment-sources"));
    expect(fetchMock).toHaveBeenCalledWith("/api/chargebee/card-validation", { method: "POST", credentials: "include" });
  });

  it("shows the honest error when the provider page is unavailable and nothing is charged", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: "Card validation is not available. Nothing has been charged." }) })));
    render(<SeekerCreditsCard cardValidationEnabled credits={credits({ freeCreditsLocked: true, cardValidated: false })} />);
    fireEvent.click(screen.getByRole("button", { name: /Validate your card/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("Card validation is unavailable right now. Nothing has been charged.");
  });
});
