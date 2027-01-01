// @vitest-environment jsdom
// REFER-email-review-rules (D-893, D-517 (4)): a rules request opened from the review email shows
// the poster's rules beside the seeker's answers, and the decline flow offers the rule-named
// choices that send declineRuleIndex; a plain request renders no rules block.
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import EmailReviewAction from "../../EmailReviewAction";

const { authState } = vi.hoisted(() => ({ authState: { isSignedIn: true, isLoaded: true } }));
const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: authState.isSignedIn, isLoaded: authState.isLoaded, getToken }) }));
vi.mock("@/lib/sentry", async () => {
  const actual = await vi.importActual<typeof import("@/lib/sentry")>("@/lib/sentry");
  return { ...actual, captureClientError: vi.fn() };
});
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => ["/email-review/tok-1", vi.fn()],
  useRoute: () => [true, { linkToken: "tok-1" }],
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
const rules = [
  { kind: "check", text: "Meet every must-have in the job post" },
  { kind: "ask", text: "Tell me in one line why this role" },
];
const answers = [
  { kind: "check", met: true },
  { kind: "ask", answer: "I have shipped two payments platforms." },
];
const rulesPayload = { rules, ruleAnswers: answers, rulesStillMatch: true };
// REFER-email-review-rules-decline-status (D-9980): a rules decline closes the request; the seeker was told the
// rule the referrer named (or "Not a fit for this role").
const CLOSED_SENTENCE = "This referral request is closed. The job seeker was told the rule you named (or “Not a fit for this role”).";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); getToken.mockClear(); });

describe("REFER-email-review-rules (D-893): rules and rule-named decline on the review email page", () => {
  it("shows the poster's rules and the seeker's answers on a rules request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true, rules: rulesPayload } })));
    render(<EmailReviewAction />);
    const block = await screen.findByTestId("post-rules-review");
    expect(within(block).getByText("2 rules before asking")).toBeTruthy();
    expect(within(block).getByText("Meet every must-have in the job post")).toBeTruthy();
    expect(within(block).getByText("Seeker confirmed they meet this.")).toBeTruthy();
    expect(within(block).getByText("Tell me in one line why this role")).toBeTruthy();
    expect(within(block).getByText("Answer: “I have shipped two payments platforms.”")).toBeTruthy();
  });

  it("offers the rule-named decline choices and sends declineRuleIndex", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "declined", declineReason: "role_not_a_fit" });
      return ok({ review: { ready: true, rules: rulesPayload } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    const choices = await screen.findByTestId("post-rules-decline");
    expect(within(choices).getByRole("button", { name: "Didn't follow: Meet every must-have in the job post" })).toBeTruthy();
    expect(within(choices).getByRole("button", { name: "Didn't follow: Tell me in one line why this role" })).toBeTruthy();
    expect(within(choices).getByRole("button", { name: "Not a fit for this role" })).toBeTruthy();
    fireEvent.click(within(choices).getByRole("button", { name: "Didn't follow: Tell me in one line why this role" }));
    expect(await screen.findByText("Passed privately.")).toBeTruthy();
    // REFER-email-review-rules-decline-status (D-9980): the server closes a rules request with status "declined";
    // the page states the truthful closed outcome and never the failure headline or an open-request sentence.
    expect(screen.getByText(CLOSED_SENTENCE)).toBeTruthy();
    expect(screen.queryByText("This referral request remains open to other verified colleagues.")).toBeNull();
    expect(screen.queryByText("We could not record your decision")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    const decision = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/decision"));
    expect(String(decision?.[1]?.body)).toBe(JSON.stringify({ decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: 1 }));
  });

  it("sends declineRuleIndex null for Not a fit for this role", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "declined", declineReason: "role_not_a_fit" });
      return ok({ review: { ready: true, rules: rulesPayload } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    const choices = await screen.findByTestId("post-rules-decline");
    fireEvent.click(within(choices).getByRole("button", { name: "Not a fit for this role" }));
    expect(await screen.findByText("Passed privately.")).toBeTruthy();
    expect(screen.getByText(CLOSED_SENTENCE)).toBeTruthy();
    expect(screen.queryByText("This referral request remains open to other verified colleagues.")).toBeNull();
    expect(screen.queryByText("We could not record your decision")).toBeNull();
    const decision = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/decision"));
    expect(String(decision?.[1]?.body)).toBe(JSON.stringify({ decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: null }));
  });

  it("a general decline on a rules request also shows the closed outcome", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "declined", declineReason: "role_not_a_fit" });
      return ok({ review: { ready: true, rules: rulesPayload } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    fireEvent.click(await screen.findByRole("button", { name: "Decline - role not a fit" }));
    expect(await screen.findByText("Passed privately.")).toBeTruthy();
    expect(screen.getByText(CLOSED_SENTENCE)).toBeTruthy();
    expect(screen.queryByText("This referral request remains open to other verified colleagues.")).toBeNull();
    expect(screen.queryByText("We could not record your decision")).toBeNull();
    const decision = fetchMock.mock.calls.find(call => String(call[0]).endsWith("/decision"));
    expect(String(decision?.[1]?.body)).toBe(JSON.stringify({ decision: "declined", declineReason: "role_not_a_fit" }));
  });

  it("keeps the open-request sentence for a plain request's passed response", async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (String(url).endsWith("/decision")) return ok({ status: "passed", declineReason: "role_not_a_fit" });
      return ok({ review: { ready: true } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<EmailReviewAction />);
    fireEvent.click(await screen.findByRole("button", { name: "Decline - role not a fit" }));
    expect(await screen.findByText("Passed privately.")).toBeTruthy();
    expect(screen.getByText("This referral request remains open to other verified colleagues.")).toBeTruthy();
    expect(screen.queryByText(CLOSED_SENTENCE)).toBeNull();
  });

  it("renders no rules block and keeps the general decline buttons for a plain request", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true } })));
    render(<EmailReviewAction />);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    expect(screen.queryByTestId("post-rules-review")).toBeNull();
    expect(screen.queryByTestId("post-rules-decline")).toBeNull();
    expect(screen.getByRole("button", { name: "Decline - role not a fit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline - can’t support" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline - not now" })).toBeTruthy();
  });
});
