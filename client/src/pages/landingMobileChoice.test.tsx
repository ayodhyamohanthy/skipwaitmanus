// @vitest-environment jsdom
// MOBILE-landing-choice (D-414): the one-screen phone landing behind MOBILE_LANDING_V2 (off), the
// /how-it-works page carrying the landing's proof sections, and the slim cookie bar (layout only).
import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import { GOAL_LANDING_FIGURES_HREF, HOW_IT_WORKS, MOBILE_LANDING, MOBILE_LANDING_V2 } from "@shared/landingContent";
import { FREE_ASKS_PER_MONTH } from "@shared/moneyCopy";
import { PUBLIC_ROUTES } from "@shared/publicRoutes";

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
  it("starts off, and the sitemap does not list /how-it-works while it is off", () => {
    expect(MOBILE_LANDING_V2).toBe(false);
    expect(PUBLIC_ROUTES.some(r => r.route === "/how-it-works")).toBe(false);
  });

  it("off: a phone visitor still gets the current landing", () => {
    setPhone(true);
    render(<HomeView mobileLandingEnabled={false} />);
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
    expect(screen.getByText("Verified referral matching")).toBeTruthy();
  });

  it("on: a phone visitor gets the one-screen landing; desktop keeps the current one", () => {
    setPhone(true);
    const view = render(<HomeView mobileLandingEnabled />);
    expect(screen.getByTestId("goal-mobile-landing")).toBeTruthy();
    view.unmount();
    setPhone(false);
    render(<HomeView mobileLandingEnabled />);
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
    expect(screen.getByText("Verified referral matching")).toBeTruthy();
  });

  it("on: signed-in people never see a landing (rule 2)", () => {
    setPhone(true);
    auth.isSignedIn = true;
    render(<HomeView mobileLandingEnabled />);
    expect(screen.getByText("Goal account router")).toBeTruthy();
    expect(screen.queryByTestId("goal-mobile-landing")).toBeNull();
  });
});

describe("the phone landing", () => {
  it("carries the owner-approved words, one goal line and one black commit inside the seeker card", () => {
    const { container } = render(<GoalMobileLanding />);
    assertGoalPage(container, { goalLine: MOBILE_LANDING.h1 });
    for (const words of [MOBILE_LANDING.lead, MOBILE_LANDING.question, MOBILE_LANDING.seekerTitle, MOBILE_LANDING.referrerTitle, MOBILE_LANDING.referrerBody, MOBILE_LANDING.smallPrint]) {
      expect(container.textContent).toContain(words);
    }
    expect(screen.getByText(`${FREE_ASKS_PER_MONTH} free requests a month`)).toBeTruthy();
    expect(screen.getByPlaceholderText(MOBILE_LANDING.seekerPlaceholder)).toBeTruthy();
  });

  it("sends a search to /explore with the typed company, title or job link", () => {
    const memory = memoryLocation({ path: "/", record: true });
    render(<Router hook={memory.hook}><GoalMobileLanding /></Router>);
    fireEvent.change(screen.getByPlaceholderText(MOBILE_LANDING.seekerPlaceholder), { target: { value: "  Wipro data analyst " } });
    fireEvent.click(screen.getByRole("button", { name: MOBILE_LANDING.seekerSubmit }));
    expect(memory.history?.at(-1)).toBe("/explore?q=Wipro%20data%20analyst");
  });

  it("opens only the referrer work-email sign-in for the referrer card, role carried (login rule D-030)", () => {
    render(<GoalMobileLanding />);
    const href = screen.getByTestId("mobile-landing-referrer").getAttribute("href") ?? "";
    const url = new URL(href, "https://skipwait.me");
    expect(url.pathname).toBe("/sign-in");
    expect(url.searchParams.get("intent")).toBe("referrer");
  });

  it("links the proof content on /how-it-works and uses the slim cookie bar", () => {
    render(<GoalMobileLanding />);
    expect(screen.getByRole("link", { name: MOBILE_LANDING.howLink }).getAttribute("href")).toBe("/how-it-works");
    expect(screen.getByTestId("cookie-consent-bar")).toBeTruthy();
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
    expect(JSON.stringify({ HOW_IT_WORKS, MOBILE_LANDING })).not.toMatch(/(?<!nobody can )buy a referral|paid referral|guarantee|faster|approved by/i);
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
    const source = readFileSync(path.resolve(process.cwd(), "client/src/components/CookieConsent.tsx"), "utf8");
    expect(source).toContain("<strong>Cookies, honestly.</strong> Essential ones keep you signed in. Optional analytics help us improve - never sold, never ads.");
  });
});
