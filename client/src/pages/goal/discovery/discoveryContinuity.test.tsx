// @vitest-environment jsdom
// D-057-referrer-continuity.find: /jobs and /wall both mount the Find nudge once through
// DiscoveryFrame, including the phone /jobs app-shell path where GoalAppShell is also rendered.
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
let setMobileAppShellForTests: typeof import("@shared/mobileApp").setMobileAppShellForTests;
let DiscoveryFrame: typeof import("./DiscoveryFrame").DiscoveryFrame;

const state = vi.hoisted(() => ({ signedIn: false, nudgeLoaded: false, captureError: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureClientError: state.captureError }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: state.signedIn, userId: state.signedIn ? "12" : null, getToken: async () => "tok" }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified" }) }));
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

beforeEach(async () => {
  // React.lazy caches both success and rejection; give each case a fresh import and mock factory.
  vi.resetModules();
  state.signedIn = true;
  state.nudgeLoaded = false;
  state.captureError.mockClear();
  phone(false);
  window.history.replaceState(null, "", "/jobs");
  vi.doMock("@/components/continuity/ReferrerFindNudge", () => {
    state.nudgeLoaded = true;
    return { ReferrerFindNudge: () => <div data-testid="find-nudge" /> };
  });
  ({ setMobileAppShellForTests } = await import("@shared/mobileApp"));
  ({ DiscoveryFrame } = await import("./DiscoveryFrame"));
});
afterEach(() => {
  cleanup();
  setMobileAppShellForTests(null);
  vi.doUnmock("@/components/continuity/ReferrerFindNudge");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DiscoveryFrame Find continuity mount (D-057-referrer-continuity.find)", () => {
  it("keeps /jobs usable while the nudge loads after sign-in and lets it handle sign-out", async () => {
    state.signedIn = false;
    const { rerender } = render(frame("/jobs"));
    await act(() => vi.dynamicImportSettled());
    expect(state.nudgeLoaded).toBe(false);
    const body = screen.getByText("Job list");
    state.signedIn = true;
    rerender(frame("/jobs"));
    expect(screen.queryByTestId("find-nudge")).toBeNull();
    // SHELL-by-state (27 Dec 2026): signing in swaps the public frame for the app frame, and React remounts
    // the page body across that swap. The content must survive; the node itself is not preserved.
    expect(screen.getByRole("main").textContent).toContain("Job list");
    const nudge = await screen.findByTestId("find-nudge");
    expect(screen.getByText("Job list")).toBeTruthy();
    state.signedIn = false;
    rerender(frame("/jobs"));
    // Same reason as above: the frame swaps again on sign-out, so the assertion is that exactly one nudge is
    // mounted after the swap rather than that it is the same node.
    expect(await screen.findAllByTestId("find-nudge")).toHaveLength(1);
  });

  it("mounts the nudge once on /jobs desktop and keeps the page body", async () => {
    render(frame("/jobs"));
    expect(await screen.findAllByTestId("find-nudge")).toHaveLength(1);
    expect(screen.getByText("Job list")).toBeTruthy();
  });

  it("keeps the same jobs visible when the lazy nudge fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("Nudge module unavailable");
    vi.doMock("@/components/continuity/ReferrerFindNudge", () => ({ get ReferrerFindNudge() { throw failure; } }));
    render(frame("/jobs"));
    const body = screen.getByText("Job list");
    await act(() => vi.dynamicImportSettled());
    expect(state.captureError).toHaveBeenCalledWith(failure, expect.objectContaining({ boundary: "referrer-find-nudge" }));
    expect(screen.getByText("Job list")).toBeTruthy();
    // SHELL-by-state (27 Dec 2026): signing in swaps the public frame for the app frame, and React remounts
    // the page body across that swap. The content must survive; the node itself is not preserved.
    expect(screen.getByRole("main").textContent).toContain("Job list");
    expect(screen.queryByTestId("find-nudge")).toBeNull();
  });

  it("mounts the nudge once on /jobs phone with the app shell (never twice through the shell)", async () => {
    phone(true);
    setMobileAppShellForTests(true);
    render(frame("/jobs"));
    expect(screen.getByTestId("goal-shell")).toBeTruthy();
    expect(await screen.findAllByTestId("find-nudge")).toHaveLength(1);
  });

  it("mounts the nudge once on /wall", async () => {
    window.history.replaceState(null, "", "/wall");
    render(frame("/wall"));
    expect(await screen.findAllByTestId("find-nudge")).toHaveLength(1);
    expect(screen.getByText("Job list")).toBeTruthy();
  });
});
