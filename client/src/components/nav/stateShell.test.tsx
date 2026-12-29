// @vitest-environment jsdom
// SHELL-by-state (owner ruling, 27 Dec 2026): the frame follows sign-in state, and swapping it remounts the page
// body. These cases pin the two things that makes acceptable: one frame per state at both widths, and a draft that
// survives the swap rather than being lost with the DOM.
import React, { useEffect, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readExploreShellDraft, writeExploreShellDraft } from "@/lib/shellDraft";

const { auth } = vi.hoisted(() => ({ auth: { isSignedIn: false } }));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: auth.isSignedIn, getToken: async () => null, openSignIn: () => {} }),
  useUser: () => ({ user: null }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "signed-out" }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => null }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/goal/GoalLanguagePicker", () => ({ GoalLanguagePicker: () => null }));
vi.mock("@/components/goal/GoalLanguageConsent", () => ({ GoalLanguageConsent: () => null }));

import { StateShell } from "./StateShell";

/** Stands in for /explore: the query lives in the tab's draft, exactly as the page does it. */
function DraftingChild() {
  const [query, setQuery] = useState(() => readExploreShellDraft()?.query ?? "");
  useEffect(() => { writeExploreShellDraft({ query }); }, [query]);
  return <input aria-label="Search" value={query} onChange={event => setQuery(event.target.value)} />;
}

beforeEach(() => { auth.isSignedIn = false; sessionStorage.clear(); });
afterEach(() => { cleanup(); sessionStorage.clear(); });

describe("StateShell", () => {
  it("draws the public frame with Pricing and Plans when signed out, at a phone width and a desktop width", () => {
    for (const width of [390, 1280]) {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width") ? width < 641 : width >= 641, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
      const { unmount } = render(<StateShell current="/explore"><p>Body</p></StateShell>);
      const header = document.querySelector("header") as HTMLElement;
      expect(header.querySelector('a[href="/pricing"]')).toBeTruthy();
      expect(header.querySelector('a[href="/plans"]')).toBeTruthy();
      expect(screen.queryByTestId("goal-shell")).toBeNull();
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it("draws the app frame at both widths when signed in", () => {
    auth.isSignedIn = true;
    for (const width of [390, 1280]) {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width") ? width < 641 : width >= 641, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
      const { unmount } = render(<StateShell current="/explore" active="find" pageTitle="Find"><p>Body</p></StateShell>);
      expect(screen.getByTestId("goal-shell")).toBeTruthy();
      unmount();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the very same node, its focus and its selection across the sign-in swap", () => {
    // FRAME-merge: the only test that proves this row. Values can be copied into a remounted input (shellDraft
    // does exactly that); node identity cannot. Focus goes with the node, and so does the browser's scroll.
    const { rerender } = render(<StateShell current="/explore"><DraftingChild /></StateShell>);
    // A caret only exists inside the value: an empty input clamps setSelectionRange to 0, which would make
    // this assertion pass or fail for the wrong reason. Type first, then place the caret inside the text.
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "product designer" } });
    const before = screen.getByLabelText("Search") as HTMLInputElement;
    before.focus();
    before.setSelectionRange(4, 4);
    expect([before.selectionStart, before.selectionEnd]).toEqual([4, 4]);
    expect(document.activeElement).toBe(before);

    auth.isSignedIn = true;
    rerender(<StateShell current="/explore" active="find" pageTitle="Find"><DraftingChild /></StateShell>);

    const after = screen.getByLabelText("Search") as HTMLInputElement;
    expect(after).toBe(before);
    expect(after.isConnected).toBe(true);
    expect(document.activeElement).toBe(after);
    expect([after.selectionStart, after.selectionEnd]).toEqual([4, 4]);
    expect(screen.getByTestId("goal-shell")).toBeTruthy();
  });

  it("keeps the page's main node across the sign-in swap", () => {
    const { rerender } = render(<StateShell current="/explore"><p>Body</p></StateShell>);
    const before = document.getElementById("main-content");
    expect(before).toBeTruthy();
    auth.isSignedIn = true;
    rerender(<StateShell current="/explore" active="find" pageTitle="Find"><p>Body</p></StateShell>);
    expect(document.getElementById("main-content")).toBe(before);
  });

  it("keeps what the person typed across the sign-in swap", () => {
    const { rerender } = render(<StateShell current="/explore"><DraftingChild /></StateShell>);
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "product designer" } });
    expect((screen.getByLabelText("Search") as HTMLInputElement).value).toBe("product designer");

    auth.isSignedIn = true;
    rerender(<StateShell current="/explore" active="find" pageTitle="Find"><DraftingChild /></StateShell>);

    // The frame is now the app frame and the body was remounted - the value is still there because the page keeps
    // its draft in the tab store rather than in the DOM alone.
    expect(screen.getByTestId("goal-shell")).toBeTruthy();
    expect((screen.getByLabelText("Search") as HTMLInputElement).value).toBe("product designer");
  });
});
