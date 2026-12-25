// @vitest-environment jsdom
// MOBILE-landing-choice (D-414), prepared by XP-landing-mobile (D-430): phone entry,
// /how-it-works proof content and the existing slim cookie bar; activation stays separate.
import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { assertGoalPage } from "@/test/goalPageContract";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GLOBAL_LANDING, GOAL_LANDING_FIGURES_HREF, GOAL_LANDING_H1, HOW_IT_WORKS, MOBILE_LANDING_V2 } from "@shared/landingContent";
import { PUBLIC_ROUTES } from "@shared/publicRoutes";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { landingIsland, landingSnapshot } from "../../../scripts/prerender-public-pages";

const auth = vi.hoisted(() => ({ isLoaded: true, isSignedIn: false }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("./goal/home/HomeSignedIn", () => ({ default: () => <p>Goal account router</p> }));
import { HomeView } from "./Home";
import GoalMobileLanding from "./goal/home/GoalMobileLanding";
import GoalHowItWorks from "./goal/how-it-works/GoalHowItWorks";
import CookieConsent from "@/components/CookieConsent";

function setPhone(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ matches, media: query, addEventListener: () => {}, removeEventListener: () => {} }),
  });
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
    expect(screen.getByText(GLOBAL_LANDING.storySteps[0])).toBeTruthy();
  });

  it("released default: the cold snapshot carries the phone entry", () => {
    // PERF-hero-static-island: the header and the hero are in the island, outside #root, so the cold page is
    // both halves - exactly what a visitor without JavaScript receives.
    const doc = new DOMParser().parseFromString(`${landingIsland()}${landingSnapshot([])}`, "text/html");
    expect(doc.querySelector('[data-skipwait-snapshot="landing-mobile"]')).toBeTruthy();
  });

  it("off: a phone visitor still gets the current landing", () => {
    setPhone(true);
    render(<HomeView mobileLandingEnabled={false} />);
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
    expect(screen.getByText(GLOBAL_LANDING.storySteps[0])).toBeTruthy();
  });

  it("on: a phone visitor gets the one-screen landing; desktop keeps the current one", () => {
    setPhone(true);
    const view = render(<HomeView mobileLandingEnabled />);
    expect(screen.getByTestId("goal-mobile-landing")).toBeTruthy();
    view.unmount();
    setPhone(false);
    render(<HomeView mobileLandingEnabled />);
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
    expect(screen.getByText(GLOBAL_LANDING.storySteps[0])).toBeTruthy();
  });

  it("on: signed-in people never see a landing (rule 2)", async () => {
    setPhone(true);
    auth.isSignedIn = true;
    render(<HomeView mobileLandingEnabled />);
    // PERF-phone-budget-2500-next: the signed-in router loads on demand, so wait for its chunk.
    expect(await screen.findByText("Goal account router")).toBeTruthy();
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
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
    expect(container.querySelector('[data-sw-bar-tab]')).toBeNull();
    expect(container.textContent).toContain(GLOBAL_LANDING.storySteps[2]);
    expect(container.textContent).toContain(GLOBAL_LANDING.rules[0].label);
    expect(screen.getByPlaceholderText(GLOBAL_LANDING.barPlaceholder)).toBeTruthy();
  });

  it("sends a search to /explore with the typed company or job title", () => {
    const memory = memoryLocation({ path: "/", record: true });
    render(<Router hook={memory.hook}><GoalMobileLanding /></Router>);
    fireEvent.change(screen.getByPlaceholderText(GLOBAL_LANDING.barPlaceholder), { target: { value: "  Wipro data analyst " } });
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
      const input = screen.getByRole("textbox", { name: GLOBAL_LANDING.barPlaceholder });
      expect((input as HTMLInputElement).value).toBe("Stripe analyst");
      expect(document.activeElement).toBe(input);
      fireEvent.click(screen.getByRole("button", { name: GLOBAL_LANDING.seekerSubmit }));
      expect(memory.history?.at(-1)).toBe("/explore?q=Stripe%20analyst");
    } finally {
      delete boot.__swLandingQuery;
      delete boot.__swLandingFocus;
    }
  });

  it("cold renders the same phone entry with a native search form and the referrer path", () => {
    const doc = new DOMParser().parseFromString(`${landingIsland()}${landingSnapshot([], true)}`, "text/html");
    const mobile = doc.querySelector('[data-skipwait-snapshot="landing-mobile"]');
    // A11Y-nojs-h1: the phone half no longer carries its own hero, because the island's hero is responsive and sits
    // outside both width wrappers - so the document has exactly ONE h1, one search field and one referrer link, and a
    // visitor without JavaScript reads the same headline at phone width as at desktop width.
    expect(mobile).not.toBeNull();
    expect(mobile?.querySelector("h1")).toBeNull();
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    expect(doc.querySelector("h1")?.textContent).toContain(GLOBAL_LANDING.h1Lines[0]);
    const form = doc.querySelector('form[action="/explore"][method="get"]');
    expect(form?.querySelector('input[name="q"][type="text"]')).toBeTruthy();
    expect(form?.querySelector('button[type="submit"]')?.textContent).toBe(GLOBAL_LANDING.seekerSubmit);
    // REFER-door (D-511): the phone entry goes to the door, which asks the policy question before the work email.
    expect(doc.querySelector('[data-testid="landing-referrer-link"]')?.getAttribute("href")).toBe("/refer");
  });

  it("sends the referrer link to the door, whose one commit is the work-email sign-in with the role carried (login rule D-030)", () => {
    render(<GoalMobileLanding />);
    const href = screen.getByTestId("landing-referrer-link").getAttribute("href") ?? "";
    expect(href).toBe("/refer");
    // The door itself opens only the referrer sign-in, and the founder-locked intent still travels.
    const url = new URL(referrerSignInHref(), "https://skipwait.me");
    expect(url.pathname).toBe("/sign-in");
    expect(url.searchParams.get("intent")).toBe("referrer");
  });

  // CONSENT-shell-mount (owner, 25 Dec 2026): the phone landing no longer mounts the notice; App.tsx mounts it once for
  // every route. Two mounts would be two notices, so the page asserts it renders none.
  it("mounts no cookie notice of its own: the shell's notice is the only one", () => {
    render(<GoalMobileLanding />);
    expect(screen.queryByTestId("cookie-consent-bar")).toBeNull();
    expect(screen.queryByTestId("cookie-consent-spacer")).toBeNull();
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
    // PERF-phone-budget-2500-next: the banner's copy lives in shared/cookieCopy.ts so the banner does not pull the landing deck.
    const source = readFileSync(path.resolve(process.cwd(), "shared/cookieCopy.ts"), "utf8");
    expect(source).toContain('cookieStrong: "Cookies, honestly."');
    expect(source).toContain('cookieBody: "Essential ones keep you signed in. Optional analytics help us improve - never sold, never ads."');
  });
});
