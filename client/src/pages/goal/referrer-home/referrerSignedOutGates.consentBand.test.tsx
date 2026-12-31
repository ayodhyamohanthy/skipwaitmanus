// @vitest-environment jsdom
// REFER-signedout-gates-consent-band (D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000):
// on a first-visit phone the pinned cookie notice covers the signed-out referrer gates' one commit on
// /referrer-home and /referrer-setup at 320x568 and on /referrer/impact at 375x667. Each gate pays the published
// --sw-consent-height band (reserve + scroll margin) and pins its commit block above the notice only while a
// notice is present, so a returning visitor's layout is today's.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoalReferrerHome from "./GoalReferrerHome";
import GoalReferrerSetup from "./GoalReferrerSetup";
import GoalReferrerImpact from "../referrer/GoalReferrerImpact";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: vi.fn().mockResolvedValue(null) }),
  useUser: () => ({ user: null }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/", vi.fn()],
  useSearch: () => "",
}));
vi.mock("../sign-in/ReferrerPasskeySignIn", () => ({
  ReferrerPasskeySignInLink: () => null,
  useReferrerPasskeyLead: () => false,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => ({ status: "signed-out" }),
}));
vi.mock("@/hooks/useReferrerContinuity", () => ({
  useReferrerContinuityState: () => ({ status: "signed-out" }),
}));

const SCROLL = "scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
const STICK = "sticky";
const BOTTOM = "bottom-[var(--sw-consent-height,0px)]";
const RESERVE = "pb-[var(--sw-consent-height,0px)]";

function setConsentBand(px: string | null) {
  if (px === null) document.documentElement.style.removeProperty("--sw-consent-height");
  else document.documentElement.style.setProperty("--sw-consent-height", px);
}

function renderGate(ui: React.ReactElement) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } })));
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
}

afterEach(() => { cleanup(); setConsentBand(null); vi.unstubAllGlobals(); });

const GATES = [
  { name: "/referrer-home", ui: <GoalReferrerHome />, screen: "referrer-home-sign-in" },
  { name: "/referrer-setup", ui: <GoalReferrerSetup />, screen: "referrer-setup-sign-in" },
  { name: "/referrer/impact", ui: <GoalReferrerImpact />, screen: "referrer-impact-sign-in" },
] as const;

describe("signed-out referrer gates consent band", () => {
  for (const gate of GATES) {
    it(`${gate.name} pays the band and pins its commit block above the notice while a notice is present`, async () => {
      setConsentBand("177px");
      renderGate(gate.ui);
      const link = await screen.findByRole("link", { name: /Sign in with work email/ });
      expect(link.className).toContain(SCROLL);
      const dock = document.querySelector("[data-consent-commit-dock]");
      expect(dock).toBeTruthy();
      expect(dock?.getAttribute("data-consent-banded")).toBe("true");
      expect(dock?.className).toContain(SCROLL);
      expect(dock?.className).toContain(STICK);
      expect(dock?.className).toContain(BOTTOM);
      expect(dock?.className).toContain("bg-g-canvas");
      const root = document.querySelector(`[data-skipwait-screen="${gate.screen}"]`);
      expect(root?.className).toContain(RESERVE);
    });

    it(`${gate.name} leaves the returning visitor's layout unpinned when no notice is present`, async () => {
      renderGate(gate.ui);
      await screen.findByRole("link", { name: /Sign in with work email/ });
      const dock = document.querySelector("[data-consent-commit-dock]");
      expect(dock).toBeTruthy();
      expect(dock?.getAttribute("data-consent-banded")).toBeNull();
      expect(dock?.className).toContain(SCROLL);
      expect(dock?.className).not.toContain(STICK);
      expect(dock?.className).not.toContain(BOTTOM);
      expect(dock?.className).not.toContain("bg-g-canvas");
      const root = document.querySelector(`[data-skipwait-screen="${gate.screen}"]`);
      expect(root?.className).toContain(RESERVE);
    });
  }
});
