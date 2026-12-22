// @vitest-environment jsdom
// D-057-referrer-continuity.find: /jobs and /wall both mount the Find nudge once through
// DiscoveryFrame, including the phone /jobs app-shell path where GoalAppShell is also rendered.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setMobileAppShellForTests } from "@shared/mobileApp";
import { DiscoveryFrame } from "./DiscoveryFrame";

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "12", getToken: async () => "tok" }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));
vi.mock("@/components/continuity/ReferrerFindNudge", () => ({ ReferrerFindNudge: () => <div data-testid="find-nudge" /> }));

function phone(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width") ? matches : !matches, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}
const frame = (current: "/jobs" | "/wall") => (
  <DiscoveryFrame screen="job-explorer" page="discovery-jobs" current={current}><p>Job list</p></DiscoveryFrame>
);

beforeEach(() => { phone(false); window.history.replaceState(null, "", "/jobs"); });
afterEach(() => { cleanup(); setMobileAppShellForTests(null); vi.unstubAllGlobals(); });

describe("DiscoveryFrame Find continuity mount (D-057-referrer-continuity.find)", () => {
  it("mounts the nudge once on /jobs desktop and keeps the page body", () => {
    render(frame("/jobs"));
    expect(screen.getAllByTestId("find-nudge")).toHaveLength(1);
    expect(screen.getByText("Job list")).toBeTruthy();
  });

  it("mounts the nudge once on /jobs phone with the app shell (never twice through the shell)", () => {
    phone(true);
    setMobileAppShellForTests(true);
    render(frame("/jobs"));
    expect(screen.getByTestId("goal-shell")).toBeTruthy();
    expect(screen.getAllByTestId("find-nudge")).toHaveLength(1);
  });

  it("mounts the nudge once on /wall", () => {
    window.history.replaceState(null, "", "/wall");
    render(frame("/wall"));
    expect(screen.getAllByTestId("find-nudge")).toHaveLength(1);
    expect(screen.getByText("Job list")).toBeTruthy();
  });
});
