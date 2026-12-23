// @vitest-environment jsdom
// TRUST-scoring-ui (D-478 v1.1): the goal trust-score card is private and switch-gated.
// Red first: the card had no test of its own, so nothing pinned that it stays off, stays
// hidden from a signed-out reader, or says what the server answered.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ enabled: true, signedIn: true, online: true }));
const getJson = vi.hoisted(() => vi.fn());

vi.mock("@shared/twoSidedScoring", async importOriginal => ({
  ...(await importOriginal<typeof import("@shared/twoSidedScoring")>()),
  get TRUST_SCORING_ENABLED() { return state.enabled; },
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: state.signedIn, userId: "12", getToken: vi.fn().mockResolvedValue("t") }),
}));
vi.mock("@/components/goal/useOnlineStatus", () => ({ useOnlineStatus: () => state.online }));
vi.mock("@/components/referrer-home/referrerData", () => ({ getJson }));
vi.mock("@/lib/shellPrefetch", () => ({ takePrefetchedTrust: () => undefined }));

import { TrustScoreCard } from "./TrustScoreCard";

const summary = {
  referrer: { score: 72, ratioLabel: "18 of 25 reviewed in time", checks: ["Two reviews are waiting"] },
  seeker: { score: null, ratioLabel: "3 of 4 confirmed", checks: [] },
};

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><TrustScoreCard /></QueryClientProvider>);
}

beforeEach(() => {
  state.enabled = true;
  state.signedIn = true;
  state.online = true;
  getJson.mockReset();
  getJson.mockResolvedValue(summary);
});
afterEach(() => { cleanup(); });

describe("TrustScoreCard", () => {
  it("renders nothing at all while the switch is off", () => {
    state.enabled = false;
    renderCard();
    expect(document.body.textContent).not.toContain("Your private referral score");
    expect(getJson).not.toHaveBeenCalled();
  });

  it("renders nothing for a signed-out reader", () => {
    state.signedIn = false;
    renderCard();
    expect(document.body.textContent).not.toContain("Your private referral score");
    expect(getJson).not.toHaveBeenCalled();
  });

  it("shows the private score the server answered, never a public rank", async () => {
    renderCard();
    expect(await screen.findByText("18 of 25 reviewed in time")).toBeTruthy();
    expect(screen.getByText("3 of 4 confirmed")).toBeTruthy();
    expect(screen.getByText("Private to you. Never ranked, never public.")).toBeTruthy();
    expect(screen.getByText("Review prompt: Two reviews are waiting")).toBeTruthy();
    expect(screen.getByText(/Building record/)).toBeTruthy();
    expect(getJson).toHaveBeenCalledWith("/api/trust/score-summary", expect.any(Function), expect.anything(), expect.any(String), undefined);
  });

  it("says it is offline instead of pretending the score is missing", () => {
    state.online = false;
    renderCard();
    expect(screen.getByText("You’re offline. Reconnect to check your record.")).toBeTruthy();
  });

  it("offers a retry when the read fails", async () => {
    getJson.mockRejectedValue(new Error("boom"));
    renderCard();
    expect(await screen.findByText("We could not load your private trust score. Try again.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(getJson.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
