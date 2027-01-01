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

  // SCORECARD-nav-shell (21 Dec 2026): the shell already carries the account control, so the page's
  // own slot is not rendered again. It was the second "Sign in" the scorecard found on mobile /jobs.
  it("switch on: one Sign in only - the shell's, never the page's as well", () => {
    setMobileAppShellForTests(true);
    render(
      <DiscoveryFrame screen="job-explorer" page="discovery-jobs" current="/jobs" account={<button type="button">Sign in</button>}>
        <p>Job list</p>
      </DiscoveryFrame>,
    );
    // The page's own slot is gone; the shell's controls are the only ones left (it renders the
    // sidebar and the phone bar, one of which CSS hides).
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    const pageRow = document.querySelector('[data-skipwait-screen="job-explorer"]') as HTMLElement;
    expect(pageRow.querySelectorAll('a[href="/sign-in"]')).toHaveLength(0);
  });

  // SCORECARD-nav-shell: the shared header must not swallow the discovery pages' own doors. They were
  // in the old bespoke header on a desktop too, and a reviewer caught them missing after the first cut.
  it("desktop: the discovery header keeps Roles and Openings beside the site links", () => {
    setMobileAppShellForTests(true);
    phone(false);
    render(frame("/wall"));
    const header = document.querySelector("header") as HTMLElement;
    expect(header.querySelector('a[href="/jobs"]')?.textContent).toBe("Roles");
    expect(header.querySelector('a[href="/wall"]')?.textContent).toBe("Openings");
    // ...and the site links the scorecard asked for are there too.
    expect(header.querySelector('a[href="/pricing"]')).toBeTruthy();
    expect(header.querySelector('a[href="/plans"]')).toBeTruthy();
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
