// @vitest-environment jsdom
// MOBILE-landing-choice (D-414), prepared by XP-landing-mobile (D-430): phone entry,
// /how-it-works proof content and the existing slim cookie bar; activation stays separate.
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { assertGoalPage } from "@/test/goalPageContract";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GLOBAL_LANDING, GOAL_LANDING_FIGURES_HREF, GOAL_LANDING_H1, HOW_IT_WORKS, MOBILE_LANDING_V2 } from "@shared/landingContent";
import { PUBLIC_ROUTES } from "@shared/publicRoutes";
import { CLAIM_OFFER_HREF, EARLY_BIRD_OFFER_ENABLED } from "@shared/earlyBirdOffer";
import { landingSnapshot } from "../../../scripts/prerender-public-pages";

const auth = vi.hoisted(() => ({ isLoaded: true, isSignedIn: false }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("./goal/home/HomeSignedIn", () => ({ default: () => <p>Goal account router</p> }));
import { HomeView } from "./Home";
import GoalMobileLanding from "./goal/home/GoalMobileLanding";
import GoalHowItWorks from "./goal/how-it-works/GoalHowItWorks";
import CookieConsent from "@/components/CookieConsent";

function setPhone(matches: boolean) {
  const media = Object.assign(new EventTarget(), { matches, media: "(max-width: 640.98px)" });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => query.includes("max-width") ? media : { matches: false, addEventListener() {}, removeEventListener() {} },
  });
  return (phone: boolean) => act(() => { media.matches = phone; media.dispatchEvent(new Event("change")); });
}

beforeEach(() => { Object.assign(auth, { isLoaded: true, isSignedIn: false }); window.localStorage.removeItem("skipwait:cookie-consent"); });
afterEach(() => { cleanup(); setPhone(false); });

