// @vitest-environment jsdom
// D-048-p3-email-review: flag-off parity and flag-on goal rebuild for
// /email-review/:linkToken.
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import EmailReviewAction from "../../EmailReviewAction";
import { GOAL_PAGE } from "./GoalEmailReviewAction";
/** D-1017: the employer-policy door comes before the work-email sign-in (D-508 (5)). */
const doorHref = (path: string) => `/refer?returnTo=${encodeURIComponent(path)}`;
const { authState, go, routeToken, sentryMock } = vi.hoisted(() => ({
  authState: { isSignedIn: true, isLoaded: true },
  go: vi.fn(),
  routeToken: { value: "tok-1" },
  sentryMock: { captureClientError: vi.fn() },
}));

const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: authState.isSignedIn, isLoaded: authState.isLoaded, getToken }) }));
vi.mock("@/lib/sentry", async () => {
  const actual = await vi.importActual<typeof import("@/lib/sentry")>("@/lib/sentry");
  return {
    ...actual,
    captureClientError: sentryMock.captureClientError,
  };
});
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => [`/email-review/${routeToken.value}`, go],
  useRoute: () => [true, { linkToken: routeToken.value }],
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const fail = (status: number, json: unknown) => ({ ok: false, status, json: async () => json });

beforeEach(() => {
  routeToken.value = "tok-1";
  sentryMock.captureClientError.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  getToken.mockClear();
  go.mockClear();
  authState.isSignedIn = true;
  authState.isLoaded = true;
});

describe("Goal /email-review entry retirement", () => {
  it("renders the goal page directly", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true } })));
    const { container } = render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    expect(() => assertGoalPage(container, GOAL_PAGE)).not.toThrow();
  });

  it("removes the fallback page, switch and kit-only sign-in import", () => {
    const entry = readFileSync(resolve(process.cwd(), "client/src/pages/EmailReviewAction.tsx"), "utf8");
    expect(entry).toContain('export { default } from "./goal/email-review/GoalEmailReviewAction";');
    expect(entry).not.toMatch(/goalSurfaceOn|KitEmailReviewAction|components\/WorkEmailSignIn/);
  });
});

describe("Goal /email-review signed-out safety", () => {
  it("keeps signed-out visitors on work-email sign-in without private reads", async () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    const signIn = await screen.findByRole("link", { name: "Sign in with work email" });
    expect(signIn.getAttribute("href")).toBe(doorHref("/email-review/tok-1"));
    // D-838: the only signed-out request is the public referrer passkey availability probe.
    expect(fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url !== "/api/auth/passkey/referrer/availability")).toEqual([]);
  });
});

