// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestsAlert, RequestsLoading } from "./RequestStates";

const { authState, fetchRequests } = vi.hoisted(() => ({
  authState: { isLoaded: true, isSignedIn: true },
  fetchRequests: vi.fn(),
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ ...authState, userId: "state-fixture", getToken: async () => null }),
  SignInButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/requests/requestsApi", () => ({
  LOAD_ERROR: "We could not load your referral requests",
  fetchMyRequests: fetchRequests,
}));
import GoalLanded from "@/pages/goal/seeker-small/GoalLanded";

const props = {
  title: "We could not load your referral requests",
  detail: "We couldn’t reach skipwait.me. Check your connection and try again.",
  reassurance: "Nothing was lost - your referral requests and this thank-you wait for you.",
  retryLabel: "Try again",
  dismissLabel: "Back to requests",
};

afterEach(() => { cleanup(); vi.useRealTimers(); fetchRequests.mockReset(); authState.isLoaded = true; authState.isSignedIn = true; });

function renderLandedState() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalLanded /></QueryClientProvider>);
}

describe("goal request loading and recovery states", () => {
  it("keeps the loading announcement and uses static goal skeletons", () => {
    const { container } = render(<RequestsLoading slow={false} />);
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Loading your requests…")).toBeTruthy();
    expect(screen.getByText("Routing checks usually take a second.")).toBeTruthy();
    expect(screen.getByTestId("goal-skeleton-rows")).toBeTruthy();
    expect(container.querySelector('[class*="animate-pulse"]')).toBeNull();
    expect(container.querySelector('[data-skipwait-loading-slow="true"]')).toBeNull();
  });

  it("keeps the slow-load reassurance after the same loading state", () => {
    const { rerender } = render(<RequestsLoading slow={false} />);
    rerender(<RequestsLoading slow />);
    expect(screen.getByText("This is taking longer than expected. You can keep waiting or come back in a moment — nothing was lost.")).toBeTruthy();
    expect(screen.getByRole("status").getAttribute("data-skipwait-loading")).toBe("true");
  });

  // REQUEST-states-polish: at 320px the slow reassurance sat under the sticky bottom bar at scrollY 0
  // because it was rendered after the three skeleton rows. It must come before them.
  // ASK-assertion-method (31 Dec 2026): the title used to claim the reassurance "is visible at scrollY 0 on a 320px
  // phone", which this test cannot establish - jsdom has no layout, no sticky positioning and no viewport, so nothing
  // here measures visibility. What it does establish is the DOM order that caused the overlap, so the title says that
  // and the 320px claim is left to the device and screenshot lanes that can see it.
  it("renders the slow reassurance before the skeleton rows, so the sticky bar cannot sit over it", () => {
    const { container } = render(<RequestsLoading slow />);
    const slow = container.querySelector('[data-skipwait-loading-slow="true"]');
    const skeleton = screen.getByTestId("goal-skeleton-rows");
    expect(slow).toBeTruthy();
    expect(slow!.compareDocumentPosition(skeleton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // REQUEST-states-polish: a 503 (or any failure whose message is the title) showed the title twice.
  it("shows the error title once when the detail repeats it", () => {
    const onRetry = vi.fn();
    const onDismiss = vi.fn();
    render(<RequestsAlert {...props} title="We could not load your referral requests" detail="We could not load your referral requests" onRetry={onRetry} onDismiss={onDismiss} />);
    expect(screen.getAllByText("We could not load your referral requests")).toHaveLength(1);
    expect(screen.getByRole("alert")).toBe(screen.getByTestId("goal-error-state"));
    expect(screen.getByText(props.reassurance)).toBeTruthy();
  });

  it("does not read private requests while authentication is loading", () => {
    authState.isLoaded = false;
    authState.isSignedIn = false;
    renderLandedState();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(fetchRequests).not.toHaveBeenCalled();
    expect(screen.queryByText("No hires to thank yet.")).toBeNull();
  });

  it("shows the slow message after fifteen seconds of an unfinished request", async () => {
    vi.useFakeTimers();
    fetchRequests.mockReturnValue(new Promise(() => {}));
    renderLandedState();
    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    expect(screen.queryByText(/This is taking longer/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText(/This is taking longer than expected/)).toBeTruthy();
    expect(fetchRequests).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("No hires to thank yet.")).toBeNull();
  });

  it("retries a failed read exactly once and recovers to the existing empty next step", async () => {
    fetchRequests.mockRejectedValueOnce(new Error(props.detail)).mockResolvedValueOnce({ requests: [] });
    renderLandedState();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(props.reassurance)).toBeTruthy();
    expect(screen.queryByText("No hires to thank yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No hires to thank yet.")).toBeTruthy();
    expect(fetchRequests).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the exact error, detail and reassurance with deliberate recovery actions", () => {
    const onRetry = vi.fn();
    const onDismiss = vi.fn();
    const { container } = render(<RequestsAlert {...props} onRetry={onRetry} onDismiss={onDismiss} className="mt-6" />);
    expect(screen.getByRole("alert")).toBe(screen.getByTestId("goal-error-state"));
    for (const text of [props.title, props.detail, props.reassurance]) expect(screen.getByText(text)).toBeTruthy();
    expect(onRetry).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    const retry = screen.getByRole("button", { name: props.retryLabel });
    const dismiss = screen.getByRole("button", { name: props.dismissLabel });
    expect(retry.getAttribute("data-testid")).toBe("goal-button");
    expect(dismiss.getAttribute("data-testid")).toBe("goal-button");
    expect(container.querySelector("[data-g-primary]")).toBeNull();
    // ASK-assertion-method (31 Dec 2026): the focus pair here set focus and asserted the focus it set. The claim is
    // that the retry and dismiss controls call their handlers, which the click assertions below carry.
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(dismiss);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(container.firstElementChild?.classList.contains("mt-6")).toBe(true);
  });
});
