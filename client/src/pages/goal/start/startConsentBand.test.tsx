// @vitest-environment jsdom
// START-consent-band: the /start page's one black Continue commit sits in the bottom footer, which
// never read the published consent band (--sw-consent-height), so the pinned first-visit cookie
// card covered it at 390x844, 375x667, 360x640 and 320x568. The footer's phone bottom padding pays
// the band and the commit carries the band's scroll margin, as /explore and /pricing pin theirs.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoalStart from "./GoalStart";

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("wouter", () => ({ useLocation: () => ["/start", go] }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: false, getToken: async () => null }) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <span>Account</span> }));

beforeEach(() => {
  window.history.replaceState({}, "", "/start");
  localStorage.clear();
  sessionStorage.clear();
  go.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the /start footer commit clears the consent band on phones", () => {
  it("pays the published band in the footer's phone bottom padding and the commit's scroll margin", () => {
    render(<GoalStart />);
    const commit = screen.getByRole("button", { name: "Continue" });
    const footer = commit.closest("footer");
    expect(footer).toBeTruthy();
    expect(footer?.className).toContain("max-gdesk:pb-[calc(max(0.75rem,env(safe-area-inset-bottom))+var(--sw-consent-height,0px))]");
    expect(commit.className).toContain("max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
  });

  it("keeps the desktop layout unchanged (base footer padding, full-width commit)", () => {
    render(<GoalStart />);
    const commit = screen.getByRole("button", { name: "Continue" });
    const footer = commit.closest("footer");
    expect(footer?.className).toContain("pb-[max(0.75rem,env(safe-area-inset-bottom))]");
    expect(commit.className).toContain("w-full");
  });
});
