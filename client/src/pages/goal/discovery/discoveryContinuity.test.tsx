// @vitest-environment jsdom
// D-057-referrer-continuity.find, moved (owner, 1 Jan 2027): DiscoveryFrame does NOT mount the Find nudge any more.
//
// The old assertions here required /jobs and /wall to mount it once through the frame, including the phone /jobs path
// where the app shell is also rendered. That mount is what inserted a card above the list after paint and broke scroll
// restoration. The offer now lives on /referrer-home as a sheet (FindLoginPrompt, router root), so the frame must not
// render it, must not load its chunk, and must keep the page body identical whether or not the module could load.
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
  vi.resetModules();
  state.signedIn = true;
  state.nudgeLoaded = false;
  state.captureError.mockClear();
  phone(false);
  window.history.replaceState(null, "", "/jobs");
  // Records whether anything ever imported the nudge. The frame must never do so, on any path or viewport.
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

describe("DiscoveryFrame does not carry the Find prompt (D-057-referrer-continuity.find, moved)", () => {
  it("keeps /jobs usable across sign-in and sign-out without ever loading the nudge", async () => {
    state.signedIn = false;
    const { rerender } = render(frame("/jobs"));
    await act(() => vi.dynamicImportSettled());
    expect(state.nudgeLoaded).toBe(false);
    const body = screen.getByText("Job list");
    state.signedIn = true;
    rerender(frame("/jobs"));
    await act(() => vi.dynamicImportSettled());
    expect(state.nudgeLoaded).toBe(false);
    expect(screen.queryByTestId("find-nudge")).toBeNull();
    expect(screen.getByRole("main").contains(body)).toBe(true);
    state.signedIn = false;
    rerender(frame("/jobs"));
    await act(() => vi.dynamicImportSettled());
    expect(state.nudgeLoaded).toBe(false);
    expect(screen.getByText("Job list")).toBe(body);
  });

  it("never mounts it on /jobs desktop and keeps the page body", async () => {
    render(frame("/jobs"));
    await act(() => vi.dynamicImportSettled());
    expect(screen.queryAllByTestId("find-nudge")).toHaveLength(0);
    expect(state.nudgeLoaded).toBe(false);
    expect(screen.getByText("Job list")).toBeTruthy();
  });

  it("keeps the same jobs visible even when the nudge module would fail to load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("Nudge module unavailable");
    vi.doMock("@/components/continuity/ReferrerFindNudge", () => ({ get ReferrerFindNudge() { throw failure; } }));
    render(frame("/jobs"));
    const body = screen.getByText("Job list");
    await act(() => vi.dynamicImportSettled());
    // No boundary in the frame is left to catch this, because nothing in the frame imports it.
    expect(state.captureError).not.toHaveBeenCalled();
    expect(screen.getByText("Job list")).toBe(body);
    expect(screen.getByRole("main").contains(body)).toBe(true);
    expect(screen.queryByTestId("find-nudge")).toBeNull();
  });

  it("never mounts it on /jobs phone with the app shell (and never twice through the shell)", async () => {
    phone(true);
    setMobileAppShellForTests(true);
    render(frame("/jobs"));
    expect(screen.getByTestId("goal-shell")).toBeTruthy();
    await act(() => vi.dynamicImportSettled());
    expect(screen.queryAllByTestId("find-nudge")).toHaveLength(0);
    expect(state.nudgeLoaded).toBe(false);
  });

  it("never mounts it on /wall", async () => {
    window.history.replaceState(null, "", "/wall");
    render(frame("/wall"));
    await act(() => vi.dynamicImportSettled());
    expect(screen.queryAllByTestId("find-nudge")).toHaveLength(0);
    expect(state.nudgeLoaded).toBe(false);
    expect(screen.getByText("Job list")).toBeTruthy();
  });
});
