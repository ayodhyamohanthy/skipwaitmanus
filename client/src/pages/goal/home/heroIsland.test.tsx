// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import GoalLandingV9 from "../../GoalLandingV9";
import GoalMobileLanding from "./GoalMobileLanding";
import { landingIsland, landingSnapshot } from "../../../../../scripts/prerender-public-pages";
import { HERO_ISLAND_ID, heroIslandPresent } from "@/lib/heroIsland";

/**
 * PERF-hero-static-island: the hero is the page's LCP element and it used to belong to React, so with
 * JavaScript on nothing painted until React had done its main-thread work. The hero now ships as static
 * HTML in a container outside #root, React never renders it again, and the landing renders only what sits
 * below it. These assertions pin the parts that make that true rather than the numbers it produces.
 */
describe("hero static island", () => {
  afterEach(() => { cleanup(); document.body.innerHTML = ""; });

  it("serves exactly one h1 and one search field, in the island, outside #root", () => {
    const doc = new DOMParser().parseFromString(`<div id="${HERO_ISLAND_ID}">${landingIsland()}${landingSnapshot([])}</div>`, "text/html");
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    expect(doc.querySelectorAll('[data-testid="landing-bar-input"]')).toHaveLength(1);
    expect(doc.querySelectorAll("#landing-bar-input")).toHaveLength(1);
    expect(doc.getElementById(HERO_ISLAND_ID)?.querySelector("h1")).not.toBeNull();
  });

  it("keeps a real GET form in the island, so the hero searches with JavaScript off", () => {
    const doc = new DOMParser().parseFromString(landingIsland(), "text/html");
    const form = doc.querySelector("form");
    expect(form?.getAttribute("method")).toBe("get");
    expect(form?.getAttribute("action")).toBe("/explore");
    expect(form?.querySelector('input[name="q"]')).not.toBeNull();
    expect(form?.querySelector('button[type="submit"]')).not.toBeNull();
  });

  it("names the slots the island's JavaScript attaches to, and carries no motion control of its own", () => {
    const doc = new DOMParser().parseFromString(landingIsland(), "text/html");
    expect(doc.getElementById("sw-island-globe-art")).not.toBeNull();
    expect(doc.getElementById("sw-island-wordmarks")).not.toBeNull();
    expect(doc.getElementById("sw-island-motion")).not.toBeNull();
    // The control is hidden until the page can honour it, so the static island never carries a dead button.
    expect(doc.querySelector('[data-testid="landing-motion-toggle"]')).toBeNull();
  });

  it("renders no header and no hero when the island is on the page, so React cannot replace what painted", () => {
    const island = document.createElement("div");
    island.id = HERO_ISLAND_ID;
    island.innerHTML = landingIsland();
    document.body.appendChild(island);
    expect(heroIslandPresent()).toBe(true);
    const { container } = render(<GoalLandingV9 heroIsland />);
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector("header")).toBeNull();
    expect(container.querySelector("[data-testid='landing-bar-input']")).toBeNull();
    // What sits below the hero is still React's.
    expect(container.querySelector("#main-content")).not.toBeNull();
    expect(container.querySelector("[data-testid='global-landing-trust']")).not.toBeNull();
  });

  it("renders the whole landing when the island was removed (signed-in device, or another route)", () => {
    expect(heroIslandPresent()).toBe(false);
    const { container } = render(<GoalLandingV9 />);
    expect(container.querySelector("h1")).not.toBeNull();
    expect(container.querySelector("header")).not.toBeNull();
  });

  it("keeps the phone landing below the island too", () => {
    const island = document.createElement("div");
    island.id = HERO_ISLAND_ID;
    island.innerHTML = landingIsland();
    document.body.appendChild(island);
    const { container } = render(<GoalMobileLanding heroIsland />);
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector("header")).toBeNull();
    expect(container.querySelector("#main-content")).not.toBeNull();
  });
});
