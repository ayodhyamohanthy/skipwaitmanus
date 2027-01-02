// @vitest-environment jsdom
// DRIVE-create-consent-band: the /drives/new signed-out and unverified gates' only commit
// ("Verify your work email") was covered by the pinned first-visit cookie card at 320x568
// (card y 371-504 vs button y 369-417, 96% covered). The gate block pays the published consent
// band (--sw-consent-height) in its phone top spacing, scroll margin and bottom reserve, as
// /explore and the sibling signed-out gates pin theirs; a stored choice (0px band) keeps today's layout.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReferrerAccessState } from "@/hooks/useReferrerAccess";

const { auth, access } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: false, userId: null as string | null, getToken: async (): Promise<string | null> => null },
  access: { current: { status: "signed-out" } as ReferrerAccessState },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => access.current,
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useRoute: () => [false, {}],
  useLocation: () => ["/drives/new", vi.fn()],
}));

import GoalCreateDrive from "./GoalCreateDrive";

const BAND_PT = "max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]";
const BAND_MT = "max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]";
const BAND_SCROLL = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
const BAND_RESERVE = "max-gdesk:pb-[var(--sw-consent-height,0px)]";
const UNVERIFIED_ACCESS = { verified: false, domain: "", companyName: null, companyInitials: null };

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalCreateDrive /></QueryClientProvider>);
}

const gateBlock = () => Array.from(document.querySelectorAll("main > div")).find(el => el.textContent?.includes("Verify your work email"));

beforeEach(() => {
  auth.isLoaded = true;
  auth.isSignedIn = false;
  access.current = { status: "signed-out" };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("/drives/new gate clears the consent band on phones", () => {
  it("signed out: the header collapses its phone top spacing by the band and the gate block pays the band's scroll margin and bottom reserve", () => {
    mount();
    const verify = screen.getByRole("link", { name: "Verify your work email" });
    expect(verify.getAttribute("href")).toBe("/refer?returnTo=%2Fdrives%2Fnew");
    const header = document.querySelector("header");
    expect(header?.className).toContain(BAND_PT);
    expect(header?.className).toContain("gdesk:pt-7");
    const block = gateBlock();
    expect(block).toBeTruthy();
    expect(block?.className).toContain(BAND_MT);
    expect(block?.className).toContain(BAND_SCROLL);
    expect(block?.className).toContain(BAND_RESERVE);
    expect(verify.className).toContain(BAND_SCROLL);
  });

  it("unverified: the same band-aware gate keeps the /verify commit clear", () => {
    auth.isSignedIn = true;
    access.current = { status: "unverified", access: UNVERIFIED_ACCESS };
    mount();
    const verify = screen.getByRole("link", { name: "Verify your work email" });
    expect(verify.getAttribute("href")).toBe("/verify?returnTo=%2Fdrives%2Fnew");
    const block = gateBlock();
    expect(block?.className).toContain(BAND_MT);
    expect(block?.className).toContain(BAND_SCROLL);
    expect(block?.className).toContain(BAND_RESERVE);
    expect(verify.className).toContain(BAND_SCROLL);
    expect(document.querySelector("header")?.className).toContain(BAND_PT);
  });

  it("desktop keeps its layout classes", () => {
    mount();
    expect(document.querySelector("header")?.className).toContain("gdesk:pt-7");
    expect(gateBlock()?.className).toContain("gdesk:mx-5");
  });
});
