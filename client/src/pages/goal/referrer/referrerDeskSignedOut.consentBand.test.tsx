// @vitest-environment jsdom
// REFER-desk-consent-band (D-100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000): on a first-visit
// phone the pinned cookie notice covers the signed-out /referrer desk's one black commit — `Preview incoming
// referral requests` sits at y 679.8-723.8 under the card at 390x844, and after the browser's own
// `scrollIntoView({ block: "nearest" })` it lands behind the card at 375x667, 360x640 and 320x568. The notice
// publishes the space it covers as `--sw-consent-height`; the desk's vertical spacing collapses by that band
// and the commit pays it as its scroll margin and bottom reserve, the pattern /explore and /pricing use.
// Every expression resolves to today's value at a 0px band, so a returning visitor's layout is unchanged.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Referrer from "../../Referrer";
import "./GoalReferrer";

const { authState, userState, go } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: false, userId: "12", getToken: vi.fn().mockResolvedValue("test-token") },
  userState: { user: null as null | { primaryEmailAddress?: { emailAddress?: string } } },
  go: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => authState,
  useUser: () => userState,
  SignInButton: ({ children }: { children?: React.ReactNode }) => <button type="button">{children ?? "Sign in"}</button>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/referrer", go],
  useSearch: () => "",
}));

const renderWithQuery = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{ui}</QueryClientProvider>);

const BAND = "var(--sw-consent-height,0px)";
/** The reserve the block pays under itself: bottom padding equal to the space the notice covers. */
const BAND_PB = `max-gdesk:pb-[${BAND}]`;
/** The scroll margin the commit pays so `scrollIntoView({ block: "nearest" })` leaves it above the card. */
const BAND_SCROLL = `max-gdesk:scroll-mb-[calc(0.75rem+${BAND})]`;
/** Spacing that collapses by the band and resolves to today's value at a 0px band. */
const lift = (space: string) => `max-gdesk:mt-[max(0px,calc(${space}-${BAND}))]`;
const LIFT_6 = lift("1.5rem");
const LIFT_5 = lift("1.25rem");
const LIFT_4 = lift("1rem");
const LIFT_2 = lift("0.5rem");
const LIFT_1 = lift("0.25rem");

beforeEach(() => {
  authState.isLoaded = true;
  authState.isSignedIn = false;
  userState.user = null;
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  go.mockClear();
});

describe("consent band on the /referrer desk's signed-out gate", () => {
  it("pays the published band on the signed-out overview and its one commit", async () => {
    renderWithQuery(<Referrer />);
    const primary = await screen.findByRole("link", { name: /Preview incoming referral requests/ });
    expect(primary.getAttribute("data-g-primary")).toBe("true");

    // The commit clears the pinned card when the browser brings it into view.
    expect(primary.className).toContain(BAND_SCROLL);

    // The overview block collapses its vertical spacing by the band and pays the reserve under itself.
    const nextStep = primary.closest("section") as HTMLElement | null;
    expect(nextStep).not.toBeNull();
    const block = nextStep?.parentElement?.closest("section") as HTMLElement | null;
    expect(block?.className).toContain(LIFT_6);
    expect(block?.className).toContain(BAND_PB);

    // The commit row's spacing above it collapses too, and the two lines above it inside the block.
    const commitRow = primary.closest("div") as HTMLElement | null;
    expect(commitRow?.className).toContain(LIFT_4);
    expect(screen.getByText("Help when the fit feels right.").className).toContain(LIFT_2);
    expect(screen.getByText(/You decide your pace/).className).toContain(LIFT_1);
  });

  it("collapses the header and nav spacing by the band so the block is lifted clear on first paint", async () => {
    renderWithQuery(<Referrer />);
    await screen.findByRole("link", { name: /Preview incoming referral requests/ });
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.className).toContain(lift("0.75rem"));
    const navRow = screen.getByRole("navigation", { name: "Referrer workspace" }).parentElement;
    expect(navRow?.className).toContain(LIFT_5);
  });

  it("keeps the door link, the outline setup link and the impact link in place", async () => {
    renderWithQuery(<Referrer />);
    const primary = await screen.findByRole("link", { name: /Preview incoming referral requests/ });
    expect(primary.getAttribute("href")).toBe("/refer?returnTo=%2Freferrer");
    expect(screen.getByRole("link", { name: /Set up as a referrer/ }).getAttribute("href")).toBe("/refer?returnTo=%2Freferrer");
    expect(screen.getByRole("link", { name: "Your private impact" }).getAttribute("href")).toBe("/referrer/impact");
    expect(screen.getByRole("link", { name: "Overview" }).getAttribute("href")).toBe("/referrer");
    expect(screen.getByRole("link", { name: "Request queue" }).getAttribute("href")).toBe("/queue");
    expect(screen.getByRole("link", { name: "Setup & capacity" }).getAttribute("href")).toBe("/referrer?view=setup");
  });
});
