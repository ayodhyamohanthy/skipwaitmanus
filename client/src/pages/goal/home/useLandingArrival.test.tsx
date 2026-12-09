// @vitest-environment jsdom
// BUG-2386: where a landing leaves the visitor when it replaces the prerendered snapshot. Both landings share
// useLandingArrival; the phone landing had neither behaviour, so /#how-it-goes and /#fair-rules opened on the hero.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import GoalLandingV9 from "../../GoalLandingV9";
import GoalMobileLanding from "./GoalMobileLanding";

type LandingWindow = Window & { __swLandingScrollY?: number; __swLandingFragmentDone?: boolean };
const w = window as LandingWindow;
const LANDINGS = [["phone", GoalMobileLanding], ["desktop", GoalLandingV9]] as const;

/** Every scrollIntoView call: the element, and the root's inline scroll-behavior while it ran. */
let jumps: Array<{ target: Element; scrollBehavior: string }> = [];
let scrollTo: ReturnType<typeof vi.spyOn>;
const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");

beforeEach(() => {
  jumps = [];
  // jsdom has no layout, so it does not implement scrollIntoView.
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    writable: true,
    value(this: Element) { jumps.push({ target: this, scrollBehavior: document.documentElement.style.scrollBehavior }); },
  });
  scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  scrollTo.mockRestore();
  if (original) Object.defineProperty(Element.prototype, "scrollIntoView", original);
  else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  delete w.__swLandingScrollY;
  delete w.__swLandingFragmentDone;
  document.documentElement.style.scrollBehavior = "";
  window.history.replaceState(null, "", "/");
});

describe.each(LANDINGS)("arriving on the %s landing", (_name, Landing) => {
  it("puts back the scroll position the visitor reached on the snapshot", () => {
    w.__swLandingScrollY = 600;
    render(<Landing />);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith(0, 600);
    expect(w.__swLandingScrollY).toBe(0);
    expect(jumps).toHaveLength(0);
  });

  it.each(["how-it-goes", "fair-rules"])("opens on the section the address names: #%s", id => {
    window.history.replaceState(null, "", `/#${id}`);
    document.documentElement.style.scrollBehavior = "smooth";
    const { container } = render(<Landing />);
    const section = container.querySelector(`[id="${id}"]`);
    expect(section).not.toBeNull();
    expect(jumps).toHaveLength(1);
    expect(jumps[0].target).toBe(section);
    // At once, whatever the page's own scroll-behavior; and that setting is back afterwards.
    expect(jumps[0].scrollBehavior).toBe("auto");
    expect(document.documentElement.style.scrollBehavior).toBe("smooth");
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("keeps a visitor who already scrolled the snapshot where they are, whatever the address names", () => {
    window.history.replaceState(null, "", "/#fair-rules");
    w.__swLandingScrollY = 240;
    render(<Landing />);
    expect(scrollTo).toHaveBeenCalledWith(0, 240);
    expect(jumps).toHaveLength(0);
  });

  // The browser's own fragment scroll, when it started before the mount, is left to finish.
  it("leaves a page alone that the browser or the visitor already moved", () => {
    window.history.replaceState(null, "", "/#how-it-goes");
    const scrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
    Object.defineProperty(window, "scrollY", { configurable: true, value: 833 });
    try {
      render(<Landing />);
    } finally {
      if (scrollY) Object.defineProperty(window, "scrollY", scrollY);
      else delete (window as { scrollY?: number }).scrollY;
    }
    expect(jumps).toHaveLength(0);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("stays on the hero for a plain address, an unknown section and a malformed fragment", () => {
    for (const address of ["/", "/#", "/#no-such-section", "/#%E0%A4%A"]) {
      window.history.replaceState(null, "", address);
      delete w.__swLandingFragmentDone;
      render(<Landing />);
      cleanup();
    }
    expect(jumps).toHaveLength(0);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe("arriving once per page load", () => {
  it("a landing that mounts again does not move a visitor who scrolled back to the top", () => {
    window.history.replaceState(null, "", "/#how-it-goes");
    render(<GoalMobileLanding />);
    expect(jumps).toHaveLength(1);
    cleanup();
    // The phone is turned across the breakpoint: Home swaps the phone landing for the desktop one.
    render(<GoalLandingV9 />);
    expect(jumps).toHaveLength(1);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("a landing that mounts again still keeps the position the visitor is at", () => {
    window.history.replaceState(null, "", "/#how-it-goes");
    render(<GoalMobileLanding />);
    cleanup();
    w.__swLandingScrollY = 1320;
    render(<GoalLandingV9 />);
    expect(scrollTo).toHaveBeenCalledWith(0, 1320);
    expect(jumps).toHaveLength(1);
  });
});
