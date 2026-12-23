// @vitest-environment jsdom
// D-057-referrer-continuity.find: /jobs and /wall both mount the Find nudge once through
// DiscoveryFrame, including the phone /jobs app-shell path where GoalAppShell is also rendered.
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
let setMobileAppShellForTests: typeof import("@shared/mobileApp").setMobileAppShellForTests;
let DiscoveryFrame: typeof import("./DiscoveryFrame").DiscoveryFrame;

const state = { loaded: true, signedIn: true, nudgeLoaded: false };
const captureClientError = vi.fn();
vi.mock("@/lib/sentry", () => ({ captureClientError }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isLoaded: state.loaded, isSignedIn: state.signedIn, userId: state.signedIn ? "12" : null, getToken: async () => null }), useUser: () => ({ user: null }) }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));
vi.mock("@shared/referrerContinuity", () => ({ REFERRER_CONTINUITY_ENABLED: true }));
vi.mock("@/components/continuity/PersonalLoginSheet", () => ({ PersonalLoginSheet: () => null }));
vi.mock("@/hooks/useReferrerContinuity", () => ({
  useReferrerContinuityState: () => ({ status: "error", retrying: false, retry: vi.fn() }),
  useInvalidateReferrerContinuity: () => vi.fn(),
}));

function phone(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width") ? matches : !matches, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
}
const frame = (current: "/jobs" | "/wall") => (
  <DiscoveryFrame screen="job-explorer" page="discovery-jobs" current={current}><p>Job list</p></DiscoveryFrame>
);

beforeEach(async () => {
  vi.resetModules();
  state.loaded = state.signedIn = true;
  state.nudgeLoaded = false;
  phone(false);
  window.history.replaceState(null, "", "/jobs");
  vi.doMock("@/components/continuity/ReferrerFindNudge", async importOriginal => {
    state.nudgeLoaded = true;
    const { ReferrerFindNudge } = await importOriginal<typeof import("@/components/continuity/ReferrerFindNudge")>();
    return { ReferrerFindNudge: () => <div data-testid="find-nudge"><ReferrerFindNudge /></div> };
  });
  ({ setMobileAppShellForTests } = await import("@shared/mobileApp"));
  ({ DiscoveryFrame } = await import("./DiscoveryFrame"));
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  setMobileAppShellForTests(null);
  vi.doUnmock("@/components/continuity/ReferrerFindNudge");
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DiscoveryFrame Find continuity mount (D-057-referrer-continuity.find)", () => {
  it("waits for sign-in without blocking jobs and lets the nudge clear its dismissal at sign-out", async () => {
    state.loaded = false;
    const { rerender } = render(frame("/jobs"));
    const body = screen.getByText("Job list");
    await act(() => vi.dynamicImportSettled());
    expect(state.nudgeLoaded).toBe(false);
    state.loaded = true;
    state.signedIn = false;
    rerender(frame("/jobs"));
    await act(() => vi.dynamicImportSettled());
    expect(state.nudgeLoaded).toBe(false);
    state.signedIn = true;
    rerender(frame("/jobs"));
    expect(screen.queryByTestId("find-nudge")).toBeNull();
    expect(screen.getByRole("main").contains(body)).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    const key = "skipwait:find-nudge-dismissed:12";
    expect(sessionStorage.getItem(key)).toBe("1");
    state.signedIn = false;
    rerender(frame("/jobs"));
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(screen.getByText("Job list")).toBe(body);
  });

  it("keeps the same jobs visible when the lazy nudge fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("Nudge module unavailable");
    vi.doMock("@/components/continuity/ReferrerFindNudge", () => ({ get ReferrerFindNudge() { throw failure; } }));
    render(frame("/jobs"));
    const body = screen.getByText("Job list");
    await act(() => vi.dynamicImportSettled());
    expect(captureClientError).toHaveBeenCalledWith(failure, expect.objectContaining({ boundary: "referrer-find-nudge" }));
    expect(screen.getByText("Job list")).toBe(body);
    expect(screen.getByRole("main").contains(body)).toBe(true);
    expect(screen.queryByTestId("find-nudge")).toBeNull();
  });

  it("mounts the nudge once on /jobs desktop and keeps the page body", async () => {
    render(frame("/jobs"));
    expect(await screen.findAllByTestId("find-nudge")).toHaveLength(1);
    expect(screen.getByText("Job list")).toBeTruthy();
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
