// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import GoalLandingV9 from "./GoalLandingV9";
import { resetLandingWordmarksCacheForTests } from "./goal/home/HeroLogoSlot";
import { LANDING_HERO_MIRROR_SCRIPT, landingIsland, landingSnapshot } from "../../../scripts/prerender-public-pages";
import type { LandingLocaleCode } from "@shared/landingContent";

// PERF-hero-static-island: the served landing document is the island (header and hero, outside #root)
// followed by the snapshot React may replace (everything below the hero). Tests that describe "the page
// before the bundle runs" read both, in that order, exactly as index.html serves them.
const landingHtml = (locale: LandingLocaleCode = "en", mobile = true) => `${landingIsland(locale)}${landingSnapshot([], mobile, locale)}`;
import { GLOBAL_LANDING, GOAL_LANDING_H1, LANDING_WORDMARKS_PATH } from "@shared/landingContent";

const flat = (text: string | null) => (text ?? "").replace(/\s+/g, "");

// The prerendered snapshot is the first paint on a slow or blocked bundle
// (the 2500ms failsafe reveals it): if it shows the pre-goal landing, visitors
// watch the old page swap out - the reported flash bug. These assertions pin
// the snapshot to the copy the released goal landing (GoalLandingV9) renders.
describe("landing first paint matches the goal page (D-048-fix-landing-load-flash)", () => {
  afterEach(() => { cleanup(); resetLandingWordmarksCacheForTests(); });

  it("the snapshot's header, hero, story band, FAQ and footer copy are the goal landing's", () => {
    const { container } = render(<GoalLandingV9 />);
    const doc = new DOMParser().parseFromString(landingHtml(), "text/html");
    const page = flat(container.textContent);
    const snap = flat(doc.body.textContent);

    expect(flat(doc.querySelector("h1")?.textContent ?? null)).toBe(flat(GOAL_LANDING_H1));
    expect(flat(container.querySelector("h1")?.textContent ?? null)).toBe(flat(GOAL_LANDING_H1));
    for (const copy of [
      GLOBAL_LANDING.barPlaceholder,
      GLOBAL_LANDING.barLead,
      GLOBAL_LANDING.createAccountNote,
      GLOBAL_LANDING.afterH2,
      ...GLOBAL_LANDING.afterSteps,
      GLOBAL_LANDING.afterWaiting,
      GLOBAL_LANDING.afterBrowse,
      GLOBAL_LANDING.afterVerify,
      GLOBAL_LANDING.afterTiming,
      GLOBAL_LANDING.afterWhere,
      GLOBAL_LANDING.afterCost,
      GLOBAL_LANDING.seekerSubmit,
      GLOBAL_LANDING.referrerLink,
      ...GLOBAL_LANDING.qualifier,
      ...GLOBAL_LANDING.storyH2,
      ...GLOBAL_LANDING.storySteps,
      GLOBAL_LANDING.storyAccept,
      GLOBAL_LANDING.storyPass,
      // Each mark's one line is in the HTML before anyone presses it, for people and agents alike (D-443).
      ...GLOBAL_LANDING.rules.flatMap(rule => [rule.label, rule.line]),
    ]) {
      expect(snap, `snapshot missing: ${copy.slice(0, 40)}`).toContain(flat(copy));
      expect(page, `page missing: ${copy.slice(0, 40)}`).toContain(flat(copy));
    }
    // The concept header: plain BETA tag, the three nav entries, the outlined Sign in.
    for (const label of ["How it goes", "Fair rules", "Give a referral", "Sign in", "BETA"]) {
      expect(snap, `snapshot header missing: ${label}`).toContain(flat(label));
      expect(page, `page header missing: ${label}`).toContain(flat(label));
    }
  });

  it.each([
    ["Product designer", "q", "/explore", GLOBAL_LANDING.seekerSubmit],
    ["https://boards.greenhouse.io/stripe/jobs/5512345", "jobUrl", "/ask", GLOBAL_LANDING.barCommitLink],
  ])("mounting keeps the value, focus and destination for %s", (value, name, action, button) => {
    const w = window as { __swLandingQuery?: string; __swLandingFocus?: boolean };
    w.__swLandingQuery = value;
    w.__swLandingFocus = true;
    try {
      const { container } = render(<GoalLandingV9 />);
      const input = container.querySelector("[data-sw-bar-input]") as HTMLInputElement;
      expect(input.value).toBe(value);
      expect(document.activeElement).toBe(input);
      expect(input.name).toBe(name);
      expect(input.form?.getAttribute("action")).toBe(action);
      expect(input.form?.querySelector('button[type="submit"]')?.textContent).toBe(button);
    } finally {
      delete w.__swLandingQuery;
      delete w.__swLandingFocus;
    }
  });

  it("the snapshot's field has a native search fallback and keeps typed input across mount", () => {
    const doc = new DOMParser().parseFromString(landingHtml(), "text/html");
    const form = doc.querySelector('form[action="/explore"][method="get"]');
    expect(form).not.toBeNull();
    expect(form?.querySelector('input[name="q"]')).not.toBeNull();
    expect(form?.querySelector('button[type="submit"]')).not.toBeNull();
    // The snapshot mirrors typed input and focus into globals the mounted page reads.
    expect(landingIsland()).toContain("__swLandingQuery");
    expect(landingIsland()).toContain("__swLandingFocus");
    expect(doc.querySelector("[data-sw-bar-tab]")).toBeNull();
  });

  // BUG-1989: on a slow phone the live check found no usable primary action on "/" at all. Both paints carry
  // the same marked commit and the same working GET form.
  it("marks the hero's one black commit and its field the same way before and after mount", () => {
    const { container } = render(<GoalLandingV9 />);
    const doc = new DOMParser().parseFromString(landingHtml(), "text/html");
    for (const [source, scope] of [["mounted goal landing", container], ["crawler landing island", doc.querySelector('[data-sw-island-inner]')]] as const) {
      const primaries = Array.from(scope?.querySelectorAll('[data-g-primary="true"]') ?? []);
      expect(primaries, source).toHaveLength(1);
      expect(primaries[0]?.matches('button[type="submit"]'), source).toBe(true);
      expect(flat(primaries[0]?.textContent ?? null), source).toContain(flat(GLOBAL_LANDING.seekerSubmit));
      const form = primaries[0]?.closest("form");
      expect(form?.getAttribute("action"), source).toBe("/explore");
      expect(form?.getAttribute("method"), source).toBe("get");
      expect(form?.querySelector("input")?.placeholder, source).toBe(GLOBAL_LANDING.barPlaceholder);
      expect(scope?.querySelector('[role="radiogroup"]'), source).toBeNull();
      expect(form?.querySelector('input[type="text"][name="q"]'), source).not.toBeNull();
    }
  });

  it("mounting keeps the scroll position the visitor reached on the snapshot", () => {
    const w = window as { __swLandingScrollY?: number };
    w.__swLandingScrollY = 600;
    const spy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<GoalLandingV9 />);
    // At once, not as a glide (BUG-2386): the visitor was already there.
    expect(spy).toHaveBeenCalledWith({ top: 600, left: 0, behavior: "instant" });
    expect(w.__swLandingScrollY).toBe(0);
    spy.mockRestore();
    delete w.__swLandingScrollY;
  });

  it("the snapshot tracks pre-mount scroll for the mounted page", () => {
    expect(landingIsland()).toContain("__swLandingScrollY");
  });

  // PERF-landing-perf: the mirror script runs while the parser is still inside the island, so reading
  // window.scrollY there forced a full synchronous layout of the half-built page (29 ms on the Lighthouse rig,
  // four times that on its simulated phone) inside the first parse task, before the first paint. On a fresh
  // parse the page cannot have scrolled yet, and a reload or Back/Forward restore arrives as a scroll event,
  // so the script records the position from scroll events only and never measures while parsing.
  it("records pre-mount scroll from scroll events without reading layout while the page parses", () => {
    const w = window as unknown as { __swLandingScrollY?: number };
    const reads: string[] = [];
    const originals = (["scrollY", "pageYOffset"] as const).map(key => [key, Object.getOwnPropertyDescriptor(window, key)] as const);
    for (const [key] of originals) Object.defineProperty(window, key, { configurable: true, get: () => { reads.push(key); return 240; } });
    delete w.__swLandingScrollY;
    try {
      new Function(LANDING_HERO_MIRROR_SCRIPT.slice("<script>".length, -"</script>".length))();
      expect(reads).toEqual([]);
      expect(w.__swLandingScrollY).toBeUndefined();
      window.dispatchEvent(new Event("scroll"));
      expect(reads.length).toBeGreaterThan(0);
      expect(w.__swLandingScrollY).toBe(240);
    } finally {
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(window, key, descriptor);
        else delete (window as unknown as Record<string, unknown>)[key];
      }
      delete w.__swLandingScrollY;
    }
  });

  // PR #2047 (CodeQL js/bad-code-sanitization): the hero's inline mirror script lives in
  // LANDING_HERO_MIRROR_SCRIPT. The generated landing must carry the exact script, once.
  it("keeps the hero's mirror script exactly once", () => {
    expect(LANDING_HERO_MIRROR_SCRIPT.startsWith("<script>")).toBe(true);
    expect(LANDING_HERO_MIRROR_SCRIPT.endsWith("</script>")).toBe(true);
    expect(LANDING_HERO_MIRROR_SCRIPT.match(/<\/script/g)).toHaveLength(1);
    for (const html of [landingHtml("en", false), landingHtml("en", true)]) {
      expect(html.split(LANDING_HERO_MIRROR_SCRIPT)).toHaveLength(2);
    }
  });

  it("prints no definition-list FAQ or pre-goal copy, with one H1 in each view", () => {
    const doc = new DOMParser().parseFromString(landingHtml(), "text/html");
    expect(doc.querySelector("dl")).toBeNull();
    // PERF-hero-static-island: the hero lives in the island, once, for every width, and neither width-gated
    // half of the snapshot carries a heading of its own any more. So the document has exactly one h1 - the
    // duplicate h1 and the duplicate search field the two halves used to print are gone.
    expect(doc.querySelectorAll('[data-sw-island-inner] h1').length).toBe(1);
    expect(doc.querySelector('[data-testid="landing-desktop-snapshot"]')?.querySelectorAll("h1").length).toBe(0);
    expect(doc.querySelector('[data-skipwait-snapshot="landing-mobile"]')?.querySelectorAll("h1").length).toBe(0);
    expect(doc.querySelectorAll("h1").length).toBe(1);
    expect(flat(doc.querySelector('[data-skipwait-snapshot="landing"]')?.textContent ?? null)).not.toContain("INTRODUCINGSKIPWAIT.ME");
  });

  it("shows the neutral slot text in the snapshot, never a company without a verified referrer (LANDING-hero-referrer-presence, D-592)", () => {
    for (const html of [landingHtml("en", true), landingHtml("en", false)]) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      for (const slot of Array.from(doc.querySelectorAll('[data-testid="hero-logo-slot"]'))) {
        expect(slot.querySelector(".sw-company-wordmark.sw-active")).toBeNull();
        expect(slot.querySelector('[data-testid="hero-company-name"]')?.textContent).toBe(GLOBAL_LANDING.slotNeutralCompany);
      }
      expect(flat(doc.querySelector('[data-testid="hero-logo-slot"]')?.textContent ?? null)).toContain(flat(GLOBAL_LANDING.slotNeutralCompany));
    }
    const es = new DOMParser().parseFromString(landingHtml("es", false), "text/html");
    expect(es.querySelector('[data-testid="hero-logo-slot"] .sw-company-wordmark.sw-active')).toBeNull();
    expect(es.querySelector('[data-testid="hero-logo-slot"] [data-testid="hero-company-name"]')?.textContent).toBe("la empresa donde quieres entrar");
  });

  it("keeps the mounted landing and crawler snapshot honest and fetches only the wordmark presence read", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { container } = render(<GoalLandingV9 />);
      const doc = new DOMParser().parseFromString(landingHtml(), "text/html");
      const availability = /open to referral requests?|available referrers?|people at these companies|open doors? at launch/i;
      for (const { source, copy } of [
        { source: "mounted goal landing", copy: container.textContent ?? "" },
        { source: "crawler landing snapshot", copy: doc.body.textContent ?? "" },
      ]) {
        expect(copy, source).toContain(GLOBAL_LANDING.h1Lines[0]);
        expect(copy, source).not.toMatch(availability);
        expect(copy, source).not.toMatch(/referral requests accepted/i);
        expect(copy, source).not.toMatch(/Referrals are free|free\.\s*Always|(?<!Referring is )always free(?! for referrers)|Free job referrals/i);
        expect(copy, source).not.toMatch(/candidates placed|hires|success stories|testimonials/i);
      }
      // The only read the landing makes on mount is the four wordmarks' verified-referrer presence.
      for (const [input] of fetchMock.mock.calls) expect(String(input)).toBe(LANDING_WORDMARKS_PATH);
      expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
