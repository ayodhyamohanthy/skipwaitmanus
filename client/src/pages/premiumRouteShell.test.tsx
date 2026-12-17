// @vitest-environment jsdom
// LIVE QA #3120: the signed-in seeker's /premium page must render inside the account frame
// (GoalShell + Account menu), like /plans and /billing. The public signed-out page stays bare.
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { PremiumRoute } from "./Premium";

const { auth, signOut, clearPrivate } = vi.hoisted(() => ({
  auth: { loaded: true, signedIn: true },
  signOut: vi.fn(),
  clearPrivate: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: auth.loaded, isSignedIn: auth.signedIn, userId: "12", getToken: async () => "tok", signOut, openSignIn: vi.fn() }),
  useUser: () => ({ user: { fullName: "QA Seeker", imageUrl: null, primaryEmailAddress: { emailAddress: "qa@example.com" }, emailAddresses: [] } }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/lib/logoutPrivacy", () => ({ clearPrivateReferralBrowserData: clearPrivate }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/lib/chargebeeCheckout", () => ({ openChargebeeCheckout: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureClientError: vi.fn() }));

beforeAll(async () => { await import("./goal/premium/GoalPremium"); });

function renderPremium() {
  window.history.replaceState({}, "", "/premium?role=job_seeker");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Router ssrPath="/premium?role=job_seeker"><PremiumRoute /></Router>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  auth.loaded = true;
  auth.signedIn = true;
  signOut.mockReset().mockResolvedValue(undefined);
  clearPrivate.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    JSON.stringify({ summary: { totalAvailable: 3, ledger: { buckets: { purchased: 0 } } } }),
    { status: 200, headers: { "content-type": "application/json" } },
  )));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("/premium account frame (#3120)", () => {
  it("wraps the signed-in premium page in the account frame with the Account menu", async () => {
    const page = renderPremium();
    expect(await screen.findByText("Extra referral requests are paused.")).toBeTruthy();
    expect(page.container.querySelector('[data-skipwait-screen="premium"]')).not.toBeNull();
    expect(page.container.querySelectorAll('[data-testid="goal-shell"]')).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Account menu" }).length).toBeGreaterThan(0);
  });

  it.each([{ loaded: true, signedIn: false }, { loaded: false, signedIn: false }])(
    "keeps the public premium page without account controls for $loaded/$signedIn",
    async state => {
      Object.assign(auth, state);
      const page = renderPremium();
      expect(await screen.findByText("Extra referral requests are paused.")).toBeTruthy();
      expect(page.container.querySelector('[data-testid="goal-shell"]')).toBeNull();
      expect(screen.queryByRole("button", { name: "Account menu" })).toBeNull();
    },
  );

  it("wires the /premium route to the framed route component", () => {
    const app = fs.readFileSync(path.join(process.cwd(), "client/src/App.tsx"), "utf8");
    expect(app).toContain("const PremiumRoute = lazy(() => import(\"./pages/Premium\").then(module => ({ default: module.PremiumRoute })));");
    expect(app).toContain('<Route path="/premium" component={PremiumRoute} />');
  });
});
