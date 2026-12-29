// @vitest-environment jsdom
// REFER-email-review-no-show (D-1344, D-1141 (5)): the private review email link's accept page
// shows the policy's own no-show consequence before Accept & connect while the ladder is live,
// and its official-process checkbox line meets the 44px phone target the other accept lines meet.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoShowBanContext } from "@/lib/noShowBan";
import { NO_SHOW_CONSEQUENCE_REFERRER } from "@shared/noShowPolicy";
import EmailReviewAction from "../../EmailReviewAction";

const { authState, go, routeToken } = vi.hoisted(() => ({
  authState: { isSignedIn: true, isLoaded: true },
  go: vi.fn(),
  routeToken: { value: "tok-1" },
}));

const getToken = vi.fn().mockResolvedValue("test-token");
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: authState.isSignedIn, isLoaded: authState.isLoaded, getToken }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useLocation: () => [`/email-review/${routeToken.value}`, go],
  useRoute: () => [true, { linkToken: routeToken.value }],
}));

const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });

beforeEach(() => {
  routeToken.value = "tok-1";
  vi.stubGlobal("fetch", vi.fn(async () => ok({ review: { ready: true } })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  getToken.mockClear();
  go.mockClear();
  authState.isSignedIn = true;
  authState.isLoaded = true;
});

const renderReview = (noShowBan: boolean) =>
  render(
    <NoShowBanContext.Provider value={noShowBan}>
      <EmailReviewAction />
    </NoShowBanContext.Provider>,
  );

describe("Goal /email-review no-show consequence (D-1141 (5), D-1344)", () => {
  it("shows the policy's own consequence before Accept & connect while the ladder is live", async () => {
    renderReview(true);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    const line = screen.getByTestId("no-show-consequence-referrer");
    expect(line.textContent).toBe(NO_SHOW_CONSEQUENCE_REFERRER);
    const accept = screen.getByRole("button", { name: "Accept & connect" });
    expect(line.compareDocumentPosition(accept) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("renders nothing when the server says the ladder is off", async () => {
    renderReview(false);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    expect(screen.queryByTestId("no-show-consequence-referrer")).toBeNull();
  });

  it("gives the official-process checkbox label the 44px phone box", async () => {
    renderReview(true);
    expect(await screen.findByText("PRIVATE REVIEW")).toBeTruthy();
    const label = screen.getByRole("checkbox").closest("label");
    expect(label?.className).toContain("max-gdesk:min-h-11");
  });
});
