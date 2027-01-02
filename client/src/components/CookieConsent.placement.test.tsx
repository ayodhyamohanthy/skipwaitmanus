// @vitest-environment jsdom
// BUG-2387: where the floating cookie notice sits. It was centred at the bottom of the window whatever the
// page under it looked like, so on the landing it covered the black Search commit at every laptop-sized
// window (100% of it at 1366x768). The notice now measures the page's first step and yields to it:
// centred where that is clear, docked to the side where it is not, and in the page's own flow when no
// fixed place is clear. jsdom has no layout, so every box below comes from a table; the real geometry is
// proved in a browser (design/goal-ui/captures/bug-2387/README.md).
import React from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CookieConsent, { coversOnFirstScreen, nextCookiePlace } from "./CookieConsent";
import { GOAL_NEXT_STEP_HEADING_ID } from "./goal/GoalNextStep";

vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@microsoft/clarity", () => ({ default: { consentV2: vi.fn() } }));
vi.mock("@/lib/clarity", () => ({ isClarityActive: () => false }));

type Box = { top: number; bottom: number; left: number; right: number };
const ZERO: Box = { top: 0, bottom: 0, left: 0, right: 0 };
const rect = (box: Box): DOMRect => ({ ...box, x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top, toJSON: () => box }) as DOMRect;

// The layout under test: the first step's box (in window coordinates) and the notice's box in each place.
const layout: { step: Box; control: Box; notice: { default: Box; aside: Box; lifted?: Box } } = { step: ZERO, control: ZERO, notice: { default: ZERO, aside: ZERO } };

// Measured on the live landing (Dec 9 2026): the search form and the notice at 1366x768, and the same
// page at 1440x900, where the centred notice is clear of the form.
const LANDING_1366 = { step: { left: 68, right: 628, top: 617, bottom: 677 }, notice: { default: { left: 395, right: 971, top: 598, bottom: 744 }, aside: { left: 922, right: 1342, top: 574, bottom: 744 } } };
const LANDING_1440_TALL = { step: { left: 72, right: 632, top: 625, bottom: 685 }, notice: { default: { left: 432, right: 1008, top: 730, bottom: 876 }, aside: { left: 996, right: 1416, top: 706, bottom: 876 } } };
// A narrow, short window: the landing stacks, the search spans the width, and no fixed place is clear.
const LANDING_700_SHORT = { step: { left: 35, right: 595, top: 430, bottom: 490 }, notice: { default: { left: 62, right: 638, top: 430, bottom: 576 }, aside: { left: 256, right: 676, top: 406, bottom: 576 } } };

function setWindow(width: number, height: number, desktop: boolean, scrollY = 0) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  Object.defineProperty(window, "scrollY", { configurable: true, value: scrollY });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: desktop, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
}

const LandingStep = () => (
  <form role="search" data-step="true">
    <input name="q" aria-label="Search companies" />
    <button type="submit" data-g-primary="true">Search</button>
  </form>
);
const ExploreStep = () => (
  <section aria-labelledby={GOAL_NEXT_STEP_HEADING_ID} data-step="true">
    <h2 id={GOAL_NEXT_STEP_HEADING_ID}>Your next step</h2>
    <input aria-label="Search companies" />
    <button type="button" data-g-primary="true">Find your company</button>
  </section>
);
const notice = () => screen.getByRole("dialog", { name: "Cookie choices" });
const place = () => notice().getAttribute("data-cookie-place");
const classes = () => notice().className.split(/\s+/);

beforeEach(() => {
  window.localStorage.clear();
  Object.assign(layout, LANDING_1366, { control: ZERO });
  setWindow(1366, 768, true);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("aria-label") === "Cookie choices") {
      if (this.getAttribute("data-cookie-place") !== "aside") return rect(layout.notice.default);
      // A lifted notice carries its own bottom offset inline.
      return rect(this.style.bottom ? layout.notice.lifted ?? ZERO : layout.notice.aside);
    }
    if (this.dataset.step === "true") return rect(layout.step);
    if (this.dataset.control === "true") return rect(layout.control);
    return rect(ZERO);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.localStorage.clear(); });

