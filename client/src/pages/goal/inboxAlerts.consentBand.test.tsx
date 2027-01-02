// @vitest-environment jsdom
// CONSENT-320-inbox-alerts: on a first-visit 320x568 phone the pinned cookie consent card publishes the
// space it covers as --sw-consent-height and covers the signed-out sign-in options on /inbox and /alerts.
// Both gates collapse their phone top spacing by that band, pay the band at the block's bottom and give
// the Sign in commit, the work-email link and the passkey button the band scroll margin; with no card
// (0px band) and on desktop the layout is today's.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoalInbox from "./inbox/GoalInbox";
import GoalAlerts from "./alerts/GoalAlerts";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null, openSignIn: vi.fn() }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/", vi.fn()],
  useRoute: () => [false, {}],
  Redirect: () => null,
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "unverified", access: { verified: false } }) }));
vi.mock("@/pages/goal/sign-in/ReferrerPasskeySignIn", () => ({
  ReferrerPasskeySignInLink: ({ returnTo }: { returnTo: string }) => <button type="button" data-return-to={returnTo}>Use a passkey</button>,
}));

const SCROLL_MB = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
const PASSKEY_SCROLL = "max-gdesk:[&_button]:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
const PT_HEADER = "max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]";
const PB_HEADER = "max-gdesk:pb-[max(0px,calc(0.25rem-var(--sw-consent-height,0px)))]";
const GAP_HEADER = "max-gdesk:gap-[max(0px,calc(0.25rem-var(--sw-consent-height,0px)))]";
const DISPLAY_BAND = "max-gdesk:leading-[max(1.25rem,calc(2.25rem-var(--sw-consent-height,0px)))]";
const BODY_BAND = "max-gdesk:leading-[max(1.25rem,calc(1.5rem-var(--sw-consent-height,0px)))]";
const META_BAND = "max-gdesk:leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]";
const HEADING_BAND = "max-gdesk:leading-[max(1.25rem,calc(1.75rem-var(--sw-consent-height,0px)))]";
const MT_4_BAND = "max-gdesk:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
const MT_5_BAND = "max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]";
const MT_2_BAND = "max-gdesk:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const GAP_3_BAND = "max-gdesk:gap-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))]";
const PB_BAND = "max-gdesk:pb-[var(--sw-consent-height,0px)]";
const SECTION_PT_BAND = "max-gdesk:[&>section]:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
const SECTION_PB_BAND = "max-gdesk:[&>section]:pb-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
const REASON_MT_BAND = "max-gdesk:[&>section>p]:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const SECTION_HEADING_BAND = "max-gdesk:[&>section>h2]:leading-[max(1.25rem,calc(1.75rem-var(--sw-consent-height,0px)))]";
const SECTION_REASON_BAND = "max-gdesk:[&>section>p]:leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]";

