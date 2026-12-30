// @vitest-environment jsdom
// MOBILE-sheet-back (D-23500): a modal GoalSheet owns one marked history entry, so the phone's back
// button and back gesture close the sheet instead of leaving the screen. Explicit Close, Escape and
// scrim close consume that entry in place; repeated open/close cycles stay bounded; Back after a close
// follows normal history. docs/MOBILE-PWA-STANDARD.md item 12.
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GoalSheet } from "./GoalSheet";

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>Open more ways</button>
      <GoalSheet open={open} onOpenChange={setOpen} title="More ways to sign in" description="Choose how to continue.">
        <button type="button" onClick={() => setOpen(false)}>Pick passkey</button>
        <p>Sheet body</p>
      </GoalSheet>
    </div>
  );
}

const sheet = () => screen.queryByTestId("goal-sheet");
const titled = () => screen.queryByRole("dialog", { name: "More ways to sign in" });

beforeEach(() => {
  // A previous page and the page the sheet opens on, so Back has real history to leave.
  window.history.replaceState(null, "", "/");
  window.history.pushState(null, "", "/sign-in");
});
afterEach(cleanup);

describe("MOBILE-sheet-back (D-23500): Back closes an open GoalSheet and keeps the page", () => {
  it("adds one history entry when the sheet opens, and Back closes it without leaving /sign-in", async () => {
    render(<Harness />);
    const base = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Open more ways" }));
    expect(await screen.findByRole("dialog", { name: "More ways to sign in" })).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect(window.location.pathname).toBe("/sign-in");

    act(() => { window.history.back(); });
    await waitFor(() => expect(sheet()).toBeNull());
    expect(titled()).toBeNull();
    // The sign-in screen underneath stays: Back closed the sheet, not the page.
    expect(window.location.pathname).toBe("/sign-in");
    expect(screen.getByRole("button", { name: "Open more ways" })).toBeTruthy();
  });

  it("keeps repeated open/close cycles bounded and leaves the next Back on normal history", async () => {
    render(<Harness />);
    const base = window.history.length;
    for (let cycle = 0; cycle < 3; cycle += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Open more ways" }));
      const dialog = await screen.findByRole("dialog", { name: "More ways to sign in" });
      expect(window.history.length).toBe(base + 1);
      fireEvent.click(within(dialog).getByRole("button", { name: "Pick passkey" }));
      await waitFor(() => expect(sheet()).toBeNull());
      // The pushed entry is consumed, never stacked; the next open reuses the slot.
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(window.history.length).toBe(base + 1);
      expect(window.location.pathname).toBe("/sign-in");
    }
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });

  it("reuses an already-marked entry and does not push a second one while the sheet stays open", async () => {
    const { rerender } = render(<GoalSheet open onOpenChange={() => {}} title="More ways to sign in"><p>Sheet body</p></GoalSheet>);
    const base = window.history.length;
    expect(sheet()).toBeTruthy();
    rerender(<GoalSheet open onOpenChange={() => {}} title="More ways to sign in"><p>Sheet body changed</p></GoalSheet>);
    expect(window.history.length).toBe(base);
  });

  it("closes on Escape and consumes its entry so the next Back leaves the page", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const base = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Open more ways" }));
    await screen.findByRole("dialog", { name: "More ways to sign in" });
    expect(window.history.length).toBe(base + 1);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(sheet()).toBeNull());
    await waitFor(() => expect(window.history.length).toBe(base + 1));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    act(() => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });
});