describe("MOBILE_LANDING_V2 switch", () => {
  it("is on after the agent phone journeys (D-435 (4)); /how-it-works is listed with it", () => {
    expect(MOBILE_LANDING_V2).toBe(true);
    expect(PUBLIC_ROUTES.some(r => r.route === "/how-it-works")).toBe(true);
  });

  it("released default: a signed-out phone gets the one-screen landing, desktop the current one", () => {
    setPhone(true);
    const view = render(<HomeView mobileLandingEnabled={MOBILE_LANDING_V2} />);
    expect(screen.getByTestId("goal-mobile-landing")).toBeTruthy();
    view.unmount();
    setPhone(false);
    render(<HomeView mobileLandingEnabled={MOBILE_LANDING_V2} />);
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
    expect(screen.getByText(GLOBAL_LANDING.eyebrow)).toBeTruthy();
  });

  it("released default: the cold snapshot carries the phone entry", () => {
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    expect(doc.querySelector('[data-skipwait-snapshot="landing"] [data-testid="cookie-consent-bar"]')).toBeTruthy();
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
  });

  it("off: a phone visitor still gets the current landing", () => {
    setPhone(true);
    render(<HomeView mobileLandingEnabled={false} />);
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
    expect(screen.getByText(GLOBAL_LANDING.eyebrow)).toBeTruthy();
    expect(screen.queryByTestId("cookie-consent-bar")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Cookie choices" })).toBeTruthy();
    expect(screen.queryByTestId("goal-claim-offer-button")).toBeNull();
  });

  it("on: a phone visitor gets the one-screen landing; desktop keeps the current one", () => {
    setPhone(true);
    const view = render(<HomeView mobileLandingEnabled />);
    expect(screen.getByTestId("goal-mobile-landing")).toBeTruthy();
    view.unmount();
    setPhone(false);
    render(<HomeView mobileLandingEnabled />);
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
    expect(screen.getByText(GLOBAL_LANDING.eyebrow)).toBeTruthy();
  });

  it("on: signed-in people never see a landing (rule 2)", () => {
    setPhone(true);
    auth.isSignedIn = true;
    render(<HomeView mobileLandingEnabled />);
    expect(screen.getByText("Goal account router")).toBeTruthy();
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
  });

  it.each([true, false])("keeps the same focused input and selection across desktop → phone → desktop (switch %s)", enabled => {
    const resize = setPhone(false);
    const memory = memoryLocation({ path: "/", record: true });
    render(<Router hook={memory.hook}><HomeView mobileLandingEnabled={enabled} /></Router>);
    const input = screen.getByPlaceholderText<HTMLInputElement>("Search companies");
    fireEvent.change(input, { target: { value: "Stripe product engineer" } });
    input.focus();
    input.setSelectionRange(7, 14);
    for (const phone of [true, false]) {
      resize(phone);
      expect(screen.getByPlaceholderText("Search companies")).toBe(input);
      expect(input.value).toBe("Stripe product engineer");
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([7, 14]);
      expect(Boolean(screen.queryByTestId("goal-mobile-landing"))).toBe(enabled && phone);
    }
    fireEvent.click(screen.getByRole("button", { name: GLOBAL_LANDING.seekerSubmit }));
    expect(memory.history?.at(-1)).toBe("/explore?q=Stripe%20product%20engineer");
  });
});

describe("the phone landing", () => {
  it("carries the concept hero with one h1 and one black commit", () => {
    const { container } = render(<GoalMobileLanding />);
    const h1s = container.querySelectorAll("h1");
    expect(h1s).toHaveLength(1);
    expect((h1s[0].textContent ?? "").replace(/\s+/g, " ").trim()).toBe(GOAL_LANDING_H1);
    const primaries = container.querySelectorAll('[data-g-primary="true"]');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.textContent).toBe(GLOBAL_LANDING.seekerSubmit);
    expect(container.textContent).toContain(GLOBAL_LANDING.eyebrow);
    expect(container.textContent).toContain(GLOBAL_LANDING.support);
    expect(container.textContent).toContain(GLOBAL_LANDING.fairH3);
    expect(screen.getByPlaceholderText("Search companies")).toBeTruthy();
  });

  it("sends a search to /explore with the typed company, title or job link", () => {
    const memory = memoryLocation({ path: "/", record: true });
    render(<Router hook={memory.hook}><GoalMobileLanding /></Router>);
    fireEvent.change(screen.getByPlaceholderText("Search companies"), { target: { value: "  Wipro data analyst " } });
    fireEvent.click(screen.getByRole("button", { name: GLOBAL_LANDING.seekerSubmit }));
    expect(memory.history?.at(-1)).toBe("/explore?q=Wipro%20data%20analyst");
  });

  it("keeps a search typed into the cold-rendered phone form, including focus and submission", () => {
    const boot = window as { __swLandingQuery?: string; __swLandingFocus?: boolean };
    boot.__swLandingQuery = "Stripe analyst";
    boot.__swLandingFocus = true;
    try {
      const memory = memoryLocation({ path: "/", record: true });
      render(<Router hook={memory.hook}><GoalMobileLanding /></Router>);
      const input = screen.getByRole("searchbox", { name: "Search by company, job title or job link" });
      expect((input as HTMLInputElement).value).toBe("Stripe analyst");
      expect(document.activeElement).toBe(input);
      fireEvent.click(screen.getByRole("button", { name: GLOBAL_LANDING.seekerSubmit }));
      expect(memory.history?.at(-1)).toBe("/explore?q=Stripe%20analyst");
    } finally {
      delete boot.__swLandingQuery;
      delete boot.__swLandingFocus;
    }
  });

  it.each([true, false])("cold renders one responsive entry with a native search form and the referrer path (switch %s)", enabled => {
    const doc = new DOMParser().parseFromString(landingSnapshot([], enabled), "text/html");
    const landing = doc.querySelector('[data-skipwait-snapshot="landing"]');
    expect(landing?.querySelector("h1")?.textContent).toContain(GLOBAL_LANDING.h1Lines[0]);
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    expect(doc.querySelectorAll("form")).toHaveLength(1);
    const form = landing?.querySelector('form[action="/explore"][method="get"]');
    expect(form?.querySelector('input[name="q"][type="search"]')).toBeTruthy();
    expect(form?.querySelector('button[type="submit"]')?.textContent).toBe(GLOBAL_LANDING.seekerSubmit);
    expect(landing?.querySelector('[data-testid="landing-referrer-link"]')?.getAttribute("href")).toContain("intent=referrer");
  });

  it.each([true, false])("preserves phone-only initial offer and consent slots without adding desktop overlays (switch %s)", enabled => {
    const doc = new DOMParser().parseFromString(landingSnapshot([], enabled), "text/html");
    const offer = doc.querySelector('[data-testid="goal-claim-offer-button"]');
    const bar = doc.querySelector('[data-testid="cookie-consent-bar"]');
    expect(doc.querySelectorAll('[role="dialog"]')).toHaveLength(enabled ? 1 : 0);
    expect(doc.querySelectorAll('[data-testid="goal-claim-offer-button"]')).toHaveLength(enabled && EARLY_BIRD_OFFER_ENABLED ? 1 : 0);
    expect(Boolean(bar)).toBe(enabled);
    if (enabled) {
      expect(bar?.parentElement?.classList.contains("gdesk:hidden")).toBe(true);
      expect(bar?.querySelectorAll("button")).toHaveLength(2);
      if (EARLY_BIRD_OFFER_ENABLED) {
        expect(offer?.getAttribute("href")).toBe(CLAIM_OFFER_HREF);
        expect(offer?.parentElement?.classList.contains("gdesk:hidden")).toBe(true);
        expect(offer?.closest("main")).toBeTruthy();
      }
    }
    expect(doc.querySelector('[data-testid="goal-claim-offer-floating"]')).toBeNull();
  });

  it("opens only the referrer work-email sign-in for the referrer link, role carried (login rule D-030)", () => {
    render(<GoalMobileLanding />);
    const href = screen.getByTestId("landing-referrer-link").getAttribute("href") ?? "";
    const url = new URL(href, "https://skipwait.me");
    expect(url.pathname).toBe("/sign-in");
    expect(url.searchParams.get("intent")).toBe("referrer");
  });

  it("uses the slim cookie bar", () => {
    render(<GoalMobileLanding />);
    expect(screen.getByTestId("cookie-consent-bar")).toBeTruthy();
    expect(Boolean(screen.queryByTestId("goal-claim-offer-button"))).toBe(EARLY_BIRD_OFFER_ENABLED);
  });
});