describe("coversOnFirstScreen", () => {
  const card = { left: 395, right: 971, top: 598, bottom: 744 };
  it("is true only when the notice's box and the step's box share area on the first screen", () => {
    expect(coversOnFirstScreen(card, { left: 68, right: 628, top: 617, bottom: 677 }, 768)).toBe(true);
    // Beside it, above it and below it: no shared area.
    expect(coversOnFirstScreen(card, { left: 68, right: 395, top: 617, bottom: 677 }, 768)).toBe(false);
    expect(coversOnFirstScreen(card, { left: 68, right: 628, top: 500, bottom: 598 }, 768)).toBe(false);
    expect(coversOnFirstScreen(card, { left: 68, right: 628, top: 744, bottom: 800 }, 768)).toBe(false);
  });
  it("ignores a box that starts below the first screen, and a missing or empty box", () => {
    expect(coversOnFirstScreen({ left: 0, right: 700, top: 400, bottom: 900 }, { left: 0, right: 700, top: 768, bottom: 828 }, 768)).toBe(false);
    expect(coversOnFirstScreen(card, null, 768)).toBe(false);
    expect(coversOnFirstScreen(card, { left: 100, right: 100, top: 600, bottom: 600 }, 768)).toBe(false);
    expect(coversOnFirstScreen({ left: 0, right: 0, top: 0, bottom: 0 }, { left: 68, right: 628, top: 617, bottom: 677 }, 768)).toBe(false);
  });
});

describe("nextCookiePlace", () => {
  it("tries the side on a wide window, then the page; a phone goes straight to the page", () => {
    expect(nextCookiePlace("default", true)).toBe("aside");
    expect(nextCookiePlace("aside", true)).toBe("flow");
    expect(nextCookiePlace("default", false)).toBe("flow");
    expect(nextCookiePlace("flow", true)).toBe("flow");
  });
});

