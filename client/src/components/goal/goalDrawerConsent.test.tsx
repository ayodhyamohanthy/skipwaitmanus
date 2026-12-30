// @vitest-environment jsdom
// CONSENT-ask-drawer-click (D-1600000, D-153): on a first desktop visit the cookie notice sits beside the open
// Request-a-referral drawer (CookieConsent keeps a docked drawer non-modal so the card stays answerable). A
// pointerdown, click or focus inside [data-cookie-consent] is not an outside dismiss of the docked drawer; every
// other outside click still closes it as today.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalDrawer } from "./GoalDrawer";

afterEach(cleanup);

function stubMatchMedia(desktop: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: desktop,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));
}

beforeEach(() => stubMatchMedia(true));

function renderDrawerWithNotice() {
  const onOpenChange = vi.fn();
  const onChoose = vi.fn();
  render(
    <div>
      <GoalDrawer open onOpenChange={onOpenChange} title="Request a referral" closeLabel="Close" footer={<p>footer</p>}>
        <p>body</p>
      </GoalDrawer>
      <div data-cookie-consent="true">
        <button type="button" onClick={() => onChoose("essential")}>Essential only</button>
        <button type="button" onClick={() => onChoose("all")}>Accept all</button>
      </div>
    </div>,
  );
  return { onOpenChange, onChoose, noticeButton: screen.getByRole("button", { name: "Essential only" }) };
}

const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe("GoalDrawer and the cookie notice (CONSENT-ask-drawer-click, D-1600000)", () => {
  it("keeps the docked drawer open when a notice button is pressed, clicked or focused", async () => {
    const { onOpenChange, onChoose, noticeButton } = renderDrawerWithNotice();
    await settle();
    fireEvent.pointerDown(noticeButton);
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(noticeButton);
    expect(onChoose).toHaveBeenCalledWith("essential");
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.focusIn(noticeButton);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: /request a referral/i })).toBeTruthy();
  });

  it("still closes the docked drawer on an outside pointerdown away from the notice", async () => {
    const { onOpenChange } = renderDrawerWithNotice();
    await settle();
    fireEvent.pointerDown(document.body);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("carries the [data-cookie-consent] guard in GoalDrawer source", () => {
    const source = readFileSync("client/src/components/goal/GoalDrawer.tsx", "utf8");
    expect(source).toContain("[data-cookie-consent]");
  });
});
