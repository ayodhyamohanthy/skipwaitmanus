// @vitest-environment jsdom
// Goal landed journey: thank-you delivery, pay-it-forward, and access states.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = { isLoaded: true, isSignedIn: true };
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ ...authState, userId: "u1", getToken: async () => "tok" }), SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/usePersistFn", () => ({ usePersistFn: (fn: unknown) => fn }));

const hire = { id: "r1", status: "closed", referrerId: "ref-1", referrerName: "Asha Rao", title: "Frontend Engineer", companyName: "Quillmint", companyDomain: "quillmint.ai", updatedAt: "2026-10-20T00:00:00Z" };
const requestsState = { requests: [hire], fail: false };
vi.mock("@/components/requests/requestsApi", () => ({
  LOAD_ERROR: "We could not load your referral requests.",
  fetchMyRequests: vi.fn(async () => {
    if (requestsState.fail) throw new Error("We could not load your referral requests.");
    return { requests: requestsState.requests };
  }),
}));
const sendState = { delivered: true, fail: false };
vi.mock("@/components/landed/landedModel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/landed/landedModel")>();
  return { ...actual, sendLandedJourney: vi.fn(async () => { if (sendState.fail) throw new Error("boom"); return { delivered: sendState.delivered }; }) };
});

import Landed from "@/pages/Landed";

import "./GoalLanded";

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><Landed /></QueryClientProvider>);
}

describe("goal landed", () => {
  beforeEach(() => { authState.isLoaded = true; authState.isSignedIn = true; requestsState.requests = [hire]; requestsState.fail = false; sendState.delivered = true; sendState.fail = false; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("opens on the goal with one commit for the hire", async () => {
    renderPage();
    expect(await screen.findByTestId("goal-landed")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Close the loop on your new role." })).toBeTruthy();
    expect(await screen.findByText(/Frontend Engineer · Quillmint/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Thank your referrer" })).toBeTruthy();
    // Referral-only copy (D-180): the retired noun "ask"/"asks" never renders here.
    expect(document.body.textContent ?? "").not.toMatch(/\basks?\b/);
  });

  it("sends the thank-you and moves to pay it forward", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Thank your referrer" }));
    expect(await screen.findByRole("heading", { name: /Say thanks to Asha/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send thanks" }));
    expect(await screen.findByRole("heading", { name: /Hold the door/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Yes, I will pay it forward/ }));
    expect(await screen.findByRole("heading", { name: /other side of the door/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Verify work email/ }).getAttribute("href")).toBe("/verify?returnTo=%2Flanded");
    // The closing ghost action is referral-only too.
    expect(screen.getByRole("link", { name: "Close my other referral requests" }).getAttribute("href")).toBe("/requests");
    expect(document.body.textContent ?? "").not.toMatch(/\basks?\b/);
  });

  it("keeps the reassurance referral-only when the requests cannot be loaded", async () => {
    requestsState.fail = true;
    renderPage();
    // The title and the thrown detail both read the referral-only LOAD_ERROR.
    expect((await screen.findAllByText(/We could not load your referral requests/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/Nothing was lost - your referral requests and this thank-you wait for you/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(/\basks?\b/);
  });

  // REQUEST-states-polish: a 503 whose message repeats the title showed "We could not load your referral
  // requests." twice; the alert must show the title once.
  it("shows the error title once when the failure message repeats it", async () => {
    requestsState.fail = true;
    renderPage();
    await screen.findByRole("alert");
    expect(screen.getAllByText("We could not load your referral requests.")).toHaveLength(1);
  });

  it("says when the thank-you could not be delivered", async () => {
    sendState.delivered = false;
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Thank your referrer" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send thanks" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("shows the no-hire next step", async () => {
    requestsState.requests = [];
    renderPage();
    expect(await screen.findByText(/No hires to thank yet/)).toBeTruthy();
    expect(screen.getByText(/marks your referral request as hired/)).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(/\basks?\b/);
    expect(screen.getByRole("link", { name: /Explore companies/ })).toBeTruthy();
  });

  it("gates the journey behind sign-in", async () => {
    authState.isSignedIn = false;
    renderPage();
    expect(await screen.findByRole("button", { name: "Secure sign in" })).toBeTruthy();
    // The signed-out teaser is referral-only (D-180).
    expect(screen.getByText(/find the referral request and send your thank-you/)).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(/\basks?\b/);
  });

  it("renders the goal journey without a surface override", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "You did it." })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Close the loop on your new role." })).toBeTruthy();
  });

  it("gives the thank-you step's Skip a 44px phone hit area", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Thank your referrer" }));
    const skip = await screen.findByRole("button", { name: "Skip" });
    expect(skip.className).toContain("g-hit");
    fireEvent.click(skip);
    expect(await screen.findByRole("heading", { name: "Hold the door for the next person." })).toBeTruthy();
  });

  it("gives Maybe later and Back to skipwait.me a 44px phone hit area", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Thank your referrer" }));
    fireEvent.click(await screen.findByRole("button", { name: "Skip" }));
    expect((await screen.findByRole("button", { name: "Maybe later" })).className).toContain("g-hit");
    const back = screen.getByRole("link", { name: "Back to skipwait.me" });
    expect(back.className).toContain("g-hit");
    expect(back.getAttribute("href")).toBe("/explore");
  });
});
