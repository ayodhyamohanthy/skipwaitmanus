// @vitest-environment jsdom
// REFER-door-setup-verify-consent-band (D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000):
// on a first-visit phone the pinned CookieConsent card covers the sign-in commit of /refer, /referrer-setup
// and /verify. Each signed-out block pays the published consent band (--sw-consent-height): its spacing
// collapses by the band at phone widths and the commit/link carries the band scroll margin, so the commit is
// clear on first paint or after being brought into view; with no card (0px band) the layout is today's.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: false,
  access: { status: "signed-out" } as { status: string },
}));
const getToken = vi.fn().mockResolvedValue("test-token");

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: state.isLoaded, isSignedIn: state.isSignedIn, userId: "11", getToken }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => state.access }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("@/lib/referDoorTelemetry", () => ({ recordReferDoorAnswer: vi.fn(), recordReferDoorSignInStart: vi.fn() }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/", vi.fn()],
  useSearch: () => "",
}));

import { PolicyCheck } from "@/components/refer/PolicyCheck";
import GoalReferrerSetup from "@/pages/goal/referrer-home/GoalReferrerSetup";
import Verify from "@/pages/Verify";

const SCROLL_MB = "scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
const PB_BAND = "pb-[var(--sw-consent-height,0px)]";
const MT_7 = "mt-[max(0px,calc(1.75rem-var(--sw-consent-height,0px)))]";
const MT_6 = "mt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]";
const MT_5 = "mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]";
const MT_4 = "mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
const MT_3 = "mt-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))]";
const MT_2 = "mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";

const withQuery = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{node}</QueryClientProvider>);

beforeEach(() => {
  state.isLoaded = true;
  state.isSignedIn = false;
  state.access = { status: "signed-out" };
  // The signed-out blocks may fire passkey-availability reads; a quiet JSON stub keeps them harmless.
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, url: "https://skipwait.me", json: async () => ({}) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("consent band on the signed-out referrer entry screens (REFER-door-setup-verify-consent-band)", () => {
  it("gives the /refer door commit the band scroll margin and collapses the policy spacing by the band", () => {
    render(<PolicyCheck answer="yes" onAnswer={() => undefined} />);
    const commit = screen.getByTestId("refer-commit");
    expect(commit.className).toContain(SCROLL_MB);
    const section = screen.getByTestId("refer-next-step");
    expect(section.className).toContain(PB_BAND);
    expect(section.className).toContain(MT_7);
    // The chips and answer lines above the commit collapse their top spacing by the band too.
    const chips = screen.getByRole("group", { name: /Does your company let you refer/ });
    expect(chips.className).toContain(MT_4);
    expect(screen.getByTestId("refer-policy-answer-yes").parentElement?.className).toContain(MT_4);
  });

  it("gives /referrer-setup's signed-out sign-in link the band scroll margin and collapses its block spacing by the band", () => {
    withQuery(<GoalReferrerSetup />);
    const link = screen.getByRole("link", { name: "Sign in with work email" });
    expect(link.className).toContain(SCROLL_MB);
    const screenDiv = document.querySelector('[data-skipwait-screen="referrer-setup-sign-in"]');
    expect(screenDiv?.innerHTML).toContain(MT_6);
    expect(screenDiv?.innerHTML).toContain(MT_3);
    expect(screenDiv?.innerHTML).toContain(PB_BAND);
  });

  it("gives /verify's signed-out sign-in link the band scroll margin and collapses its frame spacing by the band", () => {
    withQuery(<Verify />);
    const link = screen.getByRole("link", { name: /Sign in with work email/ });
    expect(link.className).toContain(SCROLL_MB);
    const screenDiv = document.querySelector('[data-skipwait-screen="verify-signed-out"]');
    expect(screenDiv?.innerHTML).toContain(MT_6);
    expect(screenDiv?.innerHTML).toContain(MT_5);
    expect(screenDiv?.innerHTML).toContain(MT_3);
    expect(screenDiv?.innerHTML).toContain(MT_2);
    expect(screenDiv?.innerHTML).toContain(PB_BAND);
  });
});
