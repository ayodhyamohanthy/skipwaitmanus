// @vitest-environment jsdom
// MOBILE-app-shell (D-435 (1)): on a phone, /jobs uses the same app shell and
// tab bar as every other app screen instead of a website header. Desktop, /wall
// and switch-off keep the discovery frame.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMobileAppShellForTests } from "@shared/mobileApp";
import { DiscoveryFrame } from "./DiscoveryFrame";

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: false }), useUser: () => ({ user: null }) }));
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

beforeEach(() => phone(true));
afterEach(() => { cleanup(); setMobileAppShellForTests(null); vi.unstubAllGlobals(); });

describe("/jobs on a phone", () => {
  it("switch off (the rollback): the discovery frame, no app shell", () => {
    setMobileAppShellForTests(false);
    render(frame("/jobs"));
    expect(screen.queryByTestId("goal-shell")).toBeNull();
    expect(screen.getByRole("link", { name: "skipwait.me home" })).toBeTruthy();
  });

  it("switch on: the app shell with Find active, the page body, and the Openings door kept", () => {
    setMobileAppShellForTests(true);
    render(frame("/jobs"));
    expect(screen.getByTestId("goal-shell")).toBeTruthy();
    const bar = document.querySelector("[data-goal-bottom-bar]") as HTMLElement;
    expect(bar.querySelector('a[href="/explore"]')?.getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("Job list")).toBeTruthy();
    expect(document.querySelector('[data-skipwait-screen="job-explorer"]')).not.toBeNull();
    expect(screen.getByRole("link", { name: "Openings" }).getAttribute("href")).toBe("/wall");
  });

  it("switch on: a signed-out visitor keeps the page's Sign in, beside Roles and Openings", () => {
    setMobileAppShellForTests(true);
    render(
      <DiscoveryFrame screen="job-explorer" page="discovery-jobs" current="/jobs" account={<button type="button">Sign in</button>}>
        <p>Job list</p>
      </DiscoveryFrame>,
    );
    const discover = screen.getByRole("navigation", { name: "Discover" });
    expect(discover.parentElement?.contains(screen.getByRole("button", { name: "Sign in" }))).toBe(true);
    expect(screen.getAllByRole("button", { name: "Sign in" })).toHaveLength(1);
  });

  it("switch on, desktop width: the discovery frame stays", () => {
    setMobileAppShellForTests(true);
    phone(false);
    render(frame("/jobs"));
    expect(screen.queryByTestId("goal-shell")).toBeNull();
  });

  it("switch on: /wall keeps its own frame", () => {
    setMobileAppShellForTests(true);
    render(frame("/wall"));
    expect(screen.queryByTestId("goal-shell")).toBeNull();
  });
});
