// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { renderToStaticMarkup } from "react-dom/server";
import GoalLandingV9 from "../../GoalLandingV9";
import GoalMobileLanding from "./GoalMobileLanding";
import { LandingGlobe } from "./LandingGlobe";
import { LandingMotionToggle } from "./GlobalLandingHero";
import { landingSnapshot } from "../../../../../scripts/prerender-public-pages";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { GLOBAL_LANDING } from "@shared/landingContent";

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.landingMotion;
  delete document.documentElement.dataset.landingAway;
});

describe("global landing hero", () => {
  it("shows both actions on the mounted page: one black Search commit and the work-email referrer link", () => {
    const { container } = render(<GoalLandingV9 />);
    const primaries = container.querySelectorAll('[data-g-primary="true"]');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.textContent).toBe("Search");
    const link = container.querySelector('[data-testid="landing-referrer-link"]');
    expect(link?.getAttribute("href")).toBe(referrerSignInHref());
    expect(link?.textContent).toContain(GLOBAL_LANDING.referrerLink);
    expect(container.querySelector("form[action='/explore'][method='get'] input[name='q']")).not.toBeNull();
  });

  it("serves the same referrer destination, globe and trust block in the initial HTML", () => {
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    expect(doc.querySelector('[data-testid="landing-referrer-link"]')?.getAttribute("href")).toBe(referrerSignInHref());
    expect(doc.querySelector('[data-testid="landing-globe"]')?.getAttribute("aria-hidden")).toBe("true");
    const trust = doc.querySelector('[data-testid="global-landing-trust"]');
    for (const step of GLOBAL_LANDING.steps) expect(trust?.textContent).toContain(step.title);
    expect(trust?.textContent).toContain(GLOBAL_LANDING.fairH3);
    // No running animation and no motion control at all until the page can honour it.
    expect(doc.documentElement.dataset.landingMotion).toBeUndefined();
    expect(doc.querySelector('[data-testid="landing-motion-toggle"]')).toBeNull();
    // The wordmark slot stands statically on its first wordmark (no unpausable loop).
    const slot = doc.querySelector('[data-testid="hero-logo-slot"]');
    expect(slot?.querySelectorAll(".sw-company-wordmark")).toHaveLength(GLOBAL_LANDING.wordmarks.length);
    expect(slot?.querySelector(".sw-company-wordmark.sw-active")?.getAttribute("data-company")).toBe(GLOBAL_LANDING.wordmarks[0]);
  });

  it("keeps the globe decorative: aria-hidden, no links, no text", () => {
    const html = renderToStaticMarkup(<LandingGlobe />);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const stage = doc.querySelector("[data-testid=landing-globe]");
    expect(stage?.getAttribute("aria-hidden")).toBe("true");
    expect(stage?.querySelector("a, button, input")).toBeNull();
    expect((stage?.textContent ?? "").trim()).toBe("");
    expect(Array.from(stage?.querySelectorAll("img") ?? []).every(img => img.getAttribute("alt") === "")).toBe(true);
  });

  it("starts the motion after mount, pauses and resumes on the button, and cleans up", () => {
    const { getByTestId, unmount } = render(<Router><LandingMotionToggle /></Router>);
    const root = document.documentElement;
    expect(root.dataset.landingMotion).toBe("running");
    const button = getByTestId("landing-motion-toggle");
    expect(button.hasAttribute("hidden")).toBe(false);
    expect(button.textContent).toContain(GLOBAL_LANDING.pauseLabel);
    act(() => { fireEvent.click(button); });
    expect(root.dataset.landingMotion).toBe("paused");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.textContent).toContain(GLOBAL_LANDING.resumeLabel);
    act(() => { fireEvent.click(button); });
    expect(root.dataset.landingMotion).toBe("running");
    unmount();
    expect(root.dataset.landingMotion).toBeUndefined();
  });

  it("keeps every visible word of the header's home link in its name: BETA sits beside the link (BUG-2328)", () => {
    const { container } = render(<GoalLandingV9 />);
    const home = container.querySelector('.sw-header a[href="/"]');
    expect(home?.getAttribute("aria-label")).toBe("skipwait.me home");
    expect((home?.textContent ?? "").trim()).toBe("");
    expect(home?.querySelector("img")?.getAttribute("alt")).toBe("skipwait.me");
    const beta = container.querySelector(".sw-header .sw-beta");
    expect(beta?.textContent).toBe("BETA");
    expect(beta?.closest("a")).toBeNull();
    expect(beta?.parentElement?.classList.contains("sw-identity")).toBe(true);
  });

  it("names the motion control by exactly its visible words: the icon is an image, never a text glyph (BUG-2328)", () => {
    // axe label-content-name-mismatch: a Unicode glyph counts as visible text, so the visible label read
    // "\u2161 Pause motion" while the accessible name said "Pause motion". The icon must carry no text.
    const { getByTestId } = render(<Router><LandingMotionToggle /></Router>);
    const button = getByTestId("landing-motion-toggle");
    for (const expected of [GLOBAL_LANDING.pauseLabel, GLOBAL_LANDING.resumeLabel]) {
      expect(button.getAttribute("aria-label")).toBe(expected);
      expect((button.textContent ?? "").trim()).toBe(expected);
      expect(button.textContent).not.toMatch(/[\u2161\u25B7\u25B6\u23F8]/);
      const icon = button.querySelector(".sw-motion-glyph");
      expect(icon?.tagName.toLowerCase()).toBe("svg");
      expect(icon?.getAttribute("aria-hidden")).toBe("true");
      act(() => { fireEvent.click(button); });
    }
  });

  it("does not start motion when the visitor prefers reduced motion", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false, onchange: null })) as typeof window.matchMedia;
    try {
      const { getByTestId } = render(<Router><LandingMotionToggle /></Router>);
      expect(document.documentElement.dataset.landingMotion).toBeUndefined();
      const control = getByTestId("landing-motion-toggle");
      expect(control).toHaveProperty("disabled", true);
      expect(control.textContent).toContain(GLOBAL_LANDING.reducedLabel);
    } finally {
      window.matchMedia = original;
    }
  });
});

