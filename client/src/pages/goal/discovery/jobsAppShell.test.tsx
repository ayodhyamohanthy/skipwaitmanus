// @vitest-environment jsdom
// SHELL-by-state (owner ruling, 27 Dec 2026, relayed by main): the frame follows sign-in state, not the window
// width. Signed out, /jobs and /wall draw the one public frame at 390 and at 1280 alike, with Pricing and Plans in
// its header; signed in, they draw the app frame at both widths so a phone keeps its tab bar. This supersedes the
// MOBILE-app-shell rule (D-435 (1), on since D-459) for these two pages - the frame only. Roles and Openings stay
// reachable as a switcher on the content, which is what the last cases here pin.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiscoveryFrame } from "./DiscoveryFrame";

const { auth } = vi.hoisted(() => ({ auth: { isSignedIn: false } }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: auth.isSignedIn }), useAuthOptional: () => ({ isLoaded: true, isSignedIn: auth.isSignedIn }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

function phone(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width") ? matches : !matches, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}
const frame = (current: "/jobs" | "/wall") => (
  <DiscoveryFrame screen="job-explorer" page="discovery-jobs" current={current}><p>Job list</p></DiscoveryFrame>
);

beforeEach(() => { auth.isSignedIn = false; phone(true); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("/jobs signed out: one public frame at both widths", () => {
  it.each([[true, "390"], [false, "1280"]])("phone=%s (%s) draws the public header, not the app shell", (isPhone) => {
    phone(isPhone);
    render(frame("/jobs"));
    expect(screen.queryByTestId("goal-shell")).toBeNull();
    expect(screen.getByRole("link", { name: "skipwait.me home" })).toBeTruthy();
    const header = document.querySelector("header") as HTMLElement;
    expect(header.querySelector('a[href="/pricing"]')).toBeTruthy();
    expect(header.querySelector('a[href="/plans"]')).toBeTruthy();
    expect(screen.getByText("Job list")).toBeTruthy();
  });

  it("keeps the page's one account control in that header, and only one", () => {
    render(
      <DiscoveryFrame screen="job-explorer" page="discovery-jobs" current="/jobs" account={<button type="button">Sign in</button>}>
        <p>Job list</p>
      </DiscoveryFrame>,
    );
    expect(screen.getAllByRole("button", { name: "Sign in" })).toHaveLength(1);
  });
});

describe("/jobs signed in: one app frame at both widths", () => {
  it.each([[true, "390"], [false, "1280"]])("phone=%s (%s) draws the app shell", (isPhone) => {
    auth.isSignedIn = true;
    phone(isPhone);
    render(frame("/jobs"));
    expect(screen.getByTestId("goal-shell")).toBeTruthy();
    expect(screen.getByText("Job list")).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="job-explorer"]')).not.toBeNull();
  });
});

describe("Roles and Openings stay reachable on the content", () => {
  it("/jobs: the switcher marks Roles and links to Openings", () => {
    render(frame("/jobs"));
    const nav = screen.getByRole("navigation", { name: "Discover" });
    expect(nav.querySelector('a[href="/jobs"]')?.getAttribute("aria-current")).toBe("page");
    expect(nav.querySelector('a[href="/wall"]')?.textContent).toBe("Openings");
  });

  it("/wall: the same switcher, marking Openings", () => {
    window.history.replaceState(null, "", "/wall");
    render(frame("/wall"));
    const nav = screen.getByRole("navigation", { name: "Discover" });
    expect(nav.querySelector('a[href="/wall"]')?.getAttribute("aria-current")).toBe("page");
    expect(nav.querySelector('a[href="/jobs"]')?.textContent).toBe("Roles");
  });
});
