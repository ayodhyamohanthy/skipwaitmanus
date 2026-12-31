// @vitest-environment jsdom
// REFER-email-review-decision-deadline (D-2100000000): the private review page shows the
// viewer's own 48-hour deadline when the payload carries decisionDueAt, and nothing otherwise.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EmailReviewAction from "../../EmailReviewAction";

const { authState, routeToken } = vi.hoisted(() => ({
  authState: { isSignedIn: true, isLoaded: true },
  routeToken: { value: "tok-1" },
}));
const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: authState.isSignedIn, isLoaded: authState.isLoaded, getToken }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => [`/email-review/${routeToken.value}`, vi.fn()],
  useRoute: () => [true, { linkToken: routeToken.value }],
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });

beforeEach(() => { routeToken.value = "tok-1"; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); getToken.mockClear(); });

async function renderReview(review: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true, ...review } })));
  render(<EmailReviewAction />);
  expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
}

describe("Goal /email-review decision deadline (D-2100000000)", () => {
  it("shows the queue's deadline line when decisionDueAt is 30 hours ahead", async () => {
    await renderReview({ decisionDueAt: new Date(Date.now() + 30 * 3_600_000).toISOString() });
    expect(screen.getByText("Decide within 30 hours")).toBeTruthy();
  });

  it("renders nothing when decisionDueAt is absent, null or invalid", async () => {
    for (const review of [{}, { decisionDueAt: null }, { decisionDueAt: "not-a-timestamp" }, { decisionDueAt: "" }]) {
      cleanup();
      await renderReview(review);
      expect(screen.queryByText(/Decide within|Decision due/)).toBeNull();
    }
  });
});
