// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import GoalMobileLanding from "@/pages/goal/home/GoalMobileLanding";
import { heroIslandCanonicalPath, heroIslandPresent, standDownHeroIslandOffRoute } from "./heroIsland";

const ISLAND = '<div id="sw-hero-island" data-sw-island="hero" data-sw-island-canonical="/"><div class="sw-landing">header and hero</div></div>';

beforeEach(() => { document.body.innerHTML = `${ISLAND}<div id="root"></div>`; });
afterEach(() => { document.body.innerHTML = ""; });

describe("standDownHeroIslandOffRoute", () => {
  // The app-shell contract (e2e/mobile-app-shell-release.e2e.ts: "an app screen, not a website"): the island
  // carries the website header, so a client-side navigation into the app must not leave it over an app screen.
  it("removes the island when the path leaves its canonical route", () => {
    expect(heroIslandCanonicalPath()).toBe("/");
    expect(standDownHeroIslandOffRoute("/explore")).toBe(true);
    expect(document.getElementById("sw-hero-island")).toBeNull();
    expect(heroIslandPresent()).toBe(false);
  });

  it("keeps the island on the landing, however many times it runs", () => {
    expect(standDownHeroIslandOffRoute("/")).toBe(false);
    expect(standDownHeroIslandOffRoute("/")).toBe(false);
    expect(standDownHeroIslandOffRoute("/")).toBe(false);
    expect(document.getElementById("sw-hero-island")).not.toBeNull();
    expect(heroIslandPresent()).toBe(true);
  });

  it("treats a trailing slash as the same route, and a missing path as the landing", () => {
    expect(standDownHeroIslandOffRoute("/")).toBe(false);
    expect(standDownHeroIslandOffRoute("")).toBe(false);
    document.body.innerHTML = `${ISLAND}<div id="root"></div>`;
    expect(standDownHeroIslandOffRoute("/explore/")).toBe(true);
  });

  it("is idempotent after the removal: a second call does nothing and does not throw", () => {
    expect(standDownHeroIslandOffRoute("/queue")).toBe(true);
    expect(standDownHeroIslandOffRoute("/queue")).toBe(false);
    expect(standDownHeroIslandOffRoute("/requests")).toBe(false);
  });

  it("does nothing when the page carries no island at all", () => {
    document.body.innerHTML = '<div id="root"></div>';
    expect(standDownHeroIslandOffRoute("/explore")).toBe(false);
    expect(heroIslandCanonicalPath()).toBeNull();
  });
});

describe("coming back to the landing after the island is gone", () => {
  // A one-way removal would break the landing for anyone who taps Home: with no island, the landing must
  // render its own header and hero again. That is the same path a signed-in device and a direct app load
  // already take, and it is why removal is safe rather than a hidden duplicate left behind.
  it("renders the landing whole, with its own headline, when there is no island", () => {
    const whole = renderToStaticMarkup(createElement(GoalMobileLanding, { heroIsland: false }));
    expect(whole).toContain("<h1");
    expect(whole).toContain("skipwait.me home");
  });

  it("leaves the headline to the island when there is one", () => {
    const trimmed = renderToStaticMarkup(createElement(GoalMobileLanding, { heroIsland: true }));
    expect(trimmed).not.toContain("<h1");
    expect(trimmed).not.toContain("skipwait.me home");
  });
});