describe("/how-it-works", () => {
  it("is a goal page holding the landing's figures with their Jobvite source", () => {
    const { container } = render(<GoalHowItWorks />);
    assertGoalPage(container, { goalLine: HOW_IT_WORKS.h1 });
    expect(screen.getByText(/39-55 days - job boards/)).toBeTruthy();
    expect(screen.getByText(/About 29 days - referred candidates/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "jobvite.com" }).getAttribute("href")).toBe(GOAL_LANDING_FIGURES_HREF);
    expect(screen.getByRole("link", { name: HOW_IT_WORKS.nextStepCta }).getAttribute("href")).toBe("/explore");
  });

  it("promises no outcome in its own words (D-323)", () => {
    expect(JSON.stringify({ HOW_IT_WORKS })).not.toMatch(/(?<!nobody can )buy a referral|paid referral|guarantee|faster|approved by/i);
  });
});

describe("cookie bar (layout only, rule 4)", () => {
  it("gives both bar choices the same outline treatment and at least 44px targets", () => {
    render(<CookieConsent variant="bar" />);
    const essential = screen.getByRole("button", { name: "Essential only" });
    const accept = screen.getByRole("button", { name: "Accept all" });
    expect(essential.className).toBe(accept.className);
    expect(essential.classList.contains("min-h-[44px]")).toBe(true);
    expect(essential.classList.contains("h-8")).toBe(false);
  });

  it("keeps the card's exact words and both choices", () => {
    const card = render(<CookieConsent />);
    const cardText = card.getByRole("dialog", { name: /cookie choices/i }).querySelector("p")?.textContent;
    card.unmount();
    render(<CookieConsent variant="bar" />);
    const bar = screen.getByTestId("cookie-consent-bar");
    expect(bar.querySelector("p")?.textContent).toBe(cardText);
    expect(screen.getByRole("button", { name: "Essential only" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
    expect(window.localStorage.getItem("skipwait:cookie-consent")).toBe("all");
    expect(screen.queryByTestId("cookie-consent-bar")).toBeNull();
  });

  it("leaves the card's wording source unchanged", () => {
    // I18N-es-pt-landing: the wording moved to the LANDING_EN singleton when the banner went locale-aware; pin the English bytes there.
    const source = readFileSync(path.resolve(process.cwd(), "shared/landingContent.ts"), "utf8");
    expect(source).toContain('cookieStrong: "Cookies, honestly."');
    expect(source).toContain('cookieBody: "Essential ones keep you signed in. Optional analytics help us improve - never sold, never ads."');
  });
});

describe("visible consent-card clearance", () => {
  let height = 120;
  const resizeCallbacks: Array<() => void> = [];
  const disconnect = vi.fn();
  const spacerHeight = () => screen.getByTestId("cookie-consent-spacer").style.height;

  beforeEach(() => {
    height = 120;
    resizeCallbacks.length = 0;
    disconnect.mockClear();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, 0, 576, this.getAttribute("role") === "dialog" ? height : 0);
    });
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resizeCallbacks.push(callback); }
      observe() {}
      disconnect = disconnect;
    });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("reserves the visible card plus its existing 24px clearance, never a zero-size card", () => {
    render(<CookieConsent />);
    expect(spacerHeight()).toBe("144px");
    act(() => { height = 160; resizeCallbacks[0]?.(); });
    expect(spacerHeight()).toBe("184px");
    act(() => { height = 0; resizeCallbacks[0]?.(); });
    expect(spacerHeight()).toBe("0px");
  });

  it.each(["display", "aria-hidden"])("removes hidden ancestor clearance and restores it (%s)", async kind => {
    render(<section data-testid="consent-host"><CookieConsent /></section>);
    const host = screen.getByTestId("consent-host");
    expect(spacerHeight()).toBe("144px");
    await act(async () => {
      if (kind === "display") host.style.display = "none";
      else host.setAttribute("aria-hidden", "true");
    });
    expect(spacerHeight()).toBe("0px");
    await act(async () => { host.style.removeProperty("display"); host.removeAttribute("aria-hidden"); });
    expect(spacerHeight()).toBe("144px");
  });

  it("disconnects a card when the phone bar takes over and measures a fresh card on return", () => {
    const view = render(<CookieConsent />);
    expect(spacerHeight()).toBe("144px");
    view.rerender(<CookieConsent variant="bar" />);
    expect(screen.queryByTestId("cookie-consent-spacer")).toBeNull();
    expect(disconnect).toHaveBeenCalledTimes(1);
    act(() => { height = 200; resizeCallbacks[0]?.(); });
    view.rerender(<CookieConsent />);
    expect(resizeCallbacks).toHaveLength(2);
    expect(spacerHeight()).toBe("224px");
  });

  it.each(["essential", "all", "unmount"] as const)("cleans observers and resize listeners after %s", choice => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const mutationDisconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const view = render(<CookieConsent />);
    const listener = add.mock.calls.find(([name]) => name === "resize")?.[1];
    expect(listener).toBeDefined();
    if (choice === "unmount") view.unmount();
    else fireEvent.click(screen.getByRole("button", { name: choice === "all" ? "Accept all" : "Essential only" }));
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(mutationDisconnect).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith("resize", listener);
    expect(screen.queryByTestId("cookie-consent-spacer")).toBeNull();
    const measure = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    measure.mockClear();
    act(() => resizeCallbacks[0]?.());
    expect(measure).not.toHaveBeenCalled();
  });

  it("cleans the resize fallback when switching to a bar without ResizeObserver", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const view = render(<CookieConsent />);
    const listener = add.mock.calls.find(([name]) => name === "resize")?.[1];
    expect(spacerHeight()).toBe("144px");
    act(() => { height = 180; window.dispatchEvent(new Event("resize")); });
    expect(spacerHeight()).toBe("204px");
    view.rerender(<CookieConsent variant="bar" />);
    expect(remove).toHaveBeenCalledWith("resize", listener);
    expect(screen.queryByTestId("cookie-consent-spacer")).toBeNull();
  });
});

