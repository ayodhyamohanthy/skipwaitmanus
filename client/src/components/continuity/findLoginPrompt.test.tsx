// @vitest-environment jsdom
// D-057-referrer-continuity.find, moved (owner, 1 Jan 2027): the personal-login offer is a sheet on the referrer's own
// landing surface, mounted once at the router root.
//
// This file is the new contract, and it is deliberately as strict as the assertions it replaces:
//   - exactly one prompt, and only on /referrer-home (never on Find/discovery, the shell or the Ask composer);
//   - nothing rendered before auth has loaded, or for a signed-out visitor;
//   - the page underneath stays usable and unmoved while the offer's chunk loads (fixed positioning, no page-flow slot);
//   - a chunk that cannot load costs the offer, not the page.
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let FindLoginPrompt: typeof import("./FindLoginPrompt").FindLoginPrompt;
const state = vi.hoisted(() => ({ path: "/referrer-home", isLoaded: true, signedIn: true, captureError: vi.fn(), loaded: false }));

vi.mock("@/lib/sentry", () => ({ captureClientError: state.captureError }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: state.isLoaded, isSignedIn: state.signedIn, userId: state.signedIn ? "12" : null, getToken: async () => "tok" }),
}));
vi.mock("wouter", () => ({ useLocation: () => [state.path, () => undefined] }));

const page = () => <main id="main-content"><p>Your record</p></main>;

beforeEach(async () => {
  vi.resetModules();
  state.path = "/referrer-home";
  state.isLoaded = true;
  state.signedIn = true;
  state.loaded = false;
  state.captureError.mockClear();
  vi.doMock("@/components/continuity/ReferrerFindNudge", () => {
    state.loaded = true;
    return { ReferrerFindNudge: () => <div data-testid="find-nudge" /> };
  });
  ({ FindLoginPrompt } = await import("./FindLoginPrompt"));
});
afterEach(() => {
  cleanup();
  vi.doUnmock("@/components/continuity/ReferrerFindNudge");
  vi.restoreAllMocks();
});

describe("FindLoginPrompt (D-057-referrer-continuity.find, moved)", () => {
  it("mounts exactly once on the referrer landing surface, as a non-modal sheet over an unmoved page", async () => {
    const { container } = render(<><FindLoginPrompt />{page()}</>);
    expect(await screen.findByTestId("find-nudge")).toBeTruthy();
    expect(screen.queryAllByTestId("find-login-prompt")).toHaveLength(1);
    // The offer must not sit in the page flow: a slot above the content is what moved the list and broke the scroll.
    const region = screen.getByTestId("find-login-prompt");
    expect(container.querySelector("#main-content")?.contains(region)).toBe(false);
    expect(region.className).toContain("fixed");
    // Non-modal: no scrim, so the page underneath stays usable.
    expect(container.querySelector("[data-scrim], [aria-modal=\"true\"]")).toBeNull();
    expect(screen.getByText("Your record")).toBeTruthy();
  });

  it.each(["/", "/explore", "/explore/acme", "/companies/acme.com", "/jobs", "/wall", "/ask", "/requests", "/queue"])(
    "never mounts on %s", async path => {
      state.path = path;
      render(<><FindLoginPrompt />{page()}</>);
      await act(() => vi.dynamicImportSettled());
      expect(screen.queryAllByTestId("find-login-prompt")).toHaveLength(0);
      // Stronger than "renders nothing": on another surface it must not even load the offer's chunk.
      expect(state.loaded).toBe(false);
    });

  it("renders nothing before auth has loaded, and nothing for a signed-out visitor", async () => {
    state.isLoaded = false;
    const { rerender } = render(<><FindLoginPrompt />{page()}</>);
    await act(() => vi.dynamicImportSettled());
    expect(screen.queryByTestId("find-login-prompt")).toBeNull();
    state.isLoaded = true;
    state.signedIn = false;
    rerender(<><FindLoginPrompt />{page()}</>);
    await act(() => vi.dynamicImportSettled());
    expect(screen.queryByTestId("find-login-prompt")).toBeNull();
    expect(state.loaded).toBe(false);
    expect(screen.getByText("Your record")).toBeTruthy();
  });

  it("keeps the page intact and usable when the offer's chunk fails to load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("Nudge module unavailable");
    vi.doMock("@/components/continuity/ReferrerFindNudge", () => ({ get ReferrerFindNudge() { throw failure; } }));
    render(<><FindLoginPrompt />{page()}</>);
    await act(() => vi.dynamicImportSettled());
    expect(state.captureError).toHaveBeenCalledWith(failure, expect.objectContaining({ boundary: "referrer-find-nudge" }));
    expect(screen.queryByTestId("find-nudge")).toBeNull();
    expect(screen.getByText("Your record")).toBeTruthy();
  });
});