const renderPage = (node: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>,
);

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("/inbox signed-out gate pays the consent band on phones", () => {
  it("collapses the heading and block by --sw-consent-height, reserves the band and scrolls every sign-in control clear", async () => {
    renderPage(<GoalInbox />);
    const heading = screen.getByRole("heading", { level: 1, name: "Keep your referrals moving." });
    const header = heading.closest("header");
    expect(header?.className).toContain(PT_HEADER);
    expect(header?.className).toContain(PB_HEADER);
    expect(header?.className).toContain(GAP_HEADER);
    expect(heading.className).toContain(DISPLAY_BAND);
    expect(header?.querySelector("p")?.className).toContain(BODY_BAND);

    const block = header?.nextElementSibling as HTMLElement;
    expect(block.className).toContain(MT_5_BAND);
    expect(block.className).toContain(PB_BAND);
    expect(block.className).toContain(SECTION_PT_BAND);
    expect(block.className).toContain(SECTION_PB_BAND);
    expect(block.className).toContain(SECTION_HEADING_BAND);
    expect(block.className).toContain(REASON_MT_BAND);
    expect(block.className).toContain(SECTION_REASON_BAND);

    const primary = screen.getByRole("button", { name: "Sign in" });
    expect(primary.getAttribute("data-g-primary")).toBe("true");
    expect(primary.className).toContain(MT_4_BAND);
    expect(primary.className).toContain(SCROLL_MB);
    const workEmail = screen.getByRole("link", { name: "sign in with your work email" });
    expect(workEmail.className).toContain(SCROLL_MB);
    const alternatives = workEmail.closest("div");
    expect(alternatives?.className).toContain(MT_4_BAND);
    expect(alternatives?.className).toContain(GAP_3_BAND);
    expect(alternatives?.className).toContain(PASSKEY_SCROLL);
    expect(await screen.findByRole("button", { name: "Use a passkey" })).toBeTruthy();
  });

  it("keeps the original zero-band layout classes on the gate", async () => {
    renderPage(<GoalInbox />);
    const heading = screen.getByRole("heading", { level: 1, name: "Keep your referrals moving." });
    const header = heading.closest("header");
    expect(header?.className).toContain("px-4 pt-6 pb-1");
    expect(header?.className).toContain("gdesk:pt-7 gdesk:pb-2");
    expect(heading.className).toContain("text-g-display");
    const block = header?.nextElementSibling as HTMLElement;
    expect(block.className).toContain("mx-4 my-5 gdesk:mx-5");
    const primary = screen.getByRole("button", { name: "Sign in" });
    expect(primary.className).toContain("mt-4");
  });
});

describe("/alerts signed-out gate pays the consent band on phones", () => {
  it("collapses the header and section by --sw-consent-height, reserves the band and scrolls every sign-in control clear", async () => {
    renderPage(<GoalAlerts />);
    const heading = screen.getByRole("heading", { level: 1, name: "See what needs you." });
    const header = heading.closest("header");
    expect(header?.className).toContain(PT_HEADER);
    expect(heading.className).toContain(DISPLAY_BAND);
    const subtitle = header?.querySelector("p");
    expect(subtitle?.className).toContain(MT_2_BAND);
    expect(subtitle?.className).toContain(META_BAND);

    const section = screen.getByRole("region", { name: "Your next step" });
    expect(section.className).toContain(MT_5_BAND);
    expect(section.className).toContain("max-gdesk:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]");
    expect(section.className).toContain("max-gdesk:pb-[calc(1rem+var(--sw-consent-height,0px))]");
    const nextStepHeading = screen.getByRole("heading", { level: 2, name: "Your next step" });
    expect(nextStepHeading.className).toContain(HEADING_BAND);

    const primary = screen.getByRole("button", { name: "Sign in" });
    expect(primary.getAttribute("data-g-primary")).toBe("true");
    expect(primary.className).toContain(SCROLL_MB);
    const primaryRow = primary.closest("div");
    expect(primaryRow?.className).toContain(MT_4_BAND);
    const workEmail = screen.getByRole("link", { name: "sign in with your work email" });
    expect(workEmail.className).toContain(SCROLL_MB);
    const alternatives = workEmail.closest("div");
    expect(alternatives?.className).toContain(MT_4_BAND);
    expect(alternatives?.className).toContain(GAP_3_BAND);
    expect(alternatives?.className).toContain(PASSKEY_SCROLL);
    expect(await screen.findByRole("button", { name: "Use a passkey" })).toBeTruthy();
  });

  it("keeps the original zero-band layout classes on the gate", async () => {
    renderPage(<GoalAlerts />);
    const heading = screen.getByRole("heading", { level: 1, name: "See what needs you." });
    const header = heading.closest("header");
    expect(header?.className).toContain("px-4 pt-6 gdesk:px-5 gdesk:pt-7");
    const section = screen.getByRole("region", { name: "Your next step" });
    expect(section.className).toContain("mx-4 my-5 border border-g-hairline p-4 gdesk:mx-5");
  });
});
