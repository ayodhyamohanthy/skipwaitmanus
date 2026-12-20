// @vitest-environment jsdom
// D-939 (FREE-credits-card-release): with FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD on, a signed-in
// locked free seeker sees one plain card-validation action on the Free card; it opens the
// provider-hosted page and nothing is charged.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PlansV2 from "./PlansV2";

vi.mock("@shared/planFamily", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/planFamily")>()),
  FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: true,
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: async () => "test-token", openSignIn: () => undefined }) }));
vi.mock("@/lib/chargebeeCheckout", () => ({ openChargebeeCheckout: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ profile: { level: { invalidate: vi.fn() } } }),
  profile: { level: { useQuery: () => ({ data: null }) }, setLevel: { useMutation: () => ({ mutate: vi.fn() }) } },
} }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("PlansV2 free card validation entry point (D-939)", () => {
  it("shows the validate action for a locked free seeker and opens the provider-hosted page", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/credits/summary")) return { ok: true, status: 200, json: async () => ({ summary: { freeCreditsLocked: true, cardValidated: false } }) };
      if (url === "/api/chargebee/card-validation") return { ok: true, status: 200, json: async () => ({ url: "https://acme.chargebee.com/manage-payment-sources" }) };
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<PlansV2 book="INR" />);
    const button = await screen.findByRole("button", { name: /Validate your card/ });
    fireEvent.click(button);
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://acme.chargebee.com/manage-payment-sources"));
    expect(fetchMock).toHaveBeenCalledWith("/api/chargebee/card-validation", { method: "POST", credentials: "include" });
  });

  it("shows no validate action when the seeker is not locked", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ summary: { freeCreditsLocked: false, cardValidated: true } }) })));
    render(<PlansV2 book="INR" />);
    await waitFor(() => expect(screen.getByRole("region", { name: "Free" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: /Validate your card/ })).toBeNull();
  });
});