describe("the floating cookie notice yields to the page's first step (BUG-2387)", () => {
  it("stays centred, with its reserved space, when that is clear of the first step", () => {
    Object.assign(layout, LANDING_1440_TALL);
    setWindow(1440, 900, true);
    render(<><LandingStep /><CookieConsent /></>);
    expect(place()).toBe("default");
    expect(classes()).toContain("fixed");
    expect(screen.getByTestId("cookie-consent-spacer")).toBeTruthy();
  });

  it("docks to the side when centred would sit over the search and its commit (1366x768)", () => {
    render(<><LandingStep /><CookieConsent /></>);
    expect(place()).toBe("aside");
    // Still floating and still answerable, only narrower and out of the first step's column.
    expect(classes()).toContain("fixed");
    expect(classes()).toContain("gdesk:left-auto");
    expect(classes()).toContain("gdesk:max-w-[420px]");
    expect(screen.getByTestId("cookie-consent-spacer")).toBeTruthy();
  });

  it("joins the page's flow when no floating place is clear, and reserves no space", () => {
    Object.assign(layout, LANDING_700_SHORT);
    setWindow(700, 600, true);
    render(<><LandingStep /><CookieConsent /></>);
    expect(place()).toBe("flow");
    expect(classes()).toContain("static");
    expect(classes()).not.toContain("fixed");
    expect(screen.queryByTestId("cookie-consent-spacer")).toBeNull();
  });

  it("on a phone the notice stays a pinned bottom sheet instead of joining the page (CONSENT-visible)", () => {
    // Measured live at 390x844 on 23 Dec: yielding put the notice at document y 4291-4323 in a 4,331px page,
    // where no first-time visitor ever saw it. It now stays fixed to the bottom edge, where it can be answered.
    Object.assign(layout, { step: { left: 21, right: 299, top: 426, bottom: 474 }, notice: { default: { left: 0, right: 320, top: 435, bottom: 568 }, aside: ZERO } });
    setWindow(320, 568, false);
    render(<><ExploreStep /><CookieConsent /></>);
    expect(place()).toBe("default");
    expect(classes()).toContain("fixed");
    // The bottom-sheet shape at phone widths: edge to edge, anchored to the bottom edge.
    expect(classes()).toContain("max-gdesk:inset-x-0");
    expect(classes()).toContain("max-gdesk:bottom-0");
    expect(screen.getByTestId("cookie-consent-spacer")).toBeTruthy();
  });

  it("still answers on a phone: both choices dismiss it and store the choice", () => {
    Object.assign(layout, { step: { left: 0, right: 390, top: 300, bottom: 380 }, notice: { default: { left: 0, right: 390, top: 740, bottom: 844 }, aside: ZERO } });
    setWindow(390, 844, false);
    render(<><LandingStep /><CookieConsent /></>);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("essential");
  });

  it("protects the whole \"Your next step\" box, not only the commit", () => {
    // The commit itself would be clear; the box it belongs to (search, location, commit) is not.
    Object.assign(layout, { step: { left: 293, right: 925, top: 189, bottom: 640 }, notice: { default: { left: 352, right: 928, top: 630, bottom: 776 }, aside: { left: 946, right: 1256, top: 606, bottom: 776 } } });
    setWindow(1280, 800, true);
    render(<><ExploreStep /><CookieConsent /></>);
    expect(place()).toBe("aside");
  });

  // 1280x800 on the landing: docked aside, the notice would sit on the top of "Pause motion" in the hero's footer.
  const LANDING_1280 = {
    step: { left: 64, right: 624, top: 607, bottom: 667 },
    control: { left: 1084, right: 1216, top: 762, bottom: 806 },
    notice: { default: { left: 352, right: 928, top: 630, bottom: 776 }, aside: { left: 836, right: 1256, top: 606, bottom: 776 }, lifted: { left: 836, right: 1256, top: 584, bottom: 754 } },
  };
  const HeroWithMotionControl = () => (
    <section>
      <LandingStep />
      <button type="button" aria-pressed="false" data-control="true">Pause motion</button>
    </section>
  );

  it("keeps clear of every control in the first step's section: docked aside it lifts just above the hero's motion control", () => {
    Object.assign(layout, LANDING_1280);
    setWindow(1280, 800, true);
    render(<><HeroWithMotionControl /><CookieConsent /></>);
    expect(place()).toBe("aside");
    // 776 - 762 = 14px of overlap, plus 8px of clear space, on top of the docked notice's own bottom offset.
    expect(notice().style.bottom).toContain("22px");
    expect(notice().style.bottom).toContain("max(1.5rem, env(safe-area-inset-bottom))");
    expect(screen.getByTestId("cookie-consent-spacer")).toBeTruthy();
  });

  it("joins the page when lifting is not enough, and never lifts a second time", () => {
    // Lifted, it would now sit on the search form itself.
    Object.assign(layout, { ...LANDING_1280, notice: { ...LANDING_1280.notice, lifted: { left: 500, right: 920, top: 500, bottom: 670 } } });
    setWindow(1280, 800, true);
    render(<><HeroWithMotionControl /><CookieConsent /></>);
    expect(place()).toBe("flow");
    expect(notice().style.bottom).toBe("");
  });

  it("never lifts off the first step itself: above the step is the page's own heading", () => {
    // Narrow and short: docked aside it still sits on the search form, whose top is below the notice's top.
    Object.assign(layout, LANDING_700_SHORT, { control: ZERO });
    setWindow(700, 600, true);
    render(<><HeroWithMotionControl /><CookieConsent /></>);
    expect(place()).toBe("flow");
    expect(notice().style.bottom).toBe("");
  });

  it("does not lift onto a control that starts above the notice; it moves on instead", () => {
    // The control begins above the docked notice's top edge, so lifting cannot clear it.
    Object.assign(layout, { ...LANDING_1280, control: { left: 1084, right: 1216, top: 590, bottom: 640 } });
    setWindow(1280, 800, true);
    render(<><HeroWithMotionControl /><CookieConsent /></>);
    expect(place()).toBe("flow");
  });

  it("minds only the controls in the first step's own section", () => {
    Object.assign(layout, LANDING_1280);
    setWindow(1280, 800, true);
    render(
      <>
        <section><LandingStep /></section>
        <button type="button" data-control="true">Elsewhere on the page</button>
        <CookieConsent />
      </>,
    );
    expect(place()).toBe("aside");
    expect(notice().style.bottom).toBe("");
  });

  it("measures the step as the page stands at its top, even when the page was restored scrolled", () => {
    // Scrolled 500px down, the form's window box is far above the notice; at the top it would be under it.
    Object.assign(layout, { ...LANDING_1366, step: { left: 68, right: 628, top: 117, bottom: 177 } });
    setWindow(1366, 768, true, 500);
    render(<><LandingStep /><CookieConsent /></>);
    expect(place()).toBe("aside");
  });

  it("leaves a page with no first step, or one below the first screen, alone", () => {
    const { unmount } = render(<CookieConsent />);
    expect(place()).toBe("default");
    unmount();
    Object.assign(layout, { ...LANDING_1366, step: { left: 68, right: 628, top: 900, bottom: 960 } });
    render(<><LandingStep /><CookieConsent /></>);
    expect(place()).toBe("default");
  });

  it("re-measures when the first step mounts after the notice, with no resize (CONSENT-jobs-dock)", async () => {
    // 1280x800 on a cold /jobs: the notice measures before the lazy job detail dock exists, and the results
    // list growing the page does not change the body's height. The dock's commit mounts afterwards.
    Object.assign(layout, {
      step: { left: 293, right: 925, top: 189, bottom: 640 },
      notice: { default: { left: 352, right: 928, top: 630, bottom: 776 }, aside: { left: 946, right: 1256, top: 606, bottom: 776 } },
    });
    setWindow(1280, 800, true);
    function LateStep() {
      const [shown, setShown] = React.useState(false);
      return (
        <>
          {shown ? <ExploreStep /> : null}
          <CookieConsent />
          <button type="button" onClick={() => setShown(true)}>Load results</button>
        </>
      );
    }
    render(<LateStep />);
    // Let the mount-time checks settle (fonts.ready included) before the step appears.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(place()).toBe("default");
    fireEvent.click(screen.getByRole("button", { name: "Load results" }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    expect(place()).toBe("aside");
    expect(classes()).toContain("gdesk:left-auto");
    expect(screen.getByTestId("cookie-consent-spacer")).toBeTruthy();
  });

  it("measures again when the window is resized, dropping any lift", () => {
    Object.assign(layout, LANDING_1280);
    setWindow(1280, 800, true);
    const first = render(<><HeroWithMotionControl /><CookieConsent /></>);
    expect(notice().style.bottom).not.toBe("");
    Object.assign(layout, LANDING_1440_TALL, { control: ZERO });
    setWindow(1440, 900, true);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(place()).toBe("default");
    expect(notice().style.bottom).toBe("");
    first.unmount();
    Object.assign(layout, LANDING_1366, { control: ZERO });
    setWindow(1366, 768, true);
    render(<><LandingStep /><CookieConsent /></>);
    expect(place()).toBe("aside");
    Object.assign(layout, LANDING_1440_TALL);
    setWindow(1440, 900, true);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(place()).toBe("default");
    Object.assign(layout, LANDING_700_SHORT);
    setWindow(700, 600, true);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(place()).toBe("flow");
    expect(screen.queryByTestId("cookie-consent-spacer")).toBeNull();
  });

  it.each([["aside", LANDING_1366, 1366, 768], ["flow", LANDING_700_SHORT, 700, 600]] as const)("keeps the same words and both choices when %s, and stores the choice", (where, boxes, width, height) => {
    Object.assign(layout, LANDING_1440_TALL);
    setWindow(1440, 900, true);
    const centred = render(<><LandingStep /><CookieConsent /></>);
    const words = notice().querySelector("p")?.textContent;
    centred.unmount();
    Object.assign(layout, boxes);
    setWindow(width, height, true);
    render(<><LandingStep /><CookieConsent /></>);
    expect(place()).toBe(where);
    expect(words).toBeTruthy();
    expect(notice().querySelector("p")?.textContent).toBe(words);
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy");
    expect(screen.getByRole("button", { name: "Essential only" }).className).toBe(screen.getByRole("button", { name: "Accept all" }).className);
    fireEvent.click(screen.getByRole("button", { name: "Essential only" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("essential");
    expect(screen.queryByRole("dialog", { name: "Cookie choices" })).toBeNull();
    expect(screen.queryByTestId("cookie-consent-spacer")).toBeNull();
  });
});

// CONSENT-first-step-band (D-10002): the pinned phone card publishes --sw-consent-height and the landing's
// first-screen height budget pays it, so the search form clears the card at 320x640, 360x640, 375x667 and 390x844.
describe("the landing hero's first-screen height budget pays the consent band", () => {
  const css = readFileSync(path.join(__dirname, "..", "index.css"), "utf8");
  it("subtracts --sw-consent-height in both phone globe-stage calc() rules", () => {
    expect(css).toContain("calc(100svh - 520px - var(--sw-consent-height, 0px))");
    // LANDING-explain-above-field (2 Jan 2027): the phone budget rose from 416px to 540px for the lead line above
    // the field; the band is still paid out of it, which is what this pins.
    expect(css).toContain("calc(100svh - 540px - var(--sw-consent-height, 0px))");
  });
  it("lowers the small-phone floor only while the band is set, leaving a stored choice's layout as it was", () => {
    expect(css).toContain("max(110px, calc(190px - var(--sw-consent-height, 0px)), calc(100svh - 540px - var(--sw-consent-height, 0px)))");
  });
});
