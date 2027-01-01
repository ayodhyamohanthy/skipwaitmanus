// @vitest-environment jsdom
// D-057-referrer-continuity.find: the Find/discovery nudge shows only for a signed-in person whose
// server continuity state proves a work-email-only record; it reuses the real personal-login sheet,
// never blocks search, dismisses per authenticated session/user, and recovers on sign-out/account switch.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ContinuityContract from "@shared/referrerContinuity";
import type { ContinuityState } from "@shared/referrerContinuity";
import type { ReferrerContinuityStatus } from "@/hooks/useReferrerContinuity";
import { ReferrerFindNudge } from "./ReferrerFindNudge";

const { auth, continuity, invalidate, flags, captureError } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true, userId: "u1" as string | null, getToken: async () => "tok" },
  continuity: { value: null as unknown as ReferrerContinuityStatus },
  invalidate: vi.fn(async () => undefined),
  flags: { enabled: true },
  captureError: vi.fn(),
}));
vi.mock("@/lib/sentry", () => ({ captureClientError: captureError }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useReferrerContinuity", () => ({
  useReferrerContinuityState: () => continuity.value,
  useInvalidateReferrerContinuity: () => invalidate,
}));
vi.mock("@shared/referrerContinuity", async importOriginal => ({
  ...await importOriginal<typeof ContinuityContract>(),
  get REFERRER_CONTINUITY_ENABLED() { return flags.enabled; },
}));

