// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Router } from "wouter";
import { renderToStaticMarkup } from "react-dom/server";
import GoalLandingV9 from "../../GoalLandingV9";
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
