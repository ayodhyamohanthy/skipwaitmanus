// @vitest-environment jsdom
// BUG-2386: an address that names a section (/#how-it-goes, /#fair-rules) has to open on that section.
// Measured on live, Dec 9 2026: the prerendered page holds the landing twice, the desktop copy first and the
// phone copy second, and both carry these ids. A browser goes to the first element with the id; below 641px
// that copy is not displayed, so there is nothing to go to, and once the app has replaced the prerendered page
// nothing reads the address again. With the app's scripts blocked, a 390px page stayed at its top for both
// sections and went to each one as soon as the hidden copy's ids were taken away. So the first mount of a fresh,
// unscrolled arrival reads the address itself; in every other case the visitor's recorded place is kept.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import GoalLandingV9 from "../../GoalLandingV9";
import GoalMobileLanding from "./GoalMobileLanding";
import { landingArrival } from "./useKeepLandingPosition";

type LandingWindow = { __swLandingScrollY?: number };
const LANDINGS = [
  { name: "the phone landing", Landing: GoalMobileLanding },
  { name: "the desktop landing", Landing: GoalLandingV9 },
] as const;

function watchScrolling() {
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  // jsdom has no layout and no scrollIntoView.
  const scrollIntoView = vi.fn();
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: scrollIntoView });
  return { scrollTo, scrollIntoView };
}

/** The visitor had already scrolled to `y` on the prerendered page when the app's code started, and is still there. */
function scrolledBeforeTheAppStarted(y: number) {
  landingArrival.startY = y;
  (window as LandingWindow).__swLandingScrollY = y;
}

/** How this page load began, as the browser reports it. */
function arrivedBy(type: string) {
  Object.defineProperty(window.performance, "getEntriesByType", { configurable: true, writable: true, value: (kind: string) => (kind === "navigation" ? [{ type }] : []) });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  delete (window.performance as { getEntriesByType?: unknown }).getEntriesByType;
  delete (window as LandingWindow).__swLandingScrollY;
  landingArrival.startY = 0;
  landingArrival.opened = false;
  window.history.replaceState(null, "", "/");
});

describe.each(LANDINGS)("$name keeps the visitor's place across mount (BUG-2386)", ({ Landing }) => {
  it("goes back, at once, to the position the visitor reached on the prerendered page", () => {
    scrolledBeforeTheAppStarted(1056);
    const { scrollTo, scrollIntoView } = watchScrolling();
    render(<Landing />);
    // At once, not as a glide: the visitor was already there.
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 1056, left: 0, behavior: "instant" });
    expect((window as LandingWindow).__swLandingScrollY).toBe(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it.each(["how-it-goes", "fair-rules"])("opens on #%s on a fresh arrival that nothing has moved", id => {
    window.history.replaceState(null, "", `/#${id}`);
    const { scrollTo, scrollIntoView } = watchScrolling();
    const { container } = render(<Landing />);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ behavior: "instant", block: "start" });
    expect(scrollIntoView.mock.contexts[0]).toBe(container.querySelector(`#${id}`));
  });

  it("leaves the browser's own glide to the section alone when it is already under way", () => {
    // The page was at its top when the app's code started, so the position recorded since is the browser on its
    // way to this section. Measured in Chromium: a scroll call now would not replace that glide, it would shift
    // where it ends (126px past the section in one run), and scrolling back to the recorded position would
    // leave the page between the top and the section.
    window.history.replaceState(null, "", "/#fair-rules");
    (window as LandingWindow).__swLandingScrollY = 240;
    const { scrollTo, scrollIntoView } = watchScrolling();
    render(<Landing />);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect((window as LandingWindow).__swLandingScrollY).toBe(0);
  });

  it.each([240, 1500])("keeps the visitor's own scroll (to %d) made before the app started, even with a section in the address", y => {
    // The scroll call is also what stops the browser's late glide from pulling them to the section.
    window.history.replaceState(null, "", "/#fair-rules");
    scrolledBeforeTheAppStarted(y);
    const { scrollTo, scrollIntoView } = watchScrolling();
    render(<Landing />);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: y, left: 0, behavior: "instant" });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("reads the address once per page load: a later mount does not pull the page back to the section", () => {
    // The landing mounts again when a phone is turned past 641px or sign-in state settles; by then the visitor
    // may have scrolled back to the top with the section still named in the address.
    window.history.replaceState(null, "", "/#how-it-goes");
    const { scrollIntoView } = watchScrolling();
    const first = render(<Landing />);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    first.unmount();
    render(<Landing />);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("a mount that only kept the visitor's place still uses up the one reading of the address", () => {
    window.history.replaceState(null, "", "/#how-it-goes");
    scrolledBeforeTheAppStarted(300);
    const { scrollIntoView } = watchScrolling();
    const first = render(<Landing />);
    first.unmount();
    render(<Landing />);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it.each(["reload", "back_forward"])("leaves a %s to the browser, which puts the visitor back where they were", type => {
    window.history.replaceState(null, "", "/#how-it-goes");
    arrivedBy(type);
    const { scrollTo, scrollIntoView } = watchScrolling();
    render(<Landing />);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("keeps the place the browser restored on a reload, section in the address or not", () => {
    window.history.replaceState(null, "", "/#how-it-goes");
    arrivedBy("reload");
    (window as LandingWindow).__swLandingScrollY = 300;
    const { scrollTo, scrollIntoView } = watchScrolling();
    render(<Landing />);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 300, left: 0, behavior: "instant" });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it.each(["navigate", "prerender"])("opens on the section for a fresh arrival (%s)", type => {
    window.history.replaceState(null, "", "/#how-it-goes");
    arrivedBy(type);
    const { scrollIntoView } = watchScrolling();
    render(<Landing />);
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ behavior: "instant", block: "start" });
  });

  it.each(["", "#", "#no-such-section", "#%E0%A4%A", "#code=123456&email=a%40b.example"])("leaves the page alone for the address ending %j", ending => {
    window.history.replaceState(null, "", `/${ending}`);
    const { scrollTo, scrollIntoView } = watchScrolling();
    expect(() => render(<Landing />)).not.toThrow();
    expect(scrollTo).not.toHaveBeenCalled();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