describe("Goal /email-review states", () => {
  it("renders a loading frame while auth is loading without flashing signed-out card", async () => {
    authState.isSignedIn = false;
    authState.isLoaded = false;
    render(<EmailReviewAction />);
    expect(await screen.findByText("Opening private review…")).toBeTruthy();
    expect(screen.queryByText("Use your company email.")).toBeNull();
  });

  it("keeps the link behind the employer-policy door", async () => {
    authState.isSignedIn = false;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    expect(await screen.findByText("Use your company email.")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Sign in with work email" });
    expect(link.getAttribute("href")).toBe(doorHref("/email-review/tok-1"));
    // D-838: the only signed-out request is the public referrer passkey availability probe.
    expect(fetchMock.mock.calls.map(([url]) => String(url)).filter(url => url !== "/api/auth/passkey/referrer/availability")).toEqual([]);
  });

  it("passes the Goal page contract with exactly one h1 and one black commit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true } })));
    const { container } = render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    expect(() => assertGoalPage(container, GOAL_PAGE)).not.toThrow();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(GOAL_PAGE.goalLine);
  });

  it("records an accept only after the ethics line is confirmed", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "approved", vouchBasis: "profile_match", replayed: false });
      return ok({ review: { ready: true, requestId: 42 } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    const accept = screen.getByRole("button", { name: "Accept & connect" });
    fireEvent.click(accept);
    expect(fetchMock.mock.calls.filter(call => String(call[0]).endsWith("/decision"))).toHaveLength(0);
    fireEvent.click(screen.getByRole("checkbox"));
    // REFER-honest-vouch: the ethics tick alone is not enough; the answer is explicit and never preselected.
    expect(screen.getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
    expect(screen.getByRole("button", { name: "Accept & connect" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Profile match: I haven’t worked with them" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept & connect" }));
    expect(await screen.findByText("Request accepted.")).toBeTruthy();
    // The page states the answer the server stored, only to this referrer.
    expect(screen.getByText("Profile match: I haven’t worked with them")).toBeTruthy();
    expect(screen.getByText(/only you see this answer/)).toBeTruthy();
    const decision = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/decision"));
    expect(String(decision?.[0])).toContain("/api/referrer-review-links/tok-1/decision");
    expect(String(decision?.[1]?.body)).toBe(JSON.stringify({ decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" }));
    // REFER-email-review-post-accept: the accepted state continues to the private conversation.
    expect(screen.getByText("You can now continue privately with this Job Seeker.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Message Job Seeker/ }));
    expect(go).toHaveBeenCalledWith("/conversation/42?from=inbox");
    go.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Open My Company Inbox" }));
    expect(go).toHaveBeenCalledWith("/inbox");
  });

  it("offers only Open My Company Inbox after accepting when the review payload carries no request id", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "approved", vouchBasis: "profile_match", replayed: false });
      return ok({ review: { ready: true } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Profile match: I haven’t worked with them" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Accept & connect" }));
    expect(await screen.findByText("Request accepted.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Message Job Seeker/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open My Company Inbox" }));
    expect(go).toHaveBeenCalledWith("/inbox");
  });

  it("a failed acceptance never claims it was saved, points to the inbox, and keeps the answer for the retry", async () => {
    let decisions = 0;
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/decision")) { decisions += 1; return { ok: false, status: 409, json: async () => ({ error: "You already accepted this request with a different answer", code: "vouch_conflict" }) }; }
      return ok({ review: { ready: true } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Accept & connect" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You already accepted this request with a different answer");
    expect(screen.queryByText("Request accepted.")).toBeNull();
    // REFER-email-review-decision-error-title (D-3101): the link loaded and showed the review; the failed decision
    // names itself and never tells the referrer the link is unavailable.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("We could not record your decision");
    expect(screen.queryByText("Review link unavailable")).toBeNull();
    expect(screen.getByText("If your decision went through, it’s in My Company Inbox.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    expect((screen.getByRole("radio", { name: "I know their work" }) as HTMLInputElement).checked).toBe(true);
    expect(decisions).toBe(1);
  });

  it("a pending decision shows a recording state, never the initial-load copy", async () => {
    let releaseDecision: () => void = () => {};
    const decisionGate = new Promise<void>(resolve => { releaseDecision = resolve; });
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/decision")) { await decisionGate; return ok({ status: "approved", replayed: false }); }
      return ok({ review: { ready: true } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Accept & connect" }));
    // REFER-email-review-deciding-state (D-5600): while the decision POST is in flight the page says the decision
    // is being recorded and no second press is needed; it never shows the initial-load frame's copy.
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Recording your decision…");
    expect(screen.queryByText("Opening private review…")).toBeNull();
    expect(screen.queryByText("No decision is recorded until you press a confirmation button.")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("No second press is needed");
    releaseDecision();
    expect(await screen.findByText("Request accepted.")).toBeTruthy();
  });

  it("records a decline with its reason, referral-only copy, and no unapproved disclosure", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "passed", declineReason: "timing" });
      return ok({ review: { ready: true } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    fireEvent.click(await screen.findByRole("button", { name: "Decline - not now" }));
    expect(await screen.findByText("Passed privately.")).toBeTruthy();
    const decision = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/decision"));
    expect(String(decision?.[1]?.body)).toBe(JSON.stringify({ decision: "declined", declineReason: "timing" }));
    expect(screen.getByText("This referral request remains open to other verified colleagues.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Message Job Seeker/ })).toBeNull();
    expect(screen.queryByText(/without your name/i)).toBeNull();
    expect(screen.queryByText(/\bask\b/i)).toBeNull();
  });

  it("fails closed on malformed decision response status", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "unknown_decision_status" });
      return ok({ review: { ready: true } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    fireEvent.click(await screen.findByRole("button", { name: "Decline - not now" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Passed privately.")).toBeNull();
    expect(screen.queryByText("Request accepted.")).toBeNull();
  });

  it("passes privately after an explicit confirmation, never terminates the referral request", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "passed", declineReason: "timing" });
      return ok({ review: { ready: true } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<EmailReviewAction />);
    expect(await screen.findByRole("button", { name: "Decline - not now" })).toBeTruthy();
    expect(() => assertGoalPage(container, GOAL_PAGE)).not.toThrow();
    fireEvent.click(screen.getByRole("button", { name: "Decline - not now" }));
    expect(await screen.findByText("Passed")).toBeTruthy();
    expect(screen.getByText("This referral request remains open to other verified colleagues.")).toBeTruthy();
    expect(screen.queryByText("Request declined.")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Passed privately.");
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ decision: "declined", declineReason: "timing" }),
    });
  });

  it("supports offline detection, scrubbed telemetry on network failure, and retry recovery", async () => {
    let shouldFail = true;
    const fetchMock = vi.fn(async () => {
      if (shouldFail) throw new TypeError("Failed to fetch");
      return ok({ review: { ready: true } });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<EmailReviewAction />);
    expect(await screen.findByText("Review link unavailable")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Unable to reach the server");
    expect(sentryMock.captureClientError).toHaveBeenCalledWith(
      expect.any(TypeError),
      expect.objectContaining({
        source: "email-review",
        url: expect.stringMatching(/^\/email-review\/:token/),
      }),
    );

    // Test retry recovery
    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(GOAL_PAGE.goalLine)).toBeTruthy();
  });

  it("shows offline message when browser is offline", async () => {
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<EmailReviewAction />);
    expect(await screen.findByText("Review link unavailable")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("currently offline");
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  });

  it("shows the server's reason when the link is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => fail(410, { error: "This review was already decided" })));
    render(<EmailReviewAction />);
    expect(await screen.findByText("This review was already decided")).toBeTruthy();
    expect(screen.getByText("Review link unavailable")).toBeTruthy();
  });

  it.each([
    [400, "This private review link is invalid"],
    [409, "This private review link is unavailable"],
    [410, "This review was already decided"],
  ] as const)("an invalid or unavailable review link (%i) shows the server reason and a working link to My Company Inbox", async (status, reason) => {
    vi.stubGlobal("fetch", vi.fn(async () => fail(status, { error: reason })));
    render(<EmailReviewAction />);
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(screen.getByText("Review link unavailable")).toBeTruthy();
    const inbox = screen.getByRole("link", { name: "Open My Company Inbox" });
    expect(inbox.getAttribute("href")).toBe("/inbox");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("a missing review token offers a plain next step to My Company Inbox", async () => {
    routeToken.value = "";
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true } })));
    render(<EmailReviewAction />);
    expect(await screen.findByText("Review link unavailable")).toBeTruthy();
    const inbox = screen.getByRole("link", { name: "Open My Company Inbox" });
    expect(inbox.getAttribute("href")).toBe("/inbox");
  });
});