describe("landing geometry and reveal CSS contracts (rendered acceptance is separate)", () => {
  const css = readFileSync(path.resolve(process.cwd(), "client/src/index.css"), "utf8");
  it("limits the consent move to desktop landing without an open drawer and the hero repair to short desktops", () => {
    expect(css).toMatch(/@media\s*\(min-width:\s*901px\)\s*\{\s*body:not\(:has\(\[data-testid="goal-drawer"\]\[data-state="open"\]\)\)\s+\.sw-landing\s+\[data-cookie-consent-card\]\s*\{\s*left:\s*calc\(50% \+ 11px\)/);
    expect(css).toMatch(/@media\s*\(min-width:\s*901px\)\s+and\s+\(max-height:\s*760px\)\s*\{\s*\.sw-landing\s+\.sw-hero\s*\{\s*padding-top:\s*44px/);
  });
  it("reveals loaded art for 220ms only while motion is running and the stage is present", () => {
    expect(css).toContain("--sw-ui-duration:220ms");
    expect(css).toMatch(/html\[data-landing-motion="running"\]:not\(\[data-landing-away\]\)\s+\.sw-landing\s+\.sw-globe-stage\[data-art="true"\]\s+\.sw-globe-art\s*\{\s*animation:\s*sw-globe-in var\(--sw-ui-duration\) ease both/);
    expect(css).not.toMatch(/^\s*\.sw-landing \.sw-globe-art\s*\{\s*(?:opacity:\s*0|animation:)/m);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.sw-landing \.sw-globe-art\s*\{\s*animation:\s*none !important/);
  });
});
