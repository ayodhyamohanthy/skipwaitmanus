// @vitest-environment jsdom
import React from "react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { renderToStaticMarkup } from "react-dom/server";
import GoalLandingV9 from "../../GoalLandingV9";
import { LandingGlobe } from "./LandingGlobe";
import { LandingHeader, LandingHero, LandingMotionToggle } from "./GlobalLandingHero";
import { landingSnapshot } from "../../../../../scripts/prerender-public-pages";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { GLOBAL_LANDING } from "@shared/landingContent";
import { SEARCH_QUERY_MAX } from "@shared/search";

const originalConnection = Object.getOwnPropertyDescriptor(navigator, "connection");
function motionSignals(reduced = false, saveData = false) {
  const media = Object.assign(new EventTarget(), { matches: reduced });
  const connection = Object.assign(new EventTarget(), { saveData });
  vi.stubGlobal("matchMedia", () => media);
  Object.defineProperty(navigator, "connection", { configurable: true, value: connection });
  return (kind: "reduced" | "saver", value: boolean) => act(() => {
    if (kind === "reduced") { media.matches = value; media.dispatchEvent(new Event("change")); }
    else { connection.saveData = value; connection.dispatchEvent(new Event("change")); }
  });
}

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.landingMotion;
  delete document.documentElement.dataset.landingAway;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalConnection) Object.defineProperty(navigator, "connection", originalConnection);
  else Reflect.deleteProperty(navigator, "connection");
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

  it("names the full search and accepts a 200-character job link through the existing GET form", () => {
    const memory = memoryLocation({ path: "/", record: true });
    const { getByRole, getByPlaceholderText } = render(<Router hook={memory.hook}><LandingHero /></Router>);
    const input = getByPlaceholderText("Search companies");
    if (!(input instanceof HTMLInputElement)) throw new Error("Expected the search input");
    expect(input.maxLength).toBe(SEARCH_QUERY_MAX);
    expect(getByRole("searchbox", { name: "Search by company, job title or job link" })).toBe(input);
    const url = "https://careers.example/".padEnd(SEARCH_QUERY_MAX, "a");
    fireEvent.change(input, { target: { value: url } });
    const form = input.closest("form");
    expect(form?.getAttribute("action")).toBe("/explore");
    expect(form?.getAttribute("method")).toBe("get");
    fireEvent.click(getByRole("button", { name: GLOBAL_LANDING.seekerSubmit }));
    expect(memory.history?.at(-1)).toBe(`/explore?q=${encodeURIComponent(url)}`);
  });

  it("includes the visible brand and BETA words in the home link's accessible name", () => {
    const { getByRole } = render(<LandingHeader />);
    expect(getByRole("link", { name: "skipwait.me BETA" }).getAttribute("href")).toBe("/");
  });

  it("keeps every SVG ID unique and each reference local after the original globe loads", async () => {
    const globe = readFileSync("client/public/brand/landing/globe.svg", "utf8");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(globe, { status: 200 })));
    const { container, getByTestId } = render(<LandingHero />);
    await waitFor(() => expect(getByTestId("landing-globe").dataset.art).toBe("true"));
    const ids = Array.from(container.querySelectorAll("[id]"), element => element.id);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
    const slot = getByTestId("hero-logo-slot");
    for (const element of Array.from(slot.querySelectorAll("[id]"))) expect(element.id).toMatch(/^sw-hero-/);
    for (const region of [slot, getByTestId("landing-globe")]) {
      for (const element of Array.from(region.querySelectorAll("use, [clip-path]"))) {
        const id = element.getAttribute("href")?.slice(1) ?? element.getAttribute("clip-path")?.match(/url\(#([^)]*)\)/)?.[1];
        expect(id).toBeTruthy();
        expect(region.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
      }
    }
  });

  it("starts the motion after mount, pauses and resumes on the button, and cleans up", () => {
    const { getByTestId, unmount } = render(<Router><LandingMotionToggle /></Router>);
    const root = document.documentElement;
    expect(root.dataset.landingMotion).toBe("running");
    const button = getByTestId("landing-motion-toggle");
    expect(button.hasAttribute("hidden")).toBe(false);
    expect(button.textContent).toBe(GLOBAL_LANDING.pauseLabel);
    expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    act(() => { fireEvent.click(button); });
    expect(root.dataset.landingMotion).toBe("paused");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.textContent).toBe(GLOBAL_LANDING.resumeLabel);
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

  it.each(["reduced", "saver"] as const)("reacts to changed %s and preserves manual pause when the constraint ends", kind => {
    const change = motionSignals();
    const { getByRole, unmount } = render(<LandingMotionToggle />);
    const root = document.documentElement;
    const button = getByRole("button", { name: GLOBAL_LANDING.pauseLabel });
    if (!(button instanceof HTMLButtonElement)) throw new Error("Expected the motion button");
    const reason = kind === "reduced" ? GLOBAL_LANDING.reducedLabel : GLOBAL_LANDING.saveDataLabel;
    change(kind, true);
    expect(root.dataset.landingMotion).toBeUndefined();
    expect(getByRole("button", { name: reason })).toBe(button);
    expect(button.disabled).toBe(true);
    change(kind, false);
    expect(root.dataset.landingMotion).toBe("running");
    fireEvent.click(button);
    expect(root.dataset.landingMotion).toBe("paused");
    change(kind, true);
    change(kind, false);
    expect(root.dataset.landingMotion).toBe("paused");
    expect(getByRole("button", { name: GLOBAL_LANDING.resumeLabel })).toBe(button);
    fireEvent.click(button);
    expect(root.dataset.landingMotion).toBe("running");
    unmount();
    change(kind, true);
    expect(root.dataset.landingMotion).toBeUndefined();
  });

  it.each(["running", "reduced", "saver"] as const)("installs hidden/offscreen gates even when mounted %s", initial => {
    const change = motionSignals(initial === "reduced", initial === "saver");
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const observe = vi.fn();
    const disconnect = vi.fn();
    let emit: (target: Element, visible: boolean) => void = () => { throw new Error("Observer was not installed"); };
    vi.stubGlobal("IntersectionObserver", class {
      constructor(notify: (entries: { target: Element; isIntersecting: boolean }[]) => void) {
        emit = (target, isIntersecting) => notify([{ target, isIntersecting }]);
      }
      observe = observe;
      disconnect = disconnect;
    });
    const { getByTestId, unmount } = render(<><div data-landing-stage data-testid="stage" /><LandingMotionToggle /></>);
    const root = document.documentElement;
    const stage = getByTestId("stage");
    expect(observe).toHaveBeenCalledWith(stage);
    expect(root.dataset.landingAway).toBe("true");
    act(() => emit(stage, false));
    act(() => { hidden.mockReturnValue(false); document.dispatchEvent(new Event("visibilitychange")); });
    expect(root.dataset.landingAway).toBe("true");
    if (initial !== "running") change(initial, false);
    expect(root.dataset.landingMotion).toBe("running");
    expect(root.dataset.landingAway).toBe("true");
    act(() => emit(stage, true));
    expect(root.dataset.landingAway).toBeUndefined();
    act(() => { hidden.mockReturnValue(true); document.dispatchEvent(new Event("visibilitychange")); });
    expect(root.dataset.landingAway).toBe("true");
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(root.dataset.landingAway).toBeUndefined();
  });
});