const VERIFIED_STATE: ContinuityState = {
  version: 1, personalLogin: "absent", employment: "verified", companyDomain: "acme.com",
  companyName: "Acme", companyInitials: "AC", employmentVersion: 2, canChangeEmployment: false,
  history: { acceptedCount: 3, referredCount: 1 },
};
const ABSENT_STATE: ContinuityState = VERIFIED_STATE;
const ready = (state: ContinuityState): ReferrerContinuityStatus => ({ status: "ready", state, refreshing: false, retry: vi.fn() });
const DISMISS_KEY = "skipwait:find-nudge-dismissed:u1";

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/explore");
  flags.enabled = true;
  auth.isLoaded = true; auth.isSignedIn = true; auth.userId = "u1"; auth.getToken = async () => "tok";
  continuity.value = ready(ABSENT_STATE);
  invalidate.mockClear();
  captureError.mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("ReferrerFindNudge", () => {
  it("renders nothing while the switch is off, signed out or still checking", () => {
    flags.enabled = false;
    const { rerender } = render(<ReferrerFindNudge />);
    expect(screen.queryByTestId("referrer-find-nudge")).toBeNull();
    expect(screen.queryByTestId("referrer-find-nudge-error")).toBeNull();
    flags.enabled = true;
    continuity.value = { status: "signed-out" };
    rerender(<ReferrerFindNudge />);
    expect(screen.queryByTestId("referrer-find-nudge")).toBeNull();
    continuity.value = { status: "checking" };
    rerender(<ReferrerFindNudge />);
    expect(screen.queryByTestId("referrer-find-nudge")).toBeNull();
    expect(screen.queryByRole("button", { name: /personal login/i })).toBeNull();
  });

  it("offers one black Add a personal login and a quiet Not now to a work-email-only referrer", () => {
    render(<ReferrerFindNudge />);
    const nudge = screen.getByTestId("referrer-find-nudge");
    expect(nudge.textContent).toMatch(/job search/i);
    expect(nudge.textContent).toMatch(/referral record/i);
    const add = within(nudge).getByRole("button", { name: "Add a personal login" });
    expect(add.getAttribute("data-g-primary")).toBe("true");
    expect(within(nudge).getByRole("button", { name: "Not now" }).getAttribute("data-g-primary")).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
  });

  it("also offers the nudge to someone with referrer history whose current employment is unverified", () => {
    continuity.value = ready({
      ...ABSENT_STATE, employment: "unverified", companyDomain: null, companyName: null, companyInitials: null,
      history: { acceptedCount: 2, referredCount: 0 },
    });
    render(<ReferrerFindNudge />);
    expect(screen.getByTestId("referrer-find-nudge")).toBeTruthy();
  });

  it("shows nothing for an ordinary seeker and nothing once a personal login is linked", () => {
    continuity.value = ready({
      ...ABSENT_STATE, employment: "unverified", companyDomain: null, companyName: null, companyInitials: null,
      history: { acceptedCount: 0, referredCount: 0 },
    });
    const { rerender } = render(<ReferrerFindNudge />);
    expect(screen.queryByTestId("referrer-find-nudge")).toBeNull();
    continuity.value = ready({ ...ABSENT_STATE, personalLogin: "linked", canChangeEmployment: true });
    rerender(<ReferrerFindNudge />);
    expect(screen.queryByTestId("referrer-find-nudge")).toBeNull();
  });

  it("Not now dismisses for this authenticated session and user, and survives a rerender", () => {
    const { rerender } = render(<ReferrerFindNudge />);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByTestId("referrer-find-nudge")).toBeNull();
    expect(sessionStorage.getItem(DISMISS_KEY)).toBe("1");
    rerender(<ReferrerFindNudge />);
    expect(screen.queryByTestId("referrer-find-nudge")).toBeNull();
  });

  it("clears the dismissal on account switch so the next person is not silently opted out", () => {
    const { rerender } = render(<ReferrerFindNudge />);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(sessionStorage.getItem(DISMISS_KEY)).toBe("1");
    auth.userId = "u2";
    rerender(<ReferrerFindNudge />);
    expect(sessionStorage.getItem(DISMISS_KEY)).toBeNull();
    expect(screen.getByTestId("referrer-find-nudge")).toBeTruthy();
  });

  it("clears the dismissal on sign-out", () => {
    const { rerender } = render(<ReferrerFindNudge />);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(sessionStorage.getItem(DISMISS_KEY)).toBe("1");
    auth.isSignedIn = false; auth.userId = null;
    continuity.value = { status: "signed-out" };
    rerender(<ReferrerFindNudge />);
    expect(sessionStorage.getItem(DISMISS_KEY)).toBeNull();
    expect(screen.queryByTestId("referrer-find-nudge")).toBeNull();
  });

  it("opens the real personal-login sheet in place, keeps query/hand-off untouched, and restores focus", async () => {
    window.history.replaceState(null, "", "/explore?q=engineer&company=acme");
    render(<ReferrerFindNudge />);
    const add = screen.getByRole("button", { name: "Add a personal login" });
    fireEvent.click(add);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Add a personal login")).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(`${window.location.pathname}${window.location.search}`).toBe("/explore?q=engineer&company=acme");
    expect(invalidate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a personal login" }));
  });

  it("removes the prompt when the server state reports a linked personal login after commit", () => {
    const { rerender } = render(<ReferrerFindNudge />);
    fireEvent.click(screen.getByRole("button", { name: "Add a personal login" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    continuity.value = ready({ ...ABSENT_STATE, personalLogin: "linked", canChangeEmployment: true });
    rerender(<ReferrerFindNudge />);
    expect(screen.queryByTestId("referrer-find-nudge")).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("draws nothing on a failed state read, counts it as unreachable, and never claims absence", () => {
    const retry = vi.fn();
    continuity.value = { status: "error", code: "provider_unavailable", retrying: false, retry };
    render(<ReferrerFindNudge />);
    // D-057-refusal-is-not-a-failure (owner, 1 Jan 2027): an offer that cannot be made draws nothing, and a retry that
    // cannot succeed is not offered. The old card's "Try again" was the only path back, which is why the step-up
    // completion signal now invalidates instead (useReferrerContinuity).
    expect(screen.queryByTestId("referrer-find-nudge-error")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a personal login" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ boundary: "referrer-find-nudge-load-failed", code: "provider_unavailable" }));
  });

  it("counts an account-state refusal as refused, not as a broken offer", () => {
    continuity.value = { status: "error", code: "reauth_required", retrying: false, retry: vi.fn() };
    render(<ReferrerFindNudge />);
    expect(screen.queryByTestId("referrer-find-nudge-error")).toBeNull();
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ boundary: "referrer-find-nudge-refused", code: "reauth_required" }));
  });

  it("shows a quiet offline notice with no linking action", () => {
    continuity.value = { status: "offline" };
    render(<ReferrerFindNudge />);
    const offline = screen.getByTestId("referrer-find-nudge-offline");
    expect(offline.textContent).toMatch(/offline/i);
    expect(within(offline).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a personal login" })).toBeNull();
  });
});