describe("global landing header section links (BUG-2381)", () => {
  // A same-page section link works only when the browser itself performs the navigation: it scrolls to the
  // section, moves the keyboard and screen-reader position there and records one Back step. A router link
  // answers the click with history.pushState, which changes the address and leaves the visitor where they were.
  const SECTION_LINKS = [
    { label: GLOBAL_LANDING.navHowItGoes, id: "how-it-goes" },
    { label: GLOBAL_LANDING.navFairRules, id: "fair-rules" },
  ] as const;
  const headerLink = (root: ParentNode, nav: string, label: string) => {
    const link = Array.from(root.querySelectorAll<HTMLAnchorElement>(`nav[aria-label="${nav}"] a`)).find(a => a.textContent === label);
    if (!link) throw new Error(`no "${label}" link in ${nav}`);
    return link;
  };

  // An unprevented click on a fragment link moves jsdom's own address; put it back for the next test.
  afterEach(() => { window.history.replaceState(null, "", "/"); });

  it.each(SECTION_LINKS)("leaves the desktop header's $label link to the browser, with its section on the page", ({ label, id }) => {
    const memory = memoryLocation({ path: "/", record: true });
    const { container } = render(<Router hook={memory.hook}><GoalLandingV9 /></Router>);
    const link = headerLink(container, "Main navigation", label);
    expect(link.getAttribute("href")).toBe(`#${id}`);
    expect(container.querySelector(`#${id}`)).not.toBeNull();
    // fireEvent returns false when a handler cancelled the click; a cancelled click never scrolls.
    expect(fireEvent.click(link)).toBe(true);
    expect(memory.history).toEqual(["/"]);
  });

  it.each(SECTION_LINKS)("closes the phone menu on $label and still leaves the link to the browser", ({ label, id }) => {
    const memory = memoryLocation({ path: "/", record: true });
    const { container } = render(<Router hook={memory.hook}><GoalMobileLanding /></Router>);
    const menu = container.querySelector<HTMLDetailsElement>("details.sw-mobile-nav");
    if (!menu) throw new Error("no phone menu");
    menu.open = true;
    const link = headerLink(container, "Mobile navigation", label);
    expect(link.getAttribute("href")).toBe(`#${id}`);
    expect(container.querySelector(`#${id}`)).not.toBeNull();
    expect(fireEvent.click(link)).toBe(true);
    expect(menu.open).toBe(false);
    expect(memory.history).toEqual(["/"]);
  });

  it("keeps Give a referral an in-app move to the work-email sign-in", () => {
    const memory = memoryLocation({ path: "/", record: true });
    const { container } = render(<Router hook={memory.hook}><GoalLandingV9 /></Router>);
    expect(fireEvent.click(headerLink(container, "Main navigation", GLOBAL_LANDING.navGiveReferral))).toBe(false);
    expect(memory.history?.at(-1)).toBe(referrerSignInHref());
  });

  it("serves the same section links and their sections in the initial HTML", () => {
    const doc = new DOMParser().parseFromString(landingSnapshot([]), "text/html");
    for (const { label, id } of SECTION_LINKS) {
      for (const nav of ["Main navigation", "Mobile navigation"]) expect(headerLink(doc, nav, label).getAttribute("href")).toBe(`#${id}`);
      expect(doc.getElementById(id)).not.toBeNull();
    }
  });
});
